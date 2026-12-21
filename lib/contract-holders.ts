import { ethers } from 'ethers';
import {
  CHAIN_IDS,
  CHAIN_LABELS,
  SUPPORTED_CHAINS,
  type SupportedChain,
} from './chains';
import { recordHolderIndexSpend } from './holder-index-budget';
import {
  getOnchainNftHolders,
  hasOnchainHolderSource,
} from './onchain-holders';

// Re-exported so existing server-side importers keep working unchanged.
// Client components must import these from '@/lib/chains' instead — importing
// them from here would pull ethers into the browser bundle.
export { CHAIN_IDS, CHAIN_LABELS, SUPPORTED_CHAINS };
export type { SupportedChain };

// Types
export type ContractType = 'ERC-20' | 'ERC-721' | 'ERC-1155';

/**
 * A bookmark into a holder list that a later fetch can resume from.
 *
 * The cursor is the second index's keyset cursor (base64 of [balance,
 * address]), which is why resuming across days works at all: it names a
 * position in the balance ordering, not a page number in a session. Balances
 * drift between runs, so a resumed walk can skip or repeat a few wallets near
 * the boundary; the wallet-keyed upserts downstream make repeats free, and a
 * skipped wallet is picked up on the next full refresh.
 *
 * `source` is part of the bookmark because a cursor is meaningless anywhere
 * but the index that minted it. Nothing may hand one to a different source.
 */
export interface HolderWalkContinuation {
  source: 'opensea' | 'chainbase';
  cursor: string;
}

export interface HolderResult {
  wallets: string[];
  /**
   * How much of this contract each wallet holds, keyed by lowercased address.
   *
   * The Bag: an ERC-20 balance in whole units, or the count of items held for
   * an NFT contract. Every holder source already returns this beside the
   * address and the parsers used to read the address and drop it.
   *
   * Optional, and sparse when present. A wallet absent from this map is one we
   * could not measure, not one holding nothing, so callers must not zero-fill:
   * the column is hidden entirely rather than showing a confident 0.
   */
  balances?: Record<string, number>;
  /** The per-lookup cap actually applied, so callers can report it accurately. */
  appliedLimit: number;
  /**
   * Where a later fetch should resume to continue walking this holder list,
   * present only when the serving source supports resuming AND more holders
   * remain. Absent means either the walk is complete or the source cannot
   * resume; callers that persist walk state must clear it on absence, not
   * keep the stale cursor.
   */
  continuation?: HolderWalkContinuation;
  /**
   * True when the requested resume cursor was actually consumed by the source
   * that served this result. An empty result with this true is a walk
   * reaching its end; an empty result cannot occur with it false, because
   * that is NO_HOLDERS and throws. Callers deciding a walk's fate must key on
   * this, never on having asked to resume.
   */
  resumeConsumed: boolean;
  tokenName: string;
  tokenSymbol: string;
  contractType: ContractType;
  totalHolders: number;
  truncated: boolean;
  chain: SupportedChain;
}

/**
 * Append a failure to the end of an error's `cause` chain, wherever the end
 * is. The rescue ladder is three rungs deep behind the primary, and every
 * fixed-depth append here has eventually overwritten the evidence that a
 * middle rung ran.
 */
function appendCause(error: Error, next: unknown): void {
  let tail: Error = error;
  while (tail.cause instanceof Error) tail = tail.cause;
  tail.cause = next;
}

// Constants
const HOLDER_LIMIT = 10000;
const RPC_TIMEOUT_MS = 15000;

/**
 * Wall-clock ceiling for a holder fetch when the caller names no deadline.
 *
 * 45s against the import route's `maxDuration = 60`, leaving room for the two
 * RPC round trips that precede it (contract type and token metadata) and for
 * the response itself. A caller that knows its own ceiling should pass one.
 */
const DEFAULT_HOLDER_BUDGET_MS = 45_000;

/**
 * The slice of that budget the RPC phase may spend before the holder fetch.
 *
 * Contract-type detection and token metadata come first and can fail over
 * across three endpoints. Bounding them here is what stops that failover eating
 * the time the public explorer fallback needs — which would land precisely when
 * the metered index has already failed and the fallback is all that is left.
 *
 * 20s of 45s. Generous against a healthy endpoint, which answers in well under
 * a second, and firm against three dead ones.
 */
const RPC_PHASE_BUDGET_MS = 20_000;

/** Least time in which a retry against a healthy endpoint is worth starting. */
const MIN_RPC_RETRY_MS = 2_000;

export interface HolderFetchOptions {
  /**
   * Absolute epoch-ms ceiling for the whole fetch, shared across every attempt
   * including a fallback. Defaults to `DEFAULT_HOLDER_BUDGET_MS` from now.
   */
  deadlineMs?: number;
  /**
   * May this call fall back to a public block explorer when the metered index
   * cannot serve? Defaults to true, because the customer import path is the
   * reason the fallback exists.
   *
   * **Background work must pass `false`.** The daily allowance reserves 80% of
   * itself for customers, so the provider can be exhausted by customer traffic
   * while the cron's own ceiling still shows room. Without this the cron would
   * meet DAILY_ALLOWANCE_SPENT and quietly redirect its whole day of seeding
   * onto free public infrastructure — the exact spending of somebody else's
   * resources on work nobody asked for that `checkHolderIndexBudget` exists to
   * prevent.
   */
  allowPublicFallback?: boolean;
  /**
   * Resume a holder walk from a bookmark a previous fetch returned as
   * `continuation`. Honored only when the source that minted the cursor is
   * the one serving this call: a walk bookmarked on the second index while a
   * revived first index now answers starts over from the top instead, which
   * is correct — the cursor names a position in the OTHER index's ordering.
   */
  resume?: HolderWalkContinuation;
}

// ERC-165 interface IDs
const ERC721_INTERFACE_ID = '0x80ac58cd';
const ERC1155_INTERFACE_ID = '0xd9b67a26';

// ERC-165 ABI for interface detection
const ERC165_ABI = [
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
];

// ERC-20/721 basic ABI for token info
const TOKEN_INFO_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  // Turns a raw ERC-20 balance into whole units for the Bag column.
  'function decimals() view returns (uint8)',
];

// RPC endpoints for different chains
const RPC_ENDPOINTS: Record<SupportedChain, string[]> = {
  // Order is by what answers from a datacenter, measured in CI on 2026-08-17,
  // not by reputation. llamarpc serves a Cloudflare interstitial (403 "Just a
  // moment...") to GitHub Actions runners, and Ankr now requires an API key and
  // answers with a JSON-RPC error telling you to get one. publicnode served
  // every request. The two that fail are kept as third and fourth because they
  // fail instantly and cost nothing, and because "blocks a datacenter IP" is a
  // policy that can change back.
  ethereum: [
    'https://ethereum.publicnode.com',
    'https://eth.llamarpc.com',
    'https://rpc.ankr.com/eth',
  ],
  base: [
    'https://mainnet.base.org',
    'https://base.llamarpc.com',
    'https://base.publicnode.com',
  ],
  robinhood: [
    'https://rpc.mainnet.chain.robinhood.com',
    'https://rpc.arrowrpc.com',
  ],
  arbitrum: [
    'https://arb1.arbitrum.io/rpc',
    'https://arbitrum-one-rpc.publicnode.com',
  ],
  // polygon-rpc.com now returns 401 ('tenant disabled'); these were probed live
  polygon: [
    'https://polygon-bor-rpc.publicnode.com',
    'https://polygon.drpc.org',
  ],
  optimism: [
    'https://mainnet.optimism.io',
    'https://optimism-rpc.publicnode.com',
  ],
  bsc: ['https://bsc-dataseed.binance.org', 'https://bsc-rpc.publicnode.com'],
  // Probed 2026-08-31: all three answer eth_chainId = 0x3e7. The order is by
  // measured bulk throughput, not by which is canonical. rpc.hyperliquid.xyz is
  // the chain's own endpoint and is last, because under a real enumeration load
  // it throttled after 800 of 6,666 calls; it answers single calls fine, which
  // is all contract-type detection and token metadata need from this list.
  hyperevm: [
    'https://rpc.purroofgroup.com',
    'https://rpc.hypurrscan.io',
    'https://rpc.hyperliquid.xyz/evm',
  ],
};

// Alchemy endpoints for NFT holder lookups. getOwnersForContract returns the
// entire owner set in ONE request, which is why NFT holders go here rather than
// to Moralis (whose NFT owners endpoint pages 100 at a time and, as of testing,
// rejects its own pagination cursor).
//
// Networks must be enabled per app in the Alchemy dashboard. A chain listed here
// whose network is off returns 403, surfaced as CHAIN_NFT_NOT_ENABLED.
const ALCHEMY_ENDPOINTS: Partial<Record<SupportedChain, string>> = {
  ethereum: 'https://eth-mainnet.g.alchemy.com/nft/v3',
  base: 'https://base-mainnet.g.alchemy.com/nft/v3',
  // Verified against onchain ownerOf enumeration of StonkBrokers (4444 tokens):
  // Alchemy returned exactly the same 618 holders, no gaps in either direction.
  // Requires ROBINHOOD_MAINNET to be enabled for the app in the Alchemy dashboard.
  robinhood: 'https://robinhood-mainnet.g.alchemy.com/nft/v3',
  // Enabled on the app 2026-08-14, verified returning 200.
  arbitrum: 'https://arb-mainnet.g.alchemy.com/nft/v3',
  polygon: 'https://polygon-mainnet.g.alchemy.com/nft/v3',
  optimism: 'https://opt-mainnet.g.alchemy.com/nft/v3',
  bsc: 'https://bnb-mainnet.g.alchemy.com/nft/v3',
  // HyperEVM is absent on purpose, not by oversight. The NFT API refuses the
  // chain in as many words ("This endpoint isn't enabled for that chain or
  // network just yet"), checked 2026-08-31 against the real host, which is
  // `hyperliquid-mainnet` and not `hyperevm-mainnet`. The refusal arrives as a
  // JSON error body whose HTTP status is not 403, so an entry here would not
  // reach CHAIN_NFT_NOT_ENABLED below: it would parse as a response with no
  // `owners` array, produce an empty list, and surface to the buyer as
  // NO_HOLDERS on a collection with thousands of them. That chain's NFT holders
  // come from lib/onchain-holders.ts instead.
};

// Moralis chain IDs (hex form), the ERC-20 holder index. Verified live on the
// free plan for every chain listed here. Robinhood is absent because Moralis
// does not index it; it uses BLOCKSCOUT_BASE_URLS instead.
/**
 * Whether a chain's ERC-20 holder list is served by the metered index.
 *
 * Exported so callers can ask instead of assuming every ERC-20 import spends
 * the daily allowance. Robinhood Chain does not: it resolves through its own
 * explorer, which has no part in that budget, so throttling it when the
 * allowance is tight refuses work that could not have helped.
 */
export function usesMeteredHolderIndex(chain: SupportedChain): boolean {
  return chain in MORALIS_CHAIN_IDS;
}

/**
 * Can the second metered index serve this chain's ERC-20 holders right now?
 *
 * Both halves checked, because a call needs both: a chain the provider serves
 * and a key to ask with. Exported for the seed cron's discovery gate, where
 * the question is concrete: the first index has been dead since 2026-08-31,
 * so a metered-chain seed walks into a certain 401 unless this answers true.
 * BNB Chain is the one metered chain that answers false with the key present,
 * and it stays retired from seeding for exactly that reason.
 */
export function hasSecondHolderIndex(chain: SupportedChain): boolean {
  return chain in OPENSEA_CHAIN_SLUGS && !!process.env.OPENSEA_API_KEY;
}

/**
 * Is the second index the ONLY ERC-20 holder source this chain has?
 *
 * True for HyperEVM alone today: no first-index coverage and no explorer.
 * Exported for the seed cron's discovery gate, which must refuse such a chain
 * when the second index's key is missing. `usesMeteredHolderIndex` cannot
 * carry that refusal, because it answers false for HyperEVM the same way it
 * does for Robinhood, and Robinhood seeds fine without any key. Caught by
 * review on the first version of the gate: a keyless deploy seeded HyperEVM
 * straight into OPENSEA_NOT_CONFIGURED and a zero-holder row that locks each
 * token out for FAILURE_RETRY_DAYS.
 */
export function secondIndexIsOnlyHolderSource(chain: SupportedChain): boolean {
  return (
    chain in OPENSEA_CHAIN_SLUGS &&
    !(chain in MORALIS_CHAIN_IDS) &&
    !(chain in BLOCKSCOUT_BASE_URLS)
  );
}

/**
 * Can the third metered index serve this chain's ERC-20 holders right now?
 *
 * The same shape as `hasSecondHolderIndex` and for the same caller: the seed
 * cron's discovery gate, which must know whether a metered chain has anything
 * left to ask before it spends a slot.
 *
 * It exists because the gate was written when the ladder was two rungs deep
 * and nobody widened it when the third arrived on 2026-09-20. `getContractHolders`
 * has served BNB Chain through this index since that day, and the gate went on
 * refusing the chain at discovery because it asked only about the second one.
 * The nine BNB tokens in the named list therefore sat on the failed attempt
 * they recorded before the rescue shipped, never retried, and the weekly report
 * counted each of them as a fresh failure every Monday. A predicate per rung,
 * so a fourth cannot repeat it.
 */
export function hasThirdHolderIndex(chain: SupportedChain): boolean {
  return chain in CHAINBASE_CHAIN_IDS && !!process.env.CHAINBASE_API_KEY;
}

/**
 * Does a spent metered allowance still have somewhere to go on this chain?
 *
 * Exported so the import route can tell the customer something true. Reaching
 * DAILY_ALLOWANCE_SPENT means one thing on BNB Chain, which has no public
 * explorer and really is finished until the allowance resets, and something
 * else on the five chains that do: there, the fallback was tried and failed
 * too, which is far more likely to be a bad minute than a bad day. Telling the
 * second group to come back tomorrow would send them away from a feature that
 * probably works again in a moment.
 */
export function hasPublicHolderFallback(chain: SupportedChain): boolean {
  return chain in MORALIS_CHAIN_IDS && chain in BLOCKSCOUT_BASE_URLS;
}

const MORALIS_CHAIN_IDS: Partial<Record<SupportedChain, string>> = {
  ethereum: '0x1',
  base: '0x2105',
  arbitrum: '0xa4b1',
  polygon: '0x89',
  optimism: '0xa',
  bsc: '0x38',
};

/**
 * The third metered ERC-20 holder index, keyed by decimal chain id.
 *
 * Same standing as the second: our own key against our own plan, so
 * `allowPublicFallback: false` never applies to it and the seed cron may use
 * it. It is tried after the second index, and **bsc is the reason it
 * exists**: the first index has been answering 401 there since 2026-08-31,
 * the second index does not serve the chain, and there is no public explorer
 * instance, so BNB token import was dead outright. This entry is what
 * un-retires it.
 *
 * bsc and base were verified live on 2026-09-20 with a real key: CAKE on bsc
 * answered 1,911,884 holders balance-descending, BRETT on base answered the
 * same shape. The other four are the provider's published ids for chains the
 * token API serves; each fails loudly as an index error if that ever stops
 * being true, and the ladder falls through exactly as it does for any other
 * index failure.
 */
const CHAINBASE_CHAIN_IDS: Partial<Record<SupportedChain, string>> = {
  ethereum: '1',
  base: '8453',
  arbitrum: '42161',
  polygon: '137',
  optimism: '10',
  bsc: '56',
};

/**
 * The second NFT-owner index, keyed by decimal chain id.
 *
 * Until 2026-09-21 the first index was the ONLY NFT-owner index, marked
 * critical in the health panel because its absence stopped NFT import on
 * every chain that has one. This stands behind it as a rescue on the six
 * majors; Robinhood Chain has no entry (the provider does not serve it,
 * verified by its chains-not-supported error shape) and HyperEVM never
 * resolves through an index at all. Pagination pages over TOKENS, not
 * owners (probed live: 1,000 per page, 0-based), so holder counts fall out
 * of distinct addresses and bag sizes out of occurrence counts.
 */
const INSIGHT_CHAIN_IDS: Partial<Record<SupportedChain, string>> = {
  ethereum: '1',
  base: '8453',
  arbitrum: '42161',
  polygon: '137',
  optimism: '10',
  bsc: '56',
};

/**
 * The second metered ERC-20 holder index, keyed by its own chain slugs.
 *
 * A second *metered* index, which is the property that matters: it answers with
 * our own API key against our own plan, so unlike the public explorers it is
 * fair game for background seeding. `allowPublicFallback: false` never applies
 * to it, for the same reason it never applied to the first index.
 *
 * Every slug below was verified live on 2026-09-19: the chain appears in the
 * provider's `/chains` listing and a real token on it returned holders with a
 * correct `total_count` (Toshi on base, 1.09M holders; Chainlink on ethereum,
 * 912k; PURR on hyperevm, 11.4k).
 *
 * Two chains here have no entry in MORALIS_CHAIN_IDS, and they are the point:
 * **hyperevm**, where this is the only ERC-20 index there is (the first index
 * rejects the chain and Blockscout has no instance), and **robinhood**, where
 * it stands behind the chain's own explorer as a rescue.
 *
 * **bsc is absent because the provider does not serve it**, verified against
 * the same `/chains` listing. Adding it would not fail loudly: the holders
 * endpoint answers an unknown chain with an error this module reads as "index
 * failed", so a wrong entry silently converts every BNB import into its
 * fallback-less error path. An invariant asserts the absence.
 */
const OPENSEA_CHAIN_SLUGS: Partial<Record<SupportedChain, string>> = {
  ethereum: 'ethereum',
  base: 'base',
  arbitrum: 'arbitrum',
  polygon: 'polygon',
  optimism: 'optimism',
  robinhood: 'robinhood',
  hyperevm: 'hyperevm',
};

/**
 * A call that ran out of time, as opposed to one that came back with an answer.
 *
 * Its own type because `detectContractType` has to tell those apart and a
 * message match is not a contract. The message is unchanged, so the route's
 * `includes('timed out')` mapping to 504 still behaves as it did.
 */
class RpcTimeoutError extends Error {}

/**
 * Wraps a promise with a timeout
 */
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage: string
): Promise<T> {
  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new RpcTimeoutError(errorMessage)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]);
}

/**
 * Every RPC worth trying for a chain, best first.
 *
 * Alchemy goes first on Ethereum when a key is configured. The rest is
 * `RPC_ENDPOINTS`, which lists two or three per chain and, until this was
 * written, only ever had its first entry used — `getProvider` returned
 * `endpoints[0]` and nothing ever reached the others. Three endpoints listed
 * and one called is a promise the code does not keep: when llamarpc started
 * refusing this repository's CI runners, contract type detection failed outright
 * on Ethereum with two healthy endpoints sitting unused directly beneath it.
 */
function providerUrls(chain: SupportedChain): string[] {
  const alchemyKey = process.env.ALCHEMY_KEY;
  const urls: string[] = [];

  // For Ethereum, prefer Alchemy if available
  if (chain === 'ethereum' && alchemyKey) {
    urls.push(`https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`);
  }

  // For every other chain, use public RPCs by default (Alchemy requires per-network
  // enablement per app). This avoids the "<NETWORK>_MAINNET is not enabled" error.
  urls.push(...(RPC_ENDPOINTS[chain] ?? []));

  if (urls.length === 0) {
    throw new Error('UNSUPPORTED_CHAIN');
  }
  return urls;
}

// Pin the network so ethers skips auto-detection, which matters on newer chains.
function makeProvider(
  url: string,
  chain: SupportedChain
): ethers.JsonRpcProvider {
  return new ethers.JsonRpcProvider(url, CHAIN_IDS[chain], {
    staticNetwork: true,
  });
}

/**
 * Run an RPC operation against each endpoint in turn until one answers.
 *
 * Bounded by the same deadline everything else in this module shares, and
 * deliberately so. Failover multiplies wall clock: three endpoints times the
 * three calls `detectContractType` makes, each with its own 15s ceiling, is
 * over two minutes against a route that has 60 seconds. An unbounded retry loop
 * turns one dead provider into a timeout for the whole import, which is a worse
 * failure than the one it set out to fix.
 *
 * ## Why the gate does not try to predict what one attempt costs
 *
 * It did, for one commit, and that was a mistake worth recording. The concern
 * is real: `detectContractType` makes three sequential timed calls, so gating a
 * retry on a single `RPC_TIMEOUT_MS` lets one start with 15s left and spend 45.
 * The obvious fix — require the worst case, three timeouts — made the gate
 * impossible to satisfy, because three timeouts *is* the whole holder budget.
 * Failover switched itself off silently, and CI failed on Ethereum reporting
 * the first endpoint's error with two healthy endpoints never tried.
 *
 * The requirement was never "can this attempt finish". It is "will the public
 * explorer fallback still have time afterwards", and that is answered by
 * bounding the phase rather than forecasting it: callers pass an RPC-phase
 * deadline that is a slice of the holder budget (see RPC_PHASE_BUDGET_MS), and
 * every call inside clamps its own timeout to what is left of it. Failover then
 * cannot overrun, whatever `fn` happens to do, and no caller has to describe
 * its own cost correctly for the guard to hold.
 *
 * A caller that passes no deadline gets one attempt per endpoint with no extra
 * gate, which is the old behaviour plus the retries.
 */
async function withProvider<T>(
  chain: SupportedChain,
  fn: (provider: ethers.JsonRpcProvider) => Promise<T>,
  deadlineMs?: number
): Promise<T> {
  const urls = providerUrls(chain);
  let lastError: unknown;

  for (let i = 0; i < urls.length; i++) {
    // Only the *retries* are gated. The first attempt always runs, so a caller
    // arriving with no budget left still gets a real error from a real call
    // rather than a confusing one about time.
    //
    // A healthy endpoint answers these calls in well under a second, so a
    // couple of seconds is enough for a retry to be worth starting; anything
    // slower than that was not going to rescue this import anyway.
    if (
      i > 0 &&
      deadlineMs !== undefined &&
      deadlineMs - Date.now() < MIN_RPC_RETRY_MS
    ) {
      break;
    }
    try {
      return await fn(makeProvider(urls[i], chain));
    } catch (error) {
      lastError = error;
      if (i < urls.length - 1) {
        console.warn(
          `RPC ${new URL(urls[i]).host} failed on ${chain}, trying the next endpoint:`,
          error instanceof Error ? error.message : error
        );
      }
    }
  }

  throw lastError;
}

/**
 * Detect the contract type (ERC-20, ERC-721, or ERC-1155)
 */
export async function detectContractType(
  address: string,
  chain: SupportedChain,
  deadlineMs?: number
): Promise<ContractType> {
  /**
   * "Not a contract" is returned, not thrown.
   *
   * It is a definitive answer from an RPC that worked, so it must not travel
   * out through `withProvider`'s catch: that would read it as an endpoint
   * failure and ask two more endpoints the same question, each of which would
   * agree, at the cost of two round trips before the customer sees the error
   * the first call already had.
   */
  const detected = await withProvider(
    chain,
    async (provider) => {
      /**
       * Each call takes what is left of the phase, not a flat 15s.
       *
       * This is what makes the retry gate safe without predicting anything:
       * three sequential calls cannot add up past the phase deadline, because
       * the third one cannot start a 15s wait when 3s remain. Without the
       * clamp the guard would depend on every call site describing its own
       * worst case correctly, which is exactly the assumption that broke.
       */
      const budget = () =>
        deadlineMs === undefined
          ? RPC_TIMEOUT_MS
          : Math.max(1_000, Math.min(RPC_TIMEOUT_MS, deadlineMs - Date.now()));

      // Verify it's a contract (not an EOA)
      const code = await withTimeout(
        provider.getCode(address),
        budget(),
        'Contract code check timed out'
      );

      if (code === '0x') {
        return 'NOT_A_CONTRACT' as const;
      }

      // Try ERC-165 interface detection
      const contract = new ethers.Contract(address, ERC165_ABI, provider);

      try {
        // Check ERC-721
        const isERC721 = await withTimeout(
          contract.supportsInterface(ERC721_INTERFACE_ID),
          budget(),
          'ERC-721 check timed out'
        );
        if (isERC721) return 'ERC-721' as ContractType;

        // Check ERC-1155
        const isERC1155 = await withTimeout(
          contract.supportsInterface(ERC1155_INTERFACE_ID),
          budget(),
          'ERC-1155 check timed out'
        );
        if (isERC1155) return 'ERC-1155' as ContractType;
      } catch (error) {
        /**
         * "It answered, and the answer was not ERC-165" is the only thing that
         * may fall through to ERC-20. "It never answered" must not.
         *
         * This `catch` exists because a contract without ERC-165 makes
         * `supportsInterface` revert, and treating that as ERC-20 is correct.
         * It also swallowed timeouts, which was survivable while every call had
         * a flat 15s and became a real defect once the phase clamp could cut one
         * to a second: a slow first endpoint would misreport an NFT collection
         * as a token, and because the error never left this block, `withProvider`
         * saw success and never tried the healthy endpoint underneath. The
         * import then took the ERC-20 path for a contract that has no ERC-20
         * holders.
         *
         * Rethrowing is the safe direction. Worst case the import fails with a
         * timeout the route already maps to a clear 504, instead of quietly
         * fetching the wrong kind of holder list.
         */
        if (error instanceof RpcTimeoutError) throw error;
        // Contract doesn't support ERC-165 - default to ERC-20
      }

      return 'ERC-20' as ContractType;
    },
    deadlineMs
  );

  if (detected === 'NOT_A_CONTRACT') {
    throw new Error('NOT_A_CONTRACT');
  }
  return detected;
}

/**
 * Get token metadata (name and symbol)
 */
async function getTokenInfo(
  address: string,
  chain: SupportedChain,
  deadlineMs?: number
): Promise<{ name: string; symbol: string; decimals: number }> {
  try {
    return await withProvider(
      chain,
      async (provider) => {
        const contract = new ethers.Contract(address, TOKEN_INFO_ABI, provider);

        // Clamped to the phase for the same reason as in detectContractType.
        const budget =
          deadlineMs === undefined
            ? RPC_TIMEOUT_MS
            : Math.max(
                1_000,
                Math.min(RPC_TIMEOUT_MS, deadlineMs - Date.now())
              );

        const [nameResult, symbolResult, decimalsResult] =
          await Promise.allSettled([
            withTimeout(contract.name(), budget, 'name() timed out'),
            withTimeout(contract.symbol(), budget, 'symbol() timed out'),
            withTimeout(contract.decimals(), budget, 'decimals() timed out'),
          ]);

        /**
         * Both failing is thrown so the next endpoint gets a turn.
         *
         * `allSettled` never rejects, so the old shape could not fail over even
         * once it had somewhere to fail over to: a dead endpoint returned
         * "Unknown Token / UNKNOWN" and the customer saw that name on their
         * import while two healthy endpoints sat unused. One of the two
         * succeeding is treated as good enough, since a token legitimately may
         * implement only one of the pair.
         */
        if (
          nameResult.status === 'rejected' &&
          symbolResult.status === 'rejected'
        ) {
          throw nameResult.reason;
        }

        return {
          name:
            nameResult.status === 'fulfilled'
              ? nameResult.value
              : 'Unknown Token',
          symbol:
            symbolResult.status === 'fulfilled'
              ? symbolResult.value
              : 'UNKNOWN',
          /**
           * 18 is the ERC-20 default and the safe guess, but a wrong guess
           * misstates every Bag by orders of magnitude, so `getContractHolders`
           * suppresses balances entirely when this call did not succeed rather
           * than publishing a number it cannot stand behind. -1 is that signal.
           */
          decimals:
            decimalsResult.status === 'fulfilled'
              ? Number(decimalsResult.value)
              : -1,
        };
      },
      deadlineMs
    );
  } catch {
    // Every endpoint failed. The name is cosmetic and the holder list is not,
    // so this stays non-fatal and the import continues without it.
    return { name: 'Unknown Token', symbol: 'UNKNOWN', decimals: -1 };
  }
}

/**
 * Get NFT (ERC-721/1155) holders using Alchemy API
 */
/**
 * NFT owners from the second NFT index.
 *
 * The completeness rule is the whole design: this returns ONLY when the
 * token walk actually reached the end of the collection (a short page says
 * so). A deadline or the page cap mid-walk THROWS instead of returning the
 * owners found so far, because a silent partial labeled complete is the
 * USDG lesson this file already paid for once. The caller keeps the first
 * index's error as primary and this one as its cause.
 *
 * Bag sizes are occurrence counts: one entry per token, so ERC-721 counts
 * are exact and ERC-1155 counts are distinct token ids rather than summed
 * quantities, which the sparse-Bag contract tolerates and the comment on
 * the column explains.
 */
async function fetchNftOwnersInsight(
  address: string,
  chain: SupportedChain,
  limit: number,
  deadlineMs: number
): Promise<{
  wallets: string[];
  totalHolders: number;
  balances: Map<string, string>;
}> {
  const chainId = INSIGHT_CHAIN_IDS[chain];
  if (!chainId) throw new Error('CHAIN_NO_NFT_SUPPORT');
  const clientId = process.env.THIRDWEB_CLIENT_ID;
  if (!clientId) throw new Error('INSIGHT_NOT_CONFIGURED');

  const counts = new Map<string, number>();
  const PAGE = 1_000;
  /**
   * The provider's offset pagination degrades hard with depth, measured
   * live on a ~36k-token collection: page 20 answered in 1.6s, pages 25-35
   * in 11-15s, and pages past ~200 time out server-side. Two consequences
   * are designed in rather than discovered later: the per-page timeout is
   * 25s because the deep pages genuinely take that long, and a collection
   * too large for the caller's deadline makes this rescue THROW with the
   * first index's error intact rather than lie with a partial. Under the
   * default 45s import budget that puts the rescue's ceiling around 20k
   * tokens; the seed cron passes its own larger deadline and reaches
   * further.
   */
  const MAX_PAGES = 200;
  let ended = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) {
      throw new Error('Second NFT index ran out of time before the end');
    }
    const url = new URL(
      `https://insight.thirdweb.com/v1/nfts/owners/${address}`
    );
    url.searchParams.set('chain', chainId);
    url.searchParams.set('limit', String(PAGE));
    url.searchParams.set('page', String(page));

    /**
     * One retry per page before the rescue gives up: the first live test
     * lost the whole walk to a single slow page, and a rescue that dies on
     * one hiccup rescues nothing. Still bounded by the shared deadline.
     */
    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = deadlineMs - Date.now();
      if (left <= 0)
        throw new Error('Second NFT index ran out of time before the end');
      try {
        res = await withTimeout(
          fetch(url.toString(), {
            headers: { Accept: 'application/json', 'x-client-id': clientId },
          }),
          Math.min(25_000, Math.max(2_000, left)),
          'Second NFT index timed out'
        );
        if (res.status === 429 || res.status >= 500) {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 1_000));
            continue;
          }
          throw new Error(`Second NFT index error: ${res.status}`);
        }
        break;
      } catch (err) {
        if (attempt === 0) continue;
        throw err;
      }
    }
    if (!res) throw new Error('Second NFT index unreachable');
    if (!res.ok) {
      const body = await res.text();
      throw new Error(
        `Second NFT index error: ${res.status} - ${body.slice(0, 200)}`
      );
    }
    const json = (await res.json()) as {
      data?: Array<{ owner_addresses?: string[] }>;
    };
    if (!Array.isArray(json.data)) {
      throw new Error(
        `Second NFT index returned no data array: ${JSON.stringify(json).slice(0, 200)}`
      );
    }
    /**
     * The end test counts RAW entries, tokens as the provider paginates
     * them, never the valid-owner subset: a full page carrying one
     * malformed owner would otherwise read as short, end the walk early,
     * and return a partial labeled complete, which is the exact failure
     * this function exists to refuse (caught in review).
     */
    let rawEntries = 0;
    for (const row of json.data) {
      for (const raw of row.owner_addresses ?? []) {
        rawEntries++;
        const addr = raw.toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(addr)) continue;
        counts.set(addr, (counts.get(addr) ?? 0) + 1);
      }
    }
    if (rawEntries < PAGE) {
      ended = true;
      break;
    }
  }
  if (!ended) {
    throw new Error(
      `Second NFT index walk exceeded ${MAX_PAGES} pages without ending`
    );
  }

  const uniqueOwners = [...counts.keys()];
  const limited = uniqueOwners.slice(0, limit);
  return {
    wallets: limited,
    totalHolders: uniqueOwners.length,
    balances: new Map(limited.map((w) => [w, String(counts.get(w) ?? '')])),
  };
}

/** 50,000 balances a page: past any collection measured, short of a loop. */
const NFT_OWNER_MAX_PAGES = 40;

/**
 * NFT owners from the first index, every page of them.
 *
 * The index answers at most 50,000 token balances at a time and puts a
 * `pageKey` beside the rest. This read page one only until 2026-12-21 and
 * reported its owner count as the total, so Chonks imported as "7,860 of
 * 7,860" with 13,315 holders (STA-80).
 *
 * A failure on page one throws, so the second index gets its turn. A failure
 * or a spent budget after that returns the owners read so far with
 * `incomplete` set and no total: the count of a cut-off list is not a total.
 * It does not fall through to the second index there, because that one can't
 * finish a collection of more than about 20,000 tokens.
 */
export async function getERC721Holders(
  address: string,
  chain: SupportedChain,
  limit: number,
  deadlineMs: number
): Promise<{
  wallets: string[];
  totalHolders: number;
  incomplete: boolean;
  balances: Map<string, string>;
}> {
  const alchemyKey = process.env.ALCHEMY_KEY;
  const baseUrl = ALCHEMY_ENDPOINTS[chain];

  if (!alchemyKey)
    throw new Error('ALCHEMY_KEY required for NFT holder lookups');
  if (!baseUrl) throw new Error('CHAIN_NO_NFT_SUPPORT');

  /**
   * `withTokenBalances=true` is what fills the Bag column for NFTs.
   *
   * It changes each owner from a bare address into an address plus one entry
   * per token id held, so the response grows with total supply rather than with
   * holder count. That is the cost: a collection where holders own many items
   * returns a much larger payload for the same owner list. It buys the only
   * number that makes the column meaningful for an NFT contract, and it is the
   * same single request either way.
   */
  const url = `${baseUrl}/${alchemyKey}/getOwnersForContract?contractAddress=${address}&withTokenBalances=true`;

  type Owner =
    | string
    | { ownerAddress?: string; tokenBalances?: Array<{ balance?: string }> };

  const fetchPage = async (
    pageKey?: string
  ): Promise<{ owners?: Owner[]; pageKey?: string }> => {
    const pageUrl = pageKey
      ? `${url}&pageKey=${encodeURIComponent(pageKey)}`
      : url;
    const response = await withTimeout(
      fetch(pageUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      }),
      // 30s for this potentially slow call, and never past the budget.
      Math.min(30_000, Math.max(2_000, deadlineMs - Date.now())),
      'Alchemy getOwnersForContract timed out'
    );

    if (!response.ok) {
      const errorText = await response.text();
      // 403 means the network is not enabled for this app in the Alchemy
      // dashboard, which is a config problem with a specific fix, not a dead end.
      //
      // Moralis is deliberately NOT used as a fallback here. Its NFT owners
      // endpoint rejects its own pagination cursor ("cursor is not valid") on
      // every encoding tested, so it can only ever return the first 100 owners.
      // Returning a silent 100-holder slice of a 5,000-holder collection is worse
      // than a clear error, and ERC-20 on these chains is unaffected.
      if (response.status === 403) {
        throw new Error('CHAIN_NFT_NOT_ENABLED');
      }
      console.error('Alchemy API error response:', {
        status: response.status,
        body: errorText,
        url: pageUrl.replace(alchemyKey, '***'),
      });
      throw new Error(`Alchemy API error: ${response.status} - ${errorText}`);
    }
    return response.json();
  };

  /**
   * An owner is an object with balances requested and a string without. The
   * string form is still handled: the flag is ours to change, and a parser that
   * only understands the shape we asked for today breaks silently the moment
   * somebody flips it back.
   */
  const balances = new Map<string, string>();
  const addOwners = (owners: Owner[]) => {
    for (const entry of owners) {
      const addr = (
        typeof entry === 'string' ? entry : entry.ownerAddress
      )?.toLowerCase();
      if (!addr) continue;

      if (typeof entry !== 'string' && Array.isArray(entry.tokenBalances)) {
        /**
         * The Bag is the number of items held, summed across token ids.
         *
         * ERC-721 sends one entry of balance "1" per token, so the sum is the
         * count of NFTs owned. ERC-1155 sends a quantity per id, and summing is
         * the reading that matches the column: "how much of this contract do you
         * hold", not "how many distinct ids".
         */
        let total = 0;
        for (const tb of entry.tokenBalances) total += Number(tb.balance ?? 0);
        if (Number.isFinite(total) && total > 0) {
          // Added, not set: an owner whose items straddle a page is on both.
          balances.set(addr, String(total + Number(balances.get(addr) || 0)));
        }
      }
      // An owner with no readable balance is still an owner, with a blank Bag.
      if (!balances.has(addr)) balances.set(addr, '');
    }
  };

  let incomplete = false;
  let page = await fetchPage();
  addOwners(page.owners ?? []);
  for (let read = 1; page.pageKey; read++) {
    if (read >= NFT_OWNER_MAX_PAGES || Date.now() >= deadlineMs) {
      incomplete = true;
      break;
    }
    try {
      const next = await fetchPage(page.pageKey);
      if (!Array.isArray(next.owners))
        throw new Error('page has no owner list');
      page = next;
    } catch (error) {
      console.warn(
        `NFT holder index stopped after ${read} page(s) on ${chain}:`,
        error instanceof Error ? error.message : error
      );
      incomplete = true;
      break;
    }
    addOwners(page.owners ?? []);
  }

  const uniqueOwners = [...balances.keys()];
  const limitedOwners = uniqueOwners.slice(0, limit);

  return {
    wallets: limitedOwners,
    totalHolders: incomplete ? 0 : uniqueOwners.length,
    incomplete,
    balances: new Map(limitedOwners.map((w) => [w, balances.get(w) ?? ''])),
  };
}

/**
 * Blockscout explorers that expose an ERC-20 holder index.
 *
 * Two different jobs, decided by whether the chain also has an entry in
 * `MORALIS_CHAIN_IDS`:
 *
 * - **Robinhood Chain**: the only source there is. The metered index does not
 *   cover the chain at all, which is why token import used to be NFT-only.
 * - **Everywhere else**: a free fallback for when the metered index cannot
 *   serve. Losing the day's allowance used to take ERC-20 import down on every
 *   chain at once, and a customer who had paid for the feature watched it stop
 *   for reasons that were ours, not theirs.
 *
 * ## Measured, not assumed
 *
 * Every URL below was probed on 2026-08-17 against a customer-sized token on
 * that chain (60k–75k holders, taken off each explorer's own token list so no
 * address was guessed), through the two endpoints this module calls. Time for
 * one v1 page:
 *
 * | Chain    | 200 rows | 1,000 rows | 2,000 rows | token meta |
 * |----------|----------|------------|------------|------------|
 * | Ethereum | 0.83s    | 0.78s      | 1.4s       | 0.14s      |
 * | Optimism | 0.75s    | 0.56s      | 1.4s       | 0.13s      |
 * | Arbitrum | 1.1s     | 0.92s      | 1.5s       | 0.14s      |
 * | Polygon  | 7.2s     | 6.7s       | 7.7s       | 0.34s      |
 * | Base     | 11.2s    | 15.3s      | 25.6s      | 0.31s      |
 *
 * **Base has a latency floor near 11s that barely moves with page size.** That
 * is what `PAGE_SIZES` in `fetchHoldersV1` is up against: shrinking the page
 * after a timeout is the right move on a size-limited explorer and pure waste
 * on a latency-limited one, where the retry pays the floor again for fewer
 * rows. Base therefore yields a first page and usually not much more, correctly
 * marked truncated. A thousand real holders beats an error.
 *
 * **Base is also the one that fails outright sometimes.** Across a dozen calls
 * while this was written it returned holders four times, answered 500 twice,
 * and throttled once. It is kept anyway, because the comparison for a fallback
 * is not "reliable or not" but "this or nothing", and nothing is what Base
 * ERC-20 import had on a spent allowance. What its flakiness does change is the
 * check: `scripts/check-holder-fallback.ts` retries once before calling a chain
 * broken, or a weekly alarm fires on Base's bad minute rather than on real rot.
 *
 * Do not re-measure with USDC. It has 12.7M holders on Base and 4.2M on
 * Polygon, and it times out on both at every page size, which reads as a dead
 * explorer and is not one. That reading nearly removed both chains from this
 * table.
 *
 * BNB Chain has no public Blockscout instance: `bsc.blockscout.com` and
 * `bnb.blockscout.com` both answer 404 from the default backend. It is the one
 * metered chain with no fallback, so it is the only one where a spent allowance
 * still stops ERC-20 import.
 */
const BLOCKSCOUT_BASE_URLS: Partial<Record<SupportedChain, string>> = {
  robinhood: 'https://robinhoodchain.blockscout.com',
  ethereum: 'https://eth.blockscout.com',
  base: 'https://base.blockscout.com',
  arbitrum: 'https://arbitrum.blockscout.com',
  polygon: 'https://polygon.blockscout.com',
  // Not optimism.blockscout.com, which 301s here. Following the redirect works
  // but pays an extra round trip on every request of every page.
  optimism: 'https://explorer.optimism.io',
};

/**
 * Explorers that have answered 429, and the moment we may call them again.
 *
 * Observed on 2026-08-17: a few dozen probe requests to the Base explorer over
 * a few minutes was enough for it to start refusing, and it refused in 1.1s
 * rather than hanging. These are free services with no contract behind them,
 * and once one has said stop, the polite reading and the useful reading agree —
 * further calls will not return holders, so they cost a customer a second of
 * waiting to reach the same error, and cost the explorer a request it already
 * declined.
 *
 * Per process, so a serverless deployment holds it only for the life of an
 * instance. That is partial and worth having anyway: the case this protects
 * against is a burst of imports landing on one warm instance after the metered
 * allowance is gone, which is exactly when it is still in memory.
 *
 * Keyed by base URL rather than by chain, because two chains sharing a host
 * share a limit.
 */
const explorerCooldowns = new Map<string, number>();
const EXPLORER_COOLDOWN_MS = 5 * 60_000;

function noteRateLimited(base: string): void {
  explorerCooldowns.set(base, Date.now() + EXPLORER_COOLDOWN_MS);
}

function isCoolingDown(base: string): boolean {
  const until = explorerCooldowns.get(base);
  if (until === undefined) return false;
  if (Date.now() >= until) {
    explorerCooldowns.delete(base);
    return false;
  }
  return true;
}

interface BlockscoutHolderItem {
  address?: { hash?: string } | string;
  /** Raw balance: token units for ERC-20, item count for an NFT contract. */
  value?: string;
}

interface BlockscoutHoldersResponse {
  items?: BlockscoutHolderItem[];
  // Opaque cursor. Passed back verbatim as query params for the next page.
  next_page_params?: Record<string, string | number> | null;
}

interface BlockscoutV1Response {
  status?: string;
  result?: Array<{ address?: string; value?: string }> | string;
}

/**
 * Holders from Blockscout's legacy v1 API, which takes an explicit page/offset
 * instead of the v2 opaque cursor.
 *
 * This is the fast path by a wide margin. v2 caps a page at 50 rows and each
 * page must wait for the previous one's cursor; v1 accepts offset=5000 and
 * returns the whole set in one request. Measured on Robinhood Chain:
 * 5,000 holders in 12.1s here against roughly 288s of v2 paging, and the first
 * 300 addresses came back identical in the same rank order, so this is a
 * cheaper route to the same data rather than a different dataset.
 */
async function fetchHoldersV1(
  base: string,
  address: string,
  limit: number,
  headers: Record<string, string>,
  remainingMs: () => number
): Promise<Map<string, string> | null> {
  // Keyed by wallet so a repeated address cannot double-count, and valued by
  // the raw balance the explorer already sends beside it. Reading the address
  // and discarding the value is what left the Bag column empty for every
  // contract import.
  const seen = new Map<string, string>();
  // Start big and shrink on failure, like multicallAdaptive in the ENS harvest.
  // A 5,000-row request is one round trip on a healthy token but can exceed
  // what a loaded explorer will serve for a very large one, and spending the
  // whole budget failing at 5,000 leaves nothing for a smaller retry.
  const PAGE_SIZES = [5000, 1000, 200];
  let sizeIndex = 0;

  for (let page = 1; seen.size < limit; page++) {
    const budget = remainingMs();
    if (budget <= 0) break;

    const want = Math.min(PAGE_SIZES[sizeIndex], limit - seen.size);
    const url =
      `${base}/api?module=token&action=getTokenHolders` +
      `&contractaddress=${address}&page=${page}&offset=${want}`;

    let json: BlockscoutV1Response;
    try {
      const res = await withTimeout(
        fetch(url, { headers }),
        Math.min(20_000, Math.max(2_000, budget)),
        'Blockscout v1 holders timed out'
      );
      // A rate limit is not a size problem. Shrinking and retrying against a
      // 429 just spends the budget earning more 429s, and the public explorer
      // throttles hard enough that a burst of imports can lock the feature out
      // for everyone. Surface it immediately so the caller can say so.
      if (res.status === 429) {
        noteRateLimited(base);
        throw new Error('RATE_LIMIT');
      }
      if (!res.ok) throw new Error(`Blockscout v1 ${res.status}`);
      json = (await res.json()) as BlockscoutV1Response;
    } catch (error) {
      if (error instanceof Error && error.message === 'RATE_LIMIT') {
        if (seen.size > 0) return seen;
        throw error;
      }
      // Shrink and retry only while nothing has been collected. Page numbering
      // is relative to the page size, so changing it mid-stream would skip or
      // repeat rows; with an empty set there is no stream yet to corrupt.
      if (seen.size === 0 && sizeIndex < PAGE_SIZES.length - 1) {
        sizeIndex++;
        page--;
        continue;
      }
      return seen.size > 0 ? seen : null;
    }

    // v1 reports "no records found" as status 0 with a string result
    if (json.status !== '1' || !Array.isArray(json.result)) {
      return seen.size > 0 ? seen : null;
    }

    const rows = json.result;
    for (const row of rows) {
      const a = row.address?.toLowerCase();
      if (a?.startsWith('0x')) seen.set(a, row.value ?? '');
      if (seen.size >= limit) break;
    }

    // A short page is the last page
    if (rows.length < want) break;
  }

  return seen;
}

/**
 * ERC-20 holders from a Blockscout explorer.
 *
 * Tries the bulk v1 endpoint first and falls back to v2 cursor paging, so a
 * deployment that has retired v1 still works, just slower. Both paths are
 * bounded by a wall-clock budget: a public explorer can be slow, and a partial
 * list returned in time beats an error after the route's own ceiling.
 */
async function getERC20HoldersBlockscout(
  address: string,
  chain: SupportedChain,
  limit: number,
  deadlineMs: number
): Promise<{
  wallets: string[];
  totalHolders: number;
  balances: Map<string, string>;
}> {
  const base = BLOCKSCOUT_BASE_URLS[chain];
  if (!base) throw new Error('CHAIN_NO_ERC20_SUPPORT');

  // Do not call an explorer that has already refused us. See explorerCooldowns.
  if (isCoolingDown(base)) throw new Error('RATE_LIMIT');

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'walletlink.social',
  };
  const seen = new Map<string, string>();
  let totalHolders = 0;

  // ONE budget for everything this function does. The v1 attempt and the v2
  // fallback must share it: giving each its own timer let a slow token spend
  // 40s failing over v1 and then a further 40s on v2, for 71s against a route
  // whose ceiling is 60.
  //
  // It is a deadline passed in rather than a timer started here, because this
  // is now reached two ways. As Robinhood's primary source it runs first and
  // owns nearly the whole request. As a fallback it runs *after* the metered
  // index has already spent some of it, and a fresh 40s counted from this line
  // would measure from the wrong zero and overrun the route.
  const remainingMs = () => deadlineMs - Date.now();

  // Holder count comes from the token record; the holders list itself does not
  // report a total, and we need it to tell the caller the result was truncated.
  try {
    const metaRes = await withTimeout(
      fetch(`${base}/api/v2/tokens/${address}`, { headers }),
      Math.min(10_000, Math.max(2_000, remainingMs())),
      'Blockscout token lookup timed out'
    );
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as {
        holders_count?: string;
        holders?: string;
      };
      totalHolders =
        parseInt(meta.holders_count ?? meta.holders ?? '0', 10) || 0;
    }
  } catch {
    // Non-fatal: a missing total only costs an accurate `truncated` flag
  }

  const v1 = await fetchHoldersV1(base, address, limit, headers, remainingMs);
  if (v1 && v1.size > 0) {
    // `totalHolders` stays 0 when the source did not tell us the real total.
    // It used to fall back to the number of wallets returned, which made
    // `truncated` (wallets.length < totalHolders) impossible to ever be true: a
    // capped list reported itself complete. USDG imported 5,000 of its holders
    // and told the buyer that was all of them.
    const wallets = Array.from(v1.keys()).slice(0, limit);
    return {
      wallets,
      totalHolders,
      balances: new Map(wallets.map((w) => [w, v1.get(w) ?? ''])),
    };
  }

  let params: Record<string, string | number> | null = null;
  const MAX_PAGES = Math.ceil(limit / 50) + 5;

  // Pages are 50 rows and the explorer has been observed at up to ~3s a page,
  // so a 5,000-holder request can want ~100 pages: far beyond the route's 60s
  // maxDuration. Stop at a budget and return what was collected rather than
  // letting the whole import time out and give the caller nothing. The result
  // still reports the true holder count, so it is correctly marked truncated.
  for (let page = 0; page < MAX_PAGES && seen.size < limit; page++) {
    if (remainingMs() <= 0) break;
    const url = new URL(`${base}/api/v2/tokens/${address}/holders`);
    if (params) {
      for (const [k, v] of Object.entries(params))
        url.searchParams.set(k, String(v));
    }

    // Never wait past the budget: a fixed 30s timeout checked only between
    // pages could start a request with 1s of budget left and still block for
    // 30, overrunning the route's own 60s ceiling.
    const pageTimeoutMs = Math.min(15_000, Math.max(2_000, remainingMs()));

    let json: BlockscoutHoldersResponse;
    try {
      const res = await withTimeout(
        fetch(url.toString(), { headers }),
        pageTimeoutMs,
        'Blockscout holders request timed out'
      );
      if (res.status === 429) {
        noteRateLimited(base);
        throw new Error('RATE_LIMIT');
      }
      if (!res.ok) throw new Error(`Blockscout holders ${res.status}`);
      json = (await res.json()) as BlockscoutHoldersResponse;
    } catch (error) {
      // A page that fails after holders are already collected should not lose
      // them. Return the partial list; only a first-page failure is fatal,
      // where there is nothing to return and the real error is worth surfacing.
      if (seen.size > 0) break;
      throw error;
    }

    const items = json.items ?? [];
    if (items.length === 0) break;

    for (const item of items) {
      const hash =
        typeof item.address === 'string' ? item.address : item.address?.hash;
      if (hash && hash.startsWith('0x'))
        seen.set(hash.toLowerCase(), item.value ?? '');
      if (seen.size >= limit) break;
    }

    if (!json.next_page_params) break;
    params = json.next_page_params;
    // Be a good citizen on a public explorer
    await new Promise((r) => setTimeout(r, 120));
  }

  const wallets = Array.from(seen.keys()).slice(0, limit);
  const balances = new Map(wallets.map((w) => [w, seen.get(w) ?? '']));
  // 0 means "the source never reported a total". See the note above.
  return { wallets, totalHolders, balances };
}

/**
 * ERC-20 holders, from the metered index where there is one and the chain's
 * block explorer where there is not, or where the index has stopped answering.
 *
 * ERC-20 holders cannot be derived from RPC state the way NFT owners can:
 * balances are a mapping with no enumerable owner list, so they always need
 * somebody's index. That is the whole reason a spent allowance used to be
 * fatal here, and the reason a second index is worth having.
 */
async function getERC20Holders(
  address: string,
  chain: SupportedChain,
  limit: number = HOLDER_LIMIT,
  options: HolderFetchOptions = {}
): Promise<{
  wallets: string[];
  totalHolders: number;
  balances: Map<string, string>;
  balancesAreDisplayUnits?: boolean;
  resumeConsumed?: boolean;
  continuation?: HolderWalkContinuation;
}> {
  // Chain coverage is checked before the API key: on a chain Moralis does not index
  // at all, "no support for this chain" is the accurate error, and configuring a key
  // would not help. Checking the key first would mask that with a config error.
  const chainId = MORALIS_CHAIN_IDS[chain];
  const explorer = BLOCKSCOUT_BASE_URLS[chain];
  const secondIndex = OPENSEA_CHAIN_SLUGS[chain];
  const deadlineMs =
    options.deadlineMs ?? Date.now() + DEFAULT_HOLDER_BUDGET_MS;
  /**
   * The one place a resume cursor is unwrapped, guarded by the source that
   * minted it. Every fetchHoldersOpenSea call site below passes this and
   * nothing else, so a bookmark from any other source (there are none today,
   * but the type does not promise that) degrades to a fresh walk instead of
   * being interpreted in the wrong ordering.
   */
  const resumeCursor =
    options.resume?.source === 'opensea' ? options.resume.cursor : undefined;
  // The same unwrap for the third index's bookmark: page numbers and opaque
  // cursors must never cross, so each fetcher sees only cursors it minted.
  const chainbaseCursor =
    options.resume?.source === 'chainbase' ? options.resume.cursor : undefined;
  const thirdIndex = CHAINBASE_CHAIN_IDS[chain];

  if (!chainId) {
    // Robinhood Chain: its own explorer stays primary (the v1 bulk endpoint
    // returns 5,000 holders in one request where the second index would page
    // 100 at a time), with the second index behind it as a rescue.
    if (explorer) {
      try {
        return await getERC20HoldersBlockscout(
          address,
          chain,
          limit,
          deadlineMs
        );
      } catch (error) {
        if (!secondIndex || !process.env.OPENSEA_API_KEY) throw error;
        try {
          return await fetchHoldersOpenSea(
            address,
            chain,
            limit,
            deadlineMs,
            resumeCursor
          );
        } catch (secondError) {
          // First failure stays primary, same reasoning as the metered path.
          if (error instanceof Error) error.cause = secondError;
          throw error;
        }
      }
    }
    // HyperEVM: the second index is the only ERC-20 index the chain has.
    // Before it, token import here was refused outright as CHAIN_NO_ERC20_SUPPORT.
    if (secondIndex) {
      return fetchHoldersOpenSea(
        address,
        chain,
        limit,
        deadlineMs,
        resumeCursor
      );
    }
    throw new Error('CHAIN_NO_ERC20_SUPPORT');
  }

  try {
    return await fetchHoldersMetered(address, chainId, limit);
  } catch (error) {
    /**
     * Fall back on **any** failure of the metered index, not a curated list of
     * error codes.
     *
     * By this line the address has already passed `ethers.isAddress` and the
     * chain is known to be indexed, so the failures that remain are all the
     * provider's side of the line: allowance spent, burst limit, missing key,
     * 5xx, timeout. Matching on specific codes would mean a provider that
     * invents a new failure string next month silently loses the fallback, and
     * the cost of being wrong is asymmetric — one wasted explorer request
     * against a paying customer's import failing outright.
     *
     * A successful-but-empty response is deliberately NOT a trigger. It never
     * reaches this catch: it returns normally and `getContractHolders` raises
     * NO_HOLDERS. "The index says nobody holds this" is an answer, and
     * second-guessing every empty result would double the load we put on free
     * public infrastructure for the common case of a genuinely dead token.
     */
    const reason = error instanceof Error ? error.message : String(error);

    /**
     * The second metered index comes before the public explorer, and unlike
     * the explorer it is NOT gated on `allowPublicFallback`. That flag exists
     * so background seeding cannot redirect a spent allowance onto free public
     * infrastructure; this index is our own key on our own plan, the same
     * standing as the first, so the seed cron may use it. This line is what
     * reopened ERC-20 seeding after 2026-08-31, when the first index paused
     * and the seed path (correctly) refused to borrow the explorers.
     */
    if (secondIndex && process.env.OPENSEA_API_KEY) {
      console.warn(
        `Metered holder index failed on ${chain} (${reason}); trying the second index.`
      );
      try {
        return await fetchHoldersOpenSea(
          address,
          chain,
          limit,
          deadlineMs,
          resumeCursor
        );
      } catch (secondError) {
        console.error(
          `Second holder index also failed on ${chain}:`,
          secondError instanceof Error ? secondError.message : secondError
        );
        // Chained under the first error, so a failed rescue stays observable
        // for the same reason the explorer's failure does below.
        if (error instanceof Error) error.cause = secondError;
      }
    }

    /**
     * The third metered index, behind the second and before the public
     * explorer, and like the second it is NOT gated on `allowPublicFallback`:
     * our own key on our own plan. On bsc it is the only line in this catch
     * that can fire (no second-index slug, no explorer instance), which is
     * what revived BNB token import on 2026-09-20 after three weeks dead.
     */
    if (thirdIndex && process.env.CHAINBASE_API_KEY) {
      console.warn(
        `Falling through to the third holder index on ${chain} (${reason}).`
      );
      try {
        return await fetchHoldersChainbase(
          address,
          chain,
          limit,
          deadlineMs,
          chainbaseCursor
        );
      } catch (thirdError) {
        console.error(
          `Third holder index also failed on ${chain}:`,
          thirdError instanceof Error ? thirdError.message : thirdError
        );
        // Appended to the END of the chain, walking it, because the chain
        // can now be three links deep and a fixed two-level append would
        // overwrite the second index's failure. It must read
        // first -> second -> third.
        if (error instanceof Error) appendCause(error, thirdError);
      }
    }

    if (!explorer || options.allowPublicFallback === false) throw error;

    console.warn(
      `Falling back to the public explorer on ${chain} (${reason}).`
    );

    try {
      return await getERC20HoldersBlockscout(address, chain, limit, deadlineMs);
    } catch (fallbackError) {
      /**
       * Report the FIRST failure, not this one.
       *
       * The original names what actually went wrong and maps to copy that tells
       * the customer something true and actionable — DAILY_ALLOWANCE_SPENT
       * becomes "back tomorrow, and an upload works now". The fallback's own
       * error is a second-order detail about a rescue attempt they never asked
       * for, and surfacing it would replace a useful message with a confusing
       * one.
       *
       * The fallback's error is attached as `cause` rather than dropped.
       * Rethrowing the original is right for the customer and it erases the
       * only evidence that a fallback ran at all: "did the safety net fail, or
       * was it never wired up" become the same observation from outside. That
       * cost `check-holder-fallback.ts` an accurate diagnosis the first time it
       * caught a real throttle, and it would cost the same in an incident.
       */
      console.error(
        `Public explorer fallback also failed on ${chain}:`,
        fallbackError instanceof Error ? fallbackError.message : fallbackError
      );
      // Appended to the END of the chain rather than assigned: `cause` may
      // already hold the second and third indexes' failures, and a fixed-depth
      // append overwrote the deepest one once there were three. The chain
      // reads first → second → third → explorer.
      if (error instanceof Error) appendCause(error, fallbackError);
      throw error;
    }
  }
}

/**
 * Get ERC-20 token holders using Moralis API
 */
async function fetchHoldersMetered(
  address: string,
  chainId: string,
  limit: number
): Promise<{
  wallets: string[];
  totalHolders: number;
  balances: Map<string, string>;
}> {
  const moralisKey = process.env.MORALIS_API_KEY;
  if (!moralisKey) {
    throw new Error('MORALIS_NOT_CONFIGURED');
  }

  const wallets: string[] = [];
  // Raw balances the index sends beside each address; see the Bag column.
  const balances = new Map<string, string>();
  let cursor: string | null = null;
  let totalHolders = 0;
  // Counted here rather than at the call site, because only this loop knows how
  // many pages a contract actually needed. Reported once at the end, and in the
  // failure paths too: a request that errors has already been billed.
  let requestsMade = 0;

  /**
   * `try`/`finally` around the whole loop, so the count survives every exit.
   *
   * Recording at each `throw` looked equivalent and was not: a timeout, a
   * network failure or a malformed body escapes from between those branches,
   * and it takes with it not just the failed request but every page that
   * already succeeded in the same loop. Those were billed. A guard fed by a
   * counter that silently drops spend is a guard that lets the cron run on a
   * day the allowance is already gone.
   */
  try {
    // Paginate through results (Moralis returns max 100 per page)
    do {
      requestsMade++;
      const url = new URL(
        `https://deep-index.moralis.io/api/v2.2/erc20/${address}/owners`
      );
      url.searchParams.set('chain', chainId);
      url.searchParams.set('limit', '100');
      if (cursor) url.searchParams.set('cursor', cursor);

      const response = await withTimeout(
        fetch(url.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-API-Key': moralisKey,
          },
        }),
        30000,
        'Moralis getTokenHolders timed out'
      );

      if (!response.ok) {
        const errorText = await response.text();

        /**
         * A spent daily allowance is not "try again in a moment".
         *
         * The index bills by compute unit against a daily ceiling, and once that
         * is gone it is gone until the ceiling resets. Reporting that as a rate
         * limit told the customer to retry, which they did, which failed, which
         * they did again. Telling them it comes back tomorrow is the difference
         * between a wait and a fault.
         *
         * Matched on the body rather than the status because the status is not
         * reliable for this: exhaustion has been seen as 401 and as 429, and a
         * plain 429 for burst rate is a genuinely different answer. The body is
         * what names the reason.
         */
        const exhausted = /compute unit|daily limit|quota|out of credit/i.test(
          errorText
        );
        if (exhausted) {
          console.error(
            'Holder index allowance spent for the day:',
            errorText.slice(0, 200)
          );
          throw new Error('DAILY_ALLOWANCE_SPENT');
        }

        if (response.status === 429) {
          throw new Error('RATE_LIMIT');
        }
        console.error('Moralis API error response:', {
          status: response.status,
          body: errorText,
          url: url.toString().replace(moralisKey, '***'),
        });
        throw new Error(`Moralis API error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();

      // Get total from first response
      if (totalHolders === 0 && data.total) {
        totalHolders = data.total;
      }

      // Extract wallet addresses, and the balance the index already sends with
      // each one. `balance` is the raw integer; `balance_formatted` is a decimal
      // string when Moralis knows the token's decimals. Prefer the raw value so
      // one conversion path serves every source.
      const rows = (data.result || []) as Array<{
        owner_address: string;
        balance?: string;
      }>;
      for (const h of rows) {
        const w = h.owner_address.toLowerCase();
        wallets.push(w);
        if (h.balance !== undefined) balances.set(w, h.balance);
      }

      cursor = data.cursor || null;

      // Stop if we've reached our limit
      if (wallets.length >= limit) {
        break;
      }

      // Small delay between pages to avoid rate limits
      if (cursor) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } while (cursor && wallets.length < limit);
  } finally {
    /**
     * Awaited. It used to be `void`, on the reasoning that accounting serves
     * the cron and a customer should not wait on a bookkeeping write. That
     * reasoning is sound on a long-lived server and wrong here: this runs in a
     * serverless function, which can be frozen the moment its response is sent,
     * and a promise nobody is waiting on is exactly what gets dropped.
     *
     * The evidence is that `ingest_state` held no `holder_index_usage` row at
     * all, through every import the product has ever run. The counter read zero
     * forever, so the cron's ceiling never engaged, the admin Usage pane
     * reported no spend, and the first sign of a problem was the provider
     * hard-blocking every request for the rest of the day.
     *
     * The cost of awaiting is one indexed upsert against Neon, tens of
     * milliseconds, at the end of an import that just spent several seconds
     * making up to a hundred paged requests. Well under one percent, to know
     * what we spent.
     */
    await recordHolderIndexSpend(requestsMade);
  }

  // Dedupe and limit
  const uniqueWallets = [...new Set(wallets)].slice(0, limit);

  return {
    wallets: uniqueWallets,
    // 0 means "the source never reported a total". See the note above.
    totalHolders,
    balances: new Map(uniqueWallets.map((w) => [w, balances.get(w) ?? ''])),
  };
}

/**
 * ERC-20 holders from the second metered index.
 *
 * Pages of 100 sorted by balance descending, an opaque `cursor`, and a real
 * `total_count` on every page. Two things differ from the first index and are
 * worth knowing before touching this:
 *
 * - **`quantity` arrives in display units, not raw token units.** The value is
 *   already divided by the token's decimals upstream, so the result carries
 *   `balancesAreDisplayUnits` and `toBagSizes` must not divide again. This is
 *   also why the Bag survives here even when our own `decimals()` call failed:
 *   there is nothing left to convert.
 * - **The pagination parameter is `cursor`, not `next`.** The response names
 *   its cursor field `next`, and passing it back under that name is silently
 *   ignored: the request succeeds and returns the first page again, verified
 *   live on 2026-09-19. A wrong param here is an infinite first page, not an
 *   error.
 */
/**
 * Get ERC-20 token holders from the third metered index.
 *
 * The same contract as the second index's fetcher, with the differences the
 * provider forces: pagination is a page NUMBER rather than an opaque cursor
 * (the continuation stores it stringified, tagged 'chainbase' so only this
 * function ever interprets it), pages are 100 rows, ordering is balance
 * descending from /token/top-holders, and the `amount` field is display
 * units, declared as such so `toBagSizes` never double-divides.
 */
async function fetchHoldersChainbase(
  address: string,
  chain: SupportedChain,
  limit: number,
  deadlineMs: number,
  /** Resume the walk from a bookmark this function returned earlier. */
  startCursor?: string
): Promise<{
  wallets: string[];
  totalHolders: number;
  balances: Map<string, string>;
  balancesAreDisplayUnits: true;
  resumeConsumed: boolean;
  continuation?: HolderWalkContinuation;
}> {
  const chainId = CHAINBASE_CHAIN_IDS[chain];
  if (!chainId) throw new Error('CHAIN_NO_ERC20_SUPPORT');
  const apiKey = process.env.CHAINBASE_API_KEY;
  if (!apiKey) throw new Error('CHAINBASE_NOT_CONFIGURED');

  const startPage = startCursor ? Number.parseInt(startCursor, 10) : 1;
  // A cursor this function did not mint, or one that rotted in storage,
  // degrades to a fresh walk rather than an NaN page the provider would
  // answer with page one anyway, silently re-importing the top slice while
  // resumeConsumed claimed otherwise.
  const firstPage =
    Number.isInteger(startPage) && startPage >= 1 ? startPage : 1;

  const seen = new Map<string, string>();
  let totalHolders = 0;
  let nextPage: number | null = null;
  const MAX_PAGES = Math.ceil(limit / 100) + 1;
  let pagesFetched = 0;

  for (
    let page = firstPage;
    page < firstPage + MAX_PAGES && seen.size < limit;
  ) {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) break;

    const url = new URL('https://api.chainbase.online/v1/token/top-holders');
    url.searchParams.set('chain_id', chainId);
    url.searchParams.set('contract_address', address);
    url.searchParams.set('page', String(page));
    url.searchParams.set('limit', '100');

    let data: {
      code?: number;
      message?: string;
      data?: Array<{ wallet_address?: string; amount?: string }>;
      next_page?: number | null;
      count?: number;
    };
    try {
      const res = await withTimeout(
        fetch(url.toString(), {
          headers: { Accept: 'application/json', 'x-api-key': apiKey },
        }),
        Math.min(15_000, Math.max(2_000, remaining)),
        'Third holder index timed out'
      );
      if (res.status === 429) throw new Error('RATE_LIMIT');
      if (!res.ok) {
        const body = await res.text();
        throw new Error(
          `Third holder index error: ${res.status} - ${body.slice(0, 200)}`
        );
      }
      data = await res.json();
      // The provider wraps failures in a 200 with a nonzero code, so the
      // envelope is checked as if it were the status line.
      if (data.code !== 0) {
        throw new Error(
          `Third holder index error: code ${data.code} - ${(data.message ?? '').slice(0, 200)}`
        );
      }
      pagesFetched++;
    } catch (error) {
      // A page that fails after holders are collected should not lose them;
      // only a first-page failure is fatal, where there is nothing to return.
      if (seen.size > 0) break;
      throw error;
    }

    if (typeof data.count === 'number' && totalHolders === 0) {
      totalHolders = data.count;
    }

    nextPage = typeof data.next_page === 'number' ? data.next_page : null;

    const rows = data.data ?? [];
    if (rows.length === 0) {
      nextPage = null;
      break;
    }
    for (const row of rows) {
      const addr = row.wallet_address?.toLowerCase();
      if (!addr?.startsWith('0x')) continue;
      seen.set(addr, row.amount ?? '');
      if (seen.size >= limit) break;
    }

    if (nextPage === null) break;
    page = nextPage;
  }

  // Zero pages is a non-attempt, never an answer: same reasoning as the
  // second index's fetcher, which documents it at length.
  if (pagesFetched === 0) {
    throw new Error('Third holder index had no time before the deadline');
  }

  const wallets = Array.from(seen.keys()).slice(0, limit);
  return {
    wallets,
    totalHolders,
    balances: new Map(wallets.map((w) => [w, seen.get(w) ?? ''])),
    balancesAreDisplayUnits: true,
    resumeConsumed: startCursor !== undefined && firstPage > 1,
    // Minted whenever the walk stopped short of the end, whatever stopped it
    // (the limit, MAX_PAGES, the deadline): callers clear persisted walk
    // state when the continuation is absent, so minting only on a full page
    // would make a deadline-stopped slice erase its own bookmark.
    ...(nextPage !== null
      ? {
          continuation: {
            source: 'chainbase' as const,
            cursor: String(nextPage),
          },
        }
      : {}),
  };
}

async function fetchHoldersOpenSea(
  address: string,
  chain: SupportedChain,
  limit: number,
  deadlineMs: number,
  /** Resume the walk from a bookmark this function returned earlier. */
  startCursor?: string
): Promise<{
  wallets: string[];
  totalHolders: number;
  balances: Map<string, string>;
  balancesAreDisplayUnits: true;
  resumeConsumed: boolean;
  continuation?: HolderWalkContinuation;
}> {
  const slug = OPENSEA_CHAIN_SLUGS[chain];
  if (!slug) throw new Error('CHAIN_NO_ERC20_SUPPORT');
  const apiKey = process.env.OPENSEA_API_KEY;
  if (!apiKey) throw new Error('OPENSEA_NOT_CONFIGURED');

  const seen = new Map<string, string>();
  let totalHolders = 0;
  let cursor: string | null = startCursor ?? null;
  /**
   * The bookmark to hand back, maintained page by page.
   *
   * Set to each page's `next` after that page parses, so whatever ends the
   * loop — the limit, MAX_PAGES, the deadline, or a failed later page — it
   * names the first row not yet imported. It goes null on the page that has
   * no `next` and on an empty page (a continuation pointing at nothing would
   * persist a walk that can never finish), which is what distinguishes
   * "stopped at the cap" from "walked off the end of the list"; only the
   * latter may clear a persisted walk.
   */
  let nextCursor: string | null = null;
  // Same shape as estimateRequests: the page count, plus one for the request
  // that discovers the end.
  const MAX_PAGES = Math.ceil(limit / 100) + 1;
  let pagesFetched = 0;

  for (let page = 0; page < MAX_PAGES && seen.size < limit; page++) {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) break;

    const url = new URL(
      `https://api.opensea.io/api/v2/chain/${slug}/token/${address}/holders`
    );
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);

    let data: {
      holders?: Array<{ owner_address?: string; quantity?: string }>;
      total_count?: number;
      next?: string | null;
    };
    try {
      const res = await withTimeout(
        fetch(url.toString(), {
          headers: { Accept: 'application/json', 'x-api-key': apiKey },
        }),
        Math.min(15_000, Math.max(2_000, remaining)),
        'Second holder index timed out'
      );
      if (res.status === 429) throw new Error('RATE_LIMIT');
      if (!res.ok) {
        const body = await res.text();
        throw new Error(
          `Second holder index error: ${res.status} - ${body.slice(0, 200)}`
        );
      }
      data = await res.json();
      pagesFetched++;
    } catch (error) {
      // A page that fails after holders are collected should not lose them; the
      // list is correctly marked truncated by the total already captured. Only
      // a first-page failure is fatal, where there is nothing to return.
      if (seen.size > 0) break;
      throw error;
    }

    if (typeof data.total_count === 'number' && totalHolders === 0) {
      totalHolders = data.total_count;
    }

    nextCursor = data.next ?? null;

    const rows = data.holders ?? [];
    if (rows.length === 0) {
      nextCursor = null;
      break;
    }
    for (const row of rows) {
      const addr = row.owner_address?.toLowerCase();
      if (!addr?.startsWith('0x')) continue;
      seen.set(addr, row.quantity ?? '');
      if (seen.size >= limit) break;
    }

    if (!nextCursor) break;
    cursor = nextCursor;
  }

  /**
   * Zero pages is a non-attempt, never an answer.
   *
   * A caller arriving with the shared deadline already spent breaks out of the
   * loop before the first request, and returning the empty set as a success
   * would read downstream as "the index says nobody holds this":
   * `getERC20Holders` skips the public explorer behind it and
   * `getContractHolders` raises NO_HOLDERS, telling a customer their contract
   * has no holders because a rescue ran out of time before it started. An
   * empty PAGE stays an answer: the index was asked and said so.
   */
  if (pagesFetched === 0) {
    throw new Error('Second holder index had no time before the deadline');
  }

  const wallets = Array.from(seen.keys()).slice(0, limit);
  return {
    wallets,
    totalHolders,
    balances: new Map(wallets.map((w) => [w, seen.get(w) ?? ''])),
    balancesAreDisplayUnits: true,
    /**
     * True only when this fetch actually started from the caller's bookmark.
     * "The caller asked to resume" is not the same fact: a different index can
     * serve the call without ever seeing the cursor, and an empty answer from
     * IT means "nobody holds this", not "the walk reached the end". Only the
     * consumer of the cursor may declare the walk complete.
     */
    resumeConsumed: startCursor !== undefined,
    ...(nextCursor
      ? { continuation: { source: 'opensea' as const, cursor: nextCursor } }
      : {}),
  };
}

/**
 * Main entry point: Get all holders for a contract
 */
/**
 * Raw holder balances to the number a person reads in the Bag column.
 *
 * ERC-20 balances arrive as integers in the token's smallest unit, so they mean
 * nothing without `decimals`. If `decimals()` did not answer we return nothing
 * rather than assuming the usual 18: a wrong exponent misstates every row by
 * orders of magnitude, and an absent column is honest where a confidently wrong
 * number is not.
 *
 * NFT balances are already counts of items and are used as-is.
 *
 * Returns undefined when there is nothing trustworthy to show, which hides the
 * column rather than filling it with zeros. A wallet we could not measure is
 * not a wallet holding none.
 */
function toBagSizes(
  raw: Map<string, string> | undefined,
  contractType: ContractType,
  decimals: number,
  /**
   * True when the source already divided by the token's decimals. The second
   * holder index sends "64481699964.672", not the raw integer, so putting it
   * through the BigInt path would either throw on the decimal point or, worse,
   * divide a number that was already divided. Display units also need no
   * `decimals`, so the suppression rule above them does not apply.
   */
  displayUnits = false
): Record<string, number> | undefined {
  if (!raw || raw.size === 0) return undefined;

  const isNft = contractType === 'ERC-721' || contractType === 'ERC-1155';
  const needsDecimals = !isNft && !displayUnits;
  if (needsDecimals && (decimals < 0 || !Number.isFinite(decimals)))
    return undefined;

  const out: Record<string, number> = {};
  for (const [wallet, value] of raw) {
    if (!value) continue;
    let n: number;
    if (isNft || displayUnits) {
      n = Number(value);
    } else {
      /**
       * BigInt then divide, because these integers routinely exceed what a
       * double holds exactly: a whale balance parsed straight through
       * `Number()` loses precision well before the decimal point. formatUnits
       * returns a decimal string, and the float that comes out of it is only
       * asked to carry a human-sized number.
       */
      try {
        n = Number(ethers.formatUnits(BigInt(value), decimals));
      } catch {
        continue; // Unparseable value: omit the row rather than guess it.
      }
    }
    if (Number.isFinite(n) && n > 0) out[wallet] = n;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Whether a holder list is short of the whole. Three ways, and each must count.
 *
 * When the source says it stopped before the end, that settles it: such a list
 * has no total and can be well under the limit, so neither test below would
 * notice.
 *
 * When the source told us the real total, compare against it. A source that
 * pages slowly can stop on its own time budget below the cap, and comparing
 * the total against the cap alone would call that list complete.
 *
 * When the source reported no total (`totalHolders === 0`), the only evidence
 * is the count itself: a result that exactly fills the limit was almost
 * certainly cut off at the limit. Reporting `false` here is what let a
 * 5,000-holder USDG import tell the buyer it held every holder, because the
 * unknown total was silently replaced by the returned count and the comparison
 * became 5000 < 5000.
 */
export function isTruncatedList(
  result: { wallets: string[]; totalHolders: number; incomplete?: boolean },
  limit: number
): boolean {
  if (result.incomplete) return true;
  return result.totalHolders > 0
    ? result.wallets.length < result.totalHolders
    : result.wallets.length >= limit;
}

export async function getContractHolders(
  address: string,
  chain: SupportedChain,
  /**
   * Cap the returned holders at the caller's per-lookup limit.
   *
   * Without this the import returns up to HOLDER_LIMIT regardless of tier, so a
   * Pro account (5,000 per lookup) could import 8,000 holders and then be blocked
   * by the upgrade wall on the very list the feature just produced.
   */
  limit: number = HOLDER_LIMIT,
  options: HolderFetchOptions = {}
): Promise<HolderResult> {
  /**
   * Started here, before the two RPC round trips below, rather than inside the
   * holder fetch.
   *
   * Contract-type detection and token metadata are three calls to a public RPC
   * and can take several seconds on a slow endpoint. A budget that begins after
   * them measures from the wrong zero: on paper the fetch has its full
   * allowance, in practice the route's 60s has already been eaten into and the
   * function overruns rather than returning the partial list it had.
   */
  const deadlineMs =
    options.deadlineMs ?? Date.now() + DEFAULT_HOLDER_BUDGET_MS;

  // Validate address format
  if (!ethers.isAddress(address)) {
    throw new Error('INVALID_ADDRESS');
  }

  // Normalize address
  const normalizedAddress = ethers.getAddress(address);

  // Never exceed the hard ceiling, even if a caller asks for more
  const effectiveLimit = Math.min(limit, HOLDER_LIMIT);

  /**
   * The RPC phase gets a bounded slice, and the holder fetch keeps the rest.
   *
   * Both calls below share one phase deadline computed here, so failover inside
   * either cannot spend the time the holder fetch — and in particular the
   * public explorer fallback — is going to need.
   */
  const rpcDeadlineMs = Math.min(deadlineMs, Date.now() + RPC_PHASE_BUDGET_MS);

  // Detect contract type
  const contractType = await detectContractType(
    normalizedAddress,
    chain,
    rpcDeadlineMs
  );

  // Get token info
  const {
    name: tokenName,
    symbol: tokenSymbol,
    decimals,
  } = await getTokenInfo(normalizedAddress, chain, rpcDeadlineMs);

  // Fetch holders based on contract type
  let holdersResult: {
    wallets: string[];
    totalHolders: number;
    /** The source stopped before the end of its own list. */
    incomplete?: boolean;
    balances?: Map<string, string>;
    balancesAreDisplayUnits?: boolean;
    resumeConsumed?: boolean;
    continuation?: HolderWalkContinuation;
  };

  if (contractType === 'ERC-721' || contractType === 'ERC-1155') {
    /**
     * A chain with no NFT index reads its owners off the contract instead.
     *
     * ERC-1155 cannot go down that path and is refused rather than attempted:
     * it has no `ownerOf`, no single enumerable id space and no one
     * `totalSupply` to prove a scan against, so the completeness guarantee that
     * whole module is built on does not exist for it. A best-effort
     * TransferSingle replay would be precisely the silent partial answer this
     * file already refuses elsewhere.
     */
    if (hasOnchainHolderSource(chain)) {
      if (contractType === 'ERC-1155') {
        throw new Error('ERC1155_NO_ONCHAIN_ENUM');
      }
      holdersResult = await getOnchainNftHolders(
        normalizedAddress,
        chain,
        effectiveLimit,
        deadlineMs
      );
    } else {
      try {
        holdersResult = await getERC721Holders(
          normalizedAddress,
          chain,
          effectiveLimit,
          deadlineMs
        );
      } catch (error) {
        /**
         * The second NFT index, on the same standing as the second and
         * third ERC-20 indexes: our own key on our own plan, so it is never
         * gated on `allowPublicFallback` and the seed cron may use it. Any
         * first-index failure falls through, for the reason the metered
         * ERC-20 catch documents: matching on specific codes silently loses
         * the fallback the day the provider invents a new failure string.
         */
        const reason = error instanceof Error ? error.message : String(error);
        if (!INSIGHT_CHAIN_IDS[chain] || !process.env.THIRDWEB_CLIENT_ID) {
          throw error;
        }
        console.warn(
          `NFT holder index failed on ${chain} (${reason}); trying the second NFT index.`
        );
        try {
          holdersResult = await fetchNftOwnersInsight(
            normalizedAddress,
            chain,
            effectiveLimit,
            deadlineMs
          );
        } catch (secondError) {
          console.error(
            `Second NFT index also failed on ${chain}:`,
            secondError instanceof Error ? secondError.message : secondError
          );
          if (error instanceof Error) appendCause(error, secondError);
          throw error;
        }
      }
    }
  } else {
    holdersResult = await getERC20Holders(
      normalizedAddress,
      chain,
      effectiveLimit,
      {
        ...options,
        deadlineMs,
      }
    );
  }

  /**
   * Empty means two different things, told apart by how the fetch started.
   *
   * From the top of the list, zero holders is NO_HOLDERS: the index was asked
   * about the whole contract and said nobody holds it. From a resume cursor,
   * zero holders means the walk stepped off the end of the list — the
   * previous slice happened to finish exactly on a page boundary, or holders
   * dropped below the bookmark since. That is a successful completion, and
   * throwing here instead would strand the bookmark: the caller that would
   * clear it never runs, the row keeps retrying as a failure, and the
   * contract occupies a seed slot forever importing nobody. Callers see the
   * completion as an ordinary result with no wallets and no continuation.
   *
   * The gate is `resumeConsumed`, never `options.resume`: asking to resume
   * does not mean the cursor was used. A revived first index can serve the
   * call without seeing the bookmark, and its empty answer is a real
   * NO_HOLDERS, not a walk reaching its end — suppressing the throw on the
   * request alone would clear the bookmark and abandon the unwalked tail
   * (caught in review).
   */
  if (holdersResult.wallets.length === 0 && !holdersResult.resumeConsumed) {
    throw new Error('NO_HOLDERS');
  }

  return {
    wallets: holdersResult.wallets,
    balances: toBagSizes(
      holdersResult.balances,
      contractType,
      decimals,
      holdersResult.balancesAreDisplayUnits === true
    ),
    tokenName,
    tokenSymbol,
    contractType,
    // 0 means the source never reported a total. It is NOT replaced with the
    // number of wallets returned: that is what made a capped 5,000-holder USDG
    // import tell the buyer "5,000 of 5,000 total holders", which reads as a
    // complete list. Every caller must handle 0 as "unknown".
    totalHolders: holdersResult.totalHolders,
    appliedLimit: effectiveLimit,
    resumeConsumed: holdersResult.resumeConsumed === true,
    continuation: holdersResult.continuation,
    truncated: isTruncatedList(holdersResult, effectiveLimit),
    chain,
  };
}
