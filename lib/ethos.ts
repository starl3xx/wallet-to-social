/**
 * Ethos: attested wallet-to-X links, read from chain state instead of the API.
 *
 * ## Why this stopped being a REST sweep (2026-09-20)
 *
 * The identity platform's terms (§4.3) forbid republishing "any part of the
 * Services", and serving their API's data to customers is arguably exactly
 * that. The same facts are written onchain by the platform's own attest
 * mechanism: the attestation contract on Base emits the service and the
 * NUMERIC ACCOUNT ID as plain strings (probed 2026-09-20, not hashes), and
 * the profile contract binds profile ids to the wallets their owners
 * connected by signature. Chain state has no terms to accept and no provider
 * who can revoke us, which is the same footing the EAS adapter documents.
 * The evidence is unchanged, so the source id and its class are unchanged.
 *
 * What the REST era measured still stands and is why the source exists:
 * ~39k profiles covering ~84k addresses; in 200 checked disagreements our
 * handle was dead and theirs live 108 times, theirs dead and ours live zero.
 * The permanent numeric id this pipeline carries is the graph's only rot
 * detector.
 *
 * ## The shape
 *
 * The clanker sweep's shape, deliberately, because the problem is identical:
 * an onchain event names an X account by id, the handle must come from the
 * resolver, and an id the resolver has not answered for yet must HOLD THE
 * FRONTIER rather than be skipped. The two sweeps also share the denial
 * table (`clanker_unresolved_ids`): it records "the resolver denied this X
 * account id N times", which is a fact about the id, not about who asked.
 *
 * Lifecycle events matter here in a way clanker has no analog for: an
 * attestation can be Archived (leaves), Restored (returns) and Claimed
 * (moves to another profile). Within a run the LAST event per account id
 * wins; an id whose final state is archived produces no link. A row already
 * in the graph when its attestation is archived stays, exactly as the REST
 * sweep left it: fill-only ingests never unwind, and the reachability sweep
 * is the rot handler.
 */
import { getDb } from '@/db';
import { sql } from 'drizzle-orm';
import { ethers } from 'ethers';
import {
  parseAbi,
  encodeFunctionData,
  decodeFunctionResult,
  type Hex,
} from 'viem';
import {
  DEPLOY_BLOCK,
  advanceHistory,
  readHistory,
  saveHistory,
  type History,
  type HistoryProgress,
} from './ethos-history';
import {
  ingestLinks,
  type AttestedLink,
  type LinkSource,
} from './attested-links';
import { LogWindow } from './log-window';
import { resolveByIds } from './x-accounts';

const SOURCE: LinkSource = {
  id: 'ethos',
  /** twitter(20) + ethos(25) in `calculateQualityScore`. */
  quality: 45,
};

/**
 * Both addresses come from the platform's own public contracts endpoint
 * (`/api/v1/contracts?targetContracts=all`, keyless) and were verified live
 * on 2026-09-20: the attestation proxy emitted decodable events and the
 * profile proxy answered `addressesForProfile`. Reading that endpoint once
 * to find a contract is not the republishing the terms forbid; the pipeline
 * itself never touches the API.
 */
const ATTESTATION_CONTRACT = '0x27499D9A439D1c7B4538f247625cc7aA159D3c14';
const PROFILE_CONTRACT = '0x209820B843900Ef77BD639455cDE15F38A252a36';

const STATE_KEY = 'ethos_onchain_sweep';

const MULTICALL3 = ethers.getAddress(
  '0xca11bde05977b3631167028862be2a173976ca11'
);

// Event ABIs transcribed from the verified implementation
// (0xaf35...1386 via the EIP-1967 slot), input order exactly as published.
const eventIface = new ethers.Interface([
  'event AttestationCreated(uint256 indexed profileId, string service, string account, string evidence, uint256 indexed attestationId)',
  'event AttestationClaimed(uint256 indexed attestationId, string service, string account, string evidence, uint256 indexed profileId)',
  'event AttestationArchived(uint256 indexed profileId, string service, string account, uint256 indexed attestationId)',
  'event AttestationRestored(uint256 indexed attestationId, string service, string account, uint256 indexed profileId)',
]);
const TOPICS = [
  ethers.id('AttestationCreated(uint256,string,string,string,uint256)'),
  ethers.id('AttestationClaimed(uint256,string,string,string,uint256)'),
  ethers.id('AttestationArchived(uint256,string,string,uint256)'),
  ethers.id('AttestationRestored(uint256,string,string,uint256)'),
];

const profileAbi = parseAbi([
  'function profileExistsAndArchivedForId(uint256 profileId) view returns (bool exists, bool archived)',
  'function addressesForProfile(uint256 profileId) view returns (address[])',
  'function isAddressCompromised(address addr) view returns (bool)',
]);
const multicallAbi = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] results)',
]);

/** The service strings that mean X. The probe saw 'x.com'. */
const X_SERVICES = new Set(['x.com', 'twitter.com']);

/**
 * How many times the resolver must deny an id before the frontier passes
 * it. Same constant and same reasoning as the clanker sweep: five separate
 * answered days, because retiring early loses an owner-attested link and
 * retiring late costs a free re-scan.
 */
const DEAD_AFTER_ATTEMPTS = 5;

/** Resolver credits one run may spend, unless the env var says otherwise. */
const DEFAULT_RESOLVE_CREDITS = 900;

/**
 * The most blocks one run may scan, so the range is bounded whatever the
 * checkpoint says. The full backfill's 26.4M blocks scanned in about two
 * minutes over a keyed RPC, so 10M is a comfortable slice of the cron's
 * 300s; a held frontier or a fresh deploy just takes a few runs to walk
 * forward instead of gambling one oversized scan against the timeout,
 * which would also starve the denial ledger that unsticks the frontier.
 */
const MAX_BLOCKS_PER_RUN = 10_000_000;

function getProvider(): ethers.JsonRpcProvider {
  const endpoint = process.env.ALCHEMY_KEY
    ? `https://base-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_KEY}`
    : 'https://base-rpc.publicnode.com';
  const request = new ethers.FetchRequest(endpoint);
  request.timeout = 15_000;
  return new ethers.JsonRpcProvider(request, 8453, { staticNetwork: true });
}

export interface EthosSweepStats {
  history?: HistoryProgress;
  timings: Record<string, number>;
  blocksScanned: number;
  events: number;
  /** Distinct X account ids whose final state in this range is active. */
  candidates: number;
  /** Ids whose handle the graph already held, costing no credits. */
  knownIds: number;
  resolvedIds: number;
  deniedIds: number;
  abandonedIds: number;
  creditsSpent: number;
  profilesArchived: number;
  compromisedDropped: number;
  links: number;
  contested: number;
  rejected: number;
  newWallets: number;
  filled: number;
  agree: number;
  conflicts: number;
  /** Where the checkpoint landed; below the scan target when ids held it. */
  checkpoint: number;
  frontierHeld: boolean;
}

async function getCheckpoint(): Promise<number | null> {
  const db = getDb();
  if (!db) throw new Error('Database not configured');
  const result = (await db.execute(
    sql`SELECT (value->>'lastBlock')::bigint AS b FROM ingest_state WHERE name = ${STATE_KEY}`
  )) as unknown as { rows: Array<{ b: string | null }> };
  const v = result.rows[0]?.b;
  return v ? Number(v) : null;
}

async function saveCheckpoint(block: number): Promise<void> {
  const db = getDb();
  if (!db) throw new Error('Database not configured');
  await db.execute(sql`
    INSERT INTO ingest_state (name, value, updated_at)
    VALUES (${STATE_KEY}, jsonb_build_object('lastBlock', ${block}::bigint), now())
    ON CONFLICT (name) DO UPDATE
    SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
  `);
}

/**
 * The scan DISCOVERS attestation ids; it never derives their state.
 *
 * The first design replayed lifecycle events last-writer-wins, and review
 * showed the failure that buys: a capped or rewound window sees an
 * intermediate state (created, later archived beyond the window's edge) and
 * ingests it against CURRENT wallets. Every event carries the attestation
 * id, and `attestationById` answers with the current archived flag, owning
 * profile, account and service, so the truth is one view call away and the
 * events only need to say which ids are worth asking about. The event's own
 * service string survives solely as a prefilter that keeps non-X ids out of
 * the confirm batch.
 */
async function scanEvents(
  provider: ethers.JsonRpcProvider,
  fromBlock: number,
  toBlock: number,
  stopAt = Infinity
): Promise<{
  through: number;
  discovered: Map<string, number>;
  events: number;
}> {
  // attestationId -> earliest block seen; the frontier holds there if the
  // id ends the run unconfirmed or its handle unresolved.
  const discovered = new Map<string, number>();
  let events = 0;
  const window = new LogWindow(100_000, 1_000, 400_000);
  let block = fromBlock;

  while (block <= toBlock) {
    const upper = window.upper(block, toBlock);
    let logs: Array<{ topics: string[]; data: string; blockNumber: string }>;
    try {
      logs = await provider.send('eth_getLogs', [
        {
          address: ATTESTATION_CONTRACT,
          fromBlock: '0x' + block.toString(16),
          toBlock: '0x' + upper.toString(16),
          topics: [TOPICS],
        },
      ]);
    } catch {
      if (!window.refused())
        throw new Error(
          `eth_getLogs failing at minimum window (block ${block})`
        );
      continue;
    }

    for (const log of logs) {
      const parsed = eventIface.parseLog({
        topics: log.topics,
        data: log.data,
      });
      if (!parsed) continue;
      events++;
      const service = String(parsed.args.service ?? '').toLowerCase();
      if (!X_SERVICES.has(service)) continue;
      const attId = BigInt(parsed.args.attestationId).toString();
      const blockNumber = parseInt(log.blockNumber, 16);
      const prev = discovered.get(attId);
      discovered.set(
        attId,
        prev === undefined ? blockNumber : Math.min(prev, blockNumber)
      );
    }

    block = upper + 1;
    if (Date.now() >= stopAt) break;
    if (logs.length < 2_000) window.widen();
    else if (logs.length > 6_000) window.narrow();
  }

  return { through: block - 1, discovered, events };
}

interface ConfirmedAttestation {
  archived: boolean;
  profileId: bigint;
  account: string;
  service: string;
}

/**
 * Current state per attestation id, straight from the contract.
 *
 * Tuple order was decoded EMPIRICALLY against a known event on 2026-09-20:
 * (archived, attestationId, profileId, createdAt, account, service). A call
 * that fails or does not decode lands in `failed` and holds the frontier:
 * an unreadable attestation is not-yet-readable, never skippable.
 */
const attestationAbi = parseAbi([
  'function attestationById(uint256) view returns (bool archived, uint256 attestationId, uint256 profileId, uint256 createdAt, string account, string service)',
]);

async function confirmAttestations(
  provider: ethers.JsonRpcProvider,
  attIds: string[],
  failed: Set<string>,
  stopAt: number
): Promise<Map<string, ConfirmedAttestation>> {
  const out = new Map<string, ConfirmedAttestation>();
  const BATCH = 300;
  for (let i = 0; i < attIds.length; i += BATCH) {
    if (Date.now() >= stopAt)
      throw new Error('Full pass reached its read deadline');
    const batch = attIds.slice(i, i + BATCH);
    const results = await multicallAdaptive(
      provider,
      batch.map((id) => ({
        target: ATTESTATION_CONTRACT,
        callData: encodeFunctionData({
          abi: attestationAbi,
          functionName: 'attestationById',
          args: [BigInt(id)],
        }),
      }))
    );
    for (let j = 0; j < batch.length; j++) {
      const r = results[j];
      if (!r.success || r.returnData === '0x') {
        failed.add(batch[j]);
        continue;
      }
      try {
        const dec = decodeFunctionResult({
          abi: attestationAbi,
          functionName: 'attestationById',
          data: r.returnData,
        });
        out.set(batch[j], {
          archived: Boolean(dec[0]),
          profileId: BigInt(dec[2]),
          account: String(dec[4]).trim(),
          service: String(dec[5]).toLowerCase(),
        });
      } catch {
        failed.add(batch[j]);
      }
    }
  }
  return out;
}

async function multicallAdaptive(
  provider: ethers.JsonRpcProvider,
  calls: Array<{ target: Hex; callData: Hex }>,
  attempt = 0
): Promise<ReadonlyArray<{ success: boolean; returnData: Hex }>> {
  try {
    const data = encodeFunctionData({
      abi: multicallAbi,
      functionName: 'aggregate3',
      args: [calls.map((c) => ({ ...c, allowFailure: true }))],
    });
    const raw = await provider.call({ to: MULTICALL3, data });
    const results = decodeFunctionResult({
      abi: multicallAbi,
      functionName: 'aggregate3',
      data: raw as Hex,
    });
    if (results.length !== calls.length) throw new Error('Short multicall');
    return results;
  } catch (error) {
    // A provider outage must not fan out into hundreds of single calls.
    if (calls.length === 1 || attempt >= 4) {
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        return multicallAdaptive(provider, calls, attempt + 1);
      }
      throw error;
    }
    const mid = Math.floor(calls.length / 2);
    const [left, right] = await Promise.all([
      multicallAdaptive(provider, calls.slice(0, mid), attempt + 1),
      multicallAdaptive(provider, calls.slice(mid), attempt + 1),
    ]);
    return [...left, ...right];
  }
}

/** profileId -> live wallet addresses, archived profiles dropped. */
async function walletsForProfiles(
  provider: ethers.JsonRpcProvider,
  profileIds: bigint[],
  stats: EthosSweepStats,
  /** Profiles whose reads FAILED (not archived, not empty): the caller must
   *  hold the frontier for their ids, or a flaky call silently drops links
   *  forever (caught in review). */
  failed: Set<string>,
  stopAt: number
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const BATCH = 200;
  for (let i = 0; i < profileIds.length; i += BATCH) {
    if (Date.now() >= stopAt)
      throw new Error('Full pass reached its read deadline');
    const batch = profileIds.slice(i, i + BATCH);
    const calls = batch.flatMap((id) => [
      {
        target: PROFILE_CONTRACT as Hex,
        callData: encodeFunctionData({
          abi: profileAbi,
          functionName: 'profileExistsAndArchivedForId',
          args: [id],
        }),
      },
      {
        target: PROFILE_CONTRACT as Hex,
        callData: encodeFunctionData({
          abi: profileAbi,
          functionName: 'addressesForProfile',
          args: [id],
        }),
      },
    ]);
    const results = await multicallAdaptive(provider, calls);
    for (let j = 0; j < batch.length; j++) {
      const existsRes = results[j * 2];
      const addrRes = results[j * 2 + 1];
      if (!existsRes.success || !addrRes.success) {
        failed.add(batch[j].toString());
        continue;
      }
      try {
        const [exists, archived] = decodeFunctionResult({
          abi: profileAbi,
          functionName: 'profileExistsAndArchivedForId',
          data: existsRes.returnData,
        });
        if (!exists || archived) {
          if (archived) stats.profilesArchived++;
          continue;
        }
        const addrs = decodeFunctionResult({
          abi: profileAbi,
          functionName: 'addressesForProfile',
          data: addrRes.returnData,
        });
        const wallets = addrs
          .map((a) => a.toLowerCase())
          .filter(
            (a) => /^0x[0-9a-f]{40}$/.test(a) && a !== '0x' + '0'.repeat(40)
          );
        if (wallets.length > 0) out.set(batch[j].toString(), wallets);
      } catch {
        // Undecodable is a failed read, not an empty profile: hold, retry.
        failed.add(batch[j].toString());
      }
    }
  }

  // Compromised addresses are ones the profile owner themselves flagged as
  // stolen: the platform stops attributing them, and so do we.
  const allWallets = [...new Set([...out.values()].flat())];
  const compromised = new Set<string>();
  const CBATCH = 500;
  for (let i = 0; i < allWallets.length; i += CBATCH) {
    if (Date.now() >= stopAt)
      throw new Error('Full pass reached its read deadline');
    const batch = allWallets.slice(i, i + CBATCH);
    const results = await multicallAdaptive(
      provider,
      batch.map((a) => ({
        target: PROFILE_CONTRACT as Hex,
        callData: encodeFunctionData({
          abi: profileAbi,
          functionName: 'isAddressCompromised',
          args: [a as Hex],
        }),
      }))
    );
    for (let j = 0; j < batch.length; j++) {
      const r = results[j];
      if (!r.success)
        throw new Error('Could not verify profile address safety');
      const bad = decodeFunctionResult({
        abi: profileAbi,
        functionName: 'isAddressCompromised',
        data: r.returnData,
      });
      if (bad) compromised.add(batch[j]);
    }
  }
  if (compromised.size > 0) {
    for (const [pid, wallets] of out) {
      const kept = wallets.filter((w) => !compromised.has(w));
      stats.compromisedDropped += wallets.length - kept.length;
      if (kept.length === 0) out.delete(pid);
      else out.set(pid, kept);
    }
  }
  return out;
}

/** Handles the graph already holds for these ids: free, and non-rotting. */
async function knownHandles(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const db = getDb();
  if (!db || ids.length === 0) return out;
  const BATCH = 5_000;
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    const result = (await db.execute(sql`
      SELECT DISTINCT ON (twitter_user_id) twitter_user_id, twitter_handle
      FROM social_graph
      WHERE twitter_user_id = ANY(${sql.param(batch)}::text[])
        AND twitter_handle IS NOT NULL
      ORDER BY twitter_user_id, last_updated_at DESC NULLS LAST
    `)) as unknown as {
      rows: Array<{ twitter_user_id: string; twitter_handle: string }>;
    };
    for (const r of result.rows) out.set(r.twitter_user_id, r.twitter_handle);
  }
  return out;
}

async function recordDenials(ids: string[], reason: string): Promise<void> {
  const db = getDb();
  if (!db || ids.length === 0) return;
  try {
    await db.execute(sql`
      INSERT INTO clanker_unresolved_ids (identifier, attempts, last_attempt_at, last_reason)
      SELECT i, 1, now(), ${reason}
      FROM unnest(${sql.param(ids)}::text[]) AS i
      ON CONFLICT (identifier) DO UPDATE SET
        attempts        = clanker_unresolved_ids.attempts + 1,
        last_attempt_at = now(),
        last_reason     = EXCLUDED.last_reason
    `);
  } catch (error) {
    console.error('ethos recordDenials failed:', error);
  }
}

async function clearDenials(ids: string[]): Promise<void> {
  const db = getDb();
  if (!db || ids.length === 0) return;
  try {
    await db.execute(sql`
      DELETE FROM clanker_unresolved_ids
      WHERE identifier = ANY(${sql.param(ids)}::text[])
    `);
  } catch (error) {
    console.error('ethos clearDenials failed:', error);
  }
}

async function abandonedIds(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const db = getDb();
  if (!db || ids.length === 0) return out;
  try {
    const result = (await db.execute(sql`
      SELECT identifier FROM clanker_unresolved_ids
      WHERE identifier = ANY(${sql.param(ids)}::text[])
        AND attempts >= ${DEAD_AFTER_ATTEMPTS}
    `)) as unknown as { rows: Array<{ identifier: string }> };
    for (const r of result.rows) out.add(r.identifier);
  } catch (error) {
    console.error('ethos abandonedIds failed:', error);
  }
  return out;
}

/** Incremental work has priority. Weekdays can finish a pending full pass
 * with the time left, using known handles only. No second resolver budget. */
export async function sweepEthos(full: boolean): Promise<
  EthosSweepStats & {
    continuation?: EthosSweepStats;
    continuationFailed?: true;
  }
> {
  const start = Date.now();
  const provider = getProvider();
  try {
    const head = (await provider.getBlockNumber()) - 20;
    const checkpoint = await getCheckpoint();
    const stopScanAt = start + 95_000;
    if (full)
      return await sweepRange(provider, head, checkpoint, {
        previous: await readHistory(true),
        stopScanAt,
        allowResolver: true,
      });

    const daily = await sweepRange(provider, head, checkpoint);
    if (Date.now() - start > 60_000) return daily;
    // Only the optional work is recoverable. The daily frontier is already
    // durable, even if reading the independent history checkpoint fails.
    try {
      const previous = await readHistory(false);
      if (!previous) return daily;
      const continuation = await sweepRange(provider, head, daily.checkpoint, {
        previous,
        stopScanAt,
        allowResolver: false,
      });
      return { ...daily, continuation, history: continuation.history };
    } catch {
      console.error('Attestation history continuation failed');
      return { ...daily, continuationFailed: true };
    }
  } finally {
    provider.destroy();
  }
}

async function sweepRange(
  provider: ethers.JsonRpcProvider,
  head: number,
  checkpoint: number | null,
  overlay?: { previous?: History; stopScanAt: number; allowResolver: boolean }
): Promise<EthosSweepStats> {
  const full = !!overlay;
  const fromBlock = full ? DEPLOY_BLOCK : (checkpoint ?? DEPLOY_BLOCK - 1) + 1;
  const target = full
    ? head
    : Math.min(head, fromBlock + MAX_BLOCKS_PER_RUN - 1);
  const stats: EthosSweepStats = {
    timings: {},
    blocksScanned: Math.max(0, target - fromBlock + 1),
    events: 0,
    candidates: 0,
    knownIds: 0,
    resolvedIds: 0,
    deniedIds: 0,
    abandonedIds: 0,
    creditsSpent: 0,
    profilesArchived: 0,
    compromisedDropped: 0,
    links: 0,
    contested: 0,
    rejected: 0,
    newWallets: 0,
    filled: 0,
    agree: 0,
    conflicts: 0,
    checkpoint: checkpoint ?? DEPLOY_BLOCK - 1,
    frontierHeld: false,
  };
  if (full && target < DEPLOY_BLOCK) throw new Error('Invalid chain head');
  if (fromBlock > target) return stats;

  let phaseStart = Date.now();
  const stopReadsAt = overlay ? overlay.stopScanAt + 145_000 : Infinity;
  function mark(phase: string) {
    const ms = Date.now() - phaseStart;
    stats.timings[phase] = ms;
    console.log('Attestation sweep', { phase, full, ms });
    phaseStart = Date.now();
  }
  let history: History | undefined;
  let discovered: Map<string, number>;
  if (overlay) {
    history = await advanceHistory(
      overlay.previous,
      head,
      async (from, to) => {
        const page = await scanEvents(provider, from, to, overlay.stopScanAt);
        stats.events += page.events;
        return page;
      },
      saveHistory,
      () => Date.now() < overlay.stopScanAt
    );
    stats.blocksScanned =
      history.through - (overlay.previous?.through ?? DEPLOY_BLOCK - 1);
    stats.history = {
      through: history.through,
      target: history.target,
      status: history.status,
    };
    mark('discovery');
    if (history.status === 'scanning' || Date.now() >= overlay.stopScanAt)
      return stats;
    if (!history.ids.length) throw new Error('Full history is empty');
    // Claim this attempt before any costly work. A crash leaves a ready
    // checkpoint, with at most one automatic retry in the weekday slots.
    history = {
      ...history,
      revision: history.revision + 1,
      attempts: overlay.allowResolver ? 1 : history.attempts + 1,
    };
    await saveHistory(history);
    // Only incremental scans use earliest blocks to move their frontier.
    discovered = new Map(history.ids.map((id) => [id, DEPLOY_BLOCK]));
  } else {
    const page = await scanEvents(provider, fromBlock, target);
    discovered = page.discovered;
    stats.events = page.events;
    mark('discovery');
  }

  // Current state per discovered attestation, straight from the contract:
  // the events only said which ids exist, and this is what they are NOW.
  const failedConfirms = new Set<string>();
  const confirmed = await confirmAttestations(
    provider,
    [...discovered.keys()],
    failedConfirms,
    stopReadsAt
  );

  mark('confirm');
  // A missing confirmation could hide a later claim for the same account.
  if (full && failedConfirms.size)
    throw new Error('Full pass has unconfirmed attestations');
  /**
   * One active attestation per account id. Re-created attestations leave an
   * archived old id beside an active new one, which the archived filter
   * settles; two ACTIVE attestations for one account can only be a claim in
   * flight, and the higher attestation id is the newer statement.
   */
  const byAccount = new Map<
    string,
    { attId: string; profileId: bigint; firstBlock: number }
  >();
  for (const [attId, c] of confirmed) {
    if (c.archived) continue;
    if (!X_SERVICES.has(c.service)) continue;
    if (!/^\d{1,25}$/.test(c.account)) continue;
    const firstBlock = discovered.get(attId) ?? fromBlock;
    const prev = byAccount.get(c.account);
    if (!prev || BigInt(attId) > BigInt(prev.attId)) {
      byAccount.set(c.account, { attId, profileId: c.profileId, firstBlock });
    }
  }
  const activeIds = [...byAccount.entries()].map(
    ([account, v]) => [account, v] as const
  );
  stats.candidates = activeIds.length;
  // Handles: the graph first, then the resolver within budget.
  const ids = activeIds.map(([id]) => id);
  const handles = await knownHandles(ids);
  stats.knownIds = handles.size;

  const unknown = ids.filter((id) => !handles.has(id));
  const creditCap = Math.max(
    0,
    Number(process.env.ETHOS_RESOLVE_CREDITS ?? DEFAULT_RESOLVE_CREDITS)
  );
  if (
    unknown.length > 0 &&
    (!overlay || overlay.allowResolver) &&
    Number.isFinite(creditCap) &&
    creditCap > 0
  ) {
    // 18 credits per lookup, batched inside resolveByIds.
    const affordable = unknown.slice(0, Math.floor(creditCap / 18));
    const result = await resolveByIds(affordable);
    stats.creditsSpent = result.creditsSpent;
    for (const [id, handle] of result.resolved) handles.set(id, handle);
    stats.resolvedIds = result.resolved.size;
    const denied = affordable.filter(
      (id) => result.answered.has(id) && !result.resolved.has(id)
    );
    stats.deniedIds = denied.length;
    await recordDenials(denied, 'ethos: resolver denied id');
    await clearDenials([...result.resolved.keys()]);
  }

  // The frontier: ids still without a handle that the denial ledger has not
  // retired hold the checkpoint at their earliest event.
  const stillUnknown = ids.filter((id) => !handles.has(id));
  const abandoned = await abandonedIds(stillUnknown);
  stats.abandonedIds = abandoned.size;
  let checkpointTo = target;
  for (const id of stillUnknown) {
    if (abandoned.has(id)) continue;
    const v = byAccount.get(id);
    if (v) checkpointTo = Math.min(checkpointTo, v.firstBlock - 1);
  }
  // An attestation whose confirm call failed is not-yet-readable: hold at
  // its discovery block so tomorrow re-offers it.
  for (const attId of failedConfirms) {
    const b = discovered.get(attId);
    if (b !== undefined) checkpointTo = Math.min(checkpointTo, b - 1);
  }
  stats.frontierHeld = checkpointTo < target;

  mark('handles');
  // Wallets for the profiles whose ids we can actually name.
  const resolvable = activeIds.filter(([id]) => handles.has(id));
  const profileIds = [...new Set(resolvable.map(([, v]) => v.profileId))];
  const failedProfiles = new Set<string>();
  const wallets = await walletsForProfiles(
    provider,
    profileIds,
    stats,
    failedProfiles,
    stopReadsAt
  );
  mark('profiles');
  if (full && failedProfiles.size)
    throw new Error('Full pass has unreadable profiles');
  // A failed profile read holds the frontier exactly as an unresolved id
  // does: the link is not skippable, only not-yet-readable.
  if (failedProfiles.size > 0) {
    for (const [, v] of resolvable) {
      if (failedProfiles.has(v.profileId.toString())) {
        checkpointTo = Math.min(checkpointTo, v.firstBlock - 1);
      }
    }
    stats.frontierHeld = checkpointTo < target;
  }

  const links: AttestedLink[] = [];
  for (const [id, v] of resolvable) {
    const handle = handles.get(id);
    const ws = wallets.get(v.profileId.toString());
    if (!handle || !ws) continue;
    for (const wallet of ws) {
      links.push({ wallet, handle, twitterUserId: id });
    }
  }

  if (links.length > 0) {
    if (Date.now() >= stopReadsAt)
      throw new Error('Full pass has insufficient time for ingest');
    const ingest = await ingestLinks(links, SOURCE);
    stats.links = ingest.links;
    stats.contested = ingest.contested;
    stats.rejected = ingest.rejected;
    stats.newWallets = ingest.newWallets;
    stats.filled = ingest.filled;
    stats.agree = ingest.agree;
    stats.conflicts = ingest.conflicts;
  }

  mark('ingest');
  if (history) {
    // Failed reads or writes never get here. Missing handles remain partial
    // and will be re-offered in the next scheduled full pass.
    const status = stats.frontierHeld ? 'partial' : 'complete';
    await saveHistory({ ...history, revision: history.revision + 1, status });
    stats.history = {
      through: history.through,
      target: history.target,
      status,
    };
  } else {
    await saveCheckpoint(checkpointTo);
    stats.checkpoint = checkpointTo;
  }
  return stats;
}
