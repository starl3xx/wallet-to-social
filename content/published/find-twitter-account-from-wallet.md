---
title: 'How to find the X account behind an Ethereum wallet'
meta_description: 'Three ways to find the Twitter or X account behind an Ethereum address, what each one actually proves, and why most wallets still have no answer.'
published: true
publish_date: '2026-08-24'
updated_date: '2026-12-28'
---

# How to find the X account behind an Ethereum wallet

You have an address. `0x4a2b...c91f`. You want to know who it is, or at least where to reach them.

An Ethereum address can lead to an X (Twitter) handle when someone has linked the two publicly. [Find the X (Twitter) account behind a wallet](https://walletlink.social/find-twitter-account-from-wallet-address) or look for the three types of evidence below. Most wallets in our sample had no X link.

This post covers all three, how to do it by hand for one wallet, and what happens when you try it on ten thousand.

## What an address alone tells you

Nothing. That is the important thing to understand first.

An Ethereum address is a hash of a public key. It carries no name, no email, no profile. Everything you can learn about who owns it comes from somewhere the owner chose to publish, or from somewhere a third party recorded a link.

That has a direct consequence: **you are never looking up an identity, you are looking for a claim somebody made.** The three methods below are three kinds of claim, and they are not equally strong.

## Method 1: ENS text records

If an address has an ENS name, that name can carry text records, including one conventionally used for a social handle:

```
Name:    alice.eth
Records:
  com.twitter: alice_crypto
  com.github:  alice-dev
  url:         https://alice.xyz
```

The owner of `alice.eth` wrote that record and paid gas to store it onchain. That makes it a genuine statement of intent: nobody sets a text record by accident.

What it does not do is prove anything about the X account. ENS does not check. If Alice writes `com.twitter: elonmusk`, the record saves without complaint. It is a claim published onchain, which is exactly how our API labels it: evidence class `onchain`.

Two further limits are worth knowing before you rely on it. Text records persist until somebody manually updates them, so they go stale quietly when a person changes handle or loses an account. And adoption is thin, because setting a record costs a transaction. Most people who buy an ENS name set the name and stop.

**Do this when:** you want the strongest signal of deliberate intent, and you can tolerate the record being out of date.

## Method 2: Farcaster verified addresses

Farcaster works differently, and this is the method that actually moves the numbers.

A Farcaster account can list verified addresses. To add one, the user signs a message with that address’s private key. The signature is recorded by the protocol. There is no trust involved: the mathematics proves that whoever added the address held the key.

```
FID:      12345
Username: alice
Verified addresses:
  0x4a2b...c91f   (signed)
  0x88de...02aa   (signed)
Connected X: alice_crypto
```

The X handle attached to a Farcaster profile is connected through an OAuth flow, which means X itself confirmed the account at the moment it was linked. So this path gives you two verified halves: the wallet proved by a signature, and the X account proved by OAuth.

That is why Farcaster is the largest single source in our index by a wide margin. The index holds over 4.8 million wallet identities. Of those, 4.7 million Farcaster wallets came from the protocol itself, and 1.20 million wallets have a linked Twitter handle.

**Do this when:** you need evidence of wallet control at the time of verification. A Farcaster verification alone does not verify an X handle.

One caution, and it is the subject of the next post in this series: a connected X handle is a string that was correct on the day it was captured. Farcaster stores it and never rechecks it. A meaningful share of those handles no longer reach anybody.

## Method 3: attested links elsewhere

The first two methods cover the people who opted into ENS or Farcaster. A third group published the link somewhere else entirely.

These are the cases where a wallet and a social account were established together by an action, rather than by filling in a profile field:

- **Onchain attestations.** Signed statements published to a chain that name a wallet and a handle together. Evidence class `onchain`, same as an ENS record, because the statement lives on a chain.
- **Owner-attested platform profiles.** An account where the wallet is the login and the social handle was attached by signing in, so both halves were established by the owner rather than typed in by a stranger. Evidence class `attested-social`.
- **Actions that name both.** A token deployed by request from a social account, for instance, establishes both halves by the act itself.

The reason to care about this third group is coverage. When we added onchain attestations to the index, the overwhelming majority of what they held were wallets we had never seen before. They were not duplicates of the ENS and Farcaster population, they were a different population.

**Do this when:** the first two methods came back empty, which they will most of the time.

## Doing it by hand, for one wallet

Four minutes, no tooling:

1. **Reverse-resolve the address to an ENS name.** Any block explorer or ENS app will do this. If there is no name, skip to step 3.
2. **Read the text records on that name.** Look for `com.twitter`. Treat what you find as a lead, not an answer.
3. **Check Farcaster.** Search the address in any Farcaster client. If the address is verified against an account, you get the username, the follower count and the connected X handle.
4. **Confirm the handle still exists.** Open it. This step is not optional, and it is the one everybody skips.

Step 4 catches more than you would expect. A handle that resolved perfectly through two sources can still belong to a suspended account, or to a completely different person who claimed the name after the original owner abandoned it.

## Doing it for ten thousand

The manual process does not survive contact with a real holder list. Four minutes per wallet is 28 working days for ten thousand addresses, and by the time you finish, the first ones are stale.

What changes at scale is not the method. It is that you now care about the answer rate.

Here is the honest number. On a random sample of 2,000 holders drawn from 25,842 across 18 collections on two chains, measured on 2026-12-21:

| Measure        | Rate  | What it means                                         |
| -------------- | ----- | ----------------------------------------------------- |
| Any identity   | 21.6% | ENS, Lens, GitHub, X or Farcaster: something resolves |
| X handle       | 11.5% | The sample had a linked X handle                      |
| X or Farcaster | 14.5% | The share that met the billing rule                   |

The [full pipeline study](https://walletlink.social/blog/twenty-two-percent-match-rate) puts the 95% confidence interval for X or Farcaster at 13.0% to 16.1% in the sampled population. A different list can fall well outside it. A link does not establish permission to contact anyone or show whether their inbox is open.

A wallet can have no public link for several reasons. Examples include:

- Exchange deposit addresses, which are not personal wallets at all
- Contract addresses: multisigs, smart wallets, open DeFi positions
- People who deliberately keep wallets and profiles apart, which is a legitimate choice
- Automated wallets with no human behind them
- People who simply never adopted ENS or Farcaster

No tool gets to 100%, and any vendor quoting a number near it is measuring something other than what you are buying. The useful question is not what share of your list resolves. It is whether the share that does is large enough, and current enough, to be worth acting on.

## Where to start

If you have one wallet, do it by hand. The four steps above take four minutes and cost nothing. Or [find the X (Twitter) account behind a wallet](https://walletlink.social/find-twitter-account-from-wallet-address) with the free lookup, which needs no account.

For a list, [prepare a CSV](https://walletlink.social/wallet-to-social-api#prepare). Use a free key to estimate 10 to 50 distinct addresses on the default plan. The estimate uses rate capacity and costs zero match credits. Run a separate batch only when you want the profiles. Only wallets with X or Farcaster count against your balance.
