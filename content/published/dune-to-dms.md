---
title: 'How to match a Dune wallet CSV to X and Farcaster'
meta_description: 'Try a sample Dune export with two address columns. Pick the holders, check duplicates and estimate X and Farcaster matches before running a batch.'
published: true
publish_date: '2026-05-07'
updated_date: '2026-12-24'
---

# How to match a Dune wallet CSV to X and Farcaster

For a token holder list, choose `holder_address`. The `token_address` column usually repeats the contract in every row. Both columns can contain perfectly valid Ethereum addresses. Pick the contract in the example below and you’ll check one address instead of ten.

[Download the sample CSV](https://walletlink.social/examples/dune-holders.csv) and [open the file picker](https://walletlink.social/wallet-to-social-api#prepare). You can finish the exercise in your browser without a Dune account, API key or lookup.

## Which column should I use?

Choose **Use my CSV or Excel file** and select the sample. It contains 12 synthetic rows. Both address columns pass the same format check.

| Column           | Valid rows | Distinct addresses | Duplicates |
| ---------------- | ---------: | -----------------: | ---------: |
| `token_address`  |         12 |                  1 |         11 |
| `holder_address` |         12 |                 10 |          2 |

Choose **holder_address**. Check that the preview says **Prepared 10 distinct wallets**. The JSON should contain addresses ending in `00a1` through `00aa`. The token contract and balances stay out of the request. Nothing has been sent.

The first two holders appear twice. One address changes case. The reader compares addresses in lowercase and keeps the last row for each wallet. If the rows represent separate positions, sum the balances by holder in your query first.

For transfer data, decide whether you want senders or recipients. Either column might have more distinct addresses. A recipient at the time of a transfer might have sold since then. For an Ethereum ERC-721 collection, [build a holder snapshot at a fixed block](https://walletlink.social/blog/nft-collection-wallet-identity-guide) before choosing the address column.

## Recreate the file in DuneSQL

This query builds the same rows without reading any chain tables. If you already have the sample, you can skip this step. [Dune exports](https://dune.com/docs/learning/how-tos/export-data-out) depend on your plan and use credits.

```sql
WITH sample (suffix, balance) AS (
  VALUES
    ('a1', 1), ('a2', 2), ('a3', 3), ('a4', 4),
    ('a5', 5), ('a6', 6), ('a7', 7), ('a8', 8),
    ('a9', 9), ('aa', 10), ('a1', 11), ('A2', 12)
)
SELECT
  '0xffffffffffffffffffffffffffffffffffffffff' AS token_address,
  '0x00000000000000000000000000000000000000' || suffix AS holder_address,
  balance
FROM sample
ORDER BY balance
```

For a real export, give the wallet field a descriptive name such as `holder_address`. Filter to the chain, asset and date you mean to study. Remove any columns you don’t want included in a web lookup.

## When do I need a lookup?

If you only need verified Ethereum addresses linked to Farcaster profiles, Dune already has a [Farcaster profile table](https://dune.com/docs/data-catalog/community/farcaster/profile_with_addresses). You can join it to your query in Dune.

For X handles alongside Farcaster profiles, [upload a list in the web app](https://walletlink.social/#bulk-lookup), review the count, then start the lookup and export the results. Check the source of each link and the X account status where available. A match says nothing about whether someone will see a message. Several wallets can belong to the same account.

For a script, use a free API key and [estimate a sample](https://walletlink.social/wallet-to-social-api#prepare) of 10 to 50 distinct addresses on the default plan. Each address uses one rate unit. The estimate returns counts only and spends no matches. Zero matches is a reasonable result for this synthetic list.

Read `data.would_bill_estimate.low` for the current indexed match count. Run a batch only when you want the profiles. Each wallet with X, Farcaster or both costs one match. [See how much match rates vary by collection](https://docs.walletlink.social/concepts/coverage).
