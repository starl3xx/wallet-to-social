import { cache } from 'react';
import { stagedHolderPart, publishHolderStage } from './holder-stage';
import { sharedCache } from '@/lib/shared-cache';
import { getDb } from '@/db';
import { sql } from 'drizzle-orm';
import { CHAIN_LABELS, type SupportedChain } from '@/lib/chains';
import { RECOGNIZED_CONTRACTS } from '@/lib/recognized-contracts';

/**
 * Data for the per-collection holder reachability pages (/holders).
 *
 * seeded_contracts and wallet_holdings are not in db/schema.ts (the known
 * drift; their DDL is scripts/migrate-seed-tables.ts), so everything here is
 * raw SQL against the live names. Pages render these numbers at ISR time,
 * which by the figure checker's own rule exempts them from the registry: the
 * checker guards static literals, and nothing here is one.
 *
 * ## The labels are part of the contract
 *
 * `checked` counts holders with any social_graph row, and a row can be a
 * persisted negative, so it must render as "checked", never "has an
 * identity". Identity is `withTwitter` / `withFarcaster`. `reachableAny` (a
 * live X handle or a Farcaster account) is the one number a campaign can
 * act on, and the docs rule that keeps "has an identity" apart from
 * "reachable" applies to every surface these numbers touch. Wallet lists
 * themselves are never published: aggregates only.
 */
export interface HolderCollection {
  address: string;
  chain: SupportedChain;
  name: string;
  symbol: string | null;
  contractType: string;
  totalHolders: number | null;
  holdersImported: number;
  /**
   * When this collection's holder set was last confirmed onchain: the same
   * `max(last_seen_at)` that defines its current batch. The sitemap publishes
   * it as `lastmod`, the report states it in a sentence a reader can see, and
   * the report's Dataset node carries it as `dateModified`. Three surfaces,
   * one fact about the data, so none of them can drift into stamping the
   * time a page happened to render.
   *
   * Null only for a seeded contract with no holdings rows at all, which is
   * the same condition `getHolderStats` returns null for. The report 404s
   * there, so nothing has to invent a date to fill the gap.
   */
  lastSeenAt: string | null;
}

/** A collection above the listing floor, carrying the number that earned it. */
export interface ListedHolderCollection extends HolderCollection {
  reachableAny: number;
  /**
   * Narrowed: the listing joins `latest`, so a collection with no holdings
   * cannot appear here at all.
   */
  lastSeenAt: string;
}

/**
 * The listing floor: the hub, the sitemap and prerendering carry a report
 * only once it shows at least this many reachable people, at at least this
 * share of the measured holders. A freshly seeded collection starts near
 * zero because its resolution job has not run (the API budget can pause for
 * weeks), and a zero that means "not yet checked" must never be published
 * as a finding. The floor keys on the reachable count rather than checked
 * coverage because reachable only ever undercounts: everyone shown was
 * really found, so a collection that clears the floor is safe to list even
 * mid-measurement, and one that later clears it graduates on the next
 * revalidation with no manual step.
 */
export const LISTING_MIN_REACHABLE = 20;
export const LISTING_MIN_RATE = 0.05;

/**
 * The sitemap's own floor, which sits above the listing floor.
 *
 * A sitemap is a request to index, not a list of what exists, and the two
 * had been the same list. On 2026-09-21 Search Console held 148 indexed URLs
 * against 145 not indexed, and the refusals fell into two buckets that say
 * different things: 83 "Discovered, currently not indexed", where Google has
 * the URL and declines to spend a crawl on it, and 46 "Crawled, currently
 * not indexed", where it looked and judged the page not worth keeping. Both
 * are what a low-authority domain gets for submitting 186 near-identical
 * URLs at one flat priority.
 *
 * So the sitemap asks for the reports that have something on them. Below
 * this many reachable people a report is mostly empty rows, and asking for
 * it teaches the crawler that the pattern is thin, which is paid for by
 * every other report sharing the template.
 *
 * **The pages are not withdrawn and nothing is de-listed.** Every collection
 * clearing the listing floor stays on the hub, one hop from a crawlable
 * page, keeps its canonical and stays live at its own URL. This changes
 * which of them the sitemap argues for, and nothing else. That distinction
 * is the whole design: the report earning the most search impressions today
 * is Rare Friends Genesis at 185 reachable, well under the median of 243 and
 * found by people searching its bare contract address, so a floor set to
 * prune the long tail by name recognition or by median would have cut the
 * one page with measured demand.
 */
export const SITEMAP_MIN_REACHABLE = 100;

/**
 * Sitemap priority for a report, banded by the size of its finding.
 *
 * Priority is a weak hint and a widely ignored one, but it is the only
 * ordering the protocol offers, and it was unused: all 186 reports declared
 * 0.7, which tells a crawler rationing its budget nothing at all. The top
 * band keeps the 0.7 the reports have always carried, so this only ever
 * demotes, never promotes above the marketing pages.
 */
export function holderSitemapPriority(reachable: number): number {
  if (reachable >= 500) return 0.7;
  if (reachable >= 250) return 0.6;
  return 0.5;
}

/**
 * The minimum shared holders a counterparty needs before its overlap row is
 * published.
 *
 * This is a disclosure floor, not a quality floor, and it is not the same
 * quantity as LISTING_MIN_REACHABLE even though the number matches. Holder
 * lists are free from any block explorer, so a published intersection is a
 * set operation anyone can invert: "3 wallets hold both A and B" plus two
 * public holder lists names those three wallets. Aggregates protect people
 * only while the cell is large enough that differencing it returns a crowd.
 * Twenty is the same k-anonymity floor the listing rule already uses, applied
 * to the other place a small number reaches a page.
 */
export const OVERLAP_MIN_SHARED = 20;

/**
 * Below this checked coverage, a page is a measurement still running rather
 * than a measured rate, and says so.
 *
 * ## This used to also require the page to be below the listing floor
 *
 * It read `!meetsListingFloor(...) && checked < holderCount * 0.5`, on the
 * reasoning that a page clearing the floor had found enough people to be worth
 * publishing, so its numbers were the finding. Those are two different claims,
 * and the conjunction quietly asserted that clearing the floor implies being
 * measured. It does not, and the gap is not a corner case: `reachableAny` only
 * ever undercounts, which is exactly why the floor keys on it, so a collection
 * with a dense holder base clears the floor on its first few hundred checked
 * wallets and then renders as finished.
 *
 * Found on a real page. A collection seeded 2026-08-31 stood at 198 reachable
 * of 764 holders with 239 checked: it cleared the floor at 25.9%, the note
 * could not fire, and the page published a lower bound computed over 31% of the
 * holder set as though it were the collection's rate. The remaining 525 wallets
 * were not unreachable, they were unasked.
 *
 * So the floor no longer gates the note. Coverage alone decides it, which is
 * the only thing the sentence was ever about. A fully checked collection that
 * misses the floor (a bot-heavy holder base) still gets no note, because it is
 * above this coverage line: that case was never carried by the floor term.
 */
export const MEASUREMENT_IN_PROGRESS_BELOW = 0.5;

export function meetsListingFloor(
  reachable: number,
  holderCount: number
): boolean {
  return (
    reachable >= LISTING_MIN_REACHABLE &&
    reachable >= holderCount * LISTING_MIN_RATE
  );
}

export function measurementInProgress(stats: HolderStats): boolean {
  return stats.checked < stats.holderCount * MEASUREMENT_IN_PROGRESS_BELOW;
}

export interface HolderStats {
  holderCount: number;
  checked: number;
  withTwitter: number;
  twitterVerified: number;
  withFarcaster: number;
  xLive: number;
  xUnclaimed: number;
  xSuspended: number;
  reachableAny: number;
  avgFcFollowers: number | null;
  medianFcFollowers: number | null;
}

export interface HolderOverlap {
  address: string;
  chain: SupportedChain;
  name: string;
  sharedHolders: number;
}

/**
 * The seeder writes a placeholder when a contract exposes no name, and a
 * placeholder is never a display name.
 *
 * `lib/contract-holders.ts` returns 'Unknown Token' when every RPC endpoint
 * failed, or when name() and symbol() both reverted. The string records a
 * failed read, not a fact about the contract, so a report titled with it
 * answers no query and contradicts /llms.txt, which tells agents these
 * reports cover named collections.
 *
 * The rule was already written twice: once as this predicate in
 * scripts/concierge-signals.ts, which the reply lanes call so a placeholder
 * cannot beat a real @username, and once as a bare `<> 'Unknown Token'` in
 * getHolderOverlap below. The listing query had neither and filtered only on
 * NULL, so two placeholder-named reports were listed, sitemapped and
 * prerendered (verified against production on 2026-09-07: exactly two, both
 * clearing the listing floor). This is the one authority now.
 */
const PLACEHOLDER_NAME = /^unknown\b/i;

export function isNamed(name: string | null | undefined): boolean {
  name = name?.trim();
  return Boolean(name && !PLACEHOLDER_NAME.test(name));
}

// Match String.trim() before ranking. PostgreSQL's space class depends on
// locale and can leave an invisible label occupying one of the five slots.
// Pass the ECMAScript WhiteSpace and LineTerminator characters as data.
const NAME_TRIM_CHARS =
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006' +
  '\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

// C collation keeps the word boundary in /^unknown\b/i ASCII even when
// the database's locale treats accented letters as word characters.
const namedContract = sql`sc.name IS NOT NULL
  AND btrim(sc.name, ${NAME_TRIM_CHARS}) COLLATE "C" !~* '^($|unknown([^a-z0-9_]|$))'`;

/**
 * Every named collection above the listing floor; the page list, the sitemap
 * and generateStaticParams. Below-floor and placeholder-named pages stay live
 * at their direct URLs through getHolderCollection, they just are not pointed
 * at, so a placeholder-named page also carries its own noindex (the
 * generateMetadata in app/holders/[chain]/[address]/page.tsx). The reachable
 * count is the same expression getHolderStats uses over the same
 * current-batch window, so the hub label and the page figure agree.
 */
export async function listHolderCollections(): Promise<
  ListedHolderCollection[]
> {
  // Previews never touch Neon. Production builds may compute this listing
  // once before starting Next when the morning snapshot is unavailable.
  if (process.env.VERCEL_ENV === 'preview') return [];
  const db = getDb();
  if (!db) return [];
  const result = (await db.execute(sql`
    WITH latest AS (
      SELECT contract, chain, max(last_seen_at) AS at
      FROM wallet_holdings GROUP BY contract, chain
    ),
    holders AS (
      SELECT wh.contract, wh.chain, wh.wallet
      FROM wallet_holdings wh
      JOIN latest l ON l.contract = wh.contract AND l.chain = wh.chain
      WHERE wh.last_seen_at >= l.at - interval '1 hour'
    ),
    reach AS (
      SELECT h.contract, h.chain,
             count(*)::int AS holder_count,
             count(*) FILTER (WHERE x.status = 'live'
                                 OR g.farcaster IS NOT NULL)::int AS reachable
      FROM holders h
      LEFT JOIN social_graph g ON g.wallet = h.wallet
      LEFT JOIN x_accounts x ON x.handle = lower(g.twitter_handle)
      GROUP BY h.contract, h.chain
    )
    SELECT sc.address, sc.chain, sc.name, sc.symbol,
           sc.contract_type AS "contractType",
           sc.total_holders AS "totalHolders",
           sc.holders_imported AS "holdersImported",
           r.reachable AS "reachableAny",
           l.at AS "lastSeenAt"
    FROM seeded_contracts sc
    JOIN reach r ON r.contract = sc.address AND r.chain = sc.chain
    JOIN latest l ON l.contract = sc.address AND l.chain = sc.chain
    WHERE sc.holders_imported > 0 AND ${namedContract}
      AND r.reachable >= ${LISTING_MIN_REACHABLE}
      -- The float cast is load-bearing: bound beside an int multiplication
      -- the parameter infers as integer and 0.05 fails to parse.
      AND r.reachable >= r.holder_count * ${LISTING_MIN_RATE}::float8
    ORDER BY r.reachable DESC, sc.name
  `)) as unknown as { rows: ListedHolderCollection[] };
  // Keep the same last check as the cache read and the build validator.
  return result.rows.filter((row) => isNamed(row.name));
}

/**
 * One seeded collection, with the date its holder set was last confirmed
 * onchain.
 *
 * That date is the same `max(last_seen_at)` the stats and overlap queries
 * anchor their current-batch window on, computed here by the same `latest`
 * CTE rather than read from `seeded_contracts.last_seeded_at`: a re-seed
 * commits that column in an earlier separate statement, so it can outrun the
 * holdings it describes. The report publishes this value in its copy and in
 * its `dateModified`, and both must name the batch the figures beside them
 * were measured over.
 *
 * A cross join, not an inner one. The aggregate returns a row whatever the
 * holdings table holds, so a seeded contract whose holdings have not landed
 * yet still resolves to a collection with a null date, exactly as it did
 * before this column existed; the 404 for that case stays where it already
 * was, in `getHolderStats`.
 */
export async function getHolderCollection(
  chain: string,
  address: string
): Promise<HolderCollection | null> {
  const db = getDb();
  if (!db) return null;
  const result = (await db.execute(sql`
    WITH latest AS (
      SELECT max(last_seen_at) AS at FROM wallet_holdings
      WHERE contract = ${address.toLowerCase()} AND chain = ${chain}
    )
    SELECT sc.address, sc.chain, sc.name, sc.symbol,
           sc.contract_type AS "contractType",
           sc.total_holders AS "totalHolders",
           sc.holders_imported AS "holdersImported",
           latest.at AS "lastSeenAt"
    FROM seeded_contracts sc, latest
    WHERE sc.address = ${address.toLowerCase()} AND sc.chain = ${chain}
      AND sc.holders_imported > 0
  `)) as unknown as { rows: HolderCollection[] };
  return result.rows[0] ?? null;
}

/**
 * The number of holders the seeder stops importing at.
 *
 * The value lives here as well as in `lib/seed-collections.ts` because the
 * page needs it and that module is the whole seeding pipeline: importing one
 * constant from it would pull the ingest into a rendered route. The two are
 * asserted equal in `scripts/check-invariants.ts`, so this is a second copy
 * of a number rather than a second opinion about it.
 *
 * It matters on the page because `seeded_contracts.total_holders` is the
 * source's reported total, and for some contracts that total came back as
 * exactly the cap. A reported total equal to the cap and equal to what we
 * imported is not a total, and must not be published as one.
 */
export const HOLDER_IMPORT_CAP = 2000;

/**
 * What the measured set actually is, decided once for both surfaces.
 *
 * The visible sentence and the Dataset node were computing this separately
 * and disagreeing. For the six contracts whose reported total came back as
 * exactly the cap, the prose said "all 2,000 indexed holders" while the
 * Dataset said the sample was the import cap and the real base may be
 * larger. An answer engine quotes the prose, so the page shipped the
 * over-claim the Dataset was added to prevent. One predicate now, four
 * cases, and the copy for each is derived from it rather than restated.
 *
 * Measured against production on 2026-09-07 over the 177 named contracts
 * that hold imported wallets, so these are the cases that exist rather
 * than the cases one can imagine:
 *
 *   sample        57  total > imported, e.g. 2,000 of 16,582
 *   complete      70  total reported and equal to imported, under the cap
 *   capped         6  imported hit the cap; total is the cap or absent
 *   unknownTotal  44  no usable total, imported under the cap
 *
 * `total_holders` is never null in practice: the seeder writes 0 when the
 * source reported no total, which is why zero is treated as absent here.
 * Before this predicate those 44 contracts published `totalHolders: 0` as
 * a machine-readable PropertyValue, a flatly false number for a collection
 * with hundreds of holders.
 */
export type HolderBasis =
  | { kind: 'sample'; measured: number; total: number }
  | { kind: 'complete'; measured: number }
  | { kind: 'capped'; measured: number }
  | { kind: 'unknownTotal'; measured: number };

export function holderBasis(collection: {
  holdersImported: number;
  totalHolders: number | null;
}): HolderBasis {
  const measured = collection.holdersImported;
  // Zero is the seeder's "the source told us nothing", not a holder count.
  const total =
    collection.totalHolders !== null && collection.totalHolders > 0
      ? collection.totalHolders
      : null;

  if (total !== null && total > measured)
    return { kind: 'sample', measured, total };
  // Order matters: a reported total equal to the cap and equal to what we
  // imported is the cap wearing a total's clothes, so the cap test has to
  // run before the equal-totals test can call it complete.
  if (measured >= HOLDER_IMPORT_CAP) return { kind: 'capped', measured };
  if (total !== null) return { kind: 'complete', measured };
  return { kind: 'unknownTotal', measured };
}

/**
 * The one description of the measured set, in prose an extractor can quote.
 *
 * A noun phrase in every case, so a caller can drop it into a sentence
 * without the grammar depending on which case it got. The hedge the two
 * partial cases need is a separate sentence from `holderBasisCaveat`,
 * because reading it inline produced "measured over the first 2,000
 * holders, which is the import cap, so the full holder base may be larger,
 * against the walletlink.social index", where the qualifier buries the
 * clause it qualifies.
 *
 * `subject` reads naturally in both places it is used: the visible sentence
 * says "holders" and the Dataset says "addresses holding <collection>".
 *
 * Every case appends `ofCollection` LAST, so nothing may follow it. A
 * trailing clause reads correctly only when that suffix is empty, which is
 * the visible sentence, and garbles the Dataset, which is the surface a
 * machine reads. `unknownTotal` therefore states the count alone and lets
 * `holderBasisCaveat` say the total was never reported.
 */
export function holderBasisPhrase(
  basis: HolderBasis,
  subject: { measuredNoun: string; ofCollection: string }
): string {
  const n = basis.measured.toLocaleString();
  switch (basis.kind) {
    case 'sample':
      return `the top ${n} of ${basis.total.toLocaleString()} ${subject.measuredNoun}${subject.ofCollection}`;
    case 'complete':
      return `all ${n} ${subject.measuredNoun}${subject.ofCollection}`;
    case 'capped':
      return `the first ${n} ${subject.measuredNoun}${subject.ofCollection}`;
    case 'unknownTotal':
      return `the ${n} ${subject.measuredNoun}${subject.ofCollection}`;
  }
}

/**
 * What the phrase above does not say on its own, as its own sentence.
 *
 * Null for the two cases that need no hedge. The two that do are the ones
 * where the measured count is not the holder base and nothing on the page
 * would otherwise say so, which is exactly the over-claim this predicate
 * exists to stop.
 */
export function holderBasisCaveat(basis: HolderBasis): string | null {
  switch (basis.kind) {
    case 'sample':
    case 'complete':
      return null;
    case 'capped':
      return `That is the import cap, so the full holder base may be larger.`;
    case 'unknownTotal':
      return `No total holder count was reported for the collection, so this may not be all of them.`;
  }
}

/**
 * The page's numbers, one aggregate over at most HOLDER_IMPORT_CAP (2,000)
 * wallets. x_accounts joins on the lowercased handle, the same rule as
 * lib/handle-reachability.ts.
 */
export async function getHolderStats(
  chain: string,
  address: string
): Promise<HolderStats | null> {
  const db = getDb();
  if (!db) return null;
  const result = (await db.execute(sql`
    WITH latest AS (
      -- Re-seeds upsert but never prune, so rows the newest batch did not
      -- touch are ex-holders. Anchoring on the holdings' own newest
      -- last_seen_at (not seeded_contracts.last_seeded_at, which recordSeed
      -- commits in a separate earlier statement) keeps the filter correct
      -- even when a re-seed dies between the two writes.
      SELECT max(last_seen_at) AS at FROM wallet_holdings
      WHERE contract = ${address.toLowerCase()} AND chain = ${chain}
    ),
    holders AS (
      SELECT wh.wallet
      FROM wallet_holdings wh, latest
      WHERE wh.contract = ${address.toLowerCase()} AND wh.chain = ${chain}
        AND wh.last_seen_at >= latest.at - interval '1 hour'
    )
    SELECT
      count(*)::int                                                      AS "holderCount",
      count(g.wallet)::int                                               AS "checked",
      count(*) FILTER (WHERE g.twitter_handle IS NOT NULL)::int          AS "withTwitter",
      count(*) FILTER (WHERE g.twitter_handle IS NOT NULL
                         AND g.twitter_verified = true)::int             AS "twitterVerified",
      count(*) FILTER (WHERE g.farcaster IS NOT NULL)::int               AS "withFarcaster",
      count(*) FILTER (WHERE x.status = 'live')::int                     AS "xLive",
      count(*) FILTER (WHERE x.status = 'not_found')::int                AS "xUnclaimed",
      count(*) FILTER (WHERE x.status = 'unavailable')::int              AS "xSuspended",
      count(*) FILTER (WHERE x.status = 'live'
                          OR g.farcaster IS NOT NULL)::int               AS "reachableAny",
      round(avg(g.fc_followers) FILTER (WHERE g.farcaster IS NOT NULL))::int AS "avgFcFollowers",
      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY g.fc_followers)
            FILTER (WHERE g.fc_followers IS NOT NULL))::int              AS "medianFcFollowers"
    FROM holders h
    LEFT JOIN social_graph g ON g.wallet = h.wallet
    LEFT JOIN x_accounts x ON x.handle = lower(g.twitter_handle)
  `)) as unknown as { rows: HolderStats[] };
  const stats = result.rows[0];
  return stats && stats.holderCount > 0 ? stats : null;
}

/**
 * The other seeded collections these holders also hold, for the overlap
 * section and the internal-link mesh. Seeded contracts only, so every named
 * collection already has its own page to link to.
 */
export async function getHolderOverlap(
  chain: string,
  address: string,
  limit = 5
): Promise<HolderOverlap[]> {
  const db = getDb();
  if (!db) return [];
  const result = (await db.execute(sql`
    WITH latest AS (
      SELECT max(last_seen_at) AS at FROM wallet_holdings
      WHERE contract = ${address.toLowerCase()} AND chain = ${chain}
    ),
    holders AS (
      SELECT wh.wallet
      FROM wallet_holdings wh, latest
      WHERE wh.contract = ${address.toLowerCase()} AND wh.chain = ${chain}
        AND wh.last_seen_at >= latest.at - interval '1 hour'
    ),
    -- The same current-batch rule per counterparty contract, computed once.
    other_latest AS (
      SELECT contract, chain, max(last_seen_at) AS at FROM wallet_holdings
      GROUP BY contract, chain
    )
    SELECT sc.address, sc.chain, sc.name, count(*)::int AS "sharedHolders"
    FROM wallet_holdings wh
    JOIN holders h ON h.wallet = wh.wallet
    JOIN other_latest ol ON ol.contract = wh.contract AND ol.chain = wh.chain
    JOIN seeded_contracts sc
      ON sc.address = wh.contract AND sc.chain = wh.chain
     AND sc.holders_imported > 0 AND ${namedContract}
    WHERE NOT (wh.contract = ${address.toLowerCase()} AND wh.chain = ${chain})
      AND wh.last_seen_at >= ol.at - interval '1 hour'
    GROUP BY sc.address, sc.chain, sc.name
    HAVING count(*) >= ${OVERLAP_MIN_SHARED}
    ORDER BY count(*) DESC
    LIMIT ${limit}
  `)) as unknown as { rows: HolderOverlap[] };
  return result.rows.filter((row) => isNamed(row.name));
}

export function chainLabel(chain: string): string {
  return CHAIN_LABELS[chain as SupportedChain] ?? chain;
}

/**
 * The curated searchable names, keyed by `chain:address`.
 *
 * `seeded_contracts.name` is whatever the contract's own `name()` returned,
 * so the reports were titled "PudgyPenguins", "BoredApeYachtClub",
 * "LilPudgys" and "mfer": strings nobody types into a search box. The
 * `label` in lib/recognized-contracts.ts is the opposite by definition ("the
 * name a person would search, not the ticker and not the contract name"),
 * every one of its addresses was read twice, and it is keyed by the same
 * chain and address a report is. So it is the source, and the only one.
 *
 * Deliberately NOT a string heuristic over the onchain name. Splitting
 * camel case or re-casing capitals would make "PudgyPenguins" right and
 * garble every brand that spells itself that way on purpose ("aixbt",
 * "OK COMPUTERS", "GRiBBiTS"), and nothing could say which was which. A
 * contract outside the curated list keeps the name its contract publishes.
 */
const SEARCHABLE_NAMES: ReadonlyMap<string, string> = new Map(
  RECOGNIZED_CONTRACTS.map((c) => [
    `${c.chain}:${c.address.toLowerCase()}`,
    c.label,
  ])
);

/**
 * The name a holder report is titled and headed with: the curated label
 * where there is one, otherwise the contract's own name.
 *
 * Display only. `isNamed` still reads `collection.name`, because whether a
 * report may be indexed is a fact about what the seeder read, and a curated
 * label must not launder a failed read into an indexable page.
 */
export function holderDisplayName(collection: {
  chain: string;
  address: string;
  name: string;
}): string {
  return (
    SEARCHABLE_NAMES.get(
      `${collection.chain}:${collection.address.toLowerCase()}`
    ) ?? collection.name.trim()
  );
}

/**
 * The longest title a report aims for, and the longest description it may
 * publish. Search results cut a title near 60 characters and a description
 * near 155 to 160; past those the words people searched for are the ones
 * that fall off.
 */
export const HOLDER_TITLE_MAX = 65;
export const HOLDER_DESCRIPTION_MAX = 160;

/**
 * The report's title, which the h1, the og and twitter cards and the Article
 * headline all carry.
 *
 * It keeps the chain. A token deployed on two chains is two reports, and a
 * title without the chain gave both the same one (USD₮0 on HyperEVM and on
 * Optimism). It names X (Twitter) and Farcaster because those are the words
 * the searches carry ("pudgy penguins holders twitter"), where the old
 * ": the reachable people" carried none of them.
 *
 * Tiered rather than truncated: the first form that fits wins, and a name
 * too long for either keeps its words and loses the suffix, since a title cut
 * off mid-name answers nothing.
 */
export function holderReportTitle(collection: {
  chain: string;
  address: string;
  name: string;
}): string {
  const lead = `${holderDisplayName(collection)} holders on ${chainLabel(collection.chain)}`;
  return (
    [`${lead}: X (Twitter) and Farcaster`, `${lead}: X and Farcaster`].find(
      (title) => title.length <= HOLDER_TITLE_MAX
    ) ?? lead
  );
}

/**
 * The report's meta description: at most HOLDER_DESCRIPTION_MAX characters,
 * always naming the chain.
 *
 * Every report's description ran past 160 characters and none named the
 * chain, so the same token on two chains published the same description
 * twice. The chain is never the part given up for length: a long name is
 * shortened with an ellipsis instead, because the name is already in the
 * title beside it and the chain is what tells the two reports apart.
 */
export function holderReportDescription(collection: {
  chain: string;
  address: string;
  name: string;
}): string {
  const name = holderDisplayName(collection);
  const chain = chainLabel(collection.chain);
  const long = (n: string) =>
    `How many ${n} holders on ${chain} resolve to an X (Twitter) or Farcaster account the owner published, and how many are reachable.`;
  const short = (n: string) =>
    `How many ${n} holders on ${chain} resolve to an X (Twitter) or Farcaster account the owner published.`;
  const fits = [long(name), short(name)].find(
    (d) => d.length <= HOLDER_DESCRIPTION_MAX
  );
  if (fits) return fits;
  const room = HOLDER_DESCRIPTION_MAX - short('').length;
  // Whole code points only, so a cut never splits an emoji into a lone
  // surrogate, while the budget stays in UTF-16 units, which is what the cap
  // above measures (an emoji counts two).
  const budget = Math.max(room - 1, 1);
  let cut = '';
  for (const ch of name) {
    if (cut.length + ch.length > budget) break;
    cut += ch;
  }
  return short(`${cut.trimEnd()}…`);
}

/**
 * Contracts whose stored `contract_type` is wrong by construction, because
 * they predate the standard that would have answered the detector.
 *
 * `detectContractType` (lib/contract-holders.ts) asks ERC-165 for ERC-721,
 * then for ERC-1155, and treats a revert as "no ERC-165, so ERC-20". That is
 * the right default: a contract that answers neither interface and does
 * answer decimals() is almost always a token. CryptoPunks is the case where
 * it is wrong and cannot be right. The contract predates ERC-721: there is
 * no ERC-165, `ownerOf` does not exist, ownership lives in
 * `punkIndexToAddress`, and the detector therefore records ERC-20 without
 * ever making a mistake. The page then published the guess as a fact, in a
 * sentence a model can quote with us as the source: "the wallets holding
 * this ERC-20 on Ethereum". Seen live on 2026-09-07 at the one holder report
 * /llms.txt cites by hand.
 *
 * Keyed by `chain:address` because a stored type is only ever wrong for a
 * specific deployment, and the address is the same one app/llms.txt/route.ts
 * links (checked against the seeded_contracts row: name CRYPTOPUNKS, chain
 * ethereum, contract_type ERC-20).
 *
 * ## Why this is an allowlist and not a rule
 *
 * The tempting general rule, "say `collection` wherever the type was inferred
 * rather than read", cannot be written against this data: the detector
 * collapses "ERC-165 answered false" and "ERC-165 reverted" into the same
 * string, so the rule would strip an accurate label from nearly every real
 * ERC-20 we publish. Measured 2026-09-07 by calling all thirteen seeded
 * Ethereum contracts stored as ERC-20: every one reverts or answers false on
 * supportsInterface(ERC-721) and every one reverts ownerOf, punks included.
 * Nothing the corpus records separates punks from a genuine token, which is
 * why this is a list of contracts somebody read rather than a heuristic.
 * An entry is added only after somebody can say why the detector could not
 * have got it right.
 *
 * Nothing here changes what the ingest stores, and the entry does not make
 * the page correct in every other respect: lib/recognized-contracts.ts still
 * refuses to seed CryptoPunks until the ingest has a punks-specific ownership
 * reader.
 */
const PRE_ERC721_COLLECTIONS = new Set([
  'ethereum:0xb47e3cd837ddf8e4c57f05d70ab865de6e193bbb',
]);

/**
 * 'ERC-721' as itself; the legacy lowercase markers never reach pages.
 *
 * Takes the chain and address as well as the type, so the sentence on the
 * page can be right about a contract the detector could not classify.
 */
export function standardLabel(
  contractType: string,
  chain: string,
  address: string
): string {
  if (PRE_ERC721_COLLECTIONS.has(`${chain}:${address.toLowerCase()}`)) {
    return 'collection';
  }
  return contractType.startsWith('ERC') ? contractType : 'token';
}

/**
 * The holder data behind Next's data cache (STA-77).
 *
 * These queries aggregate the whole holdings table, and three routes ran them
 * on demand: the holder pages, the holders hub and sitemap, and the markdown
 * mirror (`app/api/markdown`) that answers agents. The mirror and the
 * starter-collections route are dynamic on purpose (a build-time database read
 * once froze production deploys for eight days), and their edge cache is per
 * region, so agents and crawlers around the world re-ran a multi-second
 * aggregate every hour in each region and kept the database awake all day.
 *
 * The data cache sits behind every region, and Vercel keeps its entries across
 * deployments. Entries keep a week, and `/api/cron/warm-holders` expires the
 * tag at 07:28 UTC and refills everything at 07:30, inside the morning cron
 * window. The values are plain strings and numbers, so they survive the
 * cache's JSON round trip. The environment is part of the key, because a
 * preview deployment deliberately answers an empty listing and must never
 * fill the production entry (`lib/cache-env.ts`).
 *
 * Each entry goes through `sharedCache` (`lib/shared-cache.ts`), so the
 * pages, the route handlers and the warm cron read one entry under one name.
 * Bump the `-vN` in a name whenever what its entry holds changes.
 */
export const HOLDER_DATA_TAG = 'holder-data';
const HOLDER_CACHE = {
  revalidate: 7 * 24 * 60 * 60,
  tags: [HOLDER_DATA_TAG],
};

const readHolderListingCached = sharedCache(
  'holder-list-v1',
  async () => (await stagedHolderPart('listing')) ?? listHolderCollections(),
  HOLDER_CACHE
);

// The stored shape is unchanged. Apply the display policy after cache reads
// too, so older entries are safe without forcing a cold aggregate on deploy.
export async function listHolderCollectionsCached() {
  const rows = await readHolderListingCached();
  return rows.filter((row) => isNamed(row.name));
}

/**
 * # One snapshot for every report, not one query per report
 *
 * Until 2026-11-21 each report was cached under its own key, filled by its own
 * three queries. That left a hole the database fell through every day. 667
 * collections render a report, but the sitemap and both warm jobs reach only
 * the 325 listed ones, and the overlap section on a listed report links to
 * unlisted ones. So a crawler following those links refilled an entry at
 * whatever hour it arrived, and so did any request for an address that was
 * never seeded, because a per-key cache cannot hold an answer for a key nobody
 * asked for. Each refill woke a suspended database. And the per-report overlap
 * query took 21 to 37 seconds (Postgres inlined the `latest` subquery and
 * re-ran it for each of 13,674 joined rows), so the post-deploy warm reached
 * only 156 of 331 pages in its fifteen minutes.
 *
 * Now two bulk queries compute every report at once. On 2026-11-21 the
 * reports took 10 to 87 seconds, depending on how much of the table was in
 * memory, and the overlap about 4.5.
 * Each result is one cache entry, filled by the morning warm before any page
 * is fetched, and every page lookup below is a read of those two entries.
 * An address that is not in the snapshot is not a report, so it 404s without
 * a query.
 *
 * Vercel refuses to cache an item larger than 2 MB, and says nothing when it
 * does: every lookup would then run the bulk query again. The two entries
 * were 0.33 MB and 0.31 MB in JSON on 2026-11-21, and the warm cron logs an
 * error once either passes `HOLDER_SNAPSHOT_WARN_BYTES`.
 *
 * The per-report functions above stay for `scripts/concierge-signals.ts`,
 * which runs from a laptop. No rendered route calls them.
 */

/** The overlap rows a report shows. */
export const OVERLAP_REPORT_LIMIT = 5;

/** Half the item limit, so the warning comes long before the silent refusal. */
export const HOLDER_SNAPSHOT_WARN_BYTES = 1_000_000;

/** One renderable report: stats are null when it has no current holdings. */
export interface HolderReport {
  collection: HolderCollection;
  stats: HolderStats | null;
}

/**
 * The snapshot key: the chain as given, the address lowercased. The
 * per-report queries compared the chain exactly and the address lowercased,
 * so a URL resolves to the same report it did before.
 */
export function holderKey(chain: string, address: string): string {
  return `${chain}:${address.toLowerCase()}`;
}

/** An own-property read, so a crafted URL cannot reach Object.prototype. */
function ownEntry<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * The current batch of every collection, materialized once per query: the
 * same rule as `getHolderStats` (rows within an hour of the collection's own
 * newest `last_seen_at`). MATERIALIZED is load-bearing: inlined, Postgres
 * re-ran `latest` for each joined row.
 */
const currentHolders = sql`
  latest AS MATERIALIZED (
    SELECT contract, chain, max(last_seen_at) AS at
    FROM wallet_holdings GROUP BY contract, chain
  ),
  current_holders AS MATERIALIZED (
    SELECT wh.contract, wh.chain, wh.wallet
    FROM wallet_holdings wh
    JOIN latest l ON l.contract = wh.contract AND l.chain = wh.chain
    WHERE wh.last_seen_at >= l.at - interval '1 hour'
  )
`;

/**
 * Every renderable report: each seeded contract with imported holders, as
 * `getHolderCollection` finds it, with the stats `getHolderStats` computes.
 */
export async function readHolderReports(): Promise<
  Record<string, HolderReport>
> {
  const db = getDb();
  if (!db) return {};
  const result = await db.execute(sql`WITH ${currentHolders}, ${reportRows}`);
  return indexReports(result.rows as unknown as ReportRow[]);
}

type ReportRow = HolderCollection & { stats: HolderStats | null };
const reportRows = sql`
    stats AS (
      SELECT h.contract, h.chain, json_build_object(
        'holderCount',     count(*)::int,
        'checked',         count(g.wallet)::int,
        'withTwitter',     count(*) FILTER (WHERE g.twitter_handle IS NOT NULL)::int,
        'twitterVerified', count(*) FILTER (WHERE g.twitter_handle IS NOT NULL
                                              AND g.twitter_verified = true)::int,
        'withFarcaster',   count(*) FILTER (WHERE g.farcaster IS NOT NULL)::int,
        'xLive',           count(*) FILTER (WHERE x.status = 'live')::int,
        'xUnclaimed',      count(*) FILTER (WHERE x.status = 'not_found')::int,
        'xSuspended',      count(*) FILTER (WHERE x.status = 'unavailable')::int,
        'reachableAny',    count(*) FILTER (WHERE x.status = 'live'
                                               OR g.farcaster IS NOT NULL)::int,
        'avgFcFollowers',  round(avg(g.fc_followers)
                             FILTER (WHERE g.farcaster IS NOT NULL))::int,
        'medianFcFollowers', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY g.fc_followers)
                             FILTER (WHERE g.fc_followers IS NOT NULL))::int
      ) AS stats
      FROM current_holders h
      LEFT JOIN social_graph g ON g.wallet = h.wallet
      LEFT JOIN x_accounts x ON x.handle = lower(g.twitter_handle)
      GROUP BY h.contract, h.chain
    )
    SELECT sc.address, sc.chain, sc.name, sc.symbol,
           sc.contract_type AS "contractType",
           sc.total_holders AS "totalHolders",
           sc.holders_imported AS "holdersImported",
           l.at AS "lastSeenAt",
           s.stats
    FROM seeded_contracts sc
    LEFT JOIN latest l ON l.contract = sc.address AND l.chain = sc.chain
    LEFT JOIN stats s ON s.contract = sc.address AND s.chain = sc.chain
    WHERE sc.holders_imported > 0
  `;

function indexReports(rows: ReportRow[]) {
  const reports: Record<string, HolderReport> = {};
  for (const { stats, ...collection } of rows) {
    reports[holderKey(collection.chain, collection.address)] = {
      collection,
      stats: stats && stats.holderCount > 0 ? stats : null,
    };
  }
  return reports;
}

/**
 * The overlap section of every report, under the same floor and the same
 * named-contract rule as `getHolderOverlap`. The floor is the whole defence
 * against inverting a row into named wallets (see OVERLAP_MIN_SHARED), so it
 * is the constant here, never a literal. Ties at the last place break by
 * name, where the per-report query broke them arbitrarily.
 */
export async function readHolderOverlaps(): Promise<
  Record<string, HolderOverlap[]>
> {
  const db = getDb();
  if (!db) return {};
  const result = await db.execute(sql`
    WITH ${currentHolders}, ${overlapRows}
    ORDER BY ${overlapOrder}
  `);
  return indexOverlaps(result.rows as unknown as OverlapRow[]);
}

type OverlapRow = HolderOverlap & {
  forAddress: string;
  forChain: string;
  place: number | string;
};
// Order at the point of consumption. json_agg can reorder a sorted subquery.
const overlapOrder = sql`"forChain", "forAddress", place`;
const overlapRows = sql`
    shared AS (
      SELECT a.contract AS for_contract, a.chain AS for_chain,
             b.contract, b.chain, count(*)::int AS shared_holders
      FROM current_holders a
      JOIN current_holders b
        ON b.wallet = a.wallet
       AND NOT (b.contract = a.contract AND b.chain = a.chain)
      GROUP BY a.contract, a.chain, b.contract, b.chain
      HAVING count(*) >= ${OVERLAP_MIN_SHARED}
    ),
    ranked AS (
      SELECT s.for_contract, s.for_chain, sc.address, sc.chain, sc.name,
             s.shared_holders,
             row_number() OVER (
               PARTITION BY s.for_contract, s.for_chain
               ORDER BY s.shared_holders DESC, sc.name, sc.address, sc.chain
             ) AS place
      FROM shared s
      JOIN seeded_contracts sc
        ON sc.address = s.contract AND sc.chain = s.chain
       AND sc.holders_imported > 0 AND ${namedContract}
    )
    SELECT for_contract AS "forAddress", for_chain AS "forChain",
           address, chain, name, shared_holders AS "sharedHolders", place
    FROM ranked
    WHERE place <= ${OVERLAP_REPORT_LIMIT}
  `;

function indexOverlaps(rows: OverlapRow[]) {
  const overlaps: Record<string, HolderOverlap[]> = {};
  for (const { forAddress, forChain, place: _place, ...row } of rows) {
    if (!isNamed(row.name)) continue;
    (overlaps[holderKey(forChain, forAddress)] ??= []).push(row);
  }
  return overlaps;
}

// Build the directory from the same counts and dates the reports publish.
// This removes a third holdings scan and avoids races with a concurrent seed.
export function listingFromReports(reports: Record<string, HolderReport>) {
  const rows: ListedHolderCollection[] = [];
  for (const [key, { collection, stats }] of Object.entries(reports)) {
    if (!stats) continue;
    const { name, chain, address, lastSeenAt } = collection;
    const { holderCount, reachableAny } = stats;
    if (
      key !== holderKey(chain, address) ||
      !/^0x[a-f0-9]{40}$/i.test(address) ||
      !lastSeenAt ||
      !Number.isFinite(Date.parse(lastSeenAt)) ||
      !Number.isSafeInteger(holderCount) ||
      holderCount < 1 ||
      !Number.isSafeInteger(reachableAny) ||
      reachableAny < 0 ||
      reachableAny > holderCount
    )
      throw new Error('Invalid holder report');
    if (isNamed(name) && meetsListingFloor(reachableAny, holderCount))
      rows.push({ ...collection, lastSeenAt, reachableAny });
  }
  return rows.sort(
    (a, b) => b.reachableAny - a.reachableAny || a.name.localeCompare(b.name)
  );
}

export async function stageHolderSnapshot() {
  const startedAt = Date.now();
  const db = getDb();
  if (!db) throw new Error('Database not configured');
  // One statement gives both aggregates the same Postgres snapshot even
  // during a seed. The two subqueries share one materialized holdings scan.
  const { rows } = await db.execute(sql`
    WITH ${currentHolders}
    SELECT (SELECT json_agg(r) FROM (WITH ${reportRows}) r) AS reports,
           (SELECT json_agg(o ORDER BY ${overlapOrder})
            FROM (WITH ${overlapRows}) o) AS overlaps
  `);
  const snapshot = rows[0];
  if (!Array.isArray(snapshot?.reports) || !Array.isArray(snapshot.overlaps))
    throw new Error('Empty or invalid holder snapshot');
  const reports = indexReports(snapshot.reports);
  const listing = listingFromReports(reports);
  const overlaps = indexOverlaps(snapshot.overlaps);
  for (const [key, rows] of Object.entries(overlaps)) {
    // wallet_holdings can outlive its source contract. The overlap query
    // limits destinations, but has no seeded-contract join on the source.
    if (!reports[key]) {
      delete overlaps[key];
      continue;
    }
    if (
      !reports[key].stats ||
      !rows.length ||
      rows.length > OVERLAP_REPORT_LIMIT ||
      rows.some(
        (row) =>
          !reports[holderKey(row.chain, row.address)]?.stats ||
          !isNamed(row.name) ||
          !Number.isInteger(row.sharedHolders) ||
          row.sharedHolders < OVERLAP_MIN_SHARED
      )
    )
      throw new Error('Invalid holder overlaps');
  }
  await publishHolderStage({ reports, listing, overlaps });
  console.log('Holder stage ready', {
    reports: Object.keys(reports).length,
    listed: listing.length,
    ms: Date.now() - startedAt,
  });
}

const readHolderReportsCached = sharedCache(
  'holder-reports-v1',
  async () => (await stagedHolderPart('reports')) ?? readHolderReports(),
  HOLDER_CACHE
);
const readHolderOverlapsCached = sharedCache(
  'holder-overlaps-v1',
  async () => (await stagedHolderPart('overlaps')) ?? readHolderOverlaps(),
  HOLDER_CACHE
);

/**
 * Fill both snapshot entries, one after the other, and report their sizes.
 * The morning warm awaits this before it fetches a single page, so no page
 * render ever starts the aggregate itself.
 */
export async function warmHolderSnapshot() {
  const reports = await readHolderReportsCached();
  const overlaps = await readHolderOverlapsCached();
  const reportBytes = Buffer.byteLength(JSON.stringify(reports));
  const overlapBytes = Buffer.byteLength(JSON.stringify(overlaps));
  if (Math.max(reportBytes, overlapBytes) > HOLDER_SNAPSHOT_WARN_BYTES) {
    console.error(
      `Holder snapshot nears the 2 MB cache item limit (reports ${reportBytes} B, overlaps ${overlapBytes} B); split it before Vercel stops caching it.`
    );
  }
  return {
    reports: Object.keys(reports).length,
    reportBytes,
    overlapBytes,
  };
}

/**
 * One read of each entry per render.
 *
 * A read that misses computes the value, starts writing it and returns without
 * waiting for the write. So a second read a moment later in the same request
 * missed too and ran the bulk query again: two bulk queries inside one 126 s
 * markdown request on 2026-11-21. React's `cache` shares one read across a page
 * render (its metadata and its body) and ends with it, so no render can see a
 * value from before an expiry. A route handler has no render, so the markdown
 * route reads each entry once, through `getHolderReportCached`.
 */
const reportsThisRender = cache(() => readHolderReportsCached());
const overlapsThisRender = cache(() => readHolderOverlapsCached());

export async function getHolderCollectionCached(
  chain: string,
  address: string
): Promise<HolderCollection | null> {
  const reports = await reportsThisRender();
  return ownEntry(reports, holderKey(chain, address))?.collection ?? null;
}

export async function getHolderStatsCached(
  chain: string,
  address: string
): Promise<HolderStats | null> {
  const reports = await reportsThisRender();
  return ownEntry(reports, holderKey(chain, address))?.stats ?? null;
}

export async function getHolderOverlapCached(
  chain: string,
  address: string
): Promise<HolderOverlap[]> {
  const overlaps = await overlapsThisRender();
  const rows = ownEntry(overlaps, holderKey(chain, address)) ?? [];
  return rows.filter((row) => isNamed(row.name));
}

/** The collection and its stats from one read, for a caller with no render. */
export async function getHolderReportCached(
  chain: string,
  address: string
): Promise<HolderReport | null> {
  const reports = await reportsThisRender();
  return ownEntry(reports, holderKey(chain, address)) ?? null;
}
