import { getDb } from '@/db';
import { sql } from 'drizzle-orm';
import { sendLifecycleEmail, type LifecycleEmailContent } from '@/lib/email';
import {
  INDEXED_WALLETS_OVER,
  X_HANDLES_RESOLVED,
  X_LIVE_PCT,
  X_SUSPENDED_PCT,
  X_UNCLAIMED_PCT,
  CHAIN_COUNT_WORD,
  ATTESTED_X_SHARE_PCT,
  CHAIN_MATCH_RATES,
  CHAIN_MATCH_SAMPLE_COLLECTIONS,
  CHAIN_MATCH_SAMPLE_HOLDERS,
} from '@/lib/public-figures';
import {
  PACKS,
  PACK_IDS,
  FREE_MATCHES_PER_WINDOW,
  FREE_WINDOW_DAYS,
  CREDIT_LIFETIME_MONTHS,
} from '@/lib/packs';

/**
 * The welcome sequence: five lifecycle emails from signup to the Trial ask.
 *
 * The copy is `docs/EMAIL-SEQUENCE.md`, approved by Jake on 2026-08-22, held
 * here verbatim (inline `**bold**` and `*italic*` markers render in the
 * lifecycle template). One email, one job, one CTA; email 5 is the only ask,
 * and its footnote promise ("no more sales email after this one") is kept by
 * the schedule itself: there is no email 6.
 *
 * ## Every sentence has to be true for the account it is sent to
 *
 * Rewritten on 2026-08-26, before a single welcome-4 went out (the first
 * cohort reaches day 9 on 2026-09-01). The reverse-lookup gate moved on
 * 2026-08-25: a caller with no credits now gets the wallet **count** and not
 * the addresses. The copy that sells that feature was written against the old
 * gate and was never reread, so welcome-4 offered a free reader two features
 * they cannot use and a button labeled "Run a free lookup" with nothing free
 * behind it. Nobody shipped a lie; a gate moved and one email stayed still.
 *
 * The rule that follows from it: a sequence email may only describe what its
 * reader can do. Every account here is on the free allowance by construction,
 * because the purchase rule in ELIGIBLE_USER exits anyone who bought. So a
 * credit-gated feature may be named as what credits buy (welcome-5's job) or
 * as the paid half of a split whose free half is the point (welcome-4's), and
 * never as something the reader is invited to go and try.
 *
 * Copy in this file is bound to the constants, not to the numbers they hold
 * today: `lib/public-figures.ts` for the index, `lib/packs.ts` for anything
 * priced. welcome-5 reads `PACKS[PACK_IDS[0]]` rather than naming a rung, so
 * the only sales email in the sequence cannot go on asking for a rung that
 * stopped being the entry.
 *
 * ## Who is enrolled
 *
 * Accounts created on or after SEQUENCE_START. The ~100 signups from before
 * are deliberately excluded: they are the relaunch campaign's audience
 * (scripts/relaunch-trial-grant.ts), and enrolling them here would send a
 * 200-day-old account five emails in two weeks. If the relaunch send is ever
 * abandoned, revisit the cutoff rather than quietly moving it.
 *
 * ## Exit rules
 *
 * A purchase (any credit lot) exits the sequence: the remaining emails sell
 * what the account already has. Opt-out exits everything, checked here as
 * well as enforced by sendLifecycleEmail's caller contract. Legacy tiers are
 * never enrolled.
 *
 * ## How a send is made at-most-once
 *
 * Two runners now select welcome-1: the five-minute first-touch cron and the
 * daily runner's day-0 safety net. claimAndSend takes the lifecycle_emails row
 * before it sends and writes confirmed_at after, so the unique on (user, key)
 * acts as the lock rather than recording a race after the fact, and a row
 * proves delivery rather than intent.
 *
 * One stated exception: a process killed between a successful send and the
 * confirm leaves a claim that reclaimStaleClaims frees after 15 minutes, and
 * that person receives the email twice. The window resolves in favour of
 * sending on purpose.
 *
 * A failed send is recorded on the row (attempts, failed_at, last_error) and
 * retried on an exponential backoff up to RETRY_CEILING, rather than deleted.
 * Deleting it put the account straight back into the eligible set, which the
 * five-minute cadence turns into an unbounded retry loop.
 *
 * ## Pacing
 *
 * The day gates make a missed cron day catch up without bunching: within a
 * single run of the daily runner a user gets at most one sequence email. That
 * is per run, not per day, and the two runners are separate runs: a user whose
 * welcome-1 is sent by the first-touch cron at 14:58 can receive welcome-2 from
 * the daily runner at 15:00 if they are already two days old, which happens
 * only to an account whose welcome-1 was delayed for two days by a failure.
 */
export const SEQUENCE_START = new Date('2026-08-23T00:00:00Z');

/** Sends per run, a circuit breaker rather than a quota. */
const MAX_SENDS_PER_RUN = 200;

/**
 * The five-minute runner's own cap, sized to its cadence rather than borrowing
 * the daily one.
 *
 * 200 sends at 600ms each is 120 seconds of sleeping alone, and the route's
 * maxDuration is 300. Add a slow provider and the run is killed partway, which
 * with claim-before-send leaves claims the reclaim has to collect 15 minutes
 * later. 100 still clears 28,800 welcome emails a day across 288 runs, which is
 * far more signups than this product will see, and it finishes in well under
 * half the budget.
 */
const FIRST_TOUCH_MAX_SENDS = 100;

/**
 * Stop sending and return cleanly before the platform kills the run. A clean
 * exit leaves no claim behind; a kill leaves one per interrupted send.
 */
const RUN_BUDGET_MS = 240_000;

/**
 * How long welcome-1 waits behind the magic link.
 *
 * Zero would be wrong. The account row is written at magic-link *verify*, so
 * an inline send puts welcome-1 in the inbox in the same second as the
 * sign-in link the person is still looking for, and the one email they need
 * competes with the one they did not ask for. Five minutes clears the link,
 * and it is long enough that most people have run their first lookup, which
 * is the state welcome-1's copy assumes.
 */
export const FIRST_TOUCH_DELAY_MINUTES = 5;

/**
 * What the sequence needs to know about the reader before it can write to them.
 *
 * Exactly one fact so far, and it is the one that decides whether half the
 * copy is true: an account holding a live lot is not spending the free
 * allowance, because `hasPaidAccess` is `!onFreeAllowance`.
 */
export interface WelcomeContext {
  holdsCredits: boolean;
}

interface WelcomeEmail {
  key: string;
  /** Days after signup this email becomes due. */
  day: number;
  /**
   * Static where the email says the same thing to everybody, a function where
   * it cannot.
   *
   * Gating is not an alternative for anything but the last email. A pass
   * demands that every earlier email was *delivered*, so skipping welcome-1
   * for a reader stops welcome-2 through welcome-5 from ever becoming due:
   * the account would receive nothing at all, which is the failure the
   * eligibility fix was made to end. Only welcome-5, with nothing after it,
   * can be withheld safely.
   *
   * So an email whose copy is false for a credit-holder has to adapt instead
   * (Bugbot, 2026-08-27, on welcome-1 telling a gifted account it has the
   * rolling free allowance).
   */
  content:
    LifecycleEmailContent | ((ctx: WelcomeContext) => LifecycleEmailContent);
}

/** Resolve an email's copy for one reader. */
export function contentFor(
  email: WelcomeEmail,
  ctx: WelcomeContext
): LifecycleEmailContent {
  return typeof email.content === 'function'
    ? email.content(ctx)
    : email.content;
}

const SITE = 'https://walletlink.social';

/**
 * The cheapest rung, read off the ladder rather than named.
 *
 * welcome-5 is the sequence's only ask, and it named `PACKS.trial` by hand from
 * the day it was written. That is correct today and correct only by
 * coincidence: it is right because Trial happens to be the first key, not
 * because anything made it so. Put a cheaper rung underneath and the only sales
 * email in the sequence goes on asking a first-time buyer for the second rung,
 * silently, with nothing failing and no diff touching this file.
 *
 * `PACK_IDS[0]` is the entry by construction (`PACK_IDS` is the key order of
 * `PACKS`, cheapest first), so the ask follows the ladder wherever it moves.
 * Every number welcome-5 prints comes from here: the price, the match count
 * and the name in the button. `scripts/check-invariants.ts` asserts the email
 * still names that rung.
 */
const ENTRY_PACK = PACKS[PACK_IDS[0]];

/** Dollars, for copy. Cents are the stored unit so Stripe can be compared. */
const ENTRY_PACK_PRICE = ENTRY_PACK.priceCents / 100;

export const WELCOME_EMAILS: WelcomeEmail[] = [
  {
    key: 'welcome-1',
    day: 0,
    content: (ctx: WelcomeContext) =>
      ctx.holdsCredits
        ? {
            /**
             * The same email, addressed to somebody who is not on the free
             * allowance.
             *
             * A live lot makes `hasPaidAccess` true, so every sentence about
             * "your 100 free matches" and "what credits add" is false for this
             * reader: they are spending a pack, and they already have the
             * features the other version is describing as the paid half.
             */
            subject: 'Your credits are ready. Here’s what they do.',
            paragraphs: [
              'Hey, thanks for signing up for walletlink.social. There are credits on your account already, so here’s what you can do with them.',
              `Upload a CSV of wallets, or paste a list. We resolve each wallet against an index of ${INDEXED_WALLETS_OVER} wallet identities and return the people: X handles and Farcaster accounts, ranked by holdings times reach.`,
              'A match is a wallet we resolve to an X or Farcaster account, and **wallets we can’t resolve cost nothing**, so a low-match list spends almost none of your balance. Your credits are what open the X list export, the priority score and follower counts, contract import, and the wallet addresses behind a handle. The CSV export was never behind that line and is yours either way, every row of it.',
            ],
            button: { label: 'Run a lookup', url: SITE },
            footnote: 'If anything is unclear, just reply to this email!',
          }
        : {
            subject: `Your first ${FREE_MATCHES_PER_WINDOW} matches are free`,
            paragraphs: [
              'Hey, thanks for signing up for walletlink.social. Here’s what you can do with it.',
              // "Paste a contract address" led this sentence until 2026-08-26, and
              // contract import is credit-gated (`contractLocked={!entitled}`): the
              // first instruction in the first email was the one thing the reader
              // could not do. Upload and paste are the free paths, so they lead.
              `Upload a CSV of wallets, or paste a list. We resolve each wallet against an index of ${INDEXED_WALLETS_OVER} wallet identities and return the people: X handles and Farcaster accounts, ranked by holdings times reach.`,
              // The last sentence is the boundary, and it belongs here rather than in
              // a later email. The allowance is a match count, `hasPaidAccess` is
              // binary, and an email that states only the first one lets a reader
              // infer that 100 free matches means 100 matches' worth of product.
              // Naming the paid half once, plainly, in the email that explains the
              // free half is cheaper than four later emails working around it.
              //
              // The CSV export is deliberately NOT in this list. `ExportButton` gates
              // the X list on `entitled` and hands everyone the CSV, every column of
              // it, so an earlier draft of this sentence saying "the exports" sold a
              // free feature as a paid one. Read the gate before naming a feature
              // here: two of the five in this sentence were wrong on the first pass.
              `You have ${FREE_MATCHES_PER_WINDOW} free matches in a rolling ${FREE_WINDOW_DAYS}-day window. A match is a wallet we resolve to an X or Farcaster account. **Wallets we can’t resolve cost nothing**, so a low-match list spends almost none of your allowance. The CSV export is yours either way, every row of it. What credits add is the X list export, the priority score and follower counts, contract import, and the wallet addresses behind a handle.`,
            ],
            button: { label: 'Run a lookup', url: SITE },
            footnote: 'If anything is unclear, just reply to this email!',
          },
  },
  {
    key: 'welcome-2',
    day: 2,
    content: {
      subject: 'What your chain says about your match rate',
      paragraphs: [
        'Most wallet tools quote one match rate. We quote *yours*.',
        `The chain and the collection both move the number. Measured across ${CHAIN_MATCH_SAMPLE_COLLECTIONS} collections and ${CHAIN_MATCH_SAMPLE_HOLDERS} holders: Base runs ${CHAIN_MATCH_RATES.base.either_pct}%, Ethereum ${CHAIN_MATCH_RATES.ethereum.either_pct}%. Typical tools publish rates in the low single digits. The full coverage breakdown is in our docs.`,
        'So before you plan a campaign, check the chain your holders live on. A Base list resolves about a third of its wallets to an X or Farcaster account, on average. An Ethereum list resolves fewer, and every one it resolves is labeled with the evidence behind it.',
      ],
      button: { label: 'Check your list', url: SITE },
      footnote:
        'You’re getting a short series of emails because you created a walletlink.social account. The unsubscribe link below stops them.',
    },
  },
  {
    key: 'welcome-3',
    day: 5,
    content: {
      subject: 'A handle that reaches nobody is not a match',
      paragraphs: [
        `Of ${X_HANDLES_RESOLVED} X handles we resolved, ${X_LIVE_PCT}% are live. ${X_SUSPENDED_PCT}% are suspended, and ${X_UNCLAIMED_PCT}% are names nobody holds any more.`,
        'A single coverage number counts all three groups. We label every match with its **reachability**, because a campaign sent to dead handles is obviously worse than a smaller campaign sent to real ones.',
        `The same rule applies to how a match is made. Over ${ATTESTED_X_SHARE_PCT}% of our X matches are links the owner published themselves: a Farcaster verification, an onchain record such as ENS, an attested social sign-in, or a manually verified record. Nothing is guessed from display names or bios.`,
      ],
      button: { label: 'See it on your list', url: SITE },
      footnote:
        'You’re getting a short series of emails because you created a walletlink.social account. The unsubscribe link below stops them.',
    },
  },
  {
    /**
     * The count is the email, and the addresses are the ask.
     *
     * The old draft sold reverse lookup and the priority column to an account
     * that could open neither, then labeled the button "Run a free lookup".
     * The subject asked "does that handle already hold your token?", which is
     * an address question: the reader could not answer it, and the fourth
     * paragraph half-admitted as much.
     *
     * The rewrite is the split `lib/reverse-access.ts` already ships and
     * `ReverseLookup.tsx` already prints above the input: free tells you how
     * many wallets carry a handle, credits tell you which ones. That count is
     * not a teaser. It is one indexed read we hand to strangers with no cookie
     * at all, and it answers the question a partnership or an allowlist
     * actually starts from.
     *
     * Priority is gone rather than reworded. It is credit-gated in
     * `ResultsTable.tsx` (`column-priority`), the ordering it drives is
     * already stated in welcome-1, and one email does one job.
     */
    key: 'welcome-4',
    day: 9,
    content: {
      subject: 'How many wallets are behind that handle?',
      paragraphs: [
        'A lookup runs in both directions, and the second direction is the one people miss.',
        // "none of your 100 free matches" and "the part credits buy" are both
        // written to somebody on the free allowance. For a credit-holder the
        // first names an allowance they are not spending and the second sells
        // them what they already hold, so the sentence states the free half
        // without claiming the reader is on it, and the ask becomes a
        // signpost.
        `**Reverse lookup**. Type an X handle or a Farcaster username and we tell you how many wallets in the index carry it. That count is free for everybody: it spends no credits and none of the ${FREE_MATCHES_PER_WINDOW}-match free allowance.`,
        'The number on its own is a real answer. Before a partnership, an allowlist or an airdrop, whether a person is attached to any wallet we hold, and to how many, is most of what you wanted to know. **Which** wallets, address by address, is what credits unlock.',
      ],
      button: { label: 'Look up a handle', url: SITE },
      footnote:
        'You’re getting a short series of emails because you created a walletlink.social account. The unsubscribe link below stops them.',
    },
  },
  {
    /**
     * The one ask, aimed at the rung a first purchase is actually made on.
     *
     * Every figure comes from ENTRY_PACK, so this email asks for whatever the
     * cheapest rung is rather than for the rung that was cheapest the day it
     * was written. The feature sentence is the reason the smallest pack is the
     * right ask: `hasPaidAccess` is binary, so the cheapest pack opens exactly
     * what the largest one opens, and the rungs differ only in how many
     * matches they hold.
     */
    key: 'welcome-5',
    day: 14,
    content: {
      subject: `${ENTRY_PACK.matches} matches, once: $${ENTRY_PACK_PRICE}`,
      paragraphs: [
        'If walletlink.social showed you real matches, here’s the price:',
        `The ${ENTRY_PACK.name} pack is $${ENTRY_PACK_PRICE}, once. It covers ${ENTRY_PACK.matches} matches (${ENTRY_PACK.fits.toLowerCase()}), and misses are still free. No subscription; credits last ${CREDIT_LIFETIME_MONTHS} months.`,
        `Any pack turns on the same things, so the cheapest one opens all of them: the X list export, the priority score and follower counts, the wallet addresses behind a handle, contract import on all ${CHAIN_COUNT_WORD} chains, deep scan with onchain ENS, and API access on the same credits. The CSV export was never behind this line and is not now. The larger packs hold more matches at a lower price each; they don’t hold more product.`,
        'If your free lookups showed few matches, don’t buy. That’s the honest read of your list, and it’s why we charge for matches instead of promises.',
      ],
      button: {
        label: `Buy the ${ENTRY_PACK.name} pack`,
        url: `${SITE}/pricing`,
      },
      footnote: 'You won’t get another sales email from us after this one.',
    },
  },
];

export interface WelcomeRunOutcome {
  due: number;
  sent: number;
  failed: number;
  byKey: Record<string, number>;
}

/**
 * Who the sequence may write to, as one fragment so the daily runner and the
 * five-minute first-touch runner cannot drift apart. Every exit rule in the
 * file header lives here: the cutoff, the opt-out, the legacy tiers, the
 * whitelist and the purchase.
 *
 * FIRST_TOUCH_DELAY_MINUTES belongs here rather than in the first-touch
 * runner, because it is a fact about the account and not about one cron. Held
 * only in the fast runner, the daily runner's day-0 pass still computed
 * `now() - 0 days`, so an account created at 14:59:30 got welcome-1 thirty
 * seconds later at 15:00, next to its own magic link: the exact collision the
 * delay exists to prevent. As a floor on eligibility no runner can reach a
 * person inside their first five minutes. For days 2 and up the day gate
 * dominates and this changes nothing.
 */
const ELIGIBLE_USER = sql`
  u.created_at >= ${SEQUENCE_START}
  AND u.created_at <= now() - make_interval(mins => ${FIRST_TOUCH_DELAY_MINUTES})
  AND u.email_opt_out = false
  AND u.tier NOT IN ('pro', 'unlimited')
  AND NOT EXISTS (
    SELECT 1 FROM whitelist w WHERE lower(w.email) = lower(u.email)
  )
  AND NOT EXISTS (
    SELECT 1 FROM credit_lots cl
    WHERE cl.user_id = u.id AND cl.amount_cents > 0
  )
`;

/**
 * Holding credits is not the same as having bought, and only one email cares.
 *
 * This test used to be `NOT EXISTS (... credit_lots ...)` with no amount, so
 * **any** lot ended the sequence, a hand-issued grant included.
 *
 * It has not cost anybody an email yet, and the reason is luck rather than
 * design: all 100 accounts the relaunch campaign granted a Trial pack to on
 * 2026-08-23 were created before `SEQUENCE_START`, so they were never in the
 * sequence for the grant to remove them from. Checked on 2026-08-27, before
 * this comment was written the other way round.
 *
 * The trap is live for the next grant. Gift a pack to an account inside the
 * window and the old predicate ends its onboarding silently, with nothing
 * failing and no diff: the account gets whatever campaign email came with the
 * gift and never hears from the sequence again. Those 100 lots had consumed 3
 * matches of 25,000 between them by 2026-08-27, so a granted account is
 * precisely the one that still needs onboarding.
 *
 * "Bought" is `amount_cents > 0`, the same test `getUserCohorts` uses and the
 * same sentence CHANGELOG uses for `bookSale`: a hand-issued credit is not a
 * sale.
 *
 * The sales email still has to stand down, and for a different reason: a live
 * lot makes `hasPaidAccess` true, so welcome-5's ask ("the cheapest pack opens
 * all of them") is addressed to somebody for whom they are already open. That
 * is a copy problem, not an eligibility one, so it is applied to that email
 * alone rather than to the sequence.
 */
const HOLDS_NO_CREDITS = sql`
  NOT EXISTS (SELECT 1 FROM credit_lots cl WHERE cl.user_id = u.id)
`;

/**
 * Emails whose copy assumes the reader cannot yet use the paid features.
 *
 * Keyed by the email's own key rather than by position, so reordering the
 * sequence cannot silently move the restriction onto a different email.
 */
const REQUIRES_NO_CREDITS = new Set(['welcome-5']);

/**
 * Selection asks whether an email was *delivered*, never whether a row exists.
 *
 * Once claimAndSend takes the row before sending, a bare `NOT EXISTS` reads an
 * in-flight claim as a completed send. The daily runner would then find no
 * welcome-1 pending, fall through to welcome-2, and deliver the second email
 * beside the first while the first was still leaving. The lowest-pending
 * ordering is the whole reason the daily runner loops in key order, so this is
 * the predicate that has to carry it.
 *
 * Selecting on `confirmed_at IS NOT NULL` holds that user at welcome-1 for the
 * run. If the other runner is mid-send, this run's INSERT loses the conflict
 * and sends nothing; if that send failed and released the claim, this run
 * retries it. Either way the user advances only after an email actually left.
 */
/**
 * How many times one email may be attempted before it is left for a person.
 *
 * Five, because the failures worth retrying are transient (a provider blip, a
 * timeout) and clear well inside five tries, while the failures that are not
 * (an unverified domain, a missing secret) never clear no matter how many
 * times they are asked. The ceiling is what turns the second kind from an
 * unbounded loop into a bounded, visible cost.
 */
const RETRY_CEILING = 5;

/** Backoff step, doubling per attempt: 10, 20, 40, 80 minutes. */
const RETRY_BACKOFF_BASE_MINUTES = 5;

/**
 * Exponential backoff on the attempt count, written against the row because
 * the delay has to grow with that row's own attempts. `power` returns double
 * precision and make_interval takes an integer, so the cast is required.
 *
 * Two spellings of one rule, differing only in the alias: the claim addresses
 * the table it is upserting into, the selection addresses its correlated `le`.
 */
const RETRY_BACKOFF = sql`make_interval(mins => (${RETRY_BACKOFF_BASE_MINUTES} * power(2, lifecycle_emails.attempts))::int)`;
const RETRY_BACKOFF_LE = sql`make_interval(mins => (${RETRY_BACKOFF_BASE_MINUTES} * power(2, le.attempts))::int)`;

/**
 * A row that blocks selection this run, for any of four reasons: it was
 * delivered, another runner holds it right now, it has used up RETRY_CEILING,
 * or its backoff has not elapsed yet.
 *
 * Selection and the claim's DO UPDATE have to agree. If selection were looser,
 * every tick would pick users the claim then refuses; if it were tighter, a
 * retry would never be offered. Both are written from the same four states, so
 * a user reaches sendLifecycleEmail exactly when the row says they should.
 */
const NOT_SENDABLE = sql`(
  le.confirmed_at IS NOT NULL
  OR le.failed_at IS NULL
  OR le.attempts >= ${RETRY_CEILING}
  OR le.failed_at >= now() - ${RETRY_BACKOFF_LE}
)`;

type SendOutcome = 'sent' | 'claimed-elsewhere' | 'failed';

/**
 * How long a claim may sit unredeemed before it is treated as abandoned.
 * Comfortably above the route's maxDuration of 300s, so a slow run in
 * progress is never mistaken for a dead one.
 */
const CLAIM_RECLAIM_MINUTES = 15;

/**
 * Delete claims that were taken and never confirmed.
 *
 * claimAndSend deletes its own claim when the send *returns* a failure, but it
 * cannot delete anything when the process does not return at all: a timeout, an
 * OOM or a deploy between the INSERT and the send leaves a row that every
 * runner reads as "already emailed". Nothing retries it and nobody is told.
 * That is the one failure mode claim-before-send introduced, and this is its
 * counterweight.
 *
 * The residual risk is deliberate and the other way round: if the process dies
 * after the send succeeded but before confirmed_at was written, the reclaim
 * frees the row and the person receives that email twice. One duplicate
 * greeting is a better failure than a welcome email that silently never
 * arrives, so the window resolves in favour of sending.
 */
async function reclaimStaleClaims(
  db: NonNullable<ReturnType<typeof getDb>>
): Promise<number> {
  /**
   * Scoped to this sequence's own keys, and that scope is load-bearing.
   *
   * lifecycle_emails is a shared ledger: the relaunch campaign writes to it
   * under its own key. An unscoped delete would treat any other sender's row
   * as an abandoned claim of ours, remove it, and let that campaign re-send to
   * accounts it had already mailed. A reclaim may only ever collect claims the
   * runner that reclaims could itself have taken.
   *
   * `failed_at IS NULL` keeps it off recorded failures. Those rows are also
   * unconfirmed, but they are a retry schedule rather than an abandoned claim,
   * and deleting one would reset its attempt count and restart the loop this
   * whole mechanism exists to bound.
   *
   * `sql.param(...)::text[]` and not a bare array. Drizzle expands a plain JS
   * array into one placeholder per element, so `ANY($1, $2, ...)` reaches
   * Postgres as "op ANY/ALL (array) requires array on right side" and the
   * statement throws. This runs first in both crons with nothing catching it,
   * so the bare form would have failed every run before a single send. It is
   * the same binding lib/x-accounts.ts and lib/clanker.ts already use.
   */
  const reclaimed = (await db.execute(sql`
    DELETE FROM lifecycle_emails
    WHERE confirmed_at IS NULL
      AND failed_at IS NULL
      AND email_key = ANY(${sql.param(WELCOME_EMAILS.map((e) => e.key))}::text[])
      AND sent_at < now() - make_interval(mins => ${CLAIM_RECLAIM_MINUTES})
    RETURNING id
  `)) as unknown as { rows: Array<{ id: string }> };
  if (reclaimed.rows.length > 0) {
    console.warn(
      `reclaimed ${reclaimed.rows.length} abandoned lifecycle claim(s)`
    );
  }
  return reclaimed.rows.length;
}

/**
 * Take the row, then send.
 *
 * Both runners select welcome-1, and at 15:00 UTC they select it in the same
 * second. The unique on (user_id, email_key) already makes the *row*
 * at-most-once, but the row was written after the send, so two runners racing
 * delivered twice and inserted once: the constraint was recording the race,
 * not preventing it. Inserting first turns that unique into the lock. The
 * loser's INSERT hits the conflict, returns no row, and it does not send.
 *
 * ## Why a failure is written down instead of erased
 *
 * The first version deleted its claim when a send failed, which put the
 * account back in exactly the state that made it eligible. Under one daily
 * cron that was a retry a day. Under the five-minute runner it is 288 a day,
 * per account, forever, for any failure that does not fix itself: an
 * unverified sending domain, a rotated EMAIL_UNSUBSCRIBE_SECRET, a provider
 * outage. Nothing counted the attempts, so nothing could ever give up, and
 * `isEmailConfigured` only checks RESEND_API_KEY, so a whole class of
 * permanent refusal passes the route's precondition and lands in that loop.
 *
 * So the row stays and records the failure. The conflict target does double
 * duty: a fresh account inserts, and a previously failed one is re-taken by
 * the DO UPDATE, but only once its backoff has elapsed and only while it is
 * under RETRY_CEILING. A row held by another runner right now (unconfirmed,
 * not failed) matches neither and is left alone, which is the same mutual
 * exclusion the plain insert gave.
 *
 * The ceiling is the part that matters. A permanently broken configuration
 * costs RETRY_CEILING attempts per account and then stops, leaving a row a
 * person can see, rather than an unbounded loop against the provider.
 */
async function claimAndSend(
  db: NonNullable<ReturnType<typeof getDb>>,
  userId: string,
  email: string,
  emailKey: string,
  content: LifecycleEmailContent
): Promise<SendOutcome> {
  const claim = (await db.execute(sql`
    INSERT INTO lifecycle_emails (user_id, email_key, attempts)
    VALUES (${userId}, ${emailKey}, 1)
    ON CONFLICT (user_id, email_key) DO UPDATE
      SET sent_at    = now(),
          attempts   = lifecycle_emails.attempts + 1,
          failed_at  = NULL,
          last_error = NULL
      WHERE lifecycle_emails.confirmed_at IS NULL
        AND lifecycle_emails.failed_at IS NOT NULL
        AND lifecycle_emails.attempts < ${RETRY_CEILING}
        AND lifecycle_emails.failed_at < now() - ${RETRY_BACKOFF}
    RETURNING id
  `)) as unknown as { rows: Array<{ id: string }> };

  if (claim.rows.length === 0) return 'claimed-elsewhere';

  const result = await sendLifecycleEmail(email, content);
  if (result.success) {
    // The row is now proof of delivery rather than of intent.
    await db.execute(sql`
      UPDATE lifecycle_emails
      SET confirmed_at = now()
      WHERE user_id = ${userId} AND email_key = ${emailKey}
    `);
    return 'sent';
  }

  await db.execute(sql`
    UPDATE lifecycle_emails
    SET failed_at = now(), last_error = ${result.error ?? 'unknown'}
    WHERE user_id = ${userId} AND email_key = ${emailKey}
  `);
  console.error(
    `welcome ${emailKey} failed for user ${userId}: ${result.error}`
  );
  return 'failed';
}

/**
 * Welcome-1 only, hourly, for accounts that cleared
 * FIRST_TOUCH_DELAY_MINUTES. Every five minutes until STA-77, which slowed it
 * so the database can suspend: welcome-1 now lands 5 to 65 minutes after
 * signup. The daily runner still has a day-0 pass and is
 * left in place as the safety net: if this route stops, the first email is
 * late rather than lost, and claimAndSend keeps the overlap from doubling.
 */
export async function runWelcomeFirstTouch(): Promise<WelcomeRunOutcome> {
  const db = getDb();
  if (!db) return { due: 0, sent: 0, failed: 0, byKey: {} };

  await reclaimStaleClaims(db);

  const first = WELCOME_EMAILS[0];

  const rows = (await db.execute(sql`
    SELECT u.id AS "userId", u.email,
           EXISTS (
             SELECT 1 FROM credit_lots cl WHERE cl.user_id = u.id
           ) AS "holdsCredits"
    FROM users u
    WHERE ${ELIGIBLE_USER}
      AND NOT EXISTS (
        SELECT 1 FROM lifecycle_emails le
        WHERE le.user_id = u.id AND le.email_key = ${first.key}
          AND ${NOT_SENDABLE}
      )
    ORDER BY u.created_at
    LIMIT ${FIRST_TOUCH_MAX_SENDS}
  `)) as unknown as {
    rows: Array<{ userId: string; email: string; holdsCredits: boolean }>;
  };

  const outcome: WelcomeRunOutcome = {
    due: rows.rows.length,
    sent: 0,
    failed: 0,
    byKey: {},
  };

  const startedAt = Date.now();
  for (const r of rows.rows) {
    if (Date.now() - startedAt > RUN_BUDGET_MS) {
      console.warn('welcome first-touch stopped on the run budget');
      break;
    }
    const result = await claimAndSend(
      db,
      r.userId,
      r.email,
      first.key,
      contentFor(first, { holdsCredits: r.holdsCredits })
    );
    if (result === 'sent') {
      outcome.sent += 1;
      outcome.byKey[first.key] = (outcome.byKey[first.key] ?? 0) + 1;
    } else if (result === 'failed') {
      outcome.failed += 1;
    }
    // Resend's default rate limit is 2 requests per second.
    await new Promise((r) => setTimeout(r, 600));
  }

  return outcome;
}

export async function runWelcomeSequence(): Promise<WelcomeRunOutcome> {
  const db = getDb();
  if (!db) return { due: 0, sent: 0, failed: 0, byKey: {} };

  await reclaimStaleClaims(db);

  /**
   * One pass per email, lowest number first, and each pass demands that every
   * earlier email was *delivered*.
   *
   * That second half is not decoration. While selection asked only whether a
   * row existed, an undelivered welcome-1 still held the user on the first
   * pass, so they could never reach the second. Once selection started asking
   * whether the row was sendable, a welcome-1 that was backing off or
   * exhausted stopped matching that pass, the user fell through to welcome-2,
   * and they would have received the second email of a sequence whose first
   * email never arrived. The hold has to be stated rather than inherited from
   * the shape of another predicate.
   *
   * `delivered among the earlier keys = index` is the whole rule. At index 0
   * the array is empty and the count is 0, so it is vacuously true; at index 3
   * it demands welcome-1, welcome-2 and welcome-3 all confirmed. Exactly one
   * index can satisfy it for a given user, which is what makes the pacing
   * below a safety net rather than the mechanism.
   */
  const due: Array<{
    userId: string;
    email: string;
    key: string;
    holdsCredits: boolean;
  }> = [];
  for (const [index, e] of WELCOME_EMAILS.entries()) {
    const earlierKeys = WELCOME_EMAILS.slice(0, index).map((p) => p.key);
    const rows = (await db.execute(sql`
      SELECT u.id AS "userId", u.email,
             EXISTS (
               SELECT 1 FROM credit_lots cl WHERE cl.user_id = u.id
             ) AS "holdsCredits"
      FROM users u
      WHERE ${ELIGIBLE_USER}
        AND ${REQUIRES_NO_CREDITS.has(e.key) ? HOLDS_NO_CREDITS : sql`TRUE`}
        AND u.created_at <= now() - make_interval(days => ${e.day})
        AND (
          SELECT count(*) FROM lifecycle_emails prev
          WHERE prev.user_id = u.id
            AND prev.email_key = ANY(${sql.param(earlierKeys)}::text[])
            AND prev.confirmed_at IS NOT NULL
        ) = ${index}
        AND NOT EXISTS (
          SELECT 1 FROM lifecycle_emails le
          WHERE le.user_id = u.id AND le.email_key = ${e.key}
            AND ${NOT_SENDABLE}
        )
      ORDER BY u.created_at
    `)) as unknown as {
      rows: Array<{ userId: string; email: string; holdsCredits: boolean }>;
    };
    for (const r of rows.rows) {
      // Belt and braces: the predicate above already admits a user to at most
      // one pass, so this can no longer fire. It stays because it is cheap and
      // because the last two bugs here were both a user reaching two passes.
      if (!due.some((d) => d.userId === r.userId)) {
        due.push({
          userId: r.userId,
          email: r.email,
          key: e.key,
          holdsCredits: r.holdsCredits,
        });
      }
    }
  }

  const outcome: WelcomeRunOutcome = {
    due: due.length,
    sent: 0,
    failed: 0,
    byKey: {},
  };

  for (const d of due.slice(0, MAX_SENDS_PER_RUN)) {
    const email = WELCOME_EMAILS.find((e) => e.key === d.key)!;
    const result = await claimAndSend(
      db,
      d.userId,
      d.email,
      d.key,
      contentFor(email, { holdsCredits: d.holdsCredits })
    );
    if (result === 'sent') {
      outcome.sent += 1;
      outcome.byKey[d.key] = (outcome.byKey[d.key] ?? 0) + 1;
    } else if (result === 'failed') {
      outcome.failed += 1;
    }
    // Resend's default rate limit is 2 requests per second.
    await new Promise((r) => setTimeout(r, 600));
  }

  return outcome;
}
