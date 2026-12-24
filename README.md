<div align="center">
  <img src="public/icon.png" alt="walletlink.social" width="120" />

  <h1>walletlink.social</h1>

  <p><strong>Turn wallet addresses into the people behind them, and reach them where they already are</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Neon-00E599?style=flat-square&logo=postgresql&logoColor=white" alt="Neon Postgres" />
    <img src="https://img.shields.io/badge/Farcaster-855DCD?style=flat-square" alt="Farcaster" />
    <img src="https://img.shields.io/badge/Vercel-000?style=flat-square&logo=vercel" alt="Vercel" />
  </p>

  <p>
    <a href="https://walletlink.social/?ref=dir-github">App</a> &middot;
    <a href="https://walletlink.social/mcp?ref=dir-github">MCP server</a> &middot;
    <a href="https://walletlink.social/llms.txt">llms.txt</a> &middot;
    <a href="https://docs.walletlink.social">Docs</a> &middot;
    <a href="https://docs.walletlink.social/api-reference/introduction">API</a> &middot;
    <a href="https://x.com/walletlinkETH">@walletlinkETH</a>
  </p>
</div>

---

## Connect

A remote MCP server with eight tools, drawing the same credits as the REST API. There is nothing to install:

```
https://walletlink.social/api/mcp
```

- **Claude, or any client that supports MCP OAuth:** add the URL as a connector. The first tool call asks you to sign in, and there is no key to copy.
- **Claude Code:** `claude mcp add --transport http walletlink https://walletlink.social/api/mcp --header "Authorization: Bearer wts_live_YOUR_KEY"`
- **Cursor:** create a key from the account menu at [walletlink.social](https://walletlink.social/?ref=dir-github) and choose **Add to Cursor**.
- **Any other client:** the same URL, with a key in an `Authorization: Bearer` header. Keys are free for any signed-in account.

Listing the tools needs no credential. The [MCP page](https://walletlink.social/mcp?ref=dir-github) has the config block and what a connection can reach, and the [docs](https://docs.walletlink.social/mcp-server) have a config for each client.

---

## How it works

```
Wallet list in (CSV · contract address · paste)
  ├─ Resolve against an index of 4.8M+ wallet identities
  ├─ Farcaster: complete protocol coverage, refreshed daily
  ├─ X handles: attested first, labeled always, never inferred
  ├─ Rank by holdings × follower reach
  └─ Export CSV, or an X list ready to import
```

It also runs backwards: give it an X handle or a Farcaster username and it returns the wallets attached to that person.

---

## Coverage, stated honestly

The number most tools quote is the one that flatters them. Two numbers matter here, and conflating them will make you plan a campaign you cannot run.

| Question                                                           | Answer            |
| ------------------------------------------------------------------ | ----------------- |
| Wallets with an X or Farcaster account                             | 11-38% by chain   |
| What tools that match wallets to social accounts typically publish | low single digits |

The chain and the collection both move this. Base sits at the top of that range because Base is where Farcaster lives, Ethereum at the bottom. The measured per-chain table lives in the [coverage docs](https://docs.walletlink.social/concepts/coverage). Use your chain’s figure, not an average.

Having an account and reaching it are different claims. Of 494,537 X handles resolved, 66.5% are live, 22.1% suspended and 11.4% are names nobody holds. Matches carry that answer wherever the handle has been resolved.

| Network       | Nature of the match                                                                                                                                                                                                                                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Farcaster** | Complete. Every account and its addresses, refreshed daily. Matching is deterministic, so a miss is real information rather than missing information.                                                                                                                                                                                                                                              |
| **X**         | Attested first, labeled always. Over 99.6% of X matches are links the wallet owner published themselves: a Farcaster verification, an onchain ENS record, an attested-social sign-in, or a manually verified record. Anything else is correlated and labeled so in its evidence class, so a match always tells you how it was established. Nothing is inferred from display names, bios or timing. |

Coverage would be higher if we guessed. Contacting the wrong person is worse than contacting fewer people.

---

## Features

|                      |                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Three ways in**    | CSV upload, contract import (holders fetched for you), or pasted addresses                                      |
| **Eight chains**     | Ethereum, Base, Robinhood Chain, Arbitrum, Polygon, Optimism, BNB Chain, HyperEVM, NFTs and tokens on all eight |
| **Priority scoring** | `holdings × log₁₀(Farcaster + X followers + 1)`, weighting reach and stake together                             |
| **Agent detection**  | 13,622+ known AI agent wallets, flagged only where the owner attested nothing that says otherwise               |
| **Reverse lookup**   | X handle or Farcaster username back to wallets                                                                  |
| **Public API**       | Included with every pack, drawing the same credits; self-serve keys                                             |
| **MCP server**       | Eight tools at `/api/mcp`, OAuth or the same key, same balance; listed in the MCP registry                      |
| **Onchain rail**     | `$1` Agent pack for USDC on Base at `/api/x402/buy`, no account; key recovery by wallet signature               |
| **Exports**          | Full CSV sorted by priority, or a plain handle list for an X list import                                        |

---

## Pricing

Credit packs, bought once and metered in **matches**. A match is a wallet resolved to an X handle or a Farcaster account; a wallet that resolves to nothing costs nothing. Credits last 12 months from purchase. There are no subscriptions.

| Pack     | Price | Matches                 | Fits                            |
| -------- | ----- | ----------------------- | ------------------------------- |
| Free     | $0    | 100 per rolling 30 days | Trying it on a real list        |
| Trial    | $29   | 250                     | One list, once                  |
| Campaign | $99   | 1,500                   | A launch or an airdrop          |
| Scale    | $299  | 6,000                   | Several lists, or one large one |
| Index    | $899  | 25,000                  | Agencies and repeat work        |

Every pack includes the same features; packs differ only in how many matches they hold. `lib/packs.ts` is the source of truth: the pricing modal, the checkout, the comparison pages and the schema.org offers all read from it.

---

## API, MCP and the agent rail

Three doors into the same index, drawing the same match balance. The full reference, including credit costs, rate limits and error codes, is at **[docs.walletlink.social](https://docs.walletlink.social/api-reference/introduction)**; the README does not restate it.

**REST.** Keys are self-serve from the account menu for any signed-in account, including one on the free allowance. A call draws credits only for wallets that resolve, so the key and the balance are separate questions.

Start with the [wallet list starter kit](examples/wallet-list/) or [try the sample in your browser](https://walletlink.social/wallet-to-social-api?ref=dir-github). Check a synthetic CSV locally, then preview the cost with the [free estimate](https://docs.walletlink.social/api-reference/estimate). The kit includes a Postman collection with a separate, optional metered batch.

From the repository root, run this offline check.

```sh
python3 examples/wallet-list/estimate.py examples/wallet-list/sample.csv
```

**MCP.** `https://walletlink.social/api/mcp`, eight tools over the same endpoints, with a bearer key or an OAuth 2.1 connection. Listed in the official MCP registry as `social.walletlink/wallet-identity`. The design rationale (why the access token is an `api_keys` row, why the server bills nothing of its own) lives in the header of `app/api/mcp/route.ts`.

**The skill file.** `https://walletlink.social/skill.md`, for an agent that installs a capability from a URL rather than a config block: the tools, what each costs, how to authenticate, how to read a result. Generated from the same constants and canonical sentences as everything else, so it cannot quote a price the product does not charge.

**Onchain rail.** `POST /api/x402/buy` sells a $1 Agent pack for USDC on Base with no account, no card and no email: pay, and the response carries a fresh API key. `/api/x402/recover` reissues a key to the wallet that paid, on a signed challenge.

**Apify.** [Wallet to Twitter & Farcaster Lookup](https://apify.com/starl3xx/wallet-to-twitter-farcaster-lookup) wraps the REST API as a marketplace Actor, for people who buy tooling by browsing rather than by reading docs. Free to run, and it takes the caller’s own key, so it spends the same free allowance and the same packs. Source in `integrations/apify-actor/`.

---

## Architecture

```
CSV / contract / paste
        ↓
  lib/csv-parser.ts ──── detects wallet + holdings columns
        ↓
  /api/jobs ──────────── creates a job; lib/job-processor.ts runs it in chunks, the client polls
        ↓
  ┌─ social_graph ─────── fresh rows and persisted negatives short-circuit
  ├─ wallet_cache ─────── 7-day TTL, negatives included
  └─ resolution pipeline  identity sources, then optional ENS text records
        ↓
  social_graph ─────────── positives and negatives persisted
        ↓
  ResultsTable ─────────── virtualized, sortable, exportable
```

Negatives are persisted deliberately. “Checked, nothing there” is an answer worth keeping, and it is what stops the pipeline paying repeatedly to rediscover the same absence.

---

## Tech stack

| Layer           | Tech                                                                 |
| --------------- | -------------------------------------------------------------------- |
| Framework       | Next.js 16, App Router                                               |
| Database        | Neon PostgreSQL, Drizzle ORM                                         |
| Styling         | Tailwind CSS v4                                                      |
| UI              | Radix primitives                                                     |
| Background jobs | Vercel Cron (`/api/jobs/worker`)                                     |
| Payments        | Stripe                                                               |
| Docs            | Mintlify at [docs.walletlink.social](https://docs.walletlink.social) |
| Hosting         | Vercel                                                               |

---

## Project structure

```
app/
  api/v1/           public API (wallet, batch, reverse, stats, usage)
  api/developer/    API key management
  api/cron/         scheduled ingest and refresh
  vs/               competitor comparison pages
components/         UI, including ApiKeysModal and DocsChat
lib/                resolution pipeline, chains, plans, rate limiting
docs-site/          published Mintlify docs  ← customer-facing
docs/               internal runbooks        ← never published
```

`docs-site/` and `docs/` are deliberately separate. `docs/` holds operational runbooks and is not the Mintlify content root.

---

## Public on purpose

This repo is public deliberately. The product’s core claim is that every match carries the class of evidence behind it and none of it is inferred, and public code is what makes that claim checkable. What stays out is equally deliberate: `docs/` is internal and never published, and operational secrets live in a private ops repo.

---

## Getting started

```bash
npm install
cp .env.example .env.local   # fill in what you need
npm run dev
```

Open [localhost:3000](http://localhost:3000). The app runs without a database; caching, history and the API need one. `.env.example` documents every variable: `DATABASE_URL` enables anything stateful, the Stripe keys enable payments, and identity-source credentials are listed beside their entries.

---

## Commands

```bash
npm run dev            # dev server
npm run build          # production build (typechecks as part of the build)
npm run typecheck      # tsc --noEmit, the faster standalone check
npm run preflight      # every CI gate that needs no database, no Chrome and no secrets
npm run lint           # ESLint
npm run format         # Prettier (CI enforces formatting)

npm run db:push        # refuses; schema changes are hand-written SQL, see CLAUDE.md
npm run db:studio      # Drizzle Studio
```

`npm run check:<guard>` runs one gate alone (palette, design, contrast, og, invariants, figures, height); `package.json` names them all.

---

## Contributing

Changes go through a branch and a PR, never straight to `main`. The PR template asks for an explicit docs decision and CI enforces it: a PR touching the public API surface fails unless `docs-site/` moves with it, or carries the `no-docs-needed` label.

See [CLAUDE.md](CLAUDE.md) for conventions, including house style (sentence case headings, curly apostrophes, “onchain” as one word).

---

## Security

Report a vulnerability privately, never in a public issue. [SECURITY.md](SECURITY.md) has the channels, the scope, the testing rules and what to expect; the preferred channel is a [private report on GitHub](https://github.com/starl3xx/wallet-to-social/security/advisories/new). The same contacts are published for machines at [/.well-known/security.txt](https://walletlink.social/.well-known/security.txt).

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

---

## License

AGPL-3.0. See [LICENSE](LICENSE).

## Author

made with 🌠 by [@starl3xx](https://x.com/starl3xx)
