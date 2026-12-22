# SEO Strategy: walletlink.social

**Positioning:** The simple, affordable alternative to Addressable for crypto teams who just need wallet-to-social lookups. Backed by a 4.7M-wallet identity index with complete Farcaster protocol coverage (August 2026 milestone): the deterministic, owner-attested counter to Addressable's probabilistic "fingerprinting".

**2026-08-30 baseline, read from Search Console.** The first real numbers, and
they are small: 4 clicks and 379 impressions over the three months to 2026-08-28,
average position 50.1, 17 distinct queries. `addressable` alone accounts for 141
impressions and no clicks, and most of those are the ordinary English word rather
than the company. The only non-brand product query in the top ten is
`chainlink holders` (13 impressions), which has no page: the seed cron selects by
trending novelty, so it built 66 reports on entities nobody searches. One query
was a raw contract address, and that contract does have a report, which is the
single piece of positive evidence in the set.

**The seeding fix.** `lib/recognized-contracts.ts` now leads both discovery
queues with 64 contracts across all eight chains, chosen on one criterion only:
would a person type this name next to a word like "holders" or "owners". It is
finite by design, so once every entry is seeded the novelty filter empties it
and discovery falls back to the trending feeds, and thirty days later the oldest
becomes eligible again and its report refreshes. Chainlink, which had the one
non-brand query in the top ten and no page, is in it.

Three plumbing faults were fixed the same day. `app/sitemap.ts` had no
`revalidate`, so it froze at build and every seeded collection stayed invisible
until a redeploy; the sitemap had also never been submitted in Search Console.
`/vs` returned 404, leaving the six comparison pages with no crawl entry point.
`/admin` and `/success` were index-eligible. See CHANGELOG.md for that day.

**August 2026 update:** The dataset grew from ~5k to 4.7M wallets with complete Farcaster coverage and full reverse lookup (any Farcaster handle → wallets). Two dead-competitor migration pages went live: `/vs/holder` (Holder sunset June 2024) and `/vs/airstack` (Airstack deprecated its API, pivoted to Senpi), and `/vs/blaze` was rewritten as a migration page (Blaze left web3; withblaze.app is dead).

**September 2026 update, measured rather than planned.** Search Console over
the 28 days to 2026-09-19: 1 click, 488 impressions, CTR 0.2%, average position
32.5. Impressions per day are about four times the August baseline and average
position has improved eighteen places, from 50.1. Clicks have not moved, which
is what page four looks like.

Two findings from that window change what this document should be read for.

**The sitemap now carries a floor of its own.** Index coverage on 2026-09-21
was 148 indexed against 145 not indexed, with 83 "Discovered, currently not
indexed" and 46 "Crawled, currently not indexed". That is the response a
low-authority domain gets for submitting 186 near-identical holder reports at
one flat priority, so `SITEMAP_MIN_REACHABLE` (100) and
`holderSitemapPriority` in `lib/holder-pages.ts` decide which reports the
sitemap argues for and in what order. Nothing is withdrawn: the hub still links
every collection clearing the listing floor, and the pages keep their
canonicals. Raising that constant further is the obvious next lever and it
should be judged on the "Discovered, currently not indexed" count, not on
clicks.

**Holder reports are found by contract address, not by collection name.** Three
spellings of `0x116eaa62…` drew 26 impressions in that window, all to Rare
Friends Genesis on Robinhood Chain, which carries 185 reachable people and sits
below the median of 243. That is the page with the most measured demand on the
whole `/holders` tree, and any pruning rule based on brand recognition would
have deleted it. Do not write one.

**The comparison pages are the only pages earning impressions**, which is the
argument for `/vs/nansen` and `/vs/absolute-labs` (both 2026-09-21) and for the
next ones after them.

**Twitter coverage, corrected 2026-08-13:** it is **over 1 million wallets**, not the ~41k this document previously stated. The sweep had been discarding the verified X handles Neynar returns alongside Farcaster profiles; recovering them took the figure from 43,704 to 1,070,442. Nearly all are owner-attested: most from an X account verified on Farcaster, the rest from onchain ENS records.

The old guidance here said "never market Twitter coverage as millions". That is now wrong and should not be followed. The claim to protect was never the size, it was the **provenance**: every match carries the class of evidence behind it, versus a competitor's probabilistic fingerprinting. Market that, and keep the two figures distinct, since 4.7M is Farcaster coverage and Twitter is its own number.

**Do not write "owner-attested only" or "we only return attested matches".** Corrected 2026-08-15: of 1,070,576 wallets with an X handle, 201 come from an identity index alone with no attested route. The absolute was 99.98% true, which is exactly the kind of claim that survives review and then becomes indefensible the moment a source is added. Write "over 99.7% are owner-attested, and every match is labeled with its evidence" instead (99.9 until 2026-09-23, when the live share fell to 99.8975%; `scripts/check-published-figures.ts` guards the published copies). That is stronger, it is checkable, and it stays true as the pipeline grows.

**Match rate, verified 2026-12-21:** 21.6% any-identity, 95% CI 19.7–23.4%, measured on a random sample of 2,000 holders drawn from 25,842 across 18 collections on two chains (`scripts/benchmark-pipeline-sample.ts`). The 22% used throughout the site sits inside that interval. Keep "any identity" (~22%, counts ENS and Lens) distinct from **"reachable on X or Farcaster" (~14%)**: the first is a resolution rate, the second is what a campaign can actually message. The second rate measured 14.5% (95% CI 13.0–16.1%), and it is the one a pack is sized with, because it is the one a pack is billed in.

---

## 1. Target Keywords

### Primary Keywords (High Intent)

| Keyword                    | Search Intent       | Difficulty | Priority |
| -------------------------- | ------------------- | ---------- | -------- |
| `addressable alternative`  | Competitor research | Medium     | **HIGH** |
| `addressable competitor`   | Competitor research | Medium     | **HIGH** |
| `wallet to twitter lookup` | Solution seeking    | Low        | **HIGH** |
| `wallet to social lookup`  | Solution seeking    | Low        | **HIGH** |
| `ethereum wallet twitter`  | Solution seeking    | Medium     | **HIGH** |

### Secondary Keywords (Feature-focused)

| Keyword                            | Search Intent    | Difficulty | Priority |
| ---------------------------------- | ---------------- | ---------- | -------- |
| `find twitter from wallet address` | How-to           | Low        | Medium   |
| `crypto wallet social profiles`    | Research         | Low        | Medium   |
| `farcaster wallet lookup`          | Solution seeking | Low        | Medium   |
| `web3 wallet to twitter`           | Solution seeking | Low        | Medium   |
| `ens to twitter`                   | Solution seeking | Low        | Medium   |
| `bulk wallet lookup`               | Solution seeking | Low        | Medium   |
| `token holder outreach`            | Use case         | Medium     | Medium   |

### Use Case Keywords (High Value)

| Keyword                      | Search Intent    | Difficulty | Priority |
| ---------------------------- | ---------------- | ---------- | -------- |
| `find nft holders twitter`   | Solution seeking | Low        | **HIGH** |
| `defi user outreach`         | Use case         | Low        | **HIGH** |
| `nft community marketing`    | Use case         | Medium     | **HIGH** |
| `airdrop targeting twitter`  | Use case         | Low        | Medium   |
| `dao member twitter`         | Solution seeking | Low        | Medium   |
| `token holder marketing`     | Use case         | Medium     | Medium   |
| `find nft collectors social` | Solution seeking | Low        | Medium   |
| `defi protocol marketing`    | Use case         | Medium     | Medium   |

### Live-Competitor Comparison Keywords

Measured 2026-09-19: `addressable` drew 24 impressions and
`formo vs addressable for wallet segmentation and growth analytics` drew 17,
both at zero clicks. Competitor names are the only non-brand queries reaching
the site at any volume, which is why this table grows rather than the blog.

| Keyword                          | Search Intent | Landing Page        | Priority |
| -------------------------------- | ------------- | ------------------- | -------- |
| `nansen alternative`             | Comparison    | `/vs/nansen`        | **HIGH** |
| `absolute labs alternative`      | Comparison    | `/vs/absolute-labs` | **HIGH** |
| `wallet relationship management` | Category      | `/vs/absolute-labs` | Medium   |
| `nansen wallet labels`           | Capability    | `/vs/nansen`        | Medium   |

### Dead-Competitor Migration Keywords (High Intent, Low Competition)

| Keyword                   | Search Intent | Landing Page   | Priority |
| ------------------------- | ------------- | -------------- | -------- |
| `blaze alternative`       | Migration     | `/vs/blaze`    | **HIGH** |
| `withblaze shut down`     | What happened | `/vs/blaze`    | **HIGH** |
| `holder.xyz alternative`  | Migration     | `/vs/holder`   | **HIGH** |
| `airstack alternative`    | Migration     | `/vs/airstack` | **HIGH** |
| `airstack api deprecated` | What happened | `/vs/airstack` | **HIGH** |

### Dataset-Scale Keywords (Farcaster Moat)

| Keyword                    | Search Intent    | Difficulty | Priority |
| -------------------------- | ---------------- | ---------- | -------- |
| `farcaster wallet index`   | Solution seeking | Low        | **HIGH** |
| `reverse farcaster lookup` | Solution seeking | Low        | **HIGH** |

### Long-tail Keywords (Blog/Content)

| Keyword                                              | Content Type |
| ---------------------------------------------------- | ------------ |
| `how to find twitter accounts from ethereum wallets` | Tutorial     |
| `find social profiles of token holders`              | Guide        |
| `crypto community outreach tools`                    | Listicle     |
| `wallet address to social media 2024`                | Guide        |
| `alternative to addressable web3`                    | Comparison   |

---

## 2. Homepage Meta Tags

### Title Tag (60 chars max)

```
Wallet to Twitter Lookup | Addressable Alternative | walletlink.social
```

### Meta Description (155 chars max)

```
Turn wallet addresses into Twitter & Farcaster profiles. No sales calls, no subscriptions. Packs from $29, pay only for matches. Upload CSV, get socials.
```

### Open Graph

```
title: "walletlink.social - Wallet to Social Lookup"
description: "Find Twitter & Farcaster profiles from Ethereum wallet addresses. The simple alternative to Addressable. No subscriptions, instant access."
```

---

## 3. Landing Page Copy

### Hero Section

**Headline:**

> Find who's behind the wallets

**Subhead:**

> Turn your CSV of Ethereum addresses into Twitter handles and Farcaster profiles. No sales calls. No subscriptions. Just results.

**CTA:** Upload your CSV

### Value Props (3 columns)

**1. Upload, Lookup, Export**

> Drop your wallet list, we find the socials. Export to CSV or Twitter List in seconds.

**2. One Price, Credits That Last a Year**

> Packs from $29 (250 matches) to $899 (25,000 matches). You pay for matches, never for wallets that resolve to nothing. Every pack includes all eight chains, uncapped export and API access. Credits last 12 months. No monthly fees. No enterprise contracts.

**3. All Major Sources**

> We check every source we have: onchain records, protocol-level verifications and identity indexes. Each match tells you which one it came from.

### Social Proof Section

**Headline:** See what others found

Display RecentWins component showing:

- Wallet count processed
- Match rate, on its own or against our own measured figures. Never against a
  numeric industry average: the "9x avg" comparison that stood here cited no
  source and was purged from every public surface on 2026-08-22 (CLAUDE.md).
- Twitter/Farcaster breakdown

### Comparison Section (fold 2)

**Headline:** Why teams switch from Addressable

|               | walletlink.social                      | Addressable               |
| ------------- | -------------------------------------- | ------------------------- |
| **Focus**     | Wallet → Social only                   | Full marketing suite      |
| **Pricing**   | $29 - $899 one-time, priced in matches | $1000s/month subscription |
| **Access**    | Instant, self-serve                    | Sales calls required      |
| **Setup**     | Upload CSV, done                       | Onboarding process        |
| **Contracts** | None                                   | Enterprise agreements     |

**CTA:** Start free (100 matches every 30 days)

### How It Works Section

1. **Upload** - Drop your CSV with wallet addresses
2. **Process** - We resolve each wallet against every class of evidence we hold
3. **Export** - Download CSV or export to Twitter List

### FAQ Section (Schema markup opportunity)

**Q: What sources do you use?**

> Every match is labelled with the evidence behind it: an onchain record the owner published, a protocol-level Farcaster verification, or a correlation from an identity index. Over 99.9% of X handles come from the first two. You run one lookup instead of wiring up several sources yourself.

<!-- Never name a supplier in an answer that reaches a customer. The previous
     version of this reply named two of them, which is a script for publishing
     our own supply chain. Describe the class of evidence, never who provided
     it. Same rule as the UI and docs-site. -->

**Q: How accurate are the results?**

> Our match rates run 11-38% depending on the chain your holders are on, where tools that match wallets to social accounts typically publish rates in the low single digits. We never guess: every match carries the class of evidence behind it, so you can set your own confidence threshold rather than trusting ours.

**Q: Why not use Addressable?**

> Addressable is a full web3 marketing platform - great if you need attribution, ads, and CRM. But if you just need wallet-to-social lookups, you're paying for features you won't use. We focus on one thing and do it well.

**Q: Can I try before buying?**

> Yes. The free tier covers 100 matches every 30 days - no credit card required. Wallets that resolve to nothing do not count against it.

---

## 4. Comparison Page: `/vs/addressable`

### URL Structure

`/vs/addressable` (folder-based for future competitors)

### Title Tag

```
walletlink.social vs Addressable: Which is Right for You? (2024)
```

### Meta Description

```
Detailed comparison of walletlink.social and Addressable. If you only need wallet-to-social lookups without the full marketing suite, see why teams choose us.
```

### Page Outline

1. **Intro** (50 words)
   - Both help crypto teams reach wallet holders
   - Different approaches for different needs

2. **Quick Summary Table**
   - Feature comparison grid
   - Pricing comparison
   - Best for X vs Best for Y

3. **What is Addressable?** (100 words)
   - Full web3 marketing platform
   - Wallet-to-social is one feature among many
   - Enterprise focus with sales process

4. **What is walletlink.social?** (100 words)
   - Single-purpose tool: wallet to social
   - Self-serve, instant access
   - One-time payment model

5. **Feature Comparison**
   - Wallet lookup: Both
   - Twitter export: Both
   - Farcaster: walletlink.social (Addressable unclear)
   - Ad attribution: Addressable only
   - CRM integration: Addressable only
   - API access: included with every walletlink.social pack, drawing the same credits

6. **Pricing Comparison**
   - walletlink: $29 / $99 / $299 / $899 one-time, priced in matches; API access on every pack
   - Addressable: Custom pricing, typically $1K+/month
   - ROI calculation example

7. **When to Choose Each**
   - **Choose walletlink.social if:**
     - You just need wallet → social lookups
     - You want to start today (no sales call)
     - You have a specific project/campaign
     - Budget is a concern

   - **Choose Addressable if:**
     - You need full marketing attribution
     - You want CRM integration
     - You have ongoing enterprise needs
     - Budget isn't a constraint

8. **CTA Section**
   - "Try walletlink.social free - 100 matches every 30 days, no credit card"

---

## 5. Technical SEO Checklist

### Immediate Actions

- [x] Update meta title/description in layout.tsx
- [ ] Add structured data (Organization, Product, FAQ schemas)
- [x] Create sitemap.ts
- [x] Serve robots.txt (`app/robots.txt/route.ts`)
- [ ] Add canonical URLs
- [ ] Optimize Core Web Vitals (already done with virtualization)

### Content signals

`/robots.txt` declares `Content-Signal: search=yes, ai-input=yes,
ai-train=yes`, above the Cloudflare Content Signals Policy reproduced verbatim
under CC0.

Two things a future editor gets wrong here. The first is treating this as an
access rule: `Allow` and `Disallow` say who may fetch the bytes, a content
signal says what may be done with them afterwards, and the two are independent.
The second is treating deletion as neutral. Paragraph (c) of the policy says an
omitted signal neither grants nor restricts, so removing a label does not mean
"no", it means the site has declined to answer. Change a value if the policy
changes; do not delete the label.

`ai-input` is the load-bearing one. It, not `ai-train`, governs whether an
assistant may ground an answer in this site at query time, which is the
citation path `docs/GROWTH.md` measures as the best converter. Setting it to
`no` would be a request to be left out of the answers this site is written to
appear in.

The rules and the signal both live in `app/robots.txt/route.ts`, which is a
Route Handler rather than the Next `robots.ts` metadata convention, because
that convention's serializer emits six known directives and silently discards
anything else. `scripts/check-invariants.ts` asserts the file has not drifted
back.

### Run links

Every holder report links “Run these holders” to `/?collection=<chain>:<address>`,
and the homepage starts a lookup of that collection on arrival. To a crawler
that is a button, not a page, and on 2026-09-30 one that rendered the reports
started 28 lookups in thirteen minutes (STA-56). Three rules keep crawlers out
of it, because each one binds a different kind of crawler:

- **`rel="nofollow"`** on every link `buildStarterHref` builds, so a compliant
  crawler does not queue the URL.
- **`Disallow: /*?collection=` and `Disallow: /*&collection=`** in
  `/robots.txt`, for every user agent. Both beat `Allow: /` by longest match.
  Nothing indexable is behind them: the URL lands on the homepage with the
  parameter cleared. Search Console lists these URLs as “Blocked by
  robots.txt”, which is the intended state.
- **`POST /api/jobs` refuses a crawler’s User-Agent** with a 200 that starts
  nothing (`lib/bots.ts`), for the crawler that reads neither. The public API
  is outside the rule, because its callers are programs by design.

### Content to Create

- [x] `/vs/addressable` comparison page
- [x] `/vs/blaze` migration page (Blaze left web3 — rewritten August 2026)
- [x] `/vs/holder` migration page (Holder sunset June 2024)
- [x] `/vs/airstack` migration page (Airstack deprecated its API, pivoted to Senpi)
- [ ] Blog post: "How to Find Twitter Accounts from Ethereum Wallets"
- [ ] Blog post: "Token Holder Outreach: A Practical Guide"
- [ ] Blog post: 4.7M-wallet index milestone / complete Farcaster coverage (targets `farcaster wallet index`, `reverse farcaster lookup`)

### Link Building Opportunities

- Web3 tool directories (Alchemy Dapp Store, etc.)
- Crypto marketing communities
- Twitter/X threads about the tool
- Farcaster posts

---

## 6. Schema Markup

### Organization Schema (layout.tsx)

```json
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "walletlink.social",
  "applicationCategory": "WebApplication",
  "operatingSystem": "Web",
  "offers": {
    "@type": "AggregateOffer",
    "lowPrice": "29",
    "highPrice": "899",
    "priceCurrency": "USD",
    "offerCount": 4
  },
  "description": "Turn wallet addresses into Twitter & Farcaster profiles"
}
```

Do not hand-write this block. `app/layout.tsx` generates the offers from `PACKS` in
`lib/packs.ts` (one `Offer` per pack plus the free allowance), so the structured data
cannot drift from the price sheet. The snippet above is the shape, not the source.

### FAQ Schema (for FAQ section)

```json
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [...]
}
```

---

## 7. Content Calendar (Suggested)

| Week | Content                         | Target Keyword                                  |
| ---- | ------------------------------- | ----------------------------------------------- |
| 1    | Update homepage copy            | addressable alternative                         |
| 2    | Create /vs/addressable page     | addressable alternative, addressable competitor |
| 3    | Blog: "Wallet to Twitter Guide" | find twitter from wallet address                |
| 4    | Blog: "Token Holder Outreach"   | token holder outreach                           |

---

## 8. Success Metrics

Track in Google Search Console:

- Impressions for "addressable alternative"
- Click-through rate on comparison queries
- Average position for primary keywords

Track in analytics:

- Organic traffic to homepage
- Organic traffic to /vs/addressable
- Conversion rate (upload → paid)
