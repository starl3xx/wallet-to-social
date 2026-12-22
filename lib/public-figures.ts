import { SUPPORTED_CHAINS } from '@/lib/chains';

/**
 * The figures we publish, in one place.
 *
 * ## Why this exists
 *
 * On 2026-08-17 the homepage header said "4.8M wallets indexed", the docs said
 * "4.9 million", and a well-meaning correction earlier the same day pushed 20
 * files to "5M". Three numbers for one fact, and all three were defensible
 * readings of a different query.
 *
 * The homepage was right. It reads `/api/public-stats`, which counts wallets
 * with **at least one linked identity**. The other two counted every row in
 * `social_graph`, which includes 235,858 persisted negatives: wallets we checked
 * and found nothing for. A negative is a real, useful record and it is not a
 * wallet we resolved to anybody, so it does not belong in a number a customer
 * reads as coverage.
 *
 * ## What is the source of truth
 *
 * `/api/public-stats` is, at runtime. Anything that can fetch should.
 *
 * Static copy cannot: docs are MDX, and page metadata is built before a request
 * exists. So static copy imports the constants below, one edit updates every
 * surface at once, and `scripts/check-published-figures.ts` verifies them
 * against the same predicate the endpoint uses. Three numbers cannot drift apart
 * again, because there is only one.
 *
 * ## Changing a figure
 *
 * Edit here, then run `npx tsx --env-file=.env.local scripts/check-published-figures.ts`.
 * The guard fails if a constant no longer matches the database, and the weekly
 * workflow fails when the world has moved past the copy.
 */

/**
 * Wallets with at least one linked identity, as a floor: the live count
 * rounded DOWN to one decimal.
 *
 * Same predicate as `/api/public-stats` `total_wallets`: a twitter handle,
 * farcaster name, ENS name, lens handle or github. Never `count(*)` on the
 * table.
 *
 * ## Why a floor and not the rounded count
 *
 * Until 2026-10-13 this was the rounded count, '4.86M', and it was within
 * tolerance of the database. It still disagreed with the homepage: the counter
 * there reads the live endpoint and showed 4.87M, two lines above an FAQ
 * answer that said 4.86M. A rounded count matches the live one on the day it
 * is written and loses that match the next time the index crosses a rounding
 * step, which at the current rate is every few weeks. A floor is never
 * contradicted by the live counter, because the counter can only sit above
 * it. The figures check reads it as a ceiling with a staleness bound, so it is
 * raised once the index has grown well past it, not every week.
 *
 * Print it through `INDEXED_WALLETS_PLUS` or `INDEXED_WALLETS_OVER` below,
 * never bare: "4.8M wallets" next to a counter reading 4.87M is the
 * disagreement this change removed. The bare values stay because two readers
 * parse them as numbers: the preview branch of `/api/public-stats` and the
 * figures check's declaration pattern.
 */
export const INDEXED_WALLETS = '4.8M';

/** The same floor written out, for prose that cannot use an abbreviation. */
export const INDEXED_WALLETS_LONG = '4.8 million';

/** The floor for a stat tile or a compact headline: "4.8M+". */
export const INDEXED_WALLETS_PLUS = `${INDEXED_WALLETS}+`;

/** The floor for prose: "over 4.8 million". */
export const INDEXED_WALLETS_OVER = `over ${INDEXED_WALLETS_LONG}`;

/**
 * Wallets carrying an X handle, rounded.
 *
 * Counts handles we hold, not handles that still work. Roughly a third of them
 * no longer reach anybody, which is reported per record rather than folded into
 * this number: see `lib/handle-reachability.ts`.
 */
export const WALLETS_WITH_X = '1.20 million';

/**
 * Wallets carrying a Farcaster identity.
 *
 * One digit from `INDEXED_WALLETS` and a different fact. 4.7M is the Farcaster
 * half; 4.8M is every wallet with any identity at all. Both are true, and on
 * 2026-08-20 only one of them was declared here, which is the arrangement that
 * produced "4.8M or 4.9M or 5M" the first time. Two numbers this close either
 * both live in one place or they eventually become one wrong number.
 */
export const FARCASTER_WALLETS = '4.7 million';

/**
 * Distinct X handles resolved against X itself, written out to the digit.
 *
 * This lived as a literal in five published surfaces plus two module headers,
 * and by 2026-08-20 it was three different numbers: 417,872 in the docs, the
 * README, the reachability panel and the AI prompt; 422,990 in
 * `lib/handle-reachability.ts`; and 437,823 in the database. Every one of them
 * passed the figures check, because the claim is a ceiling and understating is
 * safe. Safe is not the same as true, so the check now also fails when a
 * ceiling claim falls too far behind, and the literal lives here.
 */
export const X_HANDLES_RESOLVED = '494,537';

/**
 * Distinct X handles the index holds. The denominator for the figure above.
 *
 * Also previously duplicated and also already divergent: 446,070 in one module
 * header, 446,043 in the docs, 446,329 in the database.
 */
export const X_HANDLES_HELD = '490,700';

/**
 * Share of the distinct held X handles that carry a reachability state.
 *
 * The claim this replaces divided `X_HANDLES_RESOLVED` by `X_HANDLES_HELD`
 * and published the quotient as coverage. Those two constants are not a
 * numerator and a denominator: `x_accounts` keeps every handle it has ever
 * seen a state for, replaced ones included, so it is a superset of what the
 * index holds and the quotient sits above 100% (see
 * `lib/handle-reachability.ts`). The honest claim is this one: of the
 * distinct handles the index holds today, the share with a state. The
 * remainder is new arrivals and transport retries the daily job works
 * through oldest-first, which is why this is not written as a whole number:
 * the gap is real, and rounding it away would claim a completeness the
 * pipeline never has on any given day.
 */
export const X_REACHABILITY_COVERAGE_PCT = '99.9';

/**
 * Share of the wallets carrying an X handle whose handle the owner published,
 * as an "over N%" floor.
 *
 * The owner-attested routes: an X account verified on Farcaster, a handle set
 * in an onchain ENS record, an attested social sign-in, or a manually verified
 * record. Everything else is correlated and labeled so.
 *
 * It was a literal in fifteen places, and by 2026-09-27 they disagreed: the
 * homepage FAQ said "over 99.9%" in one answer and "over 99.8%" two answers
 * further down, and the Apify README said 99.9% as well. The share measured
 * on 2026-09-23 was 99.8975%, so 99.9 over-claimed. The FAQ sentence said
 * "come from" rather than "of", a phrasing the figures check could not read,
 * and the Apify README was not declared at all, which is how both survived.
 * The ten TypeScript surfaces interpolate this now; the five Markdown ones
 * keep a literal and are declared in `scripts/check-published-figures.ts`,
 * which checks this constant as a floor: the truth may sit above it, never
 * below.
 *
 * Two things the check cannot see, held by `scripts/check-invariants.ts`
 * instead. The unit is the wallet: say "of X matches" or "of the wallets
 * with an X handle", never "of the X handles". Counted by distinct handle
 * the share was 99.78% on 2026-09-29, under this floor. And the routes: a
 * sentence stating the share names all four, or gives Farcaster and ENS as
 * examples. Those two carry 91.5% of the wallets with an X handle, so a
 * sentence crediting the share to them alone is false with the right number
 * in it.
 *
 * 99.8 until 2026-10-27. The Monday figures check of 2026-10-26 measured
 * 99.77%, so "over 99.8%" had become an over-claim with no commit in this
 * repository. The share can fall as well as rise: a floor is lowered when
 * the check says so, never left standing on the last good measurement.
 *
 * 99.7 until 2026-12-21, when the share measured 99.67% and "over 99.7%" had
 * become the over-claim in turn.
 */
export const ATTESTED_X_SHARE_PCT = '99.6';

/**
 * The reachability split: what happened to the X handles we resolved.
 *
 * ## Why these are here and not in the copy
 *
 * The counts above were centralised on 2026-08-20 after one figure became
 * three different numbers across five surfaces. The percentages beside them
 * were left as literals, and by 2026-09-01 the same shape had grown back: the
 * three shares were hand-typed in `lib/x-accounts.ts`, `lib/handle-reachability.ts`,
 * `lib/welcome-sequence.ts`, `app/llms.txt/route.ts`, `components/ReachabilityClaim.tsx`,
 * the README, two docs-site pages and two published posts. Every sweep moves
 * all three, so every sweep needed eleven hand edits that had to agree.
 *
 * `scripts/check-published-figures.ts` does verify each of them against
 * `x_accounts` to a 0.05 tolerance, so drift was caught. Caught is not the same
 * as prevented: the guard turns a silent lie into eleven chores, and the chore
 * is what makes people round rather than re-measure.
 *
 * Markdown surfaces still carry literals, because a `.md` cannot import a
 * constant. Those are exactly the ones the guard exists for.
 */
export const X_LIVE_PCT = '66.5';
export const X_SUSPENDED_PCT = '22.1';
export const X_UNCLAIMED_PCT = '11.4';

/**
 * The share that reaches nobody, derived rather than typed.
 *
 * It is suspended plus unclaimed and nothing else, so writing it by hand is
 * writing a number that must agree with two others and has no independent
 * source. `lib/x-accounts.ts` carried 30.3% as its own literal, which is
 * correct today and would survive unchanged the first time either input moved.
 *
 * Rounded to one decimal after adding, not before: 20.6 + 9.7 is
 * 30.299999999999997 in binary floating point, and `String()` of that is not a
 * figure anybody should publish.
 */
export const X_UNREACHABLE_PCT = (
  Math.round((Number(X_SUSPENDED_PCT) + Number(X_UNCLAIMED_PCT)) * 10) / 10
).toFixed(1);

/**
 * Supported EVM chains, genuinely derived. The comment here used to say
 * "derived, not counted by hand" over a hand-typed 'seven', which is how
 * adding a chain would have updated every derived list while this word
 * stayed wrong beside them.
 */
const COUNT_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
export const CHAIN_COUNT_WORD =
  COUNT_WORDS[SUPPORTED_CHAINS.length] ?? String(SUPPORTED_CHAINS.length);

/**
 * How many agents the DETECTOR knows about, from the catalog harvested out of
 * Virtuals and friends. A floor: the count only grows. Verified against the
 * live known_agents table 2026-08-22 and again 2026-09-16 (13,622).
 *
 * NOT the number of wallets in our own index that carry the flag. That is
 * `AGENT_WALLETS_FLAGGED` below, and on 2026-09-16 the two were 13,622 and 242,
 * a 56-fold gap. Both are true and they answer different questions: this is the
 * size of the list we match against, that is how many wallets we have actually
 * matched to it.
 *
 * Getting them the wrong way round is not cosmetic. `/llms.txt` published
 * "13,622+ wallets are flagged as belonging to AI agents", which is this
 * catalog wearing the other one's label, on the file answer engines read.
 */
export const KNOWN_AGENTS = '13,622';

/**
 * Wallets in the index carrying the agent flag: `social_graph.is_agent`.
 *
 * Small, and honest about it. A catalog of 13,622 agents only becomes a flagged
 * wallet when one of those agents turns up in a list somebody actually ran, so
 * this number tracks usage rather than the detector's reach.
 *
 * It exists chiefly so `/api/public-stats` can fall back to the SAME fact its
 * live branch returns. It used to fall back to `KNOWN_AGENTS`, so one endpoint
 * answered 242 or 13,622 under one key depending on which branch ran.
 *
 * 92 as of 2026-09-19, down from a live 260, because the agent-claim rule
 * withdrew the label from 168 wallets whose owners had attested an identity
 * that was not the agent's own. The figure went DOWN because the product got
 * more honest, not because the index shrank, and the wallets are still in
 * `known_agents`: the claim is true of the agent and false of that address.
 *
 * Note the constant said 242 while the live count was 260, so it had already
 * drifted before any of this. The checker's tolerance was absorbing it.
 *
 * 122 as of 2026-09-29. It had sat at 92 for ten days while the live count
 * moved to 116 and then 122, and nothing noticed, because the figures check
 * never declared it: `scripts/backfill-agent-claims.ts` said the check
 * compared it against `count(*) WHERE is_agent`, and no entry did. One does
 * now.
 *
 * 165 as of 2026-11-02. The Monday figures check measured 165 against 122
 * (26.1% off, over its 25% tolerance for this figure).
 *
 * 230 as of 2026-12-21, for the same reason (165 was 28.3% off).
 */
export const AGENT_WALLETS_FLAGGED = '230';
/** The same fact at display size, for stat tiles. */
export const KNOWN_AGENTS_SHORT = '13K+';

/**
 * The per-chain match rates, from the 44-collection measurement.
 *
 * These are not properties of the database, so no query can verify them
 * (`scripts/check-published-figures.ts` explains the class). They come from
 * measuring the collections recorded in `scripts/benchmark-collections.ts`
 * against the index alone with no external calls; the dated record is the table
 * in `docs-site/concepts/coverage.mdx`, and the figures check compares these
 * constants against that record and fails when the measurement is too old to
 * keep quoting.
 *
 * ## The 2026-12-21 rates are lower, and mostly because the sample changed
 *
 * The table of 2026-08-17 read Base 46.2%, Ethereum 16.6%, Robinhood 15.6%,
 * over 26 collections. Its Base contracts were never recorded, so no
 * like-for-like comparison exists for that row. On the 9 Ethereum and 9
 * Robinhood collections that were recorded, the index gave 17.9% and 14.2% on
 * 2026-12-21. The fall in the Ethereum row comes from adding nine large 2021
 * collections, which resolve at 8.5%.
 *
 * ## Say "the chain and the collection", never "the chain decides"
 *
 * The published copy said the chain moves the rate more than the collection
 * does. It does not: single collections ran from 0.6% to 86.0% on Base alone,
 * and Base without its one Farcaster-native collection is 26.0%.
 *
 * Percentages are of holders with an X or Farcaster account, the billable
 * predicate; `either_pct` is the campaign-planning number.
 *
 * `MEASURED_MATCH_RATE` in lib/packs.ts is a different measurement (matches
 * per submitted wallet on a random 2,000-holder sample of Ethereum and
 * Robinhood Chain, used for pack sizing) and deliberately stays separate: one
 * sizes a list whose chain nobody knows, this is what a chain's list will
 * match. `plannedMatchRate` there reads this table when the chain is known.
 */
export const CHAIN_MATCH_RATES_MEASURED_ON = '2026-12-21';
export const CHAIN_MATCH_RATES = {
  base: {
    collections: 8,
    holders: 100517,
    farcaster_pct: 36.0,
    x_pct: 27.9,
    either_pct: 38.3,
  },
  ethereum: {
    collections: 18,
    holders: 66076,
    farcaster_pct: 7.1,
    x_pct: 7.8,
    either_pct: 10.6,
  },
  robinhood: {
    collections: 18,
    holders: 29270,
    farcaster_pct: 10.9,
    x_pct: 12.1,
    either_pct: 14.9,
  },
} as const;

/**
 * The holders-weighted either-rate across all 44 collections. The honest
 * summary of the sample and a description of no collection in particular,
 * which is why the per-chain rows above travel with it everywhere it goes.
 */
export const CHAIN_MATCH_RATE_OVERALL_PCT = 25.4;

const CHAIN_ROWS = Object.values(CHAIN_MATCH_RATES);

/** The size of the sample behind the table, summed rather than restated. */
export const CHAIN_MATCH_SAMPLE_COLLECTIONS = CHAIN_ROWS.reduce(
  (n, c) => n + c.collections,
  0
);
export const CHAIN_MATCH_SAMPLE_HOLDERS = CHAIN_ROWS.reduce(
  (n, c) => n + c.holders,
  0
).toLocaleString('en-US');

/**
 * Lowest chain to highest, whole percents: "11-38%". Seven comparison pages
 * typed this by hand, so a new measurement would have left all seven behind.
 */
export const CHAIN_MATCH_RATE_RANGE = `${Math.round(
  Math.min(...CHAIN_ROWS.map((c) => c.either_pct))
)}-${Math.round(Math.max(...CHAIN_ROWS.map((c) => c.either_pct)))}%`;
