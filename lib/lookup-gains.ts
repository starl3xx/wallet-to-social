import { sql } from 'drizzle-orm';
import { getDb, type SocialGraph } from '@/db';
import { asSourceList } from '@/lib/api-sources';
import { calculatePriorityScore } from '@/lib/csv-parser';
import { stampAlsoOnX, stampReachability } from '@/lib/handle-reachability';
import { getSocialGraphData, socialGraphToResult } from '@/lib/social-graph';
import type { WalletSocialResult } from '@/lib/types';

/**
 * What a saved lookup has gained since its rows were last written.
 *
 * ## A gain is a difference between two records, never a date
 *
 * Until 2026-12-21 a row was marked `NEW` when its `social_graph` row had an
 * identity and a `last_updated_at` newer than the last visit. Several writers
 * set that date on every refresh, so the mark said "we looked again" and the
 * screen read it as "we found somebody". Measured on every saved lookup that
 * day: 6,660 rows marked, 940 of them with an X or Farcaster account where the
 * saved row had none. And nothing merged the account in, so even a true mark
 * sat on an empty row (STA-83).
 *
 * So a row gained an identity when the saved row has none in a field and the
 * index has one. That needs no clock, and it cannot mark a row with nothing to
 * show, because the thing it compares is the thing it shows.
 *
 * ## The gain is written back, which is what ends it
 *
 * Opening a lookup folds the gains into the stored rows. The next visit finds
 * no difference and marks nothing, which is what "since your last visit"
 * means. If the write fails the rows are still served, and marked again next
 * time.
 *
 * ## It costs no credit
 *
 * The public docs bill the addresses ADDED to a saved lookup, and sell this as
 * the part that "keeps paying out without you re-running anything". Nothing
 * here touches the ledger.
 *
 * ## Never into a lookup with locked rows
 *
 * The gate opens the first N matched rows, in stored order (lib/match-gate.ts).
 * A new match folded in above a paid one would push the paid one behind the
 * lock, so a gated lookup is left exactly as it is until it is unlocked.
 */

/** Every identity a row can gain. The name is the same in both records. */
export const GAIN_FIELDS = [
  'twitter_handle',
  'farcaster',
  'ens_name',
  'lens',
  'github',
] as const;

/** What travels with an identity when it arrives, and only then. */
const COMPANIONS: Partial<
  Record<(typeof GAIN_FIELDS)[number], (keyof WalletSocialResult)[]>
> = {
  twitter_handle: ['twitter_url', 'twitter_verified', 'twitter_renamed_from'],
  farcaster: ['farcaster_url', 'farcaster_verified', 'fc_followers', 'fc_fid'],
};

/**
 * The one definition of a gain, as SQL. `g` is the index row, `r.item` the
 * saved one. The count on the list and the rows in the lookup both read it, so
 * a pill cannot promise something the lookup does not show.
 */
const gained = sql.join(
  GAIN_FIELDS.map(
    (f) =>
      sql`(coalesce(g.${sql.identifier(f)}, '') <> '' AND coalesce(r.item ->> ${sql.raw(`'${f}'`)}, '') = '')`
  ),
  sql` OR `
);

/** How many rows of each saved lookup have gained an identity. */
export async function countLookupGains(
  lookupIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map(lookupIds.map((id) => [id, 0]));
  const db = getDb();
  if (!db || lookupIds.length === 0) return counts;

  try {
    const result = await db.execute(sql`
      SELECT h.id, count(DISTINCT g.wallet)::int AS gains
      FROM lookup_history h
      CROSS JOIN LATERAL jsonb_array_elements(h.results) AS r(item)
      JOIN social_graph g ON g.wallet = lower(r.item ->> 'wallet')
      WHERE h.id IN (${sql.join(
        lookupIds.map((id) => sql`${id}::uuid`),
        sql`, `
      )})
        AND h.matches_delivered IS NULL
        AND (${gained})
      GROUP BY h.id
    `);
    for (const row of result.rows as { id: string; gains: number }[]) {
      counts.set(row.id, row.gains);
    }
  } catch (error) {
    console.error('Lookup gains count error:', error);
  }
  return counts;
}

/**
 * Fold index records into saved rows. Fills empty fields and never replaces a
 * value: a handle the customer already has is their record of that day, and a
 * changed one is not a gain.
 */
export function foldGains(
  rows: WalletSocialResult[],
  records: ReadonlyMap<string, SocialGraph>
): { rows: WalletSocialResult[]; gained: WalletSocialResult[] } {
  /**
   * Follower counts and scores are paid fields a free lookup was saved
   * without. Filling them on the new rows alone would sort those rows above
   * every row that has none, so a lookup keeps the columns it was saved with.
   */
  const scored = rows.some((r) => r.priority_score !== undefined);
  const gainedRows: WalletSocialResult[] = [];

  const folded = rows.map((row) => {
    const record = records.get(row.wallet.toLowerCase());
    if (!record) return row;
    const stored = socialGraphToResult(record);
    const patch: Partial<WalletSocialResult> = {};
    for (const field of GAIN_FIELDS) {
      if (row[field] || !stored[field]) continue;
      patch[field] = stored[field];
      for (const extra of COMPANIONS[field] ?? []) {
        if (stored[extra] !== undefined) patch[extra] = stored[extra];
      }
    }
    if (Object.keys(patch).length === 0) return row;
    if (!scored) delete patch.fc_followers;

    const next: WalletSocialResult = {
      ...row,
      ...patch,
      source: [
        ...asSourceList(row.source).filter(
          (s) => s !== 'none' && s !== 'graph'
        ),
        'graph',
      ],
    };
    gainedRows.push(next);
    return next;
  });

  return { rows: folded, gained: gainedRows };
}

/**
 * The saved rows with everything the index has learned since, stamped the way
 * a finished job stamps its rows. Returns the rows untouched when there is
 * nothing new, and when the index cannot be read: a lookup that opens without
 * its updates is better than one that does not open.
 */
export async function withLookupGains(
  lookupId: string,
  rows: WalletSocialResult[]
): Promise<{ rows: WalletSocialResult[]; gained: Set<string> }> {
  const none = { rows, gained: new Set<string>() };
  const db = getDb();
  if (!db || rows.length === 0) return none;

  try {
    const result = await db.execute(sql`
      SELECT DISTINCT g.wallet
      FROM lookup_history h
      CROSS JOIN LATERAL jsonb_array_elements(h.results) AS r(item)
      JOIN social_graph g ON g.wallet = lower(r.item ->> 'wallet')
      WHERE h.id = ${lookupId}::uuid
        AND h.matches_delivered IS NULL
        AND (${gained})
    `);
    const wallets = (result.rows as { wallet: string }[]).map((r) => r.wallet);
    if (wallets.length === 0) return none;

    const folded = foldGains(rows, await getSocialGraphData(wallets));
    const scored = rows.some((r) => r.priority_score !== undefined);

    // Only the rows that gained a handle: a row that had one keeps the state
    // it was saved with.
    const before = new Map(rows.map((r) => [r.wallet.toLowerCase(), r]));
    const newHandles = folded.gained.filter(
      (r) =>
        r.twitter_handle && !before.get(r.wallet.toLowerCase())?.twitter_handle
    );
    await stampReachability(newHandles);
    await stampAlsoOnX(newHandles);

    for (const r of folded.gained) {
      if (!scored) {
        delete r.x_followers;
        continue;
      }
      r.priority_score = calculatePriorityScore(
        r.holdings,
        r.fc_followers,
        r.x_followers
      );
    }

    return {
      rows: folded.rows,
      gained: new Set(folded.gained.map((r) => r.wallet.toLowerCase())),
    };
  } catch (error) {
    console.error('Lookup gains read error:', error);
    return none;
  }
}

/**
 * The rows to serve and the fields to write, once both versions of the lookup
 * have been through the suppression scrub.
 *
 * A gain the scrub removed leaves the SAVED row in place, untouched. Serving
 * the folded one would still change its source and its score, and "this wallet
 * has something new" is itself a claim about somebody who asked to be
 * forgotten.
 */
export function survivingGains(
  saved: WalletSocialResult[],
  folded: WalletSocialResult[],
  gained: ReadonlySet<string>
): {
  rows: WalletSocialResult[];
  patches: Record<string, Partial<WalletSocialResult>>;
} {
  const patches: Record<string, Partial<WalletSocialResult>> = {};
  const rows = saved.map((old, i) => {
    const row = folded[i];
    const wallet = old.wallet.toLowerCase();
    if (!gained.has(wallet)) return old;
    if (!GAIN_FIELDS.some((f) => row[f] && !old[f])) return old;

    const patch: Partial<WalletSocialResult> = {};
    for (const key of Object.keys(row)) {
      if (row[key] !== undefined && row[key] !== old[key]) {
        patch[key] = row[key];
      }
    }
    patches[wallet] = patch;
    return row;
  });
  return { rows, patches };
}

/**
 * Write the gains into the stored rows, in one statement.
 *
 * The database merges the fields into the rows it holds at that moment. A
 * read here and a write of the whole array back would lose any addresses the
 * customer added from another tab in between.
 */
export async function saveLookupGains(
  lookupId: string,
  patches: Record<string, Partial<WalletSocialResult>>
): Promise<void> {
  const db = getDb();
  if (!db || Object.keys(patches).length === 0) return;

  const merged = sql`(r.item || coalesce((SELECT p.patches FROM p) -> lower(r.item ->> 'wallet'), '{}'::jsonb))`;
  const found = (field: 'twitter_handle' | 'farcaster') => sql`(
    SELECT count(*)::int FROM jsonb_array_elements(h.results) AS r(item)
    WHERE coalesce(${merged} ->> ${sql.raw(`'${field}'`)}, '') <> ''
  )`;

  try {
    await db.execute(sql`
      WITH p AS (SELECT ${JSON.stringify(patches)}::jsonb AS patches)
      UPDATE lookup_history h
      SET results = (
            SELECT jsonb_agg(${merged} ORDER BY r.ord)
            FROM jsonb_array_elements(h.results) WITH ORDINALITY AS r(item, ord)
          ),
          twitter_found = ${found('twitter_handle')},
          farcaster_found = ${found('farcaster')}
      WHERE h.id = ${lookupId}::uuid AND h.matches_delivered IS NULL
    `);
  } catch (error) {
    console.error('Lookup gains save error:', error);
  }
}
