import { CHAIN_MATCH_RATES } from '@/lib/public-figures';

/**
 * What we sell, in one place.
 *
 * ## Why packs and not a subscription
 *
 * Measured on 2026-08-20, across the product's whole history: 95 of 100
 * identified people were active in exactly one calendar month and never
 * returned, and 104 of 110 person-months consumed under 1,000 wallets. A
 * monthly plan against that distribution posts roughly 95% logo churn at month
 * two, which is nine to twenty-five times worse than the worst benchmark bucket
 * for companies with no annual option. Billing monthly does not create a
 * monthly need; it just adds a cancellation to the end of a one-month
 * relationship.
 *
 * Packs also keep Stripe on `mode: 'payment'`. No customer portal, no dunning,
 * no proration, no subscription lifecycle, and no revocation path to build,
 * which is the single largest piece of unscoped work a subscription would have
 * required against a codebase where `provisionPaidCheckout` is deliberately
 * one-directional.
 *
 * ## Why the unit is a match
 *
 * A match is a wallet we resolved to an X handle or a Farcaster account: the
 * same predicate as `lookup_jobs.any_social_found`. Misses cost the buyer
 * nothing.
 *
 * This is the pricing position and it exists because of a real number. The
 * median hit rate on a real list is 2.7%, and 29 of 64 real-list jobs returned
 * under 2%. Charging by submitted wallet bills people for our coverage gaps.
 * Charging by match makes the weakest number in the product irrelevant to what
 * anyone pays, and it is the only version of "we do not guess" that reaches the
 * invoice.
 *
 * ## Why these boundaries
 *
 * Every one is anchored to observed usage rather than to a round number.
 * `scripts/analyse-pack-fit.ts` recomputes the anchors against live data.
 */

/**
 * Matches per submitted wallet: the share of a list that resolves to an X or
 * Farcaster account, which is what a pack is billed in. Measured 2026-12-21 on
 * a random 2,000 holders across 18 collections, 95% CI 13.0-16.1%
 * (`scripts/benchmark-pipeline-sample.ts`). Used to size a list against a
 * pack; never used to bill.
 *
 * Until 2026-12-21 this was 0.237, and that was the wrong rate rather than an
 * old one: the August sample's share with ANY identity, so it counted ENS,
 * Lens and GitHub rows that cost nothing. Every estimate built on it told
 * buyers a pack covered fewer wallets than it does (STA-81).
 */
export const MEASURED_MATCH_RATE_PCT = 14.5;
export const MEASURED_MATCH_RATE = MEASURED_MATCH_RATE_PCT / 100;

/**
 * The rate to plan a list with, given the chain its holders came from.
 *
 * Only a chain that matches MORE than the general rate moves it. The sample
 * behind `MEASURED_MATCH_RATE` holds no Base collections, and a Base list
 * matches at more than twice that rate, so the general rate would fill a
 * Trial pack with a Base import that matches far more than it can open. A
 * chain below it keeps the general rate: that error leaves credits over.
 */
export function plannedMatchRate(chain?: string | null): number {
  const measured =
    chain && Object.hasOwn(CHAIN_MATCH_RATES, chain)
      ? CHAIN_MATCH_RATES[chain as keyof typeof CHAIN_MATCH_RATES].either_pct /
        100
      : 0;
  return Math.max(MEASURED_MATCH_RATE, measured);
}

export type PackId = 'trial' | 'campaign' | 'scale' | 'index';

export interface Pack {
  id: PackId;
  name: string;
  /** Cents, so this can be compared with Stripe without a float. */
  priceCents: number;
  /** Matches granted. */
  matches: number;
  /** Why this rung exists, shown in the pricing UI. */
  fits: string;
  /** The env var holding the Stripe Price id. */
  priceEnvVar: string;
}

export const PACKS: Record<PackId, Pack> = {
  trial: {
    id: 'trial',
    name: 'Trial',
    priceCents: 2900,
    matches: 250,
    // ~1,720 wallets at the measured rate. The modal person-month consumed
    // under 1,000 wallets, so this covers a first purchase with room.
    fits: 'One list, once',
    priceEnvVar: 'STRIPE_PRICE_PACK_TRIAL',
  },
  campaign: {
    id: 'campaign',
    name: 'Campaign',
    priceCents: 9900,
    matches: 1500,
    // Keeps the $99 headline buyers have already seen on five comparison pages.
    fits: 'An airdrop or NFT collection',
    priceEnvVar: 'STRIPE_PRICE_PACK_CAMPAIGN',
  },
  scale: {
    id: 'scale',
    name: 'Scale',
    priceCents: 29900,
    matches: 6000,
    // ~41,400 wallets, which is 3.1x the largest job ever run (13,294). A real
    // campaign should be one purchase, not a decision about how to split it.
    fits: 'Several lists, or one large one',
    priceEnvVar: 'STRIPE_PRICE_PACK_SCALE',
  },
  index: {
    id: 'index',
    name: 'Index',
    priceCents: 89900,
    matches: 25000,
    // 2x the largest single person-month observed.
    fits: 'Agencies and repeat work',
    priceEnvVar: 'STRIPE_PRICE_PACK_INDEX',
  },
};

export const PACK_IDS = Object.keys(PACKS) as PackId[];

/**
 * What a match costs in this pack, against the cheapest pack as the baseline.
 *
 * The cards showed price and match count and left the buyer to divide. Nobody
 * divides: the ladder reads as "bigger number, bigger price" when it is
 * actually a steep discount, 11.6 cents a match on Trial against 3.6 on Index.
 * Campaign alone is 43% cheaper per match than Trial, which is the single fact
 * most likely to move somebody off the smallest pack, and it was invisible.
 *
 * Derived, never typed. `PACKS` is the only place a price lives (CLAUDE.md), so
 * a discount written by hand would be a second price sheet free to drift from
 * the first the moment either number changed.
 *
 * Returns 0 for the baseline pack itself rather than a misleading "0% off", and
 * callers are expected to render nothing at 0.
 */
export function savingsVsSmallestPack(id: PackId): number {
  // The BASELINE is the WORST per-match rate, which is the smallest pack, not
  // the best one: the number a buyer wants is what they save by moving up.
  const baseline = PACK_IDS.reduce((a, b) =>
    PACKS[a].priceCents / PACKS[a].matches >=
    PACKS[b].priceCents / PACKS[b].matches
      ? a
      : b
  );
  const base = PACKS[baseline].priceCents / PACKS[baseline].matches;
  const here = PACKS[id].priceCents / PACKS[id].matches;
  return Math.round((1 - here / base) * 100);
}

/** Cents per match, for the per-unit line under a pack's price. */
export function centsPerMatch(id: PackId): number {
  return PACKS[id].priceCents / PACKS[id].matches;
}

export function isPackId(value: string): value is PackId {
  return value in PACKS;
}

/**
 * Credits live twelve months from purchase.
 *
 * Long enough that the observed usage shape, a burst and then nothing for
 * months, never loses anyone their credits: the largest gap between two runs by
 * the same person in the whole dataset is well inside a year. Matches the
 * longest expiry found among comparable vendors (Nansen and Hunter both use
 * twelve months) rather than the thirty-day sweep that Apollo, Clearbit and
 * Dropcontact use, which on this distribution would expire almost every credit
 * anyone bought.
 */
export const CREDIT_LIFETIME_DAYS = 365;

/**
 * The lifetime as copy displays it. Derived, so no surface can say a number
 * of months that stopped matching the constant that actually expires lots.
 */
export const CREDIT_LIFETIME_MONTHS = Math.round(CREDIT_LIFETIME_DAYS / 30.44);

/**
 * The free allowance: matches per rolling 30 days, cumulative and account-wide.
 *
 * **Cumulative is the point.** Free was 500 wallets per lookup with unlimited
 * lookups and no cumulative quota, so the largest job in the product's history
 * (13,294 wallets) split into 27 free uploads, and the median job of 300 fitted
 * whole. Nothing the product has ever done needed paying for, which is the
 * likeliest reason 102 accounts produced one sale. A per-lookup cap punishes
 * the honest user and rewards splitting a file; a rolling cumulative one makes
 * splitting pointless.
 *
 * 100 matches is roughly 690 submitted wallets at the measured rate, so it
 * covers the 500-per-lookup people already know, while ending the unlimited
 * part.
 */
export const FREE_MATCHES_PER_WINDOW = 100;
export const FREE_WINDOW_DAYS = 30;

/**
 * A submission may be at most this many times the caller's remaining matches.
 *
 * "You only pay for matches" is exploitable without it: submit a million junk
 * addresses, match nothing, pay nothing, and burn our upstream credits. At the
 * measured 14.5% rate a real list needs about 6.9x, and an Ethereum list at
 * 10.6% needs about 9.4x, so 10x clears both. A list that matches below 10%
 * can meet it before the credits run out.
 *
 * It is a guard against enumeration, not a quota, which is why it is generous.
 *
 * Its generosity is also, exactly, the room a pack used to be overspent in,
 * and the two facts are the same arithmetic read twice: 10x wallets at the
 * measured rate is 1.45x the matches. A Trial holder could submit 2,500
 * wallets against 250 matches, resolve about 363, and be shown every one. So
 * this bound answers "is this list real", and `deliverableMatches` below
 * answers "what has this account paid for". Letting one number answer both
 * questions is what made the second one unanswered.
 */
export const SUBMISSION_MULTIPLIER = 10;

/**
 * Matches delivered past the balance before the rest is locked.
 *
 * A match rate is unknowable before the job runs, so a list sized honestly
 * against a pack can still overshoot it, and locking the 251st match on a
 * 250-match pack would punish somebody for arithmetic they could not have
 * done. This is the width of that near-miss: generous enough that nobody
 * meets the gate by bad luck, small enough that it cannot be farmed.
 *
 * It is a fraction of the REMAINING balance rather than of the pack, so it
 * shrinks as the pack is spent and a nearly empty account cannot use it to
 * pull another list through.
 */
export const GOODWILL_OVERAGE_RATE = 0.1;

/**
 * Matches this balance is expected to produce from `walletCount` wallets.
 *
 * The one place the measured rate is turned into an expectation, so the buy
 * modal, the submit warning and the contract importer cannot disagree about
 * what a list will cost. It is an estimate and is never billed: billing
 * counts matches that actually resolved.
 */
export function expectedMatches(
  walletCount: number,
  chain?: string | null
): number {
  return Math.ceil(Math.max(0, walletCount) * plannedMatchRate(chain));
}

/**
 * Wallets this many matches is expected to cover, the inverse of the above.
 *
 * The contract importer asks this rather than `SUBMISSION_MULTIPLIER`,
 * because "how many holders can this pack pay for" and "is this caller
 * enumerating us" are different questions and the importer was answering the
 * wrong one. Filling to the enumeration ceiling put every contract import on
 * the worst case by construction rather than by accident.
 */
export function walletsCoveredBy(
  matches: number,
  chain?: string | null
): number {
  return Math.floor(Math.max(0, matches) / plannedMatchRate(chain));
}

/**
 * How many of `matches` this account may be shown, balance plus the near-miss
 * margin. Anything past it is locked rather than given away.
 */
export function deliverableMatches(available: number): number {
  const balance = Math.max(0, available);
  return balance + Math.ceil(balance * GOODWILL_OVERAGE_RATE);
}

/**
 * The enumeration ceiling on legacy Unlimited accounts.
 *
 * One account bought "$249 one-time for unlimited wallets forever", a phrase
 * that was published in `app/layout.tsx` schema.org structured data and on
 * five comparison pages until packs replaced it in August 2026. It is
 * honoured: no metering, no expiry, no migration, and the API stays.
 *
 * This is the one condition, and it is deliberately set where it can only ever
 * catch enumeration of the index rather than use of the product. The index
 * holds 1.15M wallets with an X handle; the largest job anybody has ever run is
 * 13,294 wallets. A day that submits more than this is not a customer running
 * campaigns, and nothing a real user does gets near it.
 *
 * Recorded honestly: a cap is a condition attached to a promise that was sold
 * without one. It is set at 75x the largest real job for that reason.
 */
export const LEGACY_UNLIMITED_DAILY_WALLETS = 1_000_000;

/**
 * What the onchain rail sells, kept out of `PACKS` on purpose.
 *
 * `PACKS` is not just a price list. `PACK_IDS` drives the pricing grid, the
 * upgrade modal, the schema.org offers in `app/layout.tsx`, `llms.txt`, the
 * public price endpoint and nine comparison-page renders, and a fifth key
 * would appear in all of them without anybody choosing to put it there. The
 * Agent pack is priced for a machine that pays in USDC with no account, and
 * showing it beside Trial on a pricing page is exactly the cannibalisation it
 * has to avoid: it is a tenth the price of the cheapest card purchase.
 *
 * Separation is the gate. `app/api/checkout/route.ts` resolves a Stripe price
 * from `PACKS[id]`, so an id that is not in `PACKS` cannot be bought with a
 * card, and no filter has to be remembered anywhere. A surface that should
 * advertise this pack imports it explicitly, which is one deliberate line
 * rather than eight places agreeing not to show it.
 */
export type X402PackId = 'agent';

export const X402_PACKS: Record<
  X402PackId,
  Omit<Pack, 'id' | 'priceEnvVar'> & { id: X402PackId }
> = {
  agent: {
    id: 'agent',
    name: 'Agent',
    /**
     * $1, and the point is the per-address number rather than the headline.
     *
     * 12 matches is about 83 submitted addresses at the measured 14.5%
     * rate, which covers one full `/v1/batch` call of 50: the smallest
     * purchase that still lets a machine do a whole unit of work. At $0.0121
     * an address it undercuts the nearest comparable per-request
     * wallet-profile service by roughly 4x, which is the entire reason this
     * rail exists.
     *
     * It prices above Campaign per match, correctly, because it is
     * zero-commitment, and below Trial per match, correctly, because it is
     * far smaller.
     */
    priceCents: 100,
    matches: 12,
    fits: 'One batch call, no account',
  },
};

/** Whether an id names something the onchain rail sells. */
export function isX402PackId(value: string): value is X402PackId {
  return Object.prototype.hasOwnProperty.call(X402_PACKS, value);
}

/**
 * The most Agent packs one settlement may buy (docs/AGENT-SYSTEM.md, gap 18).
 *
 * Quantity scales the pack linearly: N packs cost N times the price and grant
 * N times the matches, with no volume discount, so the per-match price the
 * Agent pack was positioned at (above Campaign, below Trial) holds at every
 * quantity. 25 caps a single settlement at $25 and 300 matches: enough that an
 * agent with a real list stops paying a signature per $1, small enough that
 * the rail stays the small-ticket machine rail rather than a discount route
 * around the card packs.
 */
export const X402_MAX_QUANTITY = 25;

/**
 * Every Nth settled purchase from the same wallet grants one bonus Agent pack
 * of matches (gap 18: spend-based accretion, principle 7).
 *
 * Keyed strictly on the single wallet's settled history: a settlement is a
 * `credit_lots` row with a settlement id naming that wallet, so bonus lots
 * (which have no settlement id) never count toward the next bonus, and a
 * replayed authorization cannot add a row (the settlement id is unique).
 * Farming it means making nine real paid settlements per free pack, which is
 * just buying at a 10% discount from wallet number one.
 */
export const X402_LOYALTY_EVERY_N = 10;
