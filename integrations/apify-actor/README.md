# Wallet to Twitter and Farcaster lookup

**Have a CSV?** [Check a sample before running this Actor](https://walletlink.social/wallet-to-social-api?ref=dir-apify#prepare). Prepare the file locally. With a free walletlink.social API key you can then estimate 10 to 50 distinct addresses on the default plan. The estimate returns counts only, uses one rate unit per address and spends no matches. Running this Actor can spend matches. Apify platform usage is separate.

**One address?** [Look it up in your browser](https://walletlink.social/find-twitter-account-from-wallet-address?ref=dir-apify) without an Actor run or API key.

Use this Actor to match Ethereum and other EVM wallet addresses to X (Twitter) handles and Farcaster accounts, or look up wallets linked to a handle. It reads the walletlink.social index of over 4.8 million wallet identities across eight onchain networks.

## What counts as evidence?

A mention in a post does not establish ownership. Look at the evidence on each row. The main sources are

- a Farcaster verification, signed by the account holder
- an onchain record the wallet owner wrote, such as an ENS `com.twitter` text record
- an attested social sign-in
- a manually verified record

Each row is labeled with which class of evidence it came from, so you can set your own confidence bar instead of trusting a score somebody else assigned. Over 99.6% of the wallets in the index with a linked X handle got that link by one of these four routes. The rest are correlated from identity indexes, and their rows say so.

## How to read X account status

A linked account can be inactive. Even a live account may never read a message.

Of 494,537 distinct X handles resolved against X itself: **66.5% are live, 22.1% are suspended, and 11.4% are names nobody holds**. Where the check has been run, each row carries an `x_reachability` value of `live`, `suspended`, `unclaimed` or `reassigned`, as of its last check.

An empty `x_reachability` means the handle was not checked. It never means nobody is behind it.

## How to find the Twitter account behind an Ethereum wallet address

Paste the address into `walletAddresses`, leave `lookupMode` on `wallets`, add your API key, and run. The dataset comes back with the X handle, the Farcaster username, the evidence class behind each one, and the X account status if checked. With `includeMisses` enabled, an unmatched address returns `found: false` and costs no matches.

Going the other way is one field: set `lookupMode` to `x_handle`, put the handle in `handle`, and you get the wallets that account is attested to.

## How to use it

1. Get a free API key at [walletlink.social](https://walletlink.social/?ref=dir-apify). Sign in and take one from the account menu: no card, and no pack needed. The free allowance is 100 matches every 30 days.
2. Choose a lookup mode: wallets to social accounts, or a handle back to its wallets.
3. Paste your addresses, or a whole CSV column. Anything shaped like an EVM address is picked out.
4. Run it, then export the dataset as CSV, JSON or Excel.

## Input

| Field             | What it does                                                            |
| ----------------- | ----------------------------------------------------------------------- |
| `lookupMode`      | `wallets`, `x_handle` or `farcaster_username`                           |
| `walletAddresses` | EVM addresses, one per row                                              |
| `walletText`      | Paste a CSV column or a newline-separated list instead                  |
| `handle`          | The handle to reverse, for the two reverse modes                        |
| `apiKey`          | Your walletlink.social key, starting with `wts_live_`                   |
| `includeMisses`   | Keep a row per address submitted so the output lines up with your input |
| `maxReversePages` | Reverse pages to fetch, 100 wallets each                                |

## Output

One flat row per wallet, ready for a spreadsheet:

```json
{
  "wallet": "0xd8da6bf26964af9d7eed9e03e53415d37aa96045",
  "found": true,
  "x_handle": "VitalikButerin",
  "x_url": "https://x.com/VitalikButerin",
  "x_verified": true,
  "x_reachability": "live",
  "farcaster_username": "vitalik.eth",
  "farcaster_url": "https://farcaster.xyz/vitalik.eth",
  "farcaster_followers": 123456,
  "farcaster_fid": 5650,
  "ens_name": "vitalik.eth",
  "evidence": "onchain, farcaster",
  "last_updated": "2026-09-14T00:00:00.000Z",
  "stale": false
}
```

Fields are flat on purpose, because these datasets are exported to CSV far more often than they are read as JSON.

## What it costs

Apify platform charges may apply. It calls the walletlink.social API with your key, and that API is metered in **matches**, where one match is one wallet resolved to an X handle or a Farcaster account.

A wallet that resolves to nothing costs nothing, which on most lists is the majority of them. The free allowance is 100 matches every 30 days. Credit packs start at $29 for 250 matches and last 12 months, with no subscription.

Reverse lookups are the expensive direction: one page returns up to 100 wallets and bills one match per wallet returned, so a single page can spend an entire free allowance. `maxReversePages` defaults to 1 for that reason.

## Coverage

Eight onchain networks: Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, HyperEVM and Robinhood Chain.

Match rates depend on the chain a list comes from and on the collection itself. Our December 21, 2026 study of 44 collections counted holders with X or Farcaster (Base 38.3% of holders linked, Ethereum 10.6%). Try an estimate on your own list before budgeting.

## Frequently asked questions

**Does it find an account for every wallet?** No. A missing link can also mean the address has never been checked. You are told which resolved and which did not.

**Is this scraped from X?** No. Nothing here is read from a post, a display name or a bio.

**Can I look up a handle instead?** Yes. Set `lookupMode` to `x_handle` or `farcaster_username` to get the wallets attested to it.

**What if someone asked to be removed?** Suppressed wallets and handles are filtered at read time and return the same shape as a wallet that was never indexed.

**Is there an API or an MCP server?** Both. See [walletlink.social/mcp](https://walletlink.social/mcp?ref=dir-apify) and [docs.walletlink.social](https://docs.walletlink.social).
