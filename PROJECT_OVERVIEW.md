# PROJECT_OVERVIEW.md

> Comprehensive context document for LLMs working on walletlink.social

## Quick Summary

**walletlink.social** is a Next.js 16 application that resolves Ethereum wallet addresses to social profiles (Twitter/X, Farcaster, ENS, Lens, GitHub). Users upload a CSV of wallet addresses and receive enriched data showing which wallets have associated social accounts: useful for community outreach, airdrop targeting, and influencer identification.

**Live URL**: https://walletlink.social

---

## Product Overview

### Core Value Proposition

- Upload CSV with wallet addresses → get Twitter/Farcaster handles for those wallets
- Match rates run 11-38% depending on the chain; tools that match wallets to
  social accounts typically publish rates in the low single digits. Never cite a
  numeric industry average: see CLAUDE.md, House style.
- Credit packs priced in matches, one-time payments, no subscription. You are
  charged only for the wallets we resolve.

### Pricing and access

**Credit packs, priced in matches.** A match is a wallet resolved to an X or
Farcaster account. A wallet we cannot resolve costs nothing, which is why every
figure below is quoted against matches rather than wallets submitted.

| Pack     | Price | Matches                 | Notes                                       |
| -------- | ----- | ----------------------- | ------------------------------------------- |
| Free     | $0    | 100 per rolling 30 days | Cumulative and account-wide, not per lookup |
| Trial    | $29   | 250                     | One list, once                              |
| Campaign | $99   | 1,500                   | A launch or an airdrop                      |
| Scale    | $299  | 6,000                   | Several lists, or one large one             |
| Index    | $899  | 25,000                  | Agencies and repeat work                    |

Every pack carries all eight chains, the X list export, the wallet addresses
behind a handle, contract import, Farcaster DMs, priority score and follower
counts, deep scan with onchain ENS, and API and MCP access on the same credits.
One-time payments, not subscriptions. Credits last 12 months.

**What is free is free.** The CSV export is not gated at all (`ExportButton`
branches only the X list on `entitled`), and neither is X reachability
(`stampReachability` runs on every result set), the per-row evidence, or the
wallet count behind a handle. This paragraph sold "uncapped CSV export" as a
pack feature until 2026-08-26, and so did the buy-credits modal, `PackPricing`
on `/pricing` and six comparison pages, the schema.org FAQ answer in every
page's head, `/llms.txt`, the published docs and two lifecycle emails.

**The gate is on the fields, not on the file.** `lib/job-processor.ts` sets
`priority_score` and `fc_followers` to `undefined` for every row when
`options.paidData` is false, so a free CSV has those two headers and blank cells
beneath them. Both halves have to be said: the first correction of the paragraph
above got it wrong in the other direction, by claiming the score was in the free
CSV. Read `ExportButton` **and** `job-processor` before writing that something is
or is not included.

**An owner-attested identity outranks a scraped agent claim.** `known_agents`
is populated from a launch protocol's own API, whose per-agent `walletAddress`
is frequently the **creator's** wallet rather than an autonomous one. Measured
2026-09-19: of the 536 agent wallets that resolve to an X handle, 492 carry an
attested identity that is not the agent's own, and 168 `social_graph` rows had
the label stored. `lib/agent-claim.ts` withdraws the agent fields on those
rows; it keeps the claim where the agent's own account IS the attested one, and
where nothing attested contradicts it. It runs AFTER the graph read, because
STEP 0 detects agents before any social identity is known and a reconciliation
placed there would compare against empty fields and withdraw nothing, which
looks exactly like a rule that works. Withdrawn rather than denied: the fields
are deleted, not set false, on the same absent-is-not-false rule as the rest of
the row. `known_agents` itself is never edited; it is an L0 fact and the claim
is still true of the agent, just not of that address.

`x_followers` is the third paid field and it is stripped in a **different
place**, which is a thing to know before moving either. The two above are
cleared mid-pipeline; `x_followers` does not exist yet at that point, because
`stampReachability` sets it in `finalizeJobWithResults` from the projection
`reachabilityFor` reads out of `x_accounts`. Its strip therefore sits after
that stamp, and `check-invariants` asserts the ordering rather than the
presence: a strip beside the other two reads as obviously correct, does
nothing, and is undone a few hundred lines later. Both gates go through
`jobGetsPaidFields`, so `paidData ?? tier` is written once.

The prices live in `lib/packs.ts` and nowhere else: the modal, the checkout, the
comparison pages and the schema.org offers all read them, so they cannot
disagree.

**Terms at purchase (2026-09-25, STA-47).** A footer link to `/terms` for
everyone, and an explicit agreement where money changes hands. The buy-credits
modal (`components/UpgradeModal.tsx`) has a required, unticked “I agree to the
Terms of Service” box, and `/api/checkout` refuses a request without
`acceptTerms: true` (400 `TERMS_NOT_ACCEPTED`) or with a `termsVersion` other
than the current one (409 `TERMS_VERSION_STALE`), before Stripe is called. The
server stamps `TERMS_VERSION` and its own clock into the session and
PaymentIntent metadata (`termsMetadata`), and all three grant paths (the two
webhook events and the success page's poll) read it back with
`termsAcceptanceFrom` and write it onto the lot as `credit_lots.terms_version`
and `terms_accepted_at`. A paid session with no acceptance (opened before the
checkbox) is still granted, with both columns NULL. The USDC buy cannot add a
required field without breaking paying agents, so its 402 discloses the terms
and the payment is the acceptance (see Onchain rail). `TERMS_VERSION` in
`lib/terms.ts` is an ISO date and the only copy: the terms page prints
`TERMS_UPDATED` from it, and `check-invariants` refuses a second one.

**Notices, not agreements (2026-09-26, STA-47).** The checkbox label names the
terms and nothing else. The privacy policy is a notice, so the modal links it on
a line of its own under the box, outside the label: “Our Privacy Policy says how
we use your data.” Every sign-in form renders `components/SignInNotice.tsx`
under it, “By continuing you agree to the Terms and acknowledge the Privacy
Policy”, with both linked: the magic-link `AuthModal` (opened from the header,
the home page, `/dashboard`, the lookup history card and `/claim`) and the
OAuth consent screen's own form. The notice records no agreement; acceptance
is recorded at purchase. `check-invariants` finds sign-in forms by their `fetch`
to an `/api/auth/` route and refuses one without the notice.

**Legacy tiers are never metered.** `pro` ($99 one-time, 5,000 wallets per
lookup) and `unlimited` ($249 one-time) were sold before credits existed and
keep exactly what they bought, permanently. `unlimited` carries one condition,
an anti-enumeration ceiling of 1,000,000 wallets in a rolling 24 hours, which is
75x the largest job anyone has ever run.

**Starter was retired 2026-08-12.** It is no longer purchasable and no longer exists in code: `normalizeTier()` maps it to `free`. It was never purchased, so no account is affected.

### User Flow

1. User uploads CSV/Excel with wallet addresses
2. System detects wallet column and optional holdings/value columns
3. User clicks "Start Lookup" → background job processes wallets
4. Progress shown in real-time with stage indicators (cache → neynar → web3bio → ens)
5. Results displayed in sortable/filterable table
6. User exports as CSV or Twitter list (.txt)

---

## Technical Architecture

### Stack

- **Framework**: Next.js 16 with App Router
- **Database**: Neon PostgreSQL with Drizzle ORM
- **Styling**: Tailwind CSS v4
- **UI Components**: Radix UI primitives
- **Payments**: Stripe (one-time checkout)
- **Email**: Resend (magic link auth)
- **Hosting**: Vercel

### Project Structure

```
wallet-to-social/
├── app/
│   ├── page.tsx              # Main upload/results page
│   ├── dashboard/page.tsx    # The signed-in account surface (noindex)
│   ├── admin/page.tsx        # Admin dashboard
│   ├── vs/                   # Competitor comparison pages (SEO)
│   │   ├── addressable/
│   │   ├── airstack/
│   │   ├── blaze/
│   │   ├── cookie3/          # `/vs/cookie` 308s here (see next.config.ts)
│   │   ├── formo/
│   │   └── holder/
│   └── api/
│       ├── jobs/             # Job queue endpoints
│       ├── history/          # Lookup history CRUD
│       ├── auth/             # Magic link authentication
│       ├── checkout/         # Stripe checkout
│       ├── webhook/          # Stripe webhooks
│       ├── admin/            # Admin-only endpoints
│       ├── developer/        # API key management
│       ├── security-txt/     # /.well-known/security.txt (RFC 9116), via a rewrite
│       └── v1/               # Public API endpoints
├── components/
│   ├── FileUpload.tsx        # CSV/Excel upload dropzone
│   ├── ResultsTable.tsx      # Virtualized results table
│   ├── UpgradeModal.tsx      # Checkout modal: the four pack cards, reads lib/packs.ts
│   ├── SignInNotice.tsx      # The terms and privacy notice under every sign-in form
│   ├── StarterCollections.tsx # First action: run a seeded collection, brings nothing
│   ├── PackPricing.tsx       # Pack ladder on the /vs pages, reads lib/packs.ts
│   ├── AccessBanner.tsx      # Header chip, Buy credits button, account menu
│   ├── LookupHistory.tsx     # Saved lookups card, mounted on /dashboard
│   └── admin/
│       ├── AdminNav.tsx         # The nine destinations, two groups
│       ├── FunnelPane.tsx       # The one funnel: sources, sessions, events, gates, purchases, the agent rail
│       └── LookupDashboard.tsx  # Usage metrics & analytics dashboard
├── lib/
│   ├── job-processor.ts      # Core lookup processing logic
│   ├── web3bio.ts            # Web3.bio API client
│   ├── neynar.ts             # Neynar API client (Farcaster)
│   ├── ens.ts                # ENS onchain lookups
│   ├── packs.ts              # The pack ladder: prices, free window, guards
│   ├── canonical-sentences.ts # The semantic contract's load-bearing sentences, one authority
│   ├── starter-collections.ts # Seed corpus as a first action; seeded contracts only
│   ├── credits.ts            # The match ledger: balance, canSubmit, charge
│   ├── access.ts             # Legacy tiers, whitelist, per-lookup limits
│   ├── stripe.ts             # Stripe checkout (tier and pack sessions)
│   ├── stripe-version.ts     # The pinned Stripe API version every client sends
│   ├── terms.ts              # TERMS_VERSION, the one terms version; acceptance helpers
│   ├── cache.ts              # 7-day wallet cache
│   ├── social-graph.ts       # Permanent social data storage (normalises source; see below)
│   ├── analytics.ts          # Event tracking
│   ├── bots.ts               # Crawler User-Agent tokens: the job route refuses them, the analytics ingest tags them
│   ├── ip-rate-limiter.ts    # IP-based rate limiting for UI endpoints
│   ├── security-contact.ts   # security.txt fields; SECURITY.md is checked against them
│   └── dashboard-analytics.ts # Admin dashboard metrics
└── db/
    ├── schema.ts             # Drizzle schema definitions
    └── index.ts              # Database connection
```

### Data Flow

```
CSV Upload
    ↓
Parse wallets + detect holdings column (lib/csv-parser.ts)
    ↓
Create background job (POST /api/jobs)
    ↓
Job processor runs (lib/job-processor.ts):
    1. Check social_graph FIRST — high-quality fresh rows and persisted
       negatives ("checked, no socials", trusted for 30 days) skip all APIs
    2. Check wallet_cache (7-day TTL, includes short-term negatives)
       ↳ a fast scan (scanDepth 'fast') stops here: index only, no live
         source, no cache write, no negative persisted
    3. Run Neynar batch API (fast - 200 wallets/request)
    4. Run Web3Bio for wallets without Twitter (slow - 1 request/wallet)
    5. ENS onchain lookups (deep scan; any account holding credits and the
       legacy paid tiers, never the free allowance)
    6. Cache results; persist positives AND negatives to social_graph
       (negatives only when the full pipeline ran and no API call failed)
    ↓
Frontend polls /api/jobs/[id] for progress
    ↓
Results displayed in ResultsTable (virtualized)
    ↓
Export to CSV or Twitter list
```

---

## Database Schema

### Core Tables

| Table                       | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Key Fields                                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wallet_cache`              | 7-day TTL cache for API results; the daily cleanup deletes expired rows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | wallet, twitter_handle, farcaster, ens_name, cached_at                                                                                                                                                                                             |
| - Farcaster sweep           | `social_graph` is also bulk-populated by a protocol-wide Farcaster sweep (`lib/farcaster-sweep.ts`): every FID's verified + custody ETH addresses, username, follower count. Daily incremental cron, plus a monthly GitHub Actions run that sweeps **one sixth of the network** (`--slice`, #223), not the whole of it: every FID is re-checked twice a year and each slice cleans up only the revocations in its own FID span. Swept rows are medium quality (45) until a real lookup completes the Twitter side. Revocation cleanup tests the seen set with `NOT EXISTS` and refuses to clear more than 1% of it, and the sweep publishes `posture:farcaster_sweep` on every ending so a failed run says so rather than showing a healthy-looking cursor (2026-09-17/18).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |                                                                                                                                                                                                                                                    |
| - ENS harvest               | Onchain com.twitter/com.github text records (`lib/ens-harvest.ts`): TextChanged log scan → current values via registry→resolver Multicall3 reads. User-attested, `twitter_verified`, quality 50, fill-only. A refused fill earns no source label and no quality bump (2026-09-20): because the handle is written fill-if-empty, a record naming a handle the row already disagrees with is not written, and stamping `ens_onchain` anyway made `isTwitterVerified` read an unearned attestation. The one exception is a record that also fills github, which is a real write. Daily incremental cron from an `ingest_state` checkpoint.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |                                                                                                                                                                                                                                                    |
| - Ethos sweep               | Attested wallet-to-X links from an identity platform, read from CHAIN STATE since 2026-09-20 (`lib/ethos.ts`; write rules shared with the other attested sources in `lib/attested-links.ts`): the platform's terms forbid republishing its API, so the sweep scans the attestation contract's events on Base (service and numeric account id are plain strings onchain), binds profile ids to wallets through the profile contract, and turns ids into handles from the graph first (99.95% free on the backfill) then the resolver within `ETHOS_RESOLVE_CREDITS` (default 900/day); unresolved ids hold the block frontier and share the denial ledger with the clanker sweep. Backfill cross-validated: 87,148 links, 86,235 agreeing with the REST-era rows. Fill-only, quality 45, matching what the live path computes. Its real value is `twitter_user_id`, the permanent X account id, which is the only rot detector in the pipeline. Disagreements go to `handle_conflicts`; the ingest never resolves one (see the conflict resolution row). Daily cron at 06:00 UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |                                                                                                                                                                                                                                                    |
| - Onchain attestation sweep | Wallet-to-X links published as EAS attestations on Base and Optimism (`lib/eas-attestations.ts`): two schemas, four chain/schema pairs, one adapter. Chain state, so no key, no metering and no terms. 86% of what it holds were wallets we had never seen. Daily cron 06:20 UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |                                                                                                                                                                                                                                                    |
| - Clanker sweep             | Token deploys on Base requested from an X account (`lib/clanker.ts`): the account posted and the wallet was named, so both halves are established by the act. Small (~24/day) but two thirds carry the numeric X account id. Incremental from an `ingest_state` checkpoint. Daily cron 06:40 UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |                                                                                                                                                                                                                                                    |
| - Basenames harvest         | Onchain `com.twitter` text records on Base names (`lib/basenames.ts`): a `TextChanged` log scan across both L2 resolvers enumerates candidate names, then current values are re-read through registry→resolver Multicall3 reads, and any name past its `nameExpires` is dropped, since an expired name still resolves and its records would otherwise be published as belonging to whoever buys it next. Correlated onchain text, so the same evidence class and the same quality 50 as the ENS harvest, fill-only through `lib/attested-links.ts`. Raw values are validated then rejected, never stripped into shape. One-time backfill CLI, then a daily incremental cron from an `ingest_state` checkpoint at 05:20 UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |                                                                                                                                                                                                                                                    |
| - Creator-profile sweep     | Wallet-to-X links from creator profiles where the X account is attached through a flow the platform records as a dated link event, and wallets are connected to the same account (`lib/zora-profiles.ts`). Two filters decide correctness: only wallets the person brought themselves are read, because the platform also provisions wallets of its own, and an unknown address answers with a wallet-shaped record whose handle field holds a reverse name, which is rejected before it can be ingested as a social handle. Aggregated, quality 35, fill-only: the account half is evidenced by that dated ledger and the wallet half is not evidenced at all, so the pair is corroboration rather than an owner attestation. It supplies no numeric X account id, so it adds reach and no rename detection. A scheduled GitHub Actions workflow (Sunday 07:30 UTC) with a request budget and an `ingest_state` cursor, because an upstream limit of roughly one request a second rules out a 300-second cron.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |                                                                                                                                                                                                                                                    |
| - UD profile harvest        | Attested wallet-to-X links from Unstoppable Domains profiles (`scripts/harvest-ud-profiles.ts`): graph wallets missing an X handle are reverse-resolved to a domain, and the profile's X entry is ingested only where the registry marks it `verified` AND `public` (wallet sign-in plus platform OAuth, both halves owner-established); unverified owner-typed text is counted and skipped. Fill-only through `lib/attested-links.ts`, quality 45, class `attested-social`. Both endpoints keyless with no published terms (provider mid-rebrand, partner program gone), so the harvest is checkpointed in `ingest_state` and budgeted per run. The 2026-09-20 probe measured the address-side arithmetic: 300 most-followed missing-X wallets resolved to 1 domain and 0 verified handles, so the weekly walk is a cheap incremental, and the corpus lives in the domain-side walk (`scripts/harvest-ud-domains.ts`): `NewURI` mints enumerated off the registry contracts (Ethereum CNS + UNS, Polygon UNS, Base UNS), one profile read per domain, current owner via `ownerOf`/Multicall3 on the domain's own chain, same `ud_profile` source id. Probed floors 0.35% (2019 CNS cohort) and 1.85% (2021 Polygon cohort) verified-handle fill. Per-registry checkpoints `ud_domain_enum_*`. **Stopped 2026-09-23:** UD's Terms bar systematic retrieval without written permission, so the launchd agents are unloaded until UD answers the permission request sent 2026-09-24 (Linear STA-13). Targeted mode mirrors the marketplace enrichment. |                                                                                                                                                                                                                                                    |
| - UD onchain validations    | X handles Unstoppable Domains itself verified in 2020 to 2023, read from the chain with no request to UD (`scripts/harvest-ud-validations.ts`, `lib/ud-validations.ts`): UD signed (token id, owner, handle) and wrote the signature as a record, so a domain that changed hands fails the check. Five traps are handled in the verifier (lowercase signer compare, SDK-exact hex bytes, the legacy CNS event, current state via ProxyReader, Polygon-first binding). A one-off: the corpus is frozen. Handles verified for several owners and wallets with several handles are left out, and only handles the X index finds live are ingested, fill-only through `lib/attested-links.ts`, source `ud_twitter_validation`, quality 45, class `attested-social`. 2026-09-24 dry run: 1,020 validated domains, 868 candidate links, 650 live.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |                                                                                                                                                                                                                                                    |
| - Weekly repair             | `lib/graph-repair.ts` fixes rows that contradict themselves, and only where the correct value is already in the row: an attestation flag with no handle under it, a handle in a casing reverse lookup cannot match, a `twitter_url` disagreeing with its own handle. Never deletes; every repair refuses above its own ceiling; `scripts/graph-audit.ts` reports read-only and `scripts/graph-repair.ts` dry-runs by default. Problems needing a live answer (an ENS name on two wallets, a Farcaster id under two usernames) are counted and left alone. Monday 09:00 UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |                                                                                                                                                                                                                                                    |
| - Conflict resolution       | `lib/conflict-resolution.ts` closes the groups of `handle_conflicts` the evidence decides, two swap rungs since 2026-09-20: ours unreachable on a fresh check (challenger id optional), and ours live but reassigned, resolving to a different account than the graph holds (challenger id required and confirmed). A live ours that cannot be shown wrong is never swapped, whatever the challenger carries (a stolen wallet key plus the attacker's own X account can drive every id-carrying route), so that residue stays on the queue for eyes. Two closure passes mark inert rows without deciding anything: both handles dead, and challenger dead while ours is live (`ours stands`); both reopen their rows if a side comes back. Stale checks are re-run first through `sweepHandles` within `CONFLICT_RECHECK_CREDITS`. Accepting writes `twitter_renamed_from`, the new handle, url, id, verified flag and source, closes the conflict with `accepted-theirs: ours unreachable`, and deletes the `wallet_cache` row. One atomic statement per batch; a second run writes nothing. Both-live conflicts are never swapped. Daily cron 08:40 UTC; `scripts/resolve-handle-conflicts.ts --dry-run` for a manual pass.                                                                                                                                                                                                                                                                                                                        |                                                                                                                                                                                                                                                    |
| `ingest_state`              | Checkpoints for ingest pipelines (name → jsonb value)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | name, value, updated_at                                                                                                                                                                                                                            |
| `seeded_contracts`          | Contracts the daily seed cron has imported holders from (novelty selection: 30-day re-seed window; `resume_state` bookmarks an unfinished holder walk so each slice continues where the last stopped)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | address+chain (pk), name, holders_imported, last_seeded_at                                                                                                                                                                                         |
| `wallet_holdings`           | Wallet ↔ contract edges observed at seed time; the audience graph                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | wallet+contract+chain (pk), contract_type, first/last_seen_at                                                                                                                                                                                      |
| `social_graph`              | Permanent storage of every checked wallet: positive rows carry socials; negative rows (all socials NULL, sources=['none']) mean "checked, nothing found" and suppress re-checks for 30 days                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | wallet, twitter_handle, twitter_user_id, twitter_renamed_from, farcaster, fc_followers, sources[], first_seen_at, last_checked_at                                                                                                                  |
| `handle_conflicts`          | Where two owner-attested sources name different X accounts for one wallet. Recorded by every attested ingest, which became true on 2026-09-20 and was asserted in the same change: until then only the `ingestLinks` callers wrote rows, while `lib/ens-harvest.ts` dropped its disagreements and `lib/farcaster-sweep.ts` overwrote the stored handle without recording one. Resolved only where ours reaches nobody and theirs is live on recent checks (the conflict resolution row above). Measured on 250 real cases, 54% of the time our stored handle no longer resolves, and where both are live, 90% of the time ours belongs to someone who does not claim the wallet, so both-live rows are surfaced and never swapped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | wallet+platform+their_source (pk), ours, theirs, their_user_id, resolved_at, resolution                                                                                                                                                            |
| `x_accounts`                | X handle reachability, one row per lowercased handle: `live`, `unavailable` or `not_found`, with the display name, follower count and the X platform id. `checked_at` moves on every check, changed or not, and the recheck scheduler reads it to decide what is stale. `last_live_user_id` keeps the last id a handle resolved to and is never cleared, because a suspended handle resolves with no id and clearing it would destroy the row's only durable identifier. `status_changed_at` and `previous_status` (2026-09-18) record when reachability last actually moved and what it moved from; they advance only on a real transition and are NULL for every row written before that date, deliberately un-backfilled, since the first pass observed no transitions and stamping a date would have invented 474k of them. Rechecks begin 2026-10-01, which is the deadline those two columns landed against                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | handle, user_id, last_live_user_id, display_name, followers, status, unavailable_reason, checked_at, status_changed_at, previous_status                                                                                                            |
| `x_list_jobs`               | One row per "turn this result set into an X list" request (2026-09-19). A job rather than a request handler because X allows 300 member additions per 15 minutes, one per request, so a 319-handle list crosses a window boundary; `added_count` is the resume cursor. Holds the authorizing account's sealed X access token for the life of the job and nothing longer: `offline_access` is deliberately not requested, so there is no refresh token anywhere, and `access_token` and `members` are both cleared by whichever of the five end states the job reaches. The token is sealed by `lib/secret-box.ts`, which is what makes the suppression quarantine safe, since an erase copies the whole row into `suppression_quarantine` as jsonb. Carries a `suppression_guard_skip` trigger on `handle`; the members it builds FROM live in a jsonb payload a trigger cannot see, so the worker re-reads the suppression list before each batch. In `READ_ONLY_TABLES`, deliberately not in the backup list, on the `oauth_grants` precedent that restoring a credential resurrects one somebody has finished with A member X refuses every time is stepped over after three attempts at the same cursor position (`stuck_cursor`, `member_attempts`, 2026-09-20), counted `failed` so the list continues; the step-over does not reset `transient_failures`, which is what stops an outage walking the whole list marking everyone unaddable                                                                                                     | user_id, x_user_id, handle, access_token, access_expires_at, code_verifier, state_nonce, list_name, list_description, is_private, members, x_list_id, added_count, skipped_count, failed_count, status, retry_after, stuck_cursor, member_attempts |
| `identity_attestations`     | One row per `/claim`: the owner proving a wallet and an X account together (2026-09-20), and also the pending state for the X round trip, born `awaiting_x` holding a verifier and a nonce. **No access token column**, unlike `x_list_jobs`: that flow spends sixteen minutes adding members, this one reads `/2/users/me` once and drops the credential in the same request. `x_user_id_hmac` is the uniqueness key enforcing one grant per account ever, hashed because it has to keep working after a withdrawal erases the plaintext, which is the entire point of a withdrawal. The wallet stays clear because it is the join key into `social_graph`. Writes reach the index through `ingestLinks` under `owner_attested` (quality 45), FILL-ONLY: where a different handle is already served the disagreement goes to `handle_conflicts` and settles only once ours stops reaching anyone, because overwriting on a signature alone would make a stolen key enough to rewrite an identity. In `READ_ONLY_TABLES`, deliberately not in the backup list (a restore would resurrect an attestation somebody withdrew), and argued into `SUPPRESSION_EXCLUDED_TABLES`: a guard would silently discard the withdrawal, making the one action a person takes to undo their attestation the one action that does nothing. An emailed removal of the wallet or X handle withdraws it too, in `eraseIdentifier` (`withdrawClaimRecords`), exactly as a signed withdrawal does                                                                         | user_id, wallet, signature, x_user_id, x_user_id_hmac, x_handle, consent_version, consent_sha256, status, code_verifier, state_nonce, grant_claimed_at, granted_matches                                                                            |
| `cb_verified_wallets`       | One row per wallet with a live verified-account attestation from the exchange's onchain attester on Base (2026-09-20). A quality signal, never an identity link: no handle, no attested-links involvement. Weekly FULL resync via `cb-verified-sweep.yml`; rows not seen by a complete walk are deleted, so revocations leave. Surfaced only on the admin composition pane (overlap with the graph).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                                                                    |
| `suppressed_identifiers`    | The right-to-removal suppression list (stage 1, 2026-09-02): one row per removed identifier, primary key `(kind, identifier)`, kinds wallet/twitter/farcaster/ens/lens/github. No requester column, deliberately; `lane` records the verification method (values like email, wallet_sig, handle_proof, legal), never the person. Enforced in the database by `BEFORE INSERT OR UPDATE` triggers (`SECURITY DEFINER`) on the seven tables that declare a wallet or handle column (`social_graph`, `wallet_cache`, `x_accounts`, `handle_conflicts`, `social_graph_history`, `wallet_holdings`, `known_agents`, `x_list_jobs`), and pre-flight in `lib/job-processor.ts` so a suppressed wallet never runs the external pipeline. In both `READ_ONLY_TABLES` and the backup list, so a restore cannot un-remove anyone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | kind, identifier, reason, lane, requested_at, created_at                                                                                                                                                                                           |
| - Removal quarantine        | Before deletion, each removal copies the affected rows to an operator-only quarantine table so a mistaken removal can be undone within 30 days; the cleanup cron purges copies at 30 days. Deliberately in neither `READ_ONLY_TABLES` nor the backup list, because backing it up would extend the stated retention. The dedupe and negative tables (`x_handle_attempts`, the ephemeral sweep seen tables, `clanker_unresolved_ids`) are a documented boundary the suppression system does not touch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                                                                                                    |
| `lookup_jobs`               | Background job queue. Payloads (the submitted addresses and raw results) are stripped at 30 days by the cleanup cron; the job record itself stays. One pipeline works it, `processJobChunk`, and one invocation at a time: the claim is a conditional UPDATE that sets `leased_until` for 330 seconds and mints `lease_token`, every later write must match that token, and every exit hands the lease back. `slice_attempts` counts claims since the last handback: each killed slice halves the next, and after five the job fails, unbilled. A job whose charge landed is never failed: its finished rows are saved before the charge and it is finished from them. One invocation takes slices, each claimed on its own, for up to 240 seconds (`INVOCATION_BUDGET_MS`) (STA-44)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | status, wallets[], processed_count, partial_results, twitter_found, leased_until, lease_token, slice_attempts                                                                                                                                      |
| `lookup_history`            | Saved lookup sessions. At most one per job: `job_id` is unique and a job saves with ON CONFLICT on `job_id`, updating only the match gate, so a finalize that runs twice saves once and keeps the later gate (STA-44)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | user_id, wallet_count, results (JSONB), input_source                                                                                                                                                                                               |
| `users`                     | User accounts. `tier` is `free` or one of the two legacy values; a pack purchase never changes it. `frozen_at` and `frozen_reason` mark an account frozen after its x402 payer wallet is found on the sanctions list (STA-41): its keys stop validating and it cannot spend                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | email, tier, stripe_customer_id, wallets_used (lifetime record, gates nothing)                                                                                                                                                                     |
| `credit_lots`               | Purchased packs, spent FIFO by expiry. One row per Stripe payment or onchain settlement, recording the terms version agreed to and when (NULL where none was captured). Kept at least 7 years; the purge after that is written and switched off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `credit_ledger`             | Every match debited, one row per job or API call, and the rolling 30-day free window. Deleted after 7 years unless something live still reads it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | user_id, job_id, matches, wallets_submitted, paid_from, created_at                                                                                                                                                                                 |
| `whitelist`                 | Admin-granted unmetered access; `getUserAccess` reports it as `unlimited`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | email, wallet, note                                                                                                                                                                                                                                |
| `sanctioned_addresses`      | The EVM addresses on OFAC’s SDN list, lowercased (STA-41, 2026-09-25): the list the USDC rail screens payers against. Replaced whole, in one statement, by `/api/cron/sanctions-refresh` every 6 hours, which refuses an empty, older or more than 20% smaller parse. The publish date and last successful refresh are the `sanctions_list` row of `ingest_state`. Rebuildable from OFAC, so not backed up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | address, sdn_uid, entity, tickers, first_seen_at                                                                                                                                                                                                   |
| `sanctions_screenings`      | The screening record of the USDC rail: a `clear` row per payment that passed verify, and a refusal row (`listed`, `stale`, `missing`) per payer, verdict and hour with an attempt counter and `verify_reached` false. Kept 5 years, then deleted by the daily cleanup; in the nightly backup                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | address, list_publish_date, verdict, verify_reached, attempts, screened_hour, screened_at                                                                                                                                                          |
| `sanctions_freeze_releases` | The (account, payer) pairs an operator released from a sanctions freeze on legal advice (`liftFreeze`, via `scripts/sanctions-lift-freeze.ts`). The freeze leaves them out, so the next refresh does not freeze the account again for them; a payer listed later still does. In the nightly backup                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | user_id, payer, released_at, note                                                                                                                                                                                                                  |

### API Infrastructure Tables

| Table                   | Purpose                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `api_plans`             | Rate-limit plans (developer/startup/enterprise). Seeded, never sold on their own; a pack holder gets `developer` |
| `api_keys`              | External API keys with SHA-256 hashing. A row with `oauth_grant_id` set is an OAuth access token, not a key      |
| `api_usage`             | Per-request usage tracking; kept 13 months (`API_USAGE_RETENTION_MONTHS`)                                        |
| `rate_limit_buckets`    | Minute, day and month counters per key; deleted 2 days after the period they count ends                          |
| `ip_rate_limit_buckets` | IP-based rate limiting for unauthenticated endpoints (hourly buckets)                                            |
| `idempotency_keys`      | Stored `POST /v1/batch` responses keyed on (api key, Idempotency-Key); 24h TTL, swept by the cleanup cron        |

### OAuth Tables

Live credentials rather than records: read-only for CI, and deliberately absent
from the nightly dump.

| Table                          | Purpose                                                                                                                                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oauth_clients`                | Registered clients, and a fetch cache for client ID metadata documents (`is_cimd` tells them apart)                                                                                                                              |
| `oauth_authorization_requests` | One row per request, from arrival through consent to spent code. `consumed_at` is what makes a replay visible                                                                                                                    |
| `oauth_grants`                 | One consent. Holds the rotating refresh token and the one it replaced, which is how a leak is recognized; `refresh_rotated_at` and `refresh_grace_hashes` hold off a replay from the same burst of rotations instead of revoking |

### Analytics Tables

| Table              | Purpose                                    |
| ------------------ | ------------------------------------------ |
| `analytics_events` | User behavior tracking                     |
| `api_metrics`      | External API performance (latency, errors) |
| `daily_stats`      | Aggregated daily metrics                   |

Three **views** sit over those tables for the growth report, created by
`scripts/migrate-growth-views.ts`. They exist so the weekly workflow, which
connects as `sweep_runner` and logs into a public Actions run, can read traffic
numbers without a grant on a table holding email addresses.

| View                 | Exposes                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------- |
| `growth_page_events` | event type, session, timestamp, `origin` and `path` metadata, and the `bot` crawler tag |
| `growth_accounts`    | signup timestamp, acquisition, rail, and a `bought` boolean                             |
| `growth_purchases`   | a credit lot's timestamp and amount, with the rail beside it                            |

Neither exposes `user_id`, an email or an account id. `lib/growth.ts` reads only
these; an invariant asserts it never reads the base tables and that neither
table is added to `READ_ONLY_TABLES`.

---

## External API Integrations

### Neynar (Farcaster)

- **Endpoint**: `https://api.neynar.com/v2/farcaster/user/bulk-by-address`
- **Batch size**: 200 wallets per request
- **Returns**: Farcaster username, follower count, verified Twitter handle
- **Performance**: ~339ms average for 200 wallets
- **Requires**: `NEYNAR_API_KEY`

### Web3.bio

- **Endpoint**: `https://api.web3.bio/profile/{wallet}`
- **Batch size**: 1 wallet per request (no batch API)
- **Returns**: ENS name, Twitter, Farcaster, Lens, GitHub
- **Performance**: ~45 seconds for 50 wallets (individual requests)
- **Optimization**: Only called for wallets without Twitter from Neynar
- **Requires**: `WEB3BIO_API_KEY` (optional, for rate limits)

### ENS (Onchain)

- **Method**: Direct onchain text record lookups via Alchemy
- **Returns**: Twitter, GitHub from ENS text records
- **Performance**: Slower but most accurate for Twitter handles
- **Requires**: `ALCHEMY_KEY`
- **Note**: Optional feature, available to any account holding credits (every pack includes the deep scan) and to the legacy paid tiers

---

## Key Files Deep Dive

### `lib/job-processor.ts`

The core processing engine. Key functions:

- `processJobChunk()`: Works one job slice after slice (3,000 wallets each, every slice under its own claim) for up to `INVOCATION_BUDGET_MS` (240 s) per invocation
- Pipeline order: cache → neynar (fast) → web3bio (only uncovered wallets) → ens
- Tracks stats: twitterFound, farcasterFound, anySocialFound, cacheHits
- Saves partial results for resume capability

### `lib/packs.ts`

The public research MCP endpoint (`POST /api/research/mcp`) serves two read-only tools, separate from the eight account tools. Chain comparisons use the published study. Overlap calculations use four integer counts and the inclusion-exclusion rule. Neither tool reads identities or accepts a wallet list.

The CSV guide and homepage can request a signed-in browser preview (`POST /api/estimate`). It shares `countIndexedMatches` with the API estimate. Each explicit request consumes a separate allowance of 300 submitted addresses per account per rolling hour. Only aggregate counts leave the server. No job, key or credit debit is created.

What is sold, in one place. `PACKS` (id, price in cents, matches, `priceEnvVar`), `CREDIT_LIFETIME_DAYS` (365), `FREE_MATCHES_PER_WINDOW` (100) and `FREE_WINDOW_DAYS` (30), `SUBMISSION_MULTIPLIER` (10), `LEGACY_UNLIMITED_DAILY_WALLETS` (1,000,000) and `MEASURED_MATCH_RATE` (0.145, the X or Farcaster share of the December 21 pipeline sample, for planning only). The file's comments record why each number is what it is.

### `lib/starter-collections.ts`

The first action for a visitor who has brought nothing. Reads the seed corpus (`seeded_contracts` and `wallet_holdings`, whose DDL is in `scripts/migrate-seed-tables.ts` and which are absent from `db/schema.ts`), so a run needs no upload and no paid contract import.

- `listStarterCollections(limit)`: composed over `listHolderCollections()` so the homepage cards and the `/holders` hub cannot disagree about the listing floor
- `getStarterWallets(chain, address)`: the wallets behind one collection, `STARTER_WALLET_CAP` of them. **Refuses anything that is not a row in `seeded_contracts`, before reading a wallet**, or this is a free bypass of the paid contract importer for any contract on any chain
- `STARTER_WALLET_CAP` is a quarter of `FREE_MATCHES_PER_WINDOW`. The wallet count is the worst-case spend, since every wallet in the sample might match, and the panel offers the **most** reachable collections it can find, so `MEASURED_MATCH_RATE` is the wrong estimator for it: the top card resolves 85 of its first 100 wallets. A demonstration may cost a quarter of the allowance; `scripts/check-invariants.ts` holds the ratio
- `parseStarterParam` / `buildStarterHref`: the `?collection=<chain>:<address>` link, deliberately a different parameter from `?contract=`, which sends an account with no credits to the buy-credits modal. The homepage runs it on arrival, so to a crawler it is a button and not a page: every link built with it carries `rel="nofollow"`, robots.txt disallows the parameter in either position, and `POST /api/jobs` refuses a crawler’s User-Agent (STA-56)

It is **not** free of upstream calls. The seed cron writes holdings whether or not it had the budget to resolve them, so a mean of 71 wallets in a 100-wallet sample have never been checked and are resolved live, exactly as an uploaded list would be. `POST /api/jobs` takes `{ collection }` in place of `{ wallets }` and expands it at the top of the handler, after only the crawler gate, so the IP limit, `canSubmit`, the per-lookup ceiling, the credit meter and the analytics all apply as they do to an upload. `input_source` is `starter_collection`, set server-side.

### `lib/social-graph.ts`

The index write: the one path that persists what a lookup found, so its failures are invisible to the user and permanent to us.

- **`source` is normalized at the boundary** with `asSourceList`, before anything reads it. The field is typed `string[]`, but our own CSV export writes it comma-joined, so a re-uploaded export sends a string back. Untreated it fails twice on the same value: `.some` throws, and spreading it stores a provenance list of single characters.
- **`db.transaction()` is called only when `supportsTransactions()` says the driver has one.** `neon-http` does not, and throws at call time, so an unconditional call makes the whole write depend on `USE_CONNECTION_POOLING`. Without it the write runs the same statements sequentially: every one is idempotent (`onConflictDoUpdate` on the wallet, append-only history), so a partial write is re-derived by the next lookup, while a throw costs the whole batch.
- **`isNonTransientError` treats a `TypeError` as permanent**, because it is a statement about this program rather than about the connection, and no retry changes it. Both 2026-08 defects were retried three times before this.

### `lib/credits.ts`

The meter:

- `getBalance(userId)`: Live lots first, otherwise the rolling free window over `credit_ledger`
- `canSubmit(userId, walletCount, tier)`: Pre-flight check; a submission may be at most remaining matches × `SUBMISSION_MULTIPLIER`
- **That bound answers "is this list real", never "can this account afford it".** A 250-match Trial has a 2,500-wallet submission ceiling. More than 250 of those wallets could match. `deliverableMatches(available)` answers the second question: balance plus a 10% near-miss margin, and everything past it is locked on a pack exactly as on the free allowance. `walletsCoveredBy(matches)` is a scenario for pack comparisons. `contractImportLimit` also caps upstream work at the historical import limit.
- `credit_ledger.goodwill_matches` records what a job was shown and not charged for. Before it, the ledger held the full count, the lots paid what they had, and `drawDown` dropped the difference with nothing able to surface it: `getBalance` floors at zero and each take clamps with `LEAST`.
- `chargeForJob()`: Post-hoc debit when a job completes, idempotent on job id; `chargeForApiCall()`: the same per API call, charged every time
- `hasPaidAccess(userId, tier)`: The server-side feature gate (legacy tier, whitelist, or a live lot; the free allowance never counts)
- `legacyTierIsUnmetered(tier)`: `pro` and `unlimited`, which are never debited

### `lib/growth.ts`

The growth ledger, read through the views above and never the base tables:

- `getChannelTrend(weeks)`: sessions, lookups and signups by channel, one row per ISO week
- `getChannelSources(days)`: the named source inside each channel, uncapped, because the row worth seeing is the small one
- `getContentPerformance(days)`: per path, entries against views; an entry is a session that arrived there
- `getGrowthTotals(days)`: this window beside the previous one of the same length
- Every rollup groups by the raw acquisition string and folds to a channel in TypeScript through `channelFrom`, so no second copy of the roster exists in SQL. `docs/GROWTH.md` holds the loop these feed.
- Every figure is people only, as far as the tag can tell (STA-56). A session any of whose events carries the `bot` tag is a known crawler’s: `crawlerSession` / `humanSession` decide it with a correlated `EXISTS`, never `NOT IN`, and every page-view read names one of them. `getGrowthTotals` counts crawlers from the complement (`crawlerSessions`, `crawlerRuns`, `crawlerRefused`) so people and crawlers add up to every session; `crawlerRuns` is a floor, since a lookup whose session recorded no page view is in no session. Rows recorded before tagging began carry no tag and read as people; the report says from which date. `holdsUntaggedRows` decides whether a window holds such rows from the first tagged row’s exact time against `GrowthWindow.startsAt`, never from days, because a window opens at the time of day the report runs.

The separate local mode of `scripts/growth-report.ts`, `--private-activation`,
uses `scripts/growth-activation.ts` to compare two 28-day signup cohorts with
seven full days of follow-up. It joins job, API and debit evidence by account
inside a read-only transaction and returns only aggregate counts. CI refuses
this mode. The scheduled report keeps the views above.

### `lib/access.ts`

Legacy tiers and the whitelist:

- `getUserAccess(email, wallet)`: Returns tier (`free` | `pro` | `unlimited`), the per-lookup limit and the ENS flag; a whitelisted account reports as `unlimited`
- `effectiveTierForUserId(userId)`: The same answer by id, whitelist-aware
- `TIER_LIMITS`: Per-lookup wallet limits, legacy only. `free` (500) applies to anonymous callers and to the free allowance; `pro` (5,000) to the one legacy account; credits supersede it
- `normalizeTier()`: Anything unrecognized, including the retired `starter`, is `free`
- `walletsUsed` is a lifetime record of work run and gates nothing

### `components/ResultsTable.tsx`

Virtualized table for 10K+ rows:

- Uses `@tanstack/react-virtual`
- CSS Grid layout (required for virtualization)
- 10-row overscan for smooth scrolling
- Debounced search (300ms)

### `app/page.tsx`

Main page orchestrating:

- File upload state
- Job polling and progress tracking
- Results display
- LocalStorage persistence of active job ID

### Bulk API examples

`/wallet-to-social-api` and the homepage's loaded-list view share
`components/BatchRequest.tsx`. The guide reads a CSV or Excel file with the
same browser parser as the app. `lib/csv-parser.ts` reads a table from CSV or
the first Excel sheet. With several address columns, `WalletColumnPicker`
asks which to use in the app, the guide and Add addresses before handing
off rows. The last occurrence of a wallet supplies its extra values.
The builder validates and deduplicates
addresses, caps the example at the default batch size and leaves the original
web lookup intact. The JSON download excludes all other columns.

The page displays code. Only the caller's local process sends requests to the
existing estimate or batch route. The estimate needs the minimum distinct
count in `lib/api-plans.ts` and uses rate capacity. Selecting a code example
or downloading JSON spends no credits.

The coverage guide and API example link to a dated study in
`public/research/2026-12-21/`. Its two CSV files and SVG contain aggregates
and collection names only. Keep these URLs fixed when refreshing the live
figures. Publish future measurements under their own dates.

---

## API Endpoints

### User-Facing

| Endpoint                    | Method     | Purpose                                                           |
| --------------------------- | ---------- | ----------------------------------------------------------------- |
| `/api/jobs`                 | POST       | Create new lookup job; a crawler gets a 200 that starts nothing   |
| `/api/starter-collections`  | GET        | Collections offered as a first action                             |
| `/api/jobs/[id]`            | GET        | Get job status/results                                            |
| `/api/jobs/[id]/unlock`     | POST       | Open a gated job's locked matches with pack credits               |
| `/api/history`              | GET/POST   | List/save lookup history                                          |
| `/api/history/[id]`         | GET/DELETE | Get/delete specific lookup                                        |
| `/api/checkout`             | POST       | Create Stripe checkout; needs `acceptTerms: true`                 |
| `/api/auth/send-magic-link` | POST       | Send login email                                                  |
| `/api/auth/verify`          | GET        | Verify magic link token                                           |
| `/api/public-stats`         | GET        | Keyless index counts plus the `chains` list; read by starl3xx.fun |

### Public API (for external developers)

| Endpoint                               | Method | Match credits                                         | Purpose                                        |
| -------------------------------------- | ------ | ----------------------------------------------------- | ---------------------------------------------- |
| `/api/v1/wallet/[address]`             | GET    | 1 if it resolves, 0 if not                            | Single wallet lookup                           |
| `/api/v1/batch`                        | POST   | 1/match; unresolved wallets are free                  | Batch lookup                                   |
| `/api/v1/reverse/twitter/[handle]`     | GET    | 1 per wallet returned, 100 per page (keyset `cursor`) | Find wallets by Twitter (attested rows only)   |
| `/api/v1/reverse/farcaster/[username]` | GET    | 1 per wallet returned, 100 per page (keyset `cursor`) | Find wallets by Farcaster (attested rows only) |
| `/api/v1/stats`                        | GET    | 0                                                     | Dataset statistics                             |
| `/api/v1/usage`                        | GET    | 0                                                     | API key usage                                  |
| `/api/v1/jobs`                         | POST   | 1/match at completion via `chargeForJob`; misses free | Submit async lookup job                        |
| `/api/v1/jobs/[id]`                    | GET    | 0                                                     | Poll job, read results                         |
| `/api/v1/estimate`                     | POST   | 0, at any balance                                     | Dry-run counts for a list                      |
| `/api/v1`                              | GET    | 0, no key                                             | Index of the endpoints above, with links       |

Rate-limit units are a separate meter (reverse lookups weigh 2, batch weighs 1 per address submitted, an estimate weighs 1 per address like the batch it previews, a job submission weighs 1 for the whole list, a job poll weighs 0); see `docs-site/api-reference/introduction.mdx`, "Two meters".

Which rate-limit preset serves a request is the plan ladder (gap 17 of
`docs/AGENT-SYSTEM.md`): every credit key is stored on `developer`, and
`authenticateApiRequest` substitutes the preset of the account's highest
UNEXPIRED pack per request (`PACK_API_PLAN` / `ladderedPlanId` in
`lib/api-plans.ts`: Trial/Campaign/Agent stay developer, Scale serves startup,
Index serves enterprise, never demoting a hand-raised plan). The entitlement
follows the pack's twelve-month life, spent down or not; credits still bound
totals, and the legacy pro/unlimited keys keep their `TIER_API_PLAN` mapping.

The zero-credit endpoints (`/v1/stats`, `/v1/usage`, `/v1/estimate`,
`GET /v1/jobs/[id]`) skip
the balance refusal (`authenticateApiRequest` refuses only when the declared
cost is above zero), so a drained key can always read its own meter, estimate
its next list, and collect
a finished job. `/v1/estimate` (gap 19) returns counts only, minimum 10
distinct wallets, capped at the plan's `maxBatchSize`, rate-weighted per
wallet via the `rateWeight` option; its `{low, high}` band is exact-for-batch
plus never-checked at `MEASURED_MATCH_RATE`. `/v1/stats` serves counts
materialized daily into
`ingest_state` by `/api/cron/refresh-coverage` (`lib/coverage-stats.ts`),
reports `meta.as_of`, and carries `match_rates`, the measured per-chain table
from `CHAIN_MATCH_RATES` in `lib/public-figures.ts` (registered as a dated
measurement in `scripts/check-published-figures.ts`). `/v1/batch` accepts an `Idempotency-Key` header: a resend
of the identical request inside 24 hours replays the stored response
(`idempotency_keys` table, `lib/idempotency.ts`) with `Idempotency-Replayed:
true` and bills nothing. A removal rewrites every stored body naming the
removed identifier and every replay is filtered against the suppression
list; the rows are never deleted, because a deleted key bills the retry
again. Batch rows carry `last_updated` and `stale`
(`lib/staleness.ts`, shared with single lookup) and misses report
`meta.previously_checked`.

`POST /v1/jobs` (gap 15 of `docs/AGENT-SYSTEM.md`) runs the standard job
pipeline (`createJob` + `processJobChunk`: live resolve on miss, exactly like a
web job) behind `authenticateApiRequest`. The list is bounded by `canSubmit`
(SUBMISSION_MULTIPLIER times the balance) and by one active job per account
(409 `JOB_ALREADY_ACTIVE` names the active id); matches are debited at finalize
by the idempotent `chargeForJob`, so a failed job is never billed. Jobs at or
under 10 wallets run inline; larger ones are worked straight after the
response (`after()`), slice after slice for up to 240 seconds, and the cron
worker continues anything left each minute.
`GET /v1/jobs/[id]` is zero-cost, scoped strictly to the key's
account (a mismatch answers the same 404 as a missing job; asserted in
`scripts/check-invariants.ts`), and on completion serves results in the batch
row shape: `publicTwitterField` with read-time reachability, evidence classes
through the `publicSources` allowlist, and the internal stage names mapped
through a public-stage allowlist so provider names cannot leak. The MCP server
exposes both as `walletlink_submit_job` and `walletlink_job_status`.

### Onchain rail (x402)

`app/api/x402/buy/route.ts` sells the $1 Agent pack for USDC on Base with no
account: pay, and the response carries a fresh API key. That key resolves
addresses; the two `/v1/reverse/*` lookups refuse it with 403
`ACCOUNT_REQUIRED` (`isWalletOnlyAccount` in `lib/x402-account.ts`, keyed on
the synthetic email), because a handle-to-wallets search needs somebody who
answers for it. Off unless `X402_PAY_TO`
is set. `lib/x402.ts` holds the protocol layer (`@x402/core` plus `@x402/evm`,
no Next peer requirement so no framework upgrade), `lib/x402-account.ts` mints
the wallet-keyed account, and `grantPackBySettlement` in `lib/credits.ts` is
idempotent on `credit_lots.settlement_id`, which holds the EIP-3009
authorization rather than the transaction hash.

The payment is the acceptance of the terms (2026-09-25, STA-47). The unpaid
402 states `TERMS_URL` and `TERMS_VERSION` in the resource description inside
`PAYMENT-REQUIRED` (all an auto-paying client reads), in a `terms` object in
the JSON body, and in a `Link: <…>; rel="terms-of-service"` header. No new
request field. `grantPackBySettlement` records the version in force when the
payment settled, and the time, on the lot. Zero x402 purchases had been made
when this shipped.

Three growth affordances (gap 18, 2026-09-01): `{"quantity": N}` in the buy
body buys 1-25 packs in one settlement at linear price (`quantityFrom` in
`lib/x402.ts` parses strictly; the requirements, verification and grant all
scale from the one number). A valid `wts_live_` key in the Authorization
header makes the buy a top-up: credits land on that key's account, no key is
minted, and the OAuth / invalid-key refusals land before any money moves.
Every 10th settled purchase from the same wallet grants one bonus Agent pack
via `grantCredits` (`countSettledPurchases` in `lib/x402-account.ts` counts
settlement ids naming the wallet, so bonus lots never count and a replay
cannot reach the branch). Constants `X402_MAX_QUANTITY` and
`X402_LOYALTY_EVERY_N` live in `lib/packs.ts`.

The Agent pack lives in `X402_PACKS`, never in `PACKS`, so it cannot reach
Stripe checkout and cannot appear on the nine surfaces `PACK_IDS` drives.

`app/api/x402/recover/route.ts` reissues a lost key against a signed challenge
(`lib/x402-recovery.ts`; single-use, five minutes, HMAC). The POST also takes
`revoke_others_and_reissue: true`, which revokes the account’s active keys and
mints one fresh key in a single atomic statement
(`revokeAllAndReissueKey` in `lib/api-keys.ts`): the escape from the key-cap
deadlock, since a wallet account has no email session to revoke from.
`scripts/check-invariants.ts` asserts the reissue sits behind the proof and the
spent challenge.
Accounts with `users.origin = 'x402'` get no free allowance.

**Sanctions screening (STA-41, 2026-09-25).** The buy route screens the
paying wallet against OFAC's SDN list the moment the payer is decoded, before
the lot read, verify and settle (`screenPayer` and `sanctionsRefusal` in
`lib/sanctions.ts`): a listed payer gets 403 `SANCTIONED_PAYER` ("This payment
cannot be accepted."), and a missing list, a list whose last successful refresh
is 7 days old, or a screen that cannot run gets 503 `SCREENING_UNAVAILABLE`.
A refusal is recorded before verify, one row per payer, verdict and hour
with an attempt counter; a `clear` screening is recorded after verify and
before settle (`recordClearScreening`), and a sale it cannot record is
refused. The list is built from
SDN.XML by `/api/cron/sanctions-refresh` every 6 hours: every `0x` + 40-hex
address in an entry, whatever ticker it is filed under (124 in the 2026-09-23
publication). After each refresh, every past x402 payer (the third field of
`credit_lots.settlement_id`, which has always stored it) is re-checked, and an
account a listed wallet paid for is frozen: `users.frozen_at` set, its keys
deactivated and refused by `lookupActiveKey` even if minted later,
`hasPaidAccess` false and every paid-feature gate answering 403
`ACCOUNT_SUSPENDED` with no upsell (`frozenAccountResponse`), new work and
unlocks refused with no upsell, a job or call in flight billed nothing (the
job fails with its results cleared; a charge from an earlier pass is emailed
for a refund decision), and x402 recovery, a top-up with its key
(`isFrozenAccountKey`), a USDC buy into it (after verify) and a signed-in
card checkout all answer the same 403; a card payment that still lands is
granted and emailed to the operator (`lib/account-freeze.ts` lists every
point). Nothing is refunded. An operator lifts a freeze on legal advice with
`scripts/sanctions-lift-freeze.ts` (`liftFreeze`), which records the
released (account, payer) pairs in `sanctions_freeze_releases` so the next
refresh does not freeze the account again for them. The payer that is screened is the
payer that pays: the buy accepts only a plain EIP-3009 authorization from an
EVM address (`isEip3009Only`, `EVM_ADDRESS` in `lib/x402.ts`), refuses before
settle unless verify names the screened payer, and emails the operator if a
settlement names another. Both
checkouts, this route and `/api/checkout`, first refuse a request whose Vercel
IP headers place it in `RESTRICTED_CHECKOUT_LOCATIONS` (`lib/geoblock.ts`: CU,
IR, KP, SY and UA-43, UA-40, UA-14, UA-09) with 403 `REGION_RESTRICTED`. A freeze,
a guard-refused refresh and 36 hours without a successful one each email
help@ at most once a day per condition (`lib/sanctions-alerts.ts` on the
shared `lib/ops-alerts.ts`, claims and sent markers in `ingest_state`, a dead
claim expiring after 5 minutes, every
send bounded to 10 s; the freeze email is read from the database, once per
account and listed payer; payment and job alerts are durable records resent
until sent), and show on the admin health panel; the runbook is in
`docs/OPERATIONS.md`.

### MCP server (for agents)

`app/api/mcp/route.ts` exposes eight tools over those nine endpoints at
`https://walletlink.social/api/mcp`. It bills nothing of its own: each tool
builds a request carrying the caller's credential and hands it to the v1 handler
through `lib/mcp-call.ts`, and the handler keeps ownership of authentication,
rate limiting and the credit debit. Doing either at the MCP layer would charge
the caller twice for one tool call.

Because the handler does the recording, `api_usage.endpoint` keeps the same
route literals the REST surface records, so MCP traffic needs no new keys in
`requests_by_endpoint`. Protocol
chatter (`initialize`, `tools/list`) reaches no handler, since it is the one
path no key-based limit covers, so it is bounded in `lib/ip-rate-limiter.ts`:
per account at 600 an hour under `/api/mcp:account` when the request carries a
credential that works, and per address at 120 an hour under `/api/mcp`
otherwise. Hosted Claude calls from Anthropic's shared outbound range, which is
why a working credential is never counted by address. The policy is `decide`
in `lib/mcp-gate.ts`. Tool descriptions live under `app/`, so
`scripts/check-design-language.mjs` greps their prose: the words it fires on are
listed in a comment at the top of the route.

### The dashboard

`app/dashboard/page.tsx` is the signed-in account surface at `/dashboard`. It
assembles what the account owns out of endpoints that already existed and had no
button: the credit lots and free window from `/api/credits`, saved lookups from
`/api/history`, claimed addresses from `/api/claim/mine`, and the developer plan
and usage from `/api/developer/usage`. It adds no endpoint and no table.

| File                                        | Role                                                           |
| ------------------------------------------- | -------------------------------------------------------------- |
| `app/dashboard/page.tsx`                    | The page: three-way auth branch, then the modules in order     |
| `app/dashboard/layout.tsx`                  | Metadata only, so the client page can be noindexed             |
| `components/dashboard/BalancePanel.tsx`     | Balance, packs and expiry, plus the free window                |
| `components/dashboard/ClaimedAddresses.tsx` | A second reader of `/api/claim/mine`, never a replacement      |
| `components/dashboard/DeveloperPanel.tsx`   | Plan, monthly totals, and the way into keys and connected apps |

**It is private, so it is noindexed and absent from the sitemap.** The layout
carries `robots: { index: false, follow: false }` rather than a robots.txt
Disallow, for the reason `app/admin/layout.tsx` records: a disallowed URL can
still be indexed from a link, and a noindex cannot be read on a page the crawler
is forbidden to fetch. It declares no canonical, because a canonical is a request
to be indexed. The only link to it is the account menu in `components/AccessBanner.tsx`.

**Gating is `entitled`, never `tier`.** The page reads `useCredits(!!user)` and
passes `entitled` down. The developer panel decides access before it fetches,
because `requireDeveloperAccess` defaults `requireApiTier` to true and answers
403 for listing keys and reading usage, not only for minting one. Connected
applications sit behind the keys dialog rather than inside the paid branch,
because `/api/oauth/connections` is deliberately not behind that guard: somebody
on the free allowance can connect an assistant and must be able to disconnect it.

**Deliberately not on it, each for a stated reason.** No upload widget, because
the block and its submit handler are entangled with `app/page.tsx` and two submit
paths would have to agree about `canSubmit`, `maxWallets`, the anonymous gate and
the save-to-history semantics. No results table, no activity feed and no chart: a
chart answers "how has this been going" and the page answers "where do I stand".
No running-jobs or X-lists module, because `/api/jobs` and `/api/x/lists` export
POST only and an index for either needs a route and an index migration first
(`lookup_jobs` has no index on `user_id`; `x_list_jobs` has none beyond its
primary key). Opening a saved lookup navigates to `/?lookup=<id>`, because the
results view is a virtualized working surface entangled with `app/page.tsx` and
a dashboard that also rendered it would be two products sharing a URL.

**The homepage no longer lists saved lookups.** It carried the same card behind
an `id="my-lookups"` anchor, and `/success` and `/dashboard` both routed to that
anchor rather than to a lookup. The list has one home now, and
`/?lookup=<id>` gives a saved lookup the address it never had: the deep link is
read in an effect on the statically rendered homepage, the same shape as
`/?contract=`, and deliberately not cleared from the URL, because here the
parameter is the address of what is on screen rather than a payload that must
not replay. Ownership is unchanged and enforced server-side: `/api/history/[id]`
answers 404 for a lookup that is missing and for one that is not yours, without
distinguishing them.

### Claiming an address

`app/claim/page.tsx` is the page where an owner confirms or corrects the record
we hold, at `/claim`, linked from the footer, the sitemap and the privacy
policy's removal section. All three are asserted, because the page shipped with
a canonical URL and nothing pointing at it: every route in was knowing the URL.

It reads without signing in, deliberately. The page explains what the claim
writes, what it earns and what we keep, in that order, before it asks for
anything, because the first thing we ask a stranger should not be an account
for a page whose subject is what we already hold about them.

| File                                            | Does                                                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `lib/attestation.ts`                            | The challenge a wallet signs, the frozen `ATTESTATION_CUTOFF` that is the entire grant gate, and `ClaimIntent`                     |
| `lib/attestation-consent.ts`                    | Hash-pinned consent versions. A correction ADDS a version, never edits one, so a row points at the words it actually agreed to     |
| `lib/claim-callback.ts`                         | The X half: reads the account once, keeps the numeric id, never the token. Also `cleanupAbandonedClaims`                           |
| `components/ClaimFlow.tsx`                      | EIP-6963 discovery, the wallet signature, and the claim/withdraw mode toggle                                                       |
| `app/api/claim/{challenge,start,withdraw,mine}` | Issue, begin, take back, and read back what this account holds                                                                     |
| `lib/removal-alerts.ts`                         | The email a withdrawal sends help@ (STA-50): what re-applying it after a restore takes, as a durable record of `lib/ops-alerts.ts` |

**A challenge carries an intent, in the signed text and in the HMAC prefix.**
Claiming and withdrawing are opposite acts and were once proved by identical
bytes, so a signature for either satisfied the other and somebody withdrawing
was shown the claim text in their wallet. Each route states its own intent and
never reads it from the request body. No function defaults it.

**The page shows what it already holds.** `GET /api/claim/mine` returns this
account's completed pairings, scoped by the session cookie and never by a
parameter, carrying no signature or verifier. Without it the page had no way
to answer "have I claimed", while promising control of your own row and
telling you to withdraw with "the same wallet" it would not name. The only
confirmation that existed was the `?claim=` banner, whose parameter
`ClaimOutcome` strips as it reads, so a reload erased it.

**The page asks for an account before it asks for a wallet.** Both routes need
a session and the challenge answers 401 without one, but that refusal used to
arrive after the wallet prompt, spending a connection approval on a fact the
page already held. Signing in from the card passes `next="/claim"`, one of two
literal paths `isAllowedReturnPath` in `lib/auth.ts` accepts beside the consent
shape (`/dashboard` is the other, added with the dashboard for the same
reason). Each is compared with `===` and carries no query, so tampering
produces that exact page or a refusal and nothing else.

**A withdrawal leaves an email in help@, as an emailed removal does** (STA-50,
2026-09-26). A withdrawal lives only in the database, so a restore of the
whole project from the nightly backup would lose every one made since that
backup. Once the erase has returned, the withdraw route sends one plain-text
email with the subject `[walletlink] Removal: claim withdrawn on /claim`,
which names nobody, and a body giving the time, the claim ids and each
identifier the withdrawal suppressed: what the operator removal endpoint needs
to apply it again. It is a durable record of `lib/ops-alerts.ts`
(`alert:removal:withdrawal:<claim id>:<time>` in `ingest_state`, one per
withdrawal, written before the send, resent by the daily cleanup, stripped of
its payload once sent, and sent once anyway if the row cannot be written), it
never throws and the route awaits it as a statement of its own, so it can
neither block nor undo the withdrawal. The restore runbook is in
`docs/OPERATIONS.md`.

**Removal emails in help@ are kept 90 days, then deleted** (decided
2026-09-26): the withdrawal emails, and the emailed removal requests, which
until then were deleted once done. 90 days is how long the nightly backups
are kept (`BACKUP_RETENTION_DAYS` in `lib/backup-retention.ts`, asserted equal
to `retention-days` in `db-backup.yml`), so after it no restore can need the
email. A daily Apps Script in the help@ mailbox
(`scripts/ops/help-inbox-removal-retention.gs`, kept in the repo for review)
permanently deletes each thread labeled `walletlink-removals` whose last
message is more than 90 days old, through `Gmail.Users.Threads.remove`, not
Trash. A Gmail filter labels the withdrawal emails by subject, and the
operator labels each emailed request by hand once its removal is done.
`scripts/check-invariants.ts` checks the script against the constant and lets
the runbook, this file and the CHANGELOG state the deletion only while the
script performs it.

**The suppression refusal on `/api/claim/challenge` is claim-only.** Withdrawal
suppresses before it erases, so a failure between the two leaves the wallet
suppressed with the pairing still served; refusing the retry told the person
the address was already removed when it was not. A withdrawal of a suppressed
wallet is finishing the suppression, not evading it.

### Privacy policy and retention

`app/privacy/page.tsx` is the published policy, at `/privacy`, linked from the
footer and the sitemap. It links to the terms of service (`/terms`, below). Two
rules govern it and both are enforced:

**Every period it states is one the code enforces.** `app/api/cron/cleanup/route.ts`
runs daily and owns all of them. Writing the policy is what surfaced that
`cleanupExpiredAuth`, `cleanupOldIpBuckets` and `cleanupAuthorizationRequests`
existed with **no caller**, so sessions, spent sign-in tokens and hourly IP
buckets had accumulated since each table was created. Analytics events had no
expiry at all and now have 400 days, the longest a browser will hold a
first-party identifier under the Chrome cap.

**The figures are imported, never restated.** The page reads `CACHE_TTL_DAYS`,
`ANALYTICS_RETENTION_DAYS`, `IP_BUCKET_RETENTION_HOURS`, `SESSION_DURATION_DAYS`,
`MAGIC_LINK_DURATION_MINUTES`, `MAGIC_LINK_RETENTION_HOURS`,
`NEGATIVE_RECHECK_DAYS` and `OAUTH_TOKEN_RETENTION_DAYS`. `scripts/check-invariants.ts` asserts each is read as a
constant rather than written as a digit, that each cleanup is actually called,
and that the job is scheduled in `vercel.json`.

**The backup period is one constant too.** `BACKUP_RETENTION_DAYS`
(`lib/backup-retention.ts`, 90) is the `retention-days` GitHub enforces in
`db-backup.yml`, asserted equal, and every use on the page reads it: the
backups, and the removal emails in help@, which are kept that long after the
removal and then deleted (decided 2026-09-26, STA-50). What deletes those
emails is the help@ Apps Script from #401, so this page merges after it.

**STA-45 (2026-09-25) closed the periods the page stated with nothing behind
them.** `cleanExpiredCache` existed with no caller, so an expired cache copy
stayed until a later lookup replaced it; the cleanup now calls it, in
batches, because 498,075 of 616,026 rows were past the TTL. `api_usage` is
kept `API_USAGE_RETENTION_MONTHS` (13), `rate_limit_buckets` go
`API_BUCKET_RETENTION_DAYS` (2) after the period they count ends (keyed on the
bucket key, never `created_at`, which would reset a month's quota), and
payment records are kept `PAYMENT_RECORD_RETENTION_YEARS` (7). The ledger
purge after that runs; the `credit_lots` and `users` Stripe-id purge is
written and counted but held off by `PURCHASE_RECORD_PURGE_ENABLED`, because
a lot is also a payment's replay key, the x402 loyalty count and the lifecycle
mail's "has bought" (`lib/retention.ts`). `lifecycle_emails` is kept while the
account exists. Sessions no longer store a user agent. Server log lines mask
emails and wallets: the call sites that print one use `maskEmail` or
`maskWallet`, and `instrumentation.ts` runs every Node log line through
`redact` (`lib/redact.ts`), which is what covers an error object printed
whole. `docs/OPERATIONS.md` has the full cleanup table.

Processors are named by role. Identity sources are a category rather than a
list, which GDPR article 13(1)(e) permits and which keeps the CLAUDE.md rule
about never naming a data provider intact.

Stage 1 of the right to removal (2026-09-02) laddered the removal section:
removal is by email and executed by hand, suppression is permanent because
the suppression list blocks re-collection, a 30-day quarantine copy exists
solely so a mistaken removal can be undone, and saved customer lookups have
the identifier removed. The no-proof sentence, the jurisdiction-blind stance
and the 30-day SLA all stand; exports a customer already downloaded stay out
of reach, as the page has always said. The retention table gained two rows
the cleanup cron enforces: removal quarantine copies (30 days) and
background job payloads (30 days). The decided policy is under principle 8
in `docs/AGENT-SYSTEM.md`; the operator runbook is in `docs/OPERATIONS.md`.

**The STA-41 audit (2026-09-24, decided 2026-09-25).** Every sentence was
checked against the code, and the owner decided each point where the code and
the page disagreed. Where the decision is a code change, the page is written
for the state after it ships, and the page merges after those PRs: STA-45
(`cleanExpiredCache` called daily, so cached raw results say `CACHE_TTL_DAYS`
again; API request records kept 13 months; API key rate-limit counters deleted
two days after their minute, day or month ends; payment records purged after
seven years; `auth_sessions.user_agent` no longer stored; emails and wallets
masked in log lines), STA-46 (a removal amends or deletes API retry copies and
filters replays, and an emailed removal clears the claim record, plus a
"keep today's suppression list" step in the ops restore runbook) and STA-47
(an "I agree to the terms" step at checkout and the USDC buy, recorded with
the time and the terms version). A removal lasts until the person asks to undo
it, with the proof an access request needs (a wallet signature or a post from
the account); `unsuppressIdentifier` with `acknowledgePurged` is the tool, and
the policy is who may ask. Since #393 every list runs in the worker, so the
page has no exceptions for lists over ten addresses, and Inngest is listed as
having run them until 25 September 2026. The page states no position on data
broker registration, EU and UK transfers or a GDPR article 27 representative:
those wait on counsel.

### Terms of service

`app/terms/page.tsx` is the terms of service with the acceptable-use policy
inside them, at `/terms`, linked from the footer beside Privacy, from the
sitemap and from the privacy page. It follows the privacy page's rules: every
figure is imported (`lib/packs.ts`, `lib/api-plans.ts`, `lib/match-gate.ts`,
`lib/ip-rate-limiter.ts`, `lib/access.ts`), the canonical sentences are quoted
from `lib/canonical-sentences.ts`, and it promises only what the code does or
what a person does by hand (refunds, notices, appeals). The credit lifetime is
stated as `CREDIT_LIFETIME_DAYS`, not months, because lots expire at 365 days,
and the legacy unlimited plan's fair-use cap is `LEGACY_UNLIMITED_DAILY_WALLETS`.
Enforcement lists revoking keys and disconnecting applications, which exist;
an account block and deletion for a breach are STA-47 and are not promised
until they ship. The x402 tenth-purchase bonus is documented, not promised in
the terms. Wyoming law and courts govern, and the entity is a Wyoming LLC. Email is
the only contact the page gives: the owner chose to leave out a postal
address (2026-09-26). The outreach rules (own token, collection or community only)
agree with the "who it is not for" line in `app/llms.txt/route.ts` and with
`.agents/product-marketing.md`. It is not yet in `namesEntity` or the footer
and sitemap assertions in `scripts/check-invariants.ts`, which check `/privacy`
only.

### OAuth 2.1 for the MCP server

Anthropic's software directory requires OAuth for an authenticated remote MCP
server (policy section 5.D), and a static bearer key does not satisfy it. The
whole authorization server is in this repo; nothing is delegated.

| File                                      | Holds                                                         |
| ----------------------------------------- | ------------------------------------------------------------- |
| `lib/oauth/metadata.ts`                   | Both discovery documents, the scope, the 401 challenge string |
| `lib/oauth/clients.ts`                    | Metadata-document fetch and validation, redirect URI matching |
| `lib/oauth/requests.ts`                   | One authorization request from arrival to spent code, PKCE    |
| `lib/oauth/grants.ts`                     | Consent, access tokens, refresh rotation, revocation          |
| `app/oauth/authorize/`                    | Validation and the consent screen                             |
| `app/api/oauth/{token,register,revoke,…}` | Token exchange, RFC 7591 registration, RFC 7009 revocation    |
| `app/api/oauth/metadata/*`                | The two documents, reached through `next.config.ts` rewrites  |

Four things worth knowing before touching any of it:

**The access token is an `api_keys` row**, carrying `oauth_grant_id`. Metering,
the three rate-limit windows, the balance check and the usage ledger all key off
that table, so this is the only shape that avoids a second copy of each. It
follows that an access token also authenticates a REST call: the eight tools are
the nine endpoints, so the two surfaces reach the same data on the same balance,
and `lib/oauth/grants.ts` says so rather than implying a boundary.

**The discovery documents are rewrites, not routes.** The App Router does not
route a directory whose name starts with a dot, silently: an `app/.well-known/`
route compiles and is absent from the build. Confirmed by building it.

**Refusal is a 401, never a tool error.** A 200 carrying `isError` is read by a
client as a tool that failed, so no token is refreshed and nobody is offered a
connection. An expired or revoked access token is refused on every method, the
handshake included, as the MCP authorization spec requires. A mistyped bearer
key is the deliberate exception: it passes to the API, which says in words
that the key is wrong, rather than meeting a consent screen.

**The sign-in detour carries nothing a client supplied.** `/oauth/authorize`
validates and stores the request first, then refers to it by an opaque id, so
the magic-link round trip has no attacker-controlled URL to carry.
`isAllowedReturnPath` in `lib/auth.ts` accepts that one shape and no other.

Three tables (`oauth_clients`, `oauth_grants`, `oauth_authorization_requests`)
plus `api_keys.oauth_grant_id`, applied by `scripts/migrate-mcp-oauth.ts`
(`oauth_grants.refresh_rotated_at` and `refresh_grace_hashes` on an existing
database by `scripts/migrate-oauth-refresh-grace.ts`). Presenting a refresh
token a rotation replaced revokes the grant, except while rotations keep coming
within 30 seconds of the last rotation: a token rotated out in that burst then
answers 503 with `token_rotated` and no tokens, so parallel refreshes from one
client do not end the connection. All
three are in `READ_ONLY_TABLES` and deliberately not in `BACKUP_TABLES`: a grant
is a live credential, and restoring one from last night would resurrect a
connection somebody revoked this morning.

Every endpoint here has a limit in `lib/ip-rate-limiter.ts`, and the token
endpoint's is per connection. A refresh token that names a grant, and a code
whose client, redirect and verifier all match, is counted against that grant,
60 an hour under `/api/oauth/token:grant`: hosted
Claude exchanges and refreshes from Anthropic's shared outbound addresses,
where a count per address would be one count for every Claude user. A
credential that is not the shape we mint is refused before any read, and a
well-formed one that names nothing is counted per address, 120 an hour under
`/api/oauth/token`. No `client_id` keys a limit, since every client is public.
Revocation reads its bucket before the lookup and counts only a token that
names nothing, 60 an hour under `/api/oauth/revoke`, answering 503 while it is
spent, so live and dead tokens are refused alike. A fresh request to the
consent screen is counted per browser address, 30 an hour under
`/oauth/authorize`, and registration counts only a registration that writes,
10 an hour under `/api/oauth/register`.

**The metadata-document fetch connects only where it checked** (STA-39 D).
`fetchCimdDocument` in `lib/oauth/clients.ts` uses `https.request` rather than
the global `fetch`, because only the former takes a `lookup`: `pinnedLookup`
resolves the host once, refuses the whole answer when any address in it is not
public, and hands the socket only addresses it checked. `agent: false`, the
peer is checked again on connect, one 5-second deadline covers the whole fetch,
the 64 KiB cap is counted in bytes as the body arrives, only identity encoding
is accepted, and a redirect is refused. The classifier is two `node:net`
BlockLists, one per family: a single list would match every IPv4 query against
the `::ffff:0:0/96` rule. `clientIdUrlProblem` refuses a `client_id` that is
not https, not canonical, has no path, carries credentials or a fragment, or
names an IP address. The consent page shows `CimdError.publicMessage` only, one
phrase for every failure to load a document. Registration keeps the grants in
`GRANT_TYPES_SUPPORTED` (the same constant the metadata advertises) and drops
the rest instead of refusing the request.

**Spent access-token rows are deleted.** Every refresh writes a new `api_keys`
row, so the daily cleanup deletes a token's row `OAUTH_TOKEN_RETENTION_DAYS`
(400) after it stopped working, by expiry or revocation, fenced by both
`oauth_grant_id` and the `wts_mcp_` prefix. The delete cascades to the row's
`api_usage`, `rate_limit_buckets` and `idempotency_keys`, which is why the
period must exceed the admin journey's 365-day window and a calendar month;
`scripts/check-invariants.ts` pins both. No row is old enough before
2027-09-29. Dashboard keys are never deleted.

`server.json` at the repo root is the registry manifest. The server is published
to the official MCP registry as `social.walletlink/wallet-identity` (reverse-DNS
of the domain, which the registry requires), verified by a DNS TXT record on the
walletlink.social apex. The Ed25519 signing key lives outside the repo at
`~/.walletlink/mcp-registry-key.pem` and is the only way to publish an update;
the Cloudflare record is commented with its location. Publish with
`mcp-publisher login dns --domain walletlink.social --private-key <hex>` then
`mcp-publisher publish`.

`docs-site/openapi.yaml` is the machine-readable description of all eight: request and response schemas, both authentication forms, every error code, and the rate-limit and staleness headers. It is what the MCP server, SDK generation and agent discovery are built on, so it has its own CI gate in `.github/workflows/docs-freshness.yml`: touching a route, a validator, a plan limit or the `sources` enum requires touching the spec, and touching the spec runs `redocly lint` over it.

Farcaster usernames are validated as `[a-z0-9][a-z0-9.-]{0,31}` rather than as the fname spec, because `social_graph.farcaster` holds both fnames and attached ENS names and the reverse lookup matches on the column. See the comment on `isValidFarcasterUsername` in `lib/api-auth.ts` for the measurement behind it.

### Admin

| Endpoint                       | Purpose                                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/dashboard`         | Usage metrics, match analytics, performance stats (supports `?period=today\|week\|month`)                                                                      |
| `/api/admin/analytics/journey` | The whole funnel over one window: sources, sessions, events, gates, gate conversion, purchases, the agent rail, both rates, and the previous window for deltas |
| `/api/admin/users`             | User management                                                                                                                                                |
| `/api/admin/jobs`              | Job management                                                                                                                                                 |
| `/api/admin/whitelist`         | Whitelist management                                                                                                                                           |
| `/api/admin/social-graph`      | Manual wallet enrichment                                                                                                                                       |
| `/api/admin/conflicts`         | The handle conflict queue with reachability on both sides, and the resolved counts                                                                             |

`journey` replaced `analytics/funnel` and `analytics/paywall`, which the panel
called separately at two different window lengths and drew as two funnels with
two denominators. One window, chosen once by the reader, is the point of it.

Stage 1 of the right-to-removal system (2026-09-02) adds an operator removal
surface behind the same admin auth (`lib/admin-auth.ts`): execute a removal
(insert and commit the suppression row first, then copy-and-delete each
affected row into quarantine in one atomic statement per table, then amend
saved results, in that order) and un-suppress within the 30-day
quarantine window. The runbook, the uniform reply script included, is in
`docs/OPERATIONS.md`.

**The panel has nine destinations, in two groups** (`components/admin/AdminNav.tsx`).
Analytics: Pulse, Funnel, Growth, Revenue, Health. Operations: Usage, Records,
Accounts, Data. It had thirteen, and four of the pairs answered the same question
from two places; the mapping is in the nav's own comment and in CHANGELOG.

---

## Environment Variables

```bash
# Required
DATABASE_URL=postgres://...              # Neon PostgreSQL

# API Keys
NEYNAR_API_KEY=...                       # Farcaster data
WEB3BIO_API_KEY=...                      # Higher rate limits
ALCHEMY_KEY=...                          # Onchain name records, Ethereum and Base
MORALIS_API_KEY=...                      # First ERC-20 holder index (paused since 2026-08-31)
OPENSEA_API_KEY=...                      # Second ERC-20 holder index + profile enrichment

# Stripe
STRIPE_SECRET_KEY=...
STRIPE_WEBHOOK_SECRET=...
STRIPE_PRICE_PACK_TRIAL=price_xxx        # $29, 250 matches
STRIPE_PRICE_PACK_CAMPAIGN=price_xxx     # $99, 1,500 matches
STRIPE_PRICE_PACK_SCALE=price_xxx        # $299, 6,000 matches
STRIPE_PRICE_PACK_INDEX=price_xxx        # $899, 25,000 matches
# STRIPE_PRICE_PRO / STRIPE_PRICE_UNLIMITED: legacy, not required; nothing sells them

# Email (Resend)
RESEND_API_KEY=...

# Optional
INNGEST_EVENT_KEY=...                    # Retired route only (registers nothing since STA-44); goes with it
INNGEST_SIGNING_KEY=...
USE_CONNECTION_POOLING=true              # Neon pooler; also the only driver with transactions
ADMIN_EMAILS=admin@example.com           # Comma-separated
X_RESOLVER_API_BASE=...                  # X account resolver origin (see lib/x-resolver.ts)
X_RESOLVER_API_KEY=...
CONFLICT_RECHECK_CREDITS=300             # Resolver credits the daily conflict resolution may spend on rechecks
```

---

## Performance Optimizations

### API Pipeline

- **Neynar first**: Fast batch API (200 wallets/request) runs before Web3Bio
- **Skip Web3Bio for covered wallets**: Only call slow API for wallets without Twitter
- **15-second timeouts**: Prevents hanging requests
- **Parallel batches**: Neynar processes 5 batches concurrently

### Frontend

- **Table virtualization**: Only renders visible rows (~35) instead of 10K+
- **Component memoization**: React.memo, useMemo, useCallback throughout
- **Debounced search**: 300ms delay to prevent lag
- **Adaptive polling**: Starts at 2s, increases to 5s when idle

### Database

- **Composite indexes**: `(status, created_at)` for job queue queries
- **COUNT FILTER**: Efficient aggregation instead of full scans
- **Connection pooling**: Optional Neon pooler for lower latency

---

## Common Tasks

### Adding a new pack

1. Add the entry to `PACKS` in `lib/packs.ts` with its price, match count and `priceEnvVar`
2. Create the one-off Stripe price and set that env var
3. Nothing else: the pricing modal, the checkout, the comparison pages (`PackPricing.tsx`) and the schema.org offers in `app/layout.tsx` all read `PACKS`

### Adding a new data source

1. Create client in `lib/` (e.g., `lib/newapi.ts`)
2. Add to pipeline in `lib/job-processor.ts`
3. Update `WalletSocialResult` type in `lib/types.ts`
4. Add tracking to `lib/analytics.ts`
5. Update cache schema if needed

### Running locally

```bash
npm install
cp .env.example .env.local  # Fill in values
npm run db:push             # refuses; see CLAUDE.md, "Schema changes"
npm run dev                 # Start dev server
```

---

## UI Guidelines

- **Never reference API providers in UI** (Web3.bio, Neynar): use "all data sources"
- **Sentence case for headings** - "My lookups" not "My Lookups"
- **Curly apostrophes** - "We'll" not "We'll"
- **No time estimates** - Never predict how long tasks will take
- **Social proof = comparisons** - "9x industry avg" not progress bars

---

## API access (included with every pack)

The public API at `/api/v1/*` is included with every credit pack rather than sold
separately, and every call draws on the same match credits as the app: a wallet that
resolves costs one match, a miss costs nothing, and a call with no credits left returns
`402 NO_CREDITS`. Every v1 route reads **only** from `social_graph` (none of them calls
an external provider), so the marginal cost of a request is a Postgres read.

| Account                      | api_plans row | Requests/day | Max batch |
| ---------------------------- | ------------- | ------------ | --------- |
| Any pack (`CREDIT_API_PLAN`) | `developer`   | 5,000        | 50        |
| Legacy Pro                   | `developer`   | 5,000        | 50        |
| Legacy Unlimited             | `startup`     | 50,000       | 200       |

The plan comes from `apiPlanForAccount(tier, hasCredits)` in `lib/api-plans.ts` (a
legacy tier wins where it is higher) and is never read from the request: the create
endpoint previously took `plan` from the body and only checked the row existed, so a Pro
account could have asked for `enterprise` limits. Key creation in `lib/developer-auth.ts`
needs a live credit lot or a legacy tier (the free allowance is not API access); a key
outlives its credits and simply returns 402 until a pack is bought.

The `api_plans` rows are rate-limit plans, not products. Their `priceMonthly` values
(`developer` $49, `startup` $199, `enterprise` $799) date from when standalone monthly
API plans were considered; none was ever sold, and `/api/developer/plans` now publishes
the packs instead (fixed 2026-08-21).

**A lookup belongs to a visit** (`lookup_jobs.session_id`). The browser sends its
session id with the job, `/api/jobs` validates it as a UUID before use, and it is
stored on the row so `lookup_completed`, emitted minutes later by a worker, can
carry the same session as `lookup_started`. Null means no visit behind it: the
seed cron and the public API both create jobs and neither has a browser.

**The non-buyer check-in runs daily at 16:00 UTC** (`/api/cron/checkin-nonbuyers`,
`lib/checkin-campaign.ts`), five per variant per day, an hour after the welcome
sequence so an account due both gets them an hour apart. It is plain text from
`starl3xx@`, not the branded template, and it ends by running out of people.

**Stop it with a row, not a deploy.** `isPaused()` reads `ingest_state`, so one
UPDATE halts the next run:

```sql
INSERT INTO ingest_state (name, value, updated_at)
VALUES ('checkin_campaign', '{"paused":true}'::jsonb, now())
ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
```

The switch fails closed: a read error returns paused, because a switch whose
failure means "carry on" is not a switch.

**A sale is booked where credits are granted** (`bookSale` in `lib/credits.ts`),
on both the Stripe and x402 rails, awaited and only on the branch that wrote.
`provisionPaidAccess` books the legacy tier purchase for the same reason. A
hand-issued credit is not a sale.

**The funnel reports sessions and engaged sessions.** Engaged means more than one
event, or one that is not a pageview. Both are shown, because the gap between
them is the finding rather than noise to be filtered out.

**There are two funnels and they are not interchangeable.** `getSessionFunnel`
counts distinct sessions that reached each step, so a ratio between two of its
steps is a ratio between two groups of people; `getUserFunnel` counts events, so
one visitor opening the pricing modal six times is six. The session funnel forces
the money tail to fall (the buy-credits modal is the only way into a Stripe
checkout) and leaves the steps above it as measured, so "saw pricing" may exceed
"got results". `payment_completed` has no session, so "paid" is joined by account
email _and_ requires the session to have reached checkout; without that second
test it counts every visit a buyer ever made.

**There is one definition of conversion**, `conversionRates` in `lib/analytics.ts`,
returning `pricingToPaid` and `lookupToPaid`. Both are `null`, never 0, when the
denominator is zero. Three panes previously computed three different rates and
called all of them "conversion rate".

**A raw-SQL window bound goes through `utcBound`.** The timestamp columns are
`timestamp without time zone` holding UTC, and interpolating a JS `Date` into a
`sql` template sends a local-offset string whose offset Postgres then discards.
Production is UTC so it never bit there, which is exactly why it needed asserting.

**Attribution is first touch, recorded once per browser** (`lib/first-touch.ts`).
The referring host, `?ref=` and the three UTM parameters are reduced to one
groupable string in `users.acquisition`, written on insert only so a later
sign-in cannot rewrite where an account came from. **Not `users.origin`**, which
says which rail minted the row and whose `'x402'` value `getBalance` reads to
withhold the free allowance. The value rides on `magic_link_tokens.acquisition`
because the browser holding the first touch is the one
that requested the link, not necessarily the one that opens it. Only the referring
**host** is kept, never the full referrer URL.

**AI assistants are classified at read time, not at write time**
(`aiAssistantFrom`, same file). The stored value keeps the measurement
(`utm:chatgpt.com/via:chatgpt.com`) and a list of known hosts decides what it
means, so adding an assistant reclassifies every arrival already recorded
rather than only the ones after the deploy. The roll-up appears under "Where
sessions came from" on the admin funnel pane, separate from the source table
because that table caps at 19 rows and this channel is smaller than the cap.
The classifier reads only the parts that say where a browser came from, never
`ref:`, so a campaign named after an assistant cannot manufacture arrivals
from it.

**Browser events** go to `POST /api/analytics/track` by beacon or a keepalive
fetch. The browser continues immediately. The handler awaits `trackEvent` so
the serverless invocation stays alive while the insert runs. Write errors are
logged and the response stays best effort. A 200 alone cannot prove storage.

**Crawlers are tagged, not dropped** (`lib/bots.ts`, STA-56). The analytics
ingest sets `metadata.bot` on every event from the request’s own User-Agent:
`true` with the recognizing token in `metadata.crawler` for a listed crawler, or
for a browser reporting `navigator.webdriver`, and `false` otherwise. A client
cannot set, clear or name it. The User-Agent itself is never stored (STA-45).
`POST /api/jobs` reads the same list and answers a crawler with a 200 that starts
nothing (`{ status: 'skipped' }`), recorded as `crawler_lookup_refused`; the
homepage reads a response with no `jobId` as not started. The list is product
tokens matched as whole tokens, never a bare `bot`, which matches Cubot phones.
It holds every crawler Meta documents, because the 2026-09-30 burst came from
Meta’s network. A crawler that sends an ordinary browser string is recognized
by nothing and counts as a person. The public API (`/api/v1`, `/api/mcp`) does
not read it.

**Listing links carry `?ref=dir-<surface>`** since 2026-09-29: `dir-apify` on
the Apify Actor's README, input form and run messages, `dir-registry` on the
MCP registry's `websiteUrl` in `server.json`, `dir-github` on the repo README.
There is no directory channel. With no referrer a tagged arrival is a
`campaign` named `dir-<surface>`, and with one the host decides, as for any
tag; `channelFrom` explains why and the invariants hold both cases.

**The reverse endpoints are the differentiated part.** `handle → wallets` is a question
the accumulated graph can answer and a CSV export cannot. It draws match credits like
every other call, one per wallet returned.

**Reverse matches the second attested X account as well as the primary**
(`walletsBySecondaryHandle` in `lib/handle-reachability.ts`). It reads the same
`FROM` clause and the same source allowlist as `alsoOnXForWallets`, so a wallet
is only returned for a handle its own row displays. **Never as a correlated
`OR EXISTS`:** measured on production that scans all 5.1M graph rows and takes
19.7s against 42ms for resolving the wallets first and matching by primary key.
The free count uses `countBySecondaryHandle`, which returns a number, because
`/api/reverse` must not read a wallet address above the entitlement gate.

**The app's own door onto it discloses in two halves** (`app/api/reverse/route.ts`,
`lib/reverse-access.ts`). The **count** of wallets carrying a handle is free, keyless
and available to an anonymous caller, bounded per address at the `/api/reachability`
limit because it is the same disclosure at the same cost. The **addresses** need
`hasPaidAccess`. The locked branch returns before the row query runs, so an unentitled
caller's request never reads a wallet at all rather than reading them and declining to
print them. This is the same split `/check` publishes in prose; the public
`/v1/reverse/*` endpoints are unaffected and remain key-authenticated and metered.

---

## Recent Changes (2026-11-21)

- **The database is allowed to sleep (STA-77).** Neon suspends the compute
  after five idle minutes and then bills storage only. Work now starts itself:
  the submit routes, the seed and refresh crons and the X callback call
  `kickWorker` (`lib/worker-kick.ts`), a POST with the cron secret and an
  `x-worker-kick` hop count that the worker answers 202 and works in
  `after()`. A run that leaves work behind and made progress kicks the next
  one. `/api/jobs/worker`, `/api/cron/x-list` and `/api/cron/welcome-first`
  run hourly at :07 as the safety net. Keyless MCP discovery is limited in
  memory (`checkMemoryRateLimit`); `/api/wins` is edge-cached for 6 hours; the
  hero read is data-cached and expired by `expireHeroCache`
  (`lib/identity-hero/cache.ts`) on every removal and refresh; holder pages
  keep a week and `GET /api/cron/warm-holders` (07:30 UTC, `CRON_SECRET`)
  regenerates them and the sitemap each morning. The outreach runner reads the
  database only when it could send (`couldSendNow`).
- **Holder data from the data cache (STA-77 follow-up).** The markdown mirror,
  holder pages, hub, sitemap and `/api/starter-collections` read the holder
  aggregate through `unstable_cache` wrappers in `lib/holder-pages.ts` and
  `lib/starter-collections.ts` (a week, tag `holder-data`, keyed by
  `CACHE_ENV` from `lib/cache-env.ts`). `/api/cron/warm-holders?phase=expire`
  (07:28 UTC) computes reports and overlaps in one SQL statement so both
  share the same holdings snapshot during imports. The previous generation
  stays available. The same counts and dates supply the listing. One
  aggregate-only row in `ingest_state` (`holder_refresh_v1`) holds the three
  parts together. Only after a successful write does the handler expire
  the cache. The plain call (07:30) waits for publication before fetching
  pages. Cache fills can use the staged parts for 15 minutes.
- **Full attestation history.** `lib/ethos-history.ts` persists only event
  IDs and scan progress under `ethos_full_history_v1`. Discovery extends
  through a fixed block. The sweep reconfirms current state for all IDs,
  resolves competing claims across the entire pass and marks completion
  after ingest. Weekday continuations use known handles only. The daily
  frontier remains in `ethos_onchain_sweep`.
- **Batch costs.** The worker passes its job ID to both upstream batch
  metrics. This preserves one row per recorded batch and allows joins to
  seed and non-seed jobs without adding a request or write per visit.
- **Holder directory at build time.** The existing 07:30 UTC warm saves the
  public listing in one `ingest_state` row (`holder_build_listing_v1`).
  `npm run build` runs `scripts/build.ts`. On production with a database,
  `scripts/holder-build.ts` reads the row or computes the listing once if
  the copy is missing, invalid or older than 26 hours. It passes a temporary
  file to the Next build child and removes it on exit. `holderPageListing`
  in `lib/holder-build.ts` reads the file for the hub and sitemap, keeping
  the aggregate outside both page timers. Runtime regeneration still reads
  the tagged cache. No new cron or per-visit write.
- **One holder snapshot for every report (STA-77, PR #432).** The holder
  pages and the markdown mirror read `getHolderCollectionCached`,
  `getHolderStatsCached` and `getHolderOverlapCached`, which look up two
  bulk entries: `readHolderReports` (every seeded contract with imported
  holders, and its stats) and `readHolderOverlaps` (the top five overlaps of
  each, under `OVERLAP_MIN_SHARED`). The warm cron fills both first, through
  `warmHolderSnapshot`. The per-report queries remain for
  `scripts/concierge-signals.ts` only.
- **Shared cache entries (STA-77, PR #433).** `sharedCache` in
  `lib/shared-cache.ts` wraps `unstable_cache` so pages and route handlers
  read one entry per name (Next otherwise keys on the compiled callback, which
  differs per layer). The `-vN` in a name is the entry's only version. Pages
  read each holder entry once per render (React `cache`); the markdown route
  reads it once per request (`getHolderReportCached`).

## Recent Changes (2026-08-24)

- **The welcome sequence has two runners.** `/api/cron/welcome-first`
  (`*/5 * * * *`) sends `welcome-1` only, to accounts older than
  `FIRST_TOUCH_DELAY_MINUTES` (5) in `lib/welcome-sequence.ts`.
  `/api/cron/welcome-sequence` (15:00 UTC daily) owns days 2, 5, 9 and 14 and
  keeps a day-0 pass as the safety net. Both select through the shared
  `ELIGIBLE_USER` fragment and send through `claimAndSend`, which takes the
  `lifecycle_emails` row before sending so the overlap at 15:00 cannot double
  up. Enrollment stays automatic: an account created on or after
  `SEQUENCE_START` (2026-08-23) is in unless it opted out, holds a legacy tier,
  is whitelisted, or has bought a credit pack. `lifecycle_emails.confirmed_at`
  separates a claim from a delivery: it is written after the send succeeds, and
  `reclaimStaleClaims` deletes unconfirmed claims older than 15 minutes so a
  process killed mid-send does not leave a person permanently marked as
  emailed. Migration `scripts/migrate-lifecycle-claim.ts`.

## Recent Changes (2026-08-22)

- **Lifecycle email pipeline.** `users.email_opt_out` plus the
  `lifecycle_emails` send ledger (unique on user and email key), the
  stateless-HMAC `/api/email/unsubscribe` endpoint (GET and RFC 8058
  one-click POST), and `sendLifecycleEmail` in `lib/email.ts`
  (List-Unsubscribe headers, reply-to help@, refuses without
  `EMAIL_UNSUBSCRIBE_SECRET`). Migration:
  `scripts/migrate-email-lifecycle.ts`, run BEFORE deploy, then
  `scripts/migrate-grant-readonly.ts`. The relaunch campaign
  (`scripts/relaunch-trial-grant.ts`) grants the Trial pack to every
  never-bought account and emails them; dry-run default, nothing sent yet.
  Drafts and run order: `docs/EMAIL-SEQUENCE.md`.
- **Handle conflicts, bucket 1, resolve automatically.** `lib/conflict-resolution.ts`
  accepts the attested source's handle where ours is `not_found` or `unavailable` and
  theirs is live, both on checks no older than 7 days, and any supplied id matches. New
  column `social_graph.twitter_renamed_from` keeps the old handle
  (`scripts/migrate-handle-renames.ts`). New cron `/api/cron/resolve-conflicts` at 08:40
  UTC with `CONFLICT_RECHECK_CREDITS` (default 300) for rechecks. Manual entry
  `scripts/resolve-handle-conflicts.ts [--dry-run] [--limit N]`. Admin conflicts pane
  gains Resolved and Resolved in 7 days. Both-live conflicts are never swapped.
- **Both-live conflicts are surfaced as a second handle.** New public field
  `twitter.also` (`{ handle, url, source }`) on `/api/v1/wallet` and `/api/v1/batch`,
  present only where an unresolved conflict has both handles live and any supplied id
  matches; `source` is the public evidence class. The app result carries it as
  `twitter_also` (`lib/types.ts`), stamped in `lib/job-processor.ts` by
  `stampAlsoOnX`, shown under the X handle in `components/ResultsTable.tsx`, exported
  as a `twitter_also` CSV column and included in the X list by
  `components/ExportButton.tsx`. Read by `alsoOnXForWallets` in
  `lib/handle-reachability.ts`, one query per batch.
- The free `/api/reachability` checker reports a username’s status, date and
  wallet count via `lib/handle-check.ts`. Only a wallet lookup can flag a
  reassignment by comparing the stored and observed numeric X account IDs.
- **Done (2026-08-22):** every social_graph writer that carries an incoming X
  handle refuses one equal to `twitter_renamed_from`. The sweep and the live
  lookup upsert shipped with the guard (PRs #135/#136). The fill-if-empty
  ingests (`lib/ens-harvest.ts`, `lib/attested-links.ts`) gained it in the
  follow-up: their stored handle is NULL exactly on rows that were cleared, so
  an ENS text record or an attested link that still carries the dead string
  could refill it. A refused fill writes nothing, including no source label,
  no quality bump and no timestamp.

## Recent Changes (2026-08-21)

- **Credit packs replace tiers.** Four packs in `lib/packs.ts`: `trial` ($29, 250
  matches), `campaign` ($99, 1,500), `scale` ($299, 6,000), `index` ($899, 25,000).
  One-time Stripe checkout (`mode: 'payment'`, `createPackCheckoutSession`), granted as
  a `credit_lots` row. A purchase never changes `users.tier`.
- **The unit is a match**: a wallet resolved to an X handle or a Farcaster account.
  Misses cost nothing. Jobs are charged on completion (`chargeForJob`, idempotent on job
  id); API calls are charged per call (`chargeForApiCall`).
- **Credits last 12 months** (`CREDIT_LIFETIME_DAYS`), spent FIFO by expiry.
- **Free is 100 matches per rolling 30 days**, cumulative and account-wide over
  `credit_ledger` (`FREE_MATCHES_PER_WINDOW`, `FREE_WINDOW_DAYS`). The free allowance
  never unlocks the paid features.
- **Per-lookup rules** (`app/api/jobs/route.ts`): anonymous keeps `TIER_LIMITS.free`
  (500 per lookup) plus the IP rate limit, because there is no account to meter; signed
  in on the free allowance gets min(500, remaining matches × 10); a pack holder has no
  per-lookup cap, only the `SUBMISSION_MULTIPLIER` guard (at most 10× remaining matches,
  anti-enumeration, not a quota).
- **Entitlement helpers**: `hasPaidAccess`, `getBalance`, `canSubmit` and
  `legacyTierIsUnmetered` in `lib/credits.ts`; `effectiveTierForUserId` in
  `lib/access.ts`; `useCredits(signedIn).entitled` on the client. Feature gates no
  longer read `tier`.
- **API access comes with every pack** on the same credits (`CREDIT_API_PLAN`,
  `apiPlanForAccount`); `402 NO_CREDITS` when the balance is empty.
- **Two legacy accounts** (`pro`, `unlimited`) stay unmetered forever: no expiry, API
  kept. `unlimited` has one ceiling, `LEGACY_UNLIMITED_DAILY_WALLETS` (1,000,000 wallets
  per 24 hours), anti-enumeration only. Whitelisted accounts are unmetered everywhere.
- **Retired copy**, never to be reinstated: "500 wallets free", "Pro $99", "Unlimited
  $249", "Upgrade" as the verb for buying, and the monthly API plans. `PackPricing.tsx`
  renders the ladder on the `/vs` pages; the schema.org offers in `app/layout.tsx` read
  `PACKS`.

## Recent Changes (2026-08-12, later)

- **Pro is $99** (was $149) and now includes **contract import**, which previously sat
  behind the Unlimited tier
- **Free per-lookup limit is 500** (was 1,000)
- **Checkout instrumentation**: `checkout_redirected` and `checkout_failed` added, and
  `limit_hit` wired up: it was defined but never called

**Why:** 41 checkout sessions had been started with zero completions. Free offered
1,000 wallets per lookup with _unlimited_ lookups and full CSV export, so Pro added
little for most users: only 7 lookups in the product's history ever exceeded the free
ceiling, against 261 upgrade-modal views. The gap between free and paid was the problem,
not the price alone.

**Superseded 2026-08-21.** The free allowance is now cumulative and account-wide for
signed-in accounts: 100 matches per rolling 30 days, measured over `credit_ledger`.
Anonymous lookups keep the per-lookup cap and the IP rate limit, because there is no
account to meter. See the reasoning in `lib/packs.ts` under `FREE_MATCHES_PER_WINDOW`.

**The match gate (2026-09-14).** The allowance bills what it delivers: a job that
finds more matches than the window has left is billed for the remainder only, and
the serve routes (`lib/match-gate.ts`) lock the rest (wallet and never-billed
identities kept, X and Farcaster withheld) until `POST /api/jobs/[id]/unlock`
pays for them from a pack. The gate lives on `lookup_jobs.matches_delivered`,
mirrored to `lookup_history`; the unlock is a second, once-per-job ledger row
(`paid_from = 'unlock'`, partial unique indexes on `credit_ledger`). Anonymous
jobs gate at 50 matches per lookup (`ANON_MATCHES_PER_JOB`), unbilled; the
unlock accepts the anonymous-ownership proof so the job can be opened after
signup.

---

## Supported Chains (contract import)

| Chain           | Chain ID | NFT holders       | ERC-20 holders (in fallback order)         |
| --------------- | -------- | ----------------- | ------------------------------------------ |
| Ethereum        | 1        | Alchemy → Insight | Moralis → OpenSea → Chainbase              |
| Base            | 8453     | Alchemy → Insight | Moralis → OpenSea → Chainbase              |
| Robinhood Chain | 4663     | Alchemy NFT API   | Blockscout → OpenSea                       |
| Arbitrum        | 42161    | Alchemy → Insight | Moralis → OpenSea → Chainbase              |
| Polygon         | 137      | Alchemy → Insight | Moralis → OpenSea → Chainbase              |
| Optimism        | 10       | Alchemy → Insight | Moralis → OpenSea → Chainbase → Blockscout |
| BNB Chain       | 56       | Alchemy → Insight | Moralis → Chainbase (since 2026-09-20)     |
| HyperEVM        | 999      | Onchain `ownerOf` | OpenSea only (added 2026-09-19)            |

On Optimism, Blockscout is a public-explorer fallback and is refused to
background seeding (`allowPublicFallback: false`). Ethereum, Base, Arbitrum and
Polygon had one until 2026-12-21, when their explorers had gone behind a browser
challenge (STA-69). Robinhood Chain’s explorer now answers the same challenge, so
its imports are served by OpenSea. OpenSea and Chainbase are
the second and third metered indexes on our own keys, so seeding may use both.
Moralis has been paused (401) since 2026-08-31, so in practice OpenSea serves
the ERC-20 imports, with Chainbase behind it and alone on BNB Chain, whose
seeding un-retired when the rung landed (2026-09-20).

Chain constants live in `lib/chains.ts`, deliberately free of dependencies so client
components can import them without pulling `ethers` (imported by `lib/contract-holders.ts`)
into the browser bundle. Adding a network means adding an entry to `CHAIN_IDS`,
`CHAIN_LABELS`, `RPC_ENDPOINTS`, and `ALCHEMY_ENDPOINTS`; the API route and the import
modal both derive their options from `SUPPORTED_CHAINS`.

Alchemy requires each network to be enabled per-app in its dashboard; a network that is
not enabled fails with `<NETWORK>_MAINNET is not enabled for this app`.

---

## Recent Changes (2026-08-12)

- **Robinhood Chain (4663) added to contract import**: NFT holder lookups via Alchemy,
  verified exact against onchain `ownerOf` enumeration (618/618 holders, 4,444 tokens)
- **`lib/chains.ts` added**: dependency-free chain constants shared by server and client
- **ERC-20 lookups unavailable on Robinhood**: surfaced as a clear error plus a modal warning
- **`MORALIS_API_KEY` no longer required for NFT imports**: it previously 503'd the whole endpoint

## Recent Changes (2026-02-21)

- **Blog infrastructure**: New `/blog` and `/blog/[slug]` routes rendering markdown from `content/published/`
- **Blog utility**: `lib/blog.ts` using `gray-matter` + `marked` for frontmatter parsing and markdown rendering
- **Share buttons**: Twitter/X and Farcaster share buttons on results page (`components/ShareButtons.tsx`)
- **Developer downloads** use the same synthetic Postman collection for the direct JSON import and the ZIP under `/wallet-to-social-api`. Both are built statically.
- **Share images** use one Söhne template at build time for the homepage, finder, checker, API guide, pricing, MCP and Base study. See `lib/share-cards.ts` and `lib/render-share-card.tsx`. Blog images retain the per-post generator.
- **Sitemap update**: Added `/blog`, blog post URLs, and missing `/vs/cookie` to sitemap
- **Footer update**: Added "Blog" link to footer navigation
- **Dependencies**: Added `gray-matter`, `marked`, `@tailwindcss/typography`

### 2025-01-21

- **Admin analytics dashboard**: New Dashboard tab with usage metrics, match analytics, and performance monitoring
- **IP-based rate limiting**: 3 requests/hour on lookup endpoints to prevent abuse
- **Dashboard analytics lib**: Time-period aggregations with comparison to previous period

### 2025-01-18

- **API pipeline optimization**: Neynar runs first, Web3Bio only for uncovered wallets
- **Starter tier**: New $49 tier with 10K cumulative wallet quota
- **Scalability fixes**: 15s API timeouts, parallel cron processing, connection pooling
- **Debounced search**: 300ms delay for large result sets

---

## The agent surface, as a system

Agents (the API, the MCP server, the Grok plugin, llms.txt consumers) are a
first-class customer. `docs/AGENT-SYSTEM.md` is the design authority; the short
form of its model:

- **L0 The index**: the facts, including negative knowledge, with provenance
  and freshness as part of the fact.
- **L1 The semantic contract**: what match, attested, reachability, stale and
  absent mean. One authority per sentence, the way `lib/packs.ts` is one
  authority per price.
- **L2 Metered primitives**: resolve, reverse, stats, usage; one auth gate,
  one meter (matches, misses free), one rate limiter.
- **L3 Agent affordances**: quota in every result and refusal, self-remedying
  errors, spend planning, async jobs, deltas and watchlists, purchase memory.
- **L4 Projections**: REST, MCP, plugins, docs, llms.txt, `/skill.md` (the
  agent skill at a pasteable URL, generated from the constants and canonical
  sentences rather than stored, `app/skill.md/route.ts`). A projection that
  executes carries the credential down; one that explains quotes the
  contract; neither re-implements either (`lib/mcp-call.ts` is the exemplar).

A new agent-surface feature names its layer in `docs/AGENT-SYSTEM.md` before
it ships, and must not restate a fact whose authority lives in another layer.

**Three APIs, one place to find them.** `/.well-known/api-catalog` publishes an
RFC 9727 catalog of the REST API, the MCP server and the x402 credit rail,
served as `application/linkset+json` with the RFC 9727 profile. It is pointed
at two ways, because they reach different clients: the homepage answers with a
`Link` header carrying `api-catalog`, `describedby`, `service-desc` and
`service-doc` (for a client that issues a HEAD and never reads a body), and
every page carries `<link rel="api-catalog">` in its markup (for one that
parses HTML). The handler is `app/api/api-catalog`, mapped
onto the well-known URI by a rewrite for the same reason the three OAuth
discovery documents are: the App Router will not route a dot-prefixed segment.
Reasoning, and the two deliberate omissions (`status`, and `service-desc` on
the rail), are in `docs/AGENT-SYSTEM.md` under L4.

**The base URL answers too.** `GET /api/v1` returns a JSON index of the
operations under it (method, path, OpenAPI summary, reference page) and links
to the OpenAPI file, the API reference and the catalog, with no key and no
meter. It is built in `lib/api-index.ts` and served by `app/api/v1/route.ts`,
and an invariant holds its list to the route tree and to
`docs-site/openapi.yaml` in both directions.

**Search-result lengths are checked.** Every indexable static page’s title is
held to 65 characters and its description to 160, by an invariant that walks
`app/` and imports each page’s `metadata`. The homepage’s two strings live in
`lib/home-metadata.ts`, because the root layout cannot be imported outside
Next. Docs pages are held to a real description and a title that fits once
Mintlify appends the site name.

**Where a vulnerability report goes.** `/.well-known/security.txt` (RFC 9116)
names two Contacts in order of preference: GitHub private vulnerability
reporting, then `help@walletlink.social`. Its `Policy` field points at the
root `SECURITY.md`, which carries the scope, the testing rules and the response
times. The fields live in `lib/security-contact.ts`, the handler is
`app/api/security-txt`, reached by a rewrite, and the legacy `/security.txt` is
a 308 to the well-known URI. The invariants check Expires against
`SECURITY_CONTACT_VERIFIED` and never against the clock;
`.github/workflows/security-contact.yml` checks production every Monday. The
renewal procedure is in `docs/OPERATIONS.md`.

**Six pages answer markdown when a client asks for it.** `Accept:
text/markdown` on `/`, `/pricing`, `/blog`, `/blog/<slug>`, `/holders` or
`/holders/<chain>/<address>` returns `text/markdown; charset=utf-8` with
`Vary: Accept` and a canonical `Link` naming the HTML page; everything else is
unchanged. The list lives once as `MARKDOWN_NEGOTIABLE` in `next.config.ts`
and is dispatched in `app/api/markdown`. A page is on it only where its
markdown projects from the same source the HTML renders from, which is why
`/vs/*` and `/privacy` are not: their content is writing, and a twin of
writing is a second copy. Mechanics and the two silent failure modes are in
`docs/AGENT-SYSTEM.md` under L4.

**What an agent may do with what it reads is declared separately from what it
may read.** `/robots.txt` carries `Content-Signal: search=yes, ai-input=yes,
ai-train=yes` above the Cloudflare Content Signals Policy verbatim. `Allow` and
`Disallow` govern access; the signal governs use after access. `ai-input` is
the one that decides whether an assistant may ground an answer in this site at
query time, so it is a projection of the same decision `llms.txt` and
`/skill.md` make in prose. It is served from `app/robots.txt/route.ts`, a Route
Handler rather than the Next `robots.ts` metadata convention, because that
convention's serializer discards any directive it does not recognize. An
omitted signal grants and restricts nothing, so a label is never deleted; only
its value changes. Reasoning in `docs/SEO-STRATEGY.md`.

**The one path it disallows that a person could follow is the run link.**
`Disallow: /*?collection=` and `/*&collection=` keep crawlers off
`/?collection=…`, which starts a lookup on arrival rather than showing a page
(STA-56). The patterns are built from parts in the route, so the file never
spells a slash beside a star, which the invariants’ comment stripper would read
as a comment.

## Files to Update on Changes

When making significant changes, update:

1. `CHANGELOG.md` - Dated entry at the top (the changelog no longer lives in README.md)
2. `PROJECT_OVERVIEW.md` - This file (architecture, features)
3. `CLAUDE.md` - If adding new patterns or commands
4. `docs/OPERATIONS.md` - If operational posture moved (a pipeline paused or resumed, a standing constraint changed)
5. `docs/AGENT-SYSTEM.md` - If the change touches the agent surface (API, MCP, plugin, llms.txt, agent docs)

### Landing identity hero

`components/IdentityHero.tsx` mounts the native DOM/canvas graph between the
landing headline and upload card. Shadow DOM isolates its styles while inheriting
the site's theme tokens and font. Controller/template modules load asynchronously;
there is no iframe, graph library or visitor-side social API request.

`GET /api/hero` reads the `landing_identity_hero_v1` JSON snapshot in existing
`ingest_state`, filters current suppressions on every request, and refuses data
older than seven days. The final response is private/no-store so removals are not
hidden behind a CDN cache. Missing data never prevents the upload flow.
`GET /api/cron/refresh-hero` requires `CRON_SECRET` and refreshes daily at 09:20 UTC
when deployed. `scripts/refresh-landing-hero.ts` bootstraps that same single row.
No schema migration is needed.

Reviewed seeds in `lib/identity-hero/seeds.json` pin public people, Farcaster FIDs,
primary wallets and numeric X ids. A refresh reads actual graph links, excludes
conflicting handles/ids and oversized clusters, and rechecks the exact sample
wallets. Jesse and Vitalik are featured when their records remain valid. The
illustrative background mesh is not evidence of transfers or social relationships.

Portrait refresh uses the existing `X_RESOLVER_API_BASE` / `X_RESOLVER_API_KEY`
configuration, checks the stable account id, and stores bounded 160px WebP bytes
inside the durable snapshot. Downloads allow only HTTPS `pbs.twimg.com`, refuse
redirects, and cap time, bytes and decoded pixels. Transient failures retain the
cached portrait; a known identity mismatch excludes the profile. Reviewed local
portraits provide initial fallback. API keys and source image URLs stay server-side.
