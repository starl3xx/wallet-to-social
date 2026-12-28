import { inArray } from 'drizzle-orm';
import { getDb } from '@/db';
import { socialGraph } from '@/db/schema';
import {
  loadSuppressionList,
  isKindSuppressed,
  type SuppressionSets,
} from '@/lib/suppression';

/** Both preview paths use one snapshot, one suppression rule and the batch billing predicate.
 * A failed suppression read must abort the whole estimate.
 */
export async function countIndexedMatches(uniqueWallets: string[]) {
  const db = getDb();
  if (!db) throw new Error('Index unavailable');
  /**
   * Presence only. Handles are read to classify, counted, and never returned:
   * the whole response is integers, which is what keeps a free endpoint in
   * the counts disclosure class.
   */
  const rows = await db
    .select({
      wallet: socialGraph.wallet,
      twitterHandle: socialGraph.twitterHandle,
      farcaster: socialGraph.farcaster,
      ensName: socialGraph.ensName,
      lens: socialGraph.lens,
      github: socialGraph.github,
      lastCheckedAt: socialGraph.lastCheckedAt,
    })
    .from(socialGraph)
    .where(inArray(socialGraph.wallet, uniqueWallets));

  /**
   * The counts are a membership disclosure too: two estimates differing by
   * one wallet subtract into a free single-wallet membership oracle, which
   * is exactly what a suppressed wallet must not answer. So a suppressed
   * wallet is skipped entirely (it counts as never checked, the
   * never-indexed shape), and a suppressed handle does not let its row
   * claim an identity. Fail closed like every serve-time filter.
   */
  const suppression = await loadSuppressionList();
  return countVisibleLinks(rows, uniqueWallets.length, suppression);
}

type PreviewRow = Pick<
  typeof socialGraph.$inferSelect,
  | 'wallet'
  | 'twitterHandle'
  | 'farcaster'
  | 'ensName'
  | 'lens'
  | 'github'
  | 'lastCheckedAt'
>;
export function countVisibleLinks(
  rows: readonly PreviewRow[],
  requested: number,
  suppression: SuppressionSets
) {
  let inIndex = 0;
  let billableNow = 0;
  let previouslyCheckedEmpty = 0;
  for (const record of rows) {
    const row = { ...record };
    if (isKindSuppressed(suppression, 'wallet', row.wallet)) continue;
    if (isKindSuppressed(suppression, 'twitter', row.twitterHandle)) {
      row.twitterHandle = null;
    }
    if (isKindSuppressed(suppression, 'farcaster', row.farcaster)) {
      row.farcaster = null;
    }
    if (isKindSuppressed(suppression, 'ens', row.ensName)) row.ensName = null;
    if (isKindSuppressed(suppression, 'lens', row.lens)) row.lens = null;
    if (isKindSuppressed(suppression, 'github', row.github)) row.github = null;
    const hasIdentity = !!(
      row.twitterHandle ||
      row.farcaster ||
      row.ensName ||
      row.lens ||
      row.github
    );
    if (hasIdentity) {
      inIndex++;
      // The billable predicate, identical to /v1/batch: X or Farcaster.
      if (row.twitterHandle || row.farcaster) billableNow++;
    } else if (row.lastCheckedAt) {
      previouslyCheckedEmpty++;
    }
    // A row with no identity and no checked stamp falls through to
    // never_checked below: absent is not false, so it does not get to claim
    // "checked and empty".
  }

  const neverChecked = requested - inIndex - previouslyCheckedEmpty;

  return { inIndex, billableNow, previouslyCheckedEmpty, neverChecked };
}
