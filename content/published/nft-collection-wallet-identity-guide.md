---
title: 'How to find X accounts for current NFT holders'
meta_description: 'Build an Ethereum ERC-721 holder list at a fixed block with DuneSQL. Try a sample CSV, check the balances and look up linked X and Farcaster profiles.'
published: true
publish_date: '2026-05-18'
updated_date: '2026-12-24'
---

# How to find X accounts for current NFT holders

Start with the addresses that hold your NFTs at a specific block. A list of everyone who ever received one will include people who sold. Once you have a snapshot, use the `holder_address` column to look for linked X (Twitter) and Farcaster profiles.

Already have a snapshot? [Upload your holder CSV](https://walletlink.social/#bulk-lookup) and review the addresses before starting the lookup.

## Try a sample without a Dune account

[Download the synthetic holder CSV](https://walletlink.social/examples/nft-holders.csv) and [open the CSV preparer](https://walletlink.social/wallet-to-social-api#prepare). Choose **Use my CSV or Excel file**. You should see **10 distinct wallets**. Open the JSON to see what would be sent. This step stays in your browser and spends no credits.

Why ten? In the example, twelve addresses each received one NFT. One holder sent theirs to another holder. A second holder burned theirs. A third transferred a token to the same address.

| At the snapshot block               | Count |
| ----------------------------------- | ----: |
| Addresses that ever received an NFT |    12 |
| Addresses with a positive balance   |    10 |
| NFTs held by those addresses        |    11 |

The first address, ending in `00a1`, now holds two. The other nine each hold one. The self-transfer left the balance unchanged. Ten addresses could belong to fewer people, and one custody address could represent many people.

## How do I get a holder list from Dune?

[Download the Ethereum ERC-721 query](https://walletlink.social/examples/nft-holders.sql). Paste the SQL into a new Dune query and set [three parameters](https://dune.com/docs/web-app/query-editor/parameters).

1. Set `contract_address` to one Ethereum collection contract. Use Text and paste the full `0x` address without quotes.
2. Set `first_month` to the first day of the deployment month in UTC or earlier. Use Text in the form `YYYY-MM-01`. Starting later drops earlier balances.
3. Set `snapshot_block` to a finalized Ethereum block that Dune has indexed. Use Number and enter an integer without commas. Save the block number with the result so someone else can repeat it.

The query reads [NFT transfers](https://dune.com/docs/data-catalog/curated/nft-trades/evm/nft-transfers) through that block, adding one for the recipient and subtracting one for the sender. It leaves out the zero address and keeps positive balances. Each row contains `holder_address` and `nft_count`.

This example assumes one token per transfer. ERC-1155 collections need quantity and token ID handling. [ERC-721](https://eips.ethereum.org/EIPS/eip-721) also allows allocations during contract creation without a transfer event. Incomplete or nonstandard events can make a snapshot wrong.

## How can I check the result?

Compare the sum of `nft_count` with the collection’s supply at the same block where available. Check a few addresses against `balanceOf` at that block, including someone who sold their last token. That seller should be absent. If the numbers disagree, pause and check the contract, block and transfer history.

The example was tested with synthetic transfers. Validate your collection before relying on the result. [Dune CSV exports](https://dune.com/docs/learning/how-tos/export-data-out) depend on your plan and use credits. If your export contains multiple address columns, [see how to choose the holder column](https://walletlink.social/blog/dune-to-dms).

## What does a profile match tell me?

[Look up one holder for free](https://walletlink.social/find-twitter-account-from-wallet-address) or upload a list. Review how each wallet was linked and [check the last recorded X status](https://walletlink.social/check). A username can change hands. A missing profile tells you nothing about whether the holder is a bot.

For an automated workflow, [prepare an estimate](https://walletlink.social/wallet-to-social-api#prepare) with 10 to 50 distinct addresses on the default plan. The API key is free. An estimate returns counts, uses rate capacity and spends no matches. Run a batch only when you want profiles. Each wallet with X, Farcaster or both costs one match.
