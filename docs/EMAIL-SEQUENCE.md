# Lifecycle email: the relaunch campaign and the welcome sequence

Status: **pipeline built (2026-08-22), relaunch campaign sent (2026-08-23).**
The unsubscribe endpoint, opt-out column, send ledger and lifecycle sender are
in code. The relaunch campaign script ran on 2026-08-23: 100 accounts granted
and emailed, recorded in full below. The welcome sequence is live for new
signups; its own status block follows.

## Email 0: the relaunch Trial grant (one-off campaign)

`scripts/relaunch-trial-grant.ts` grants the Trial pack (250 matches, $0)
to every account that never bought, then tells them by email. Dry run by
default; `--to <email>` sends one preview with no grant; `--send` executes.
Idempotent at both steps (synthetic payment id on the grant, the
`lifecycle_emails` unique on the send). The copy lives in the script and
passed its own 7-critical-readers pass. Eligibility excludes legacy tiers,
opt-outs, and anyone already holding any credit lot.

Run order before the first send: `scripts/migrate-email-lifecycle.ts`, then
`scripts/migrate-grant-readonly.ts`, then `scripts/migrate-lifecycle-claim.ts`
and `scripts/migrate-lifecycle-retry.ts`, set `EMAIL_UNSUBSCRIBE_SECRET` in both
.env.local and Vercel, then `--to` a test address, then `--send`.

**The relaunch campaign has been sent.** 100 accounts were granted a trial lot
and emailed on 2026-08-23. The signup cutoff excludes those accounts. A gift
on its own does not end the current sequence.

Both records of that send were wrong afterwards, for different lengths of time:
CHANGELOG.md for a day, and the status block at the top of this file until
2026-08-26, when the gate review below found it still reading "has not been
sent" twenty lines above the paragraph saying it had. A status line is read as
the current state of the world by anyone who reads no further, so it has to be
corrected on the day the state changes, not contradicted further down.

# Welcome sequence

The sequence is live. This snapshot records the December 24 revision.
The August 22 and September 18 approvals refer to earlier versions.
Keep the existing voice, including contractions and curly apostrophes.
The separate founder check-in, offers, sign-in emails and checkout are
outside this revision.

**A gate change is a copy change.** A PR that moves what a free account may do
must reread the lifecycle copy that sells the feature it moved, and fix it in
the same PR. That covers a `hasPaidAccess` call, an `entitled` prop, a `gate=`
on a locked column or cell, and the rule in `lib/reverse-access.ts`.

The count became free in August. An earlier draft still sent readers to
two features that required credits. Free API keys are another reason to
review the copy when access changes. The August review also retired an
unsourced industry comparison. Use the reader’s own list to estimate
matches and keep the published figures tied to `lib/public-figures.ts`.

## Shared email layout

The welcome sequence, sign-in link and purchase confirmation share one HTML
layout. The subject is the visible heading. A decorative mark sits beside the
text wordmark. Keep the action and the footer legible with images off and on a
narrow screen. Lifecycle messages keep their unsubscribe link. Authentication
messages repeat the same link in full so readers can copy it. Plain text,
delivery rules and the separate founder note stay independent of this layout.

## What the reader receives

Each email has one action. The first explains how to count matches even if
the reader already ran a list. Day 2 offers a free API key and an estimate.
Day 5 distinguishes a match from reachability. Day 9 explains how to count
wallets behind one handle. Day 14 is the only pack comparison.

The first email opens the uploader. The fourth opens Reverse lookup.
An explicit link to either form takes priority over job recovery. In a tab
already showing restored results, Back returns to them even if a file
fails to parse. Accepting a new list or showing new reverse results
replaces the previous lookup. The estimate link opens local request preparation.
Running the example requires an API key.

`lib/welcome-sequence.ts` is the source of the messages. Keep this record
and the gates in sync. The copy uses the default API limits, the published
attested share, the rolling allowance and the first two packs in pricing
order. The price and credit lifetime come from `lib/packs.ts`. Run
`npx tsx --test scripts/welcome-sequence.test.ts` to check both forms
without sending mail.

### Day 0, free account

**What counts as a match on your list?**

Suppose two wallets link only to X and a third links to both X and Farcaster. That’s **three matches**. Each wallet counts once per lookup. Wallets with neither cost nothing.

You get 100 free matches in a rolling 30-day window, shared across the app and API. You can export your results as a CSV for free.

Try a few addresses from your list. Paste them into the app or upload a small CSV.

[Check a sample](https://walletlink.social/#bulk-lookup)

You’re getting this short series because you created a walletlink.social account. You can unsubscribe below.

### Day 0, credit history

**What counts as a match on your list?**

Suppose two wallets link only to X and a third links to both X and Farcaster. That’s **three matches**. Each wallet counts once per lookup. Wallets with neither cost nothing.

The app and API share your balance. Exporting results as a CSV won’t spend another match.

Try a few addresses from your list. Paste them into the app or upload a small CSV.

[Check a sample](https://walletlink.social/#bulk-lookup)

You’re getting this short series because you created a walletlink.social account. You can unsubscribe below.

### Day 2, all eligible accounts

**How many matches would your next batch use?**

You can create an API key for free and estimate how many wallets on your list already link to X or Farcaster.

Start with the example or use your own file. The default plan accepts 10 to 50 distinct addresses per estimate. The guide prepares the request in your browser. Run it with your key in your terminal.

If **would_bill_estimate.low** says 4, the batch would use four matches at that moment. The estimate returns counts only. It uses one rate unit per address and no match credits.

[Try the estimate example](https://walletlink.social/wallet-to-social-api#prepare)

You’re getting this short series because you created a walletlink.social account. You can unsubscribe below.

### Day 5, all eligible accounts

**Can you still reach that X handle?**

An X handle can change hands or get suspended after someone links it to a wallet. **A suspended handle still counts as a match.**

Over 99.6% of our X matches come from links the owner supplied, such as a Farcaster verification or an ENS record. That link can outlast the account.

Enter a handle to see its last known status and when we checked it. If we haven’t checked it yet, its status is unknown.

[Check an X handle](https://walletlink.social/check)

You’re getting this short series because you created a walletlink.social account. You can unsubscribe below.

### Day 9, all eligible accounts

**How many wallets link to one handle?**

Three wallets on your list could all link to the same X account. That’s three matches and one handle.

In **Reverse lookup**, choose X or Farcaster, enter a username and select **Find wallets**.

The count is free and covers our whole index. With credits, you can also see the wallet addresses.

[Look up a handle](https://walletlink.social/#reverse-lookup)

You’re getting this short series because you created a walletlink.social account. You can unsubscribe below.

### Day 14, no credit history

**Would 250 matches cover your list?**

You can **create an API key for free**. The app and API share your free allowance.

Size your pack by how many wallets you expect to match. If your free allowance covers them, you’re all set.

Trial covers 250 matches for $29. Campaign covers 1,500 matches for $99. Both are one-time purchases. Credits last 12 months.

[Compare Trial and Campaign](https://walletlink.social/pricing)

This is the last email in your welcome series.

## Delivery rules

- `/api/cron/welcome-first` runs at minute 7 of each hour. Both runners
  wait at least five minutes after signup. The daily
  `/api/cron/welcome-sequence` runs at 15:00 UTC. It covers the first
  email as a fallback and the later steps at 2, 5, 9 and 14 days.
- Both runners select accounts created on or after August 23, 2026.
  Opted-out, whitelisted and legacy accounts and accounts with a positive
  payment are excluded at selection. The eligibility check precedes the
  send claim. The claim does not recheck a later purchase or opt-out.
- An account with a gift can receive the first four messages. The first
  step checks for any credit lot, including an exhausted or expired one.
  The last step requires no lot at all. Neither branch can infer a saved
  job or a spendable balance.
- Each daily step requires confirmation of all earlier messages. Changing
  copy preserves the existing keys, claims and retry state. Accounts already
  in the series can receive the new wording at their next eligible step.

**At-most-once, with one stated exception.** `claimAndSend` takes the
`lifecycle_emails` row before it sends and writes `confirmed_at` after, so competing
runners cannot take the same claim. Confirmation records provider acceptance. A process
killed between a successful send and that confirm leaves a claim the reclaim
frees after 15 minutes, and that person receives the email twice. The window
resolves in favor of sending on purpose: one duplicate greeting beats a welcome
that silently never arrives.

**A failed send is recorded, not erased.** The row keeps `attempts`, `failed_at`
and `last_error`, retries on an exponential backoff (10, 20, 40, 80 minutes) and
stops after `RETRY_CEILING` (5). A failed step holds the remaining sequence.

The sender is `walletlink.social <noreply@walletlink.social>` and replies go
to `help@walletlink.social`. The HTML and plain text versions include
an unsubscribe link. `lib/email.ts` adds the one-click headers and refuses
to send without the unsubscribe secret. The endpoint supports GET and POST.
Transactional sign-in mail is separate.

The admin Lifecycle email card counts confirmed sends by key and current
account opt-outs. A current opt-out has no recorded time or message key.
Count actual purchases using positive payments. A gift is not a sale.
