---
title: 'How to find a Farcaster user by wallet address'
meta_description: 'Paste an Ethereum wallet address to find a linked Farcaster username and FID. See what a verified address proves and what a missing result means.'
published: true
publish_date: '2026-03-19'
updated_date: '2026-12-24'
---

# How to find a Farcaster user by wallet address

Paste a public Ethereum address into the [free wallet finder](https://walletlink.social/find-twitter-account-from-wallet-address) and select **Look up**. If the index links that address to a Farcaster profile, the result shows its username and, when available, its numeric Farcaster ID (FID). You can check one wallet without signing in.

## What the result looks like

Suppose you’re looking at a holder list and see the same Farcaster username beside two wallets. Here’s a fictional example with shortened addresses.

| Wallet      | Farcaster username | FID   |
| ----------- | ------------------ | ----- |
| 0x0000…00a1 | example            | 12345 |
| 0x0000…00a2 | example            | 12345 |

These are **two wallets linked to one Farcaster account**. Count two if you’re measuring how many holder addresses have profiles. Count the FID once if you’re counting distinct Farcaster accounts. Neither count tells you how many people read a post.

If the profile link is available, open it and check the account. Prefer the FID when comparing exports over time. A username can change.

## What if the finder shows no Farcaster profile?

The index has no Farcaster link to show for that address. A person might use Farcaster with a different wallet. An address may also be unchecked or removed. Even a wallet with an X handle or ENS name can have no Farcaster result.

If you already know the username, [start with the profile](https://walletlink.social/#reverse-lookup) to look for linked wallets instead.

## What a verified address proves

The [Farcaster protocol](https://github.com/farcasterxyz/protocol/blob/main/docs/SPECIFICATION.md) distinguishes the address that controls the account from addresses added through verification. One account can verify multiple wallets. A verification records evidence of control of a wallet when the link was made. The link can later be removed.

An ENS text record works differently. The name owner can write a social username into a record. That tells you what the owner published, without requiring confirmation from the social account.

In the finder, **Wallet evidence** applies to the wallet as a whole. **Attested** means the owner published at least one link. **Correlated** means the index associated a wallet and a profile without that evidence. Check the source labels before attributing a particular profile. A Farcaster link by itself cannot establish who controls an X handle today. [Check the handle separately](https://walletlink.social/check).

## How many of my holders use Farcaster?

Use your own list. The [collection study](https://docs.walletlink.social/concepts/coverage) shows why the collection mix matters. Its Farcaster column measures holder records with an indexed Farcaster link. The combined column also counts wallets with X alone.

1. [Prepare a CSV](https://walletlink.social/wallet-to-social-api#prepare) and choose the holder addresses. A token contract repeated on every row represents one address.
2. For a cost preview, use the [counts-only estimate](https://docs.walletlink.social/api-reference/estimate). It uses rate capacity and spends no match credits. The estimated batch cost includes X as well as Farcaster.
3. For individual results, [run a lookup](https://walletlink.social/#bulk-lookup) or use the [batch API](https://docs.walletlink.social/api-reference/batch). Each wallet that resolves to X, Farcaster or both costs one match. Filter the results to Farcaster profiles before counting them.
