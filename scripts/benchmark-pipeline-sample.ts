/**
 * Measure the FULL-pipeline match rate on a random sample of real holders.
 *
 * benchmark-match-rate.ts measures what our own graph resolves with zero
 * external calls. This measures what the product actually delivers to a user
 * today — graph plus live web3.bio, Neynar and ENS enrichment — so the two can
 * be compared directly and the site's headline match-rate claim can be checked
 * against something reproducible.
 *
 * **The index is part of the pipeline, and until 2026-12-21 this script left it
 * out** while this comment said it was in. The run answered for the live sources
 * alone, which find fewer X handles than the index holds: 5.0% against 9.0% on
 * one 600-wallet sample. Both halves are printed now, and the combined row is
 * the one a customer gets and the one we publish.
 *
 * Sampling rather than running all ~32k holders keeps the provider spend small.
 * A simple random sample of n from the pooled holder set gives a binomial
 * estimate; the 95% CI is printed so the claim can be stated honestly.
 *
 * Usage:
 *   npx tsx --env-file=.env.local scripts/benchmark-pipeline-sample.ts [n] [seed]
 */
import { batchFetchWeb3Bio } from '../lib/web3bio';
import { batchFetchNeynar } from '../lib/neynar';
import { batchLookupENS } from '../lib/ens';
import { inArray } from 'drizzle-orm';
import { getDb } from '../db';
import { socialGraph } from '../db/schema';
import { SAMPLE_COLLECTIONS } from './benchmark-collections';
import { getAllHolders } from './benchmark-holders';

const SAMPLE = Number(process.argv[2] ?? 2000);
const SEED = Number(process.argv[3] ?? 42);

/** Deterministic PRNG so a stated sample can be reproduced exactly. */
function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  console.log(`Pooling holders from ${SAMPLE_COLLECTIONS.length} collections…`);
  const pool = new Set<string>();
  for (const c of SAMPLE_COLLECTIONS) {
    try {
      const wallets = await getAllHolders(c);
      wallets.forEach((w) => pool.add(w));
      process.stdout.write(`  ${c.name}: ${wallets.length}\n`);
    } catch (e) {
      // Fatal: a missing collection changes the population being sampled.
      throw new Error(`${c.name}: ${(e as Error).message}`);
    }
  }

  const all = [...pool].sort(); // sort for determinism before seeded shuffle
  console.log(`\nPooled ${all.length.toLocaleString()} unique holders`);

  // Seeded Fisher-Yates, then take the first n
  const rnd = mulberry32(SEED);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  const sample = all.slice(0, Math.min(SAMPLE, all.length));
  console.log(`Sampling ${sample.length} (seed=${SEED})\n`);

  const neynarKey = process.env.NEYNAR_API_KEY;
  if (!neynarKey) throw new Error('NEYNAR_API_KEY required');

  console.log('Running live pipeline…');
  const failed = new Set<string>();
  const web3bio = await batchFetchWeb3Bio(sample, undefined, undefined, {
    failedWallets: failed,
  });
  console.log(`  web3.bio: ${web3bio.size} responded`);
  const neynar = await batchFetchNeynar(
    sample,
    neynarKey,
    undefined,
    undefined,
    { failedWallets: failed }
  );
  console.log(`  neynar:   ${neynar.size} responded`);
  // A failed lookup reads as "no identity" and would lower the published rate.
  if (failed.size > 0) {
    throw new Error(
      `${failed.size} live lookups failed; do not publish this run`
    );
  }

  let ensErrors = new Set<string>();
  const ens = await batchLookupENS(sample, undefined, undefined, undefined, {
    erroredWallets: ensErrors,
  });
  for (let round = 0; round < 3 && ensErrors.size > 0; round++) {
    const again = new Set<string>();
    const more = await batchLookupENS(
      [...ensErrors],
      undefined,
      10,
      undefined,
      { erroredWallets: again }
    );
    for (const [wallet, result] of more) ens.set(wallet, result);
    ensErrors = again;
  }
  console.log(
    `  ens:      ${ens.size} responded, ${ensErrors.size} unanswered`
  );
  if (ensErrors.size > 0) {
    throw new Error(
      `${ensErrors.size} ENS lookups got no answer after three retries; do not publish this run`
    );
  }

  const db = getDb();
  if (!db) throw new Error('DATABASE_URL required');
  const index = new Map<string, typeof socialGraph.$inferSelect>();
  for (let i = 0; i < sample.length; i += 1000) {
    const rows = await db
      .select()
      .from(socialGraph)
      .where(inArray(socialGraph.wallet, sample.slice(i, i + 1000)));
    for (const r of rows) index.set(r.wallet, r);
  }
  console.log(`  index:    ${index.size} rows\n`);

  const tally = () => ({ twitter: 0, farcaster: 0, either: 0, anyIdentity: 0 });
  const counts = { index: tally(), live: tally(), combined: tally() };
  const count = (
    t: ReturnType<typeof tally>,
    tw: boolean,
    fc: boolean,
    other: boolean
  ) => {
    if (tw) t.twitter++;
    if (fc) t.farcaster++;
    if (tw || fc) t.either++;
    if (tw || fc || other) t.anyIdentity++;
  };

  for (const w of sample) {
    const g = index.get(w);
    const b = web3bio.get(w);
    const n = neynar.get(w);
    const e = ens.get(w);

    const heldX = !!g?.twitterHandle;
    const heldFc = !!g?.farcaster;
    const heldOther = !!(g?.ensName || g?.lens || g?.github);
    const liveX = !!(b?.twitter_handle || n?.twitter_handle || e?.twitter);
    const liveFc = !!(b?.farcaster || n?.farcaster);
    const liveOther = !!(
      b?.ens_name ||
      e?.ensName ||
      b?.lens ||
      b?.github ||
      e?.github
    );

    count(counts.index, heldX, heldFc, heldOther);
    count(counts.live, liveX, liveFc, liveOther);
    count(
      counts.combined,
      heldX || liveX,
      heldFc || liveFc,
      heldOther || liveOther
    );
  }

  const n = sample.length;
  const ci = (k: number) => {
    const p = k / n;
    const se = Math.sqrt((p * (1 - p)) / n);
    return `${(p * 100).toFixed(1)}% ±${(1.96 * se * 100).toFixed(1)}`;
  };

  console.log(
    `FULL PIPELINE on n=${n} random holders (${SAMPLE_COLLECTIONS.length} collections, 2 chains)`
  );
  for (const [label, t] of [
    ['Index alone', counts.index],
    ['Live sources alone', counts.live],
    ['COMBINED, what a customer gets', counts.combined],
  ] as const) {
    console.log(`\n${label}`);
    console.log(`  Twitter/X:              ${t.twitter}  ${ci(t.twitter)}`);
    console.log(`  Farcaster:              ${t.farcaster}  ${ci(t.farcaster)}`);
    console.log(`  X or Farcaster:         ${t.either}  ${ci(t.either)}`);
    console.log(
      `  Any identity (incl ENS/Lens/GitHub): ${t.anyIdentity}  ${ci(t.anyIdentity)}`
    );
  }
  console.log(`\n95% confidence intervals, normal approximation.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
