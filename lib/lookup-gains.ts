import { sql } from 'drizzle-orm';
import { getDb, type SocialGraph } from '@/db';
import { asSourceList } from '@/lib/api-sources';
import { calculatePriorityScore } from '@/lib/csv-parser';
import { stampAlsoOnX, stampReachability } from '@/lib/handle-reachability';
import { getSocialGraphData, socialGraphToResult } from '@/lib/social-graph';
import type { SuppressionKind } from '@/lib/suppression';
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

/**
 * What describes an identity, and so arrives with it or not at all.
 *
 * These replace what the row holds, where an identity never does. A row with no
 * X account can still carry `twitter_verified: false` from the day it was saved
 * (6,369 rows on 2026-12-21), and that flag describes no account: kept, it
 * would call a newly found attested handle unattested.
 */
const COMPANIONS: Partial<
  Record<(typeof GAIN_FIELDS)[number], (keyof WalletSocialResult)[]>
> = {
  twitter_handle: [
    'twitter_url',
    'twitter_verified',
    'twitter_renamed_from',
    'twitter_reachability',
    'x_followers',
    'twitter_also',
  ],
  farcaster: ['farcaster_url', 'farcaster_verified', 'fc_followers', 'fc_fid'],
};

/** The removal list's name for each identity (lib/suppression.ts). */
const KIND: Record<(typeof GAIN_FIELDS)[number], SuppressionKind> = {
  twitter_handle: 'twitter',
  farcaster: 'farcaster',
  ens_name: 'ens',
  lens: 'lens',
  github: 'github',
};

const notRemoved = (column: string, kind: SuppressionKind) =>
  sql`lower(g.${sql.identifier(column)}) NOT IN (SELECT identifier FROM suppressed_identifiers WHERE kind = ${sql.raw(`'${kind}'`)})`;

/**
 * The one definition of a gain, as SQL. `g` is the index row, `r.item` the
 * saved one. The count on the list and the rows in the lookup both read it, so
 * a pill cannot promise something the lookup does not show.
 *
 * It reads the removal list itself. The count never sees a row, so the scrub
 * that protects the opened lookup cannot protect the pill, and "one new" about
 * somebody who asked to be removed is a claim about them.
 */
const gained = sql`${notRemoved('wallet', 'wallet')} AND (${sql.join(
  GAIN_FIELDS.map(
    (f) =>
      sql`(coalesce(g.${sql.identifier(f)}, '') <> '' AND coalesce(r.item ->> ${sql.raw(`'${f}'`)}, '') = '' AND ${notRemoved(f, KIND[f])})`
  ),
  sql` OR `
)})`;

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
 * Fold index records into saved rows. Never replaces an identity: a handle the customer already has is their record of that day, and a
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
 * Built up from the SAVED row, one surviving identity at a time, and never by
 * copying what changed on the folded one. The scrub removes a handle and leaves
 * `twitter_renamed_from` and `twitter_also` beside it, because on a stored row
 * they can belong to somebody else. On a gain they arrived with the removed
 * handle, so copying them would add facts about a person who asked to be
 * forgotten. With nothing left, the saved row is served untouched: a new source
 * or score would still say that something was there.
 *
 * Patches are keyed by position in the lookup.
 */
export function survivingGains(
  saved: WalletSocialResult[],
  folded: WalletSocialResult[],
  gained: ReadonlySet<string>
): {
  rows: WalletSocialResult[];
  patches: Record<number, Partial<WalletSocialResult>>;
  wallets: string[];
} {
  const patches: Record<number, Partial<WalletSocialResult>> = {};
  const wallets: string[] = [];
  const rows = saved.map((old, i) => {
    const row = folded[i];
    const wallet = old.wallet.toLowerCase();
    if (!gained.has(wallet)) return old;

    const patch: Partial<WalletSocialResult> = {};
    for (const field of GAIN_FIELDS) {
      if (old[field] || !row[field]) continue;
      for (const key of [field, ...(COMPANIONS[field] ?? [])]) {
        if (row[key] !== undefined) patch[key] = row[key];
      }
    }
    if (Object.keys(patch).length === 0) return old;

    patch.source = row.source;
    if (row.priority_score !== undefined) {
      patch.priority_score = row.priority_score;
    }
    patches[i] = patch;
    wallets.push(wallet);
    return { ...old, ...patch };
  });
  return { rows, patches, wallets };
}

/**
 * Write the gains into the stored rows, in one statement.
 *
 * The database merges the fields into the rows it holds at that moment. A
 * read here and a write of the whole array back would lose any addresses the
 * customer added from another tab in between.
 *
 * A patch lands only on the exact row it was worked out from. If another tab
 * changed that row first, the patch is stale and is dropped: the next visit
 * compares again.
 */
export async function saveLookupGains(
  lookupId: string,
  stored: WalletSocialResult[],
  patches: Record<number, Partial<WalletSocialResult>>
): Promise<void> {
  const db = getDb();
  const changes = Object.entries(patches).map(([i, add]) => ({
    ord: Number(i) + 1,
    was: stored[Number(i)],
    add,
  }));
  if (!db || changes.length === 0) return;

  try {
    await db.execute(sql`
      UPDATE lookup_history h
      SET (results, twitter_found, farcaster_found) = (
        SELECT coalesce(jsonb_agg(m.item ORDER BY m.ord), h.results),
               count(*) FILTER (WHERE coalesce(m.item ->> 'twitter_handle', '') <> ''),
               count(*) FILTER (WHERE coalesce(m.item ->> 'farcaster', '') <> '')
        FROM (
          SELECT r.ord, r.item || coalesce(p.add, '{}'::jsonb) AS item
          FROM jsonb_array_elements(h.results) WITH ORDINALITY AS r(item, ord)
          LEFT JOIN jsonb_to_recordset(${JSON.stringify(changes)}::jsonb)
            AS p(ord bigint, was jsonb, add jsonb)
            ON p.ord = r.ord AND p.was = r.item
        ) m
      )
      WHERE h.id = ${lookupId}::uuid AND h.matches_delivered IS NULL
    `);
  } catch (error) {
    console.error('Lookup gains save error:', error);
  }
}
