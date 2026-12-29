import { shareImage } from '@/lib/share-cards';
import type { Metadata } from 'next';
import Link from 'next/link';
import { WalletLookupTool } from '@/components/WalletLookupTool';
import { FreeAccountLink } from '@/components/FreeAccountLink';
import { BrandLockup } from '@/components/ui/brand-marks';
import { SiteFooter } from '@/components/ui/site-footer';
import { Button, FOCUS_RING } from '@/components/ui/button';
import { ESTIMATE_MIN_WALLETS } from '@/lib/api-plans';
import { DEFAULT_PLAN } from '@/lib/batch-example';
import { ATTESTED_SENTENCE, MATCH_SENTENCE } from '@/lib/canonical-sentences';
import {
  INDEXED_WALLETS_PLUS,
  WALLETS_WITH_X,
  X_HANDLES_RESOLVED,
  X_LIVE_PCT,
  X_SUSPENDED_PCT,
  X_UNCLAIMED_PCT,
  CHAIN_COUNT_WORD,
} from '@/lib/public-figures';
import { FREE_MATCHES_PER_WINDOW, FREE_WINDOW_DAYS } from '@/lib/packs';

/**
 * The free tool page, at the exact-match URL.
 *
 * ## Why this exists beside the blog post rather than replacing it
 *
 * `/blog/find-twitter-account-from-wallet` does not rank for its own
 * near-verbatim title. The instinct is to 301 it into this page, and that is
 * wrong twice: there is no equity to consolidate (that was the premise), and
 * the post is the site's only published statement of the identity rate and the
 * reach rate, which the figures checker declares in five places. So both stay,
 * cross-linked, and the post keeps its own canonical.
 *
 * ## The shape is copied, not invented
 *
 * Five ranking free-tool pages were read first. All five put one input, one
 * button, and a clickable example in the first screen, with the answer
 * rendering in place underneath. None pre-fills the field; all offer an example
 * chip, because most visitors arrive without a value to hand. The long-tail
 * phrase lives in the title tag, not the H1.
 */

const TITLE = 'Find a Twitter (X) account from a wallet address';
const DESCRIPTION =
  'Paste an Ethereum or other EVM wallet address to check for a linked Twitter (X) handle or Farcaster profile. Look up one wallet for free without signing in.';
const CANONICAL =
  'https://walletlink.social/find-twitter-account-from-wallet-address';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    'find twitter account from ethereum wallet address',
    'wallet to twitter lookup',
    'ethereum address to twitter handle',
    'wallet address social profiles',
    'find farcaster account by wallet address',
  ],
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: CANONICAL,
    images: [shareImage('finder')],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [shareImage('finder')],
  },
};

const FAQ: Array<{ q: string; a: string }> = [
  {
    q: 'How do I find a Twitter (X) account from a wallet address?',
    a: 'Paste the public wallet address (0x followed by 40 hexadecimal characters) and select Look up. If the index has a linked X handle, you can open the profile. Check the evidence before assuming who controls it.',
  },
  {
    q: 'How do I find a Farcaster user by wallet address?',
    a: 'Paste the address and select Look up. A Farcaster result shows the username and, when available, the numeric Farcaster ID (FID). If no profile appears, the index has no Farcaster link to show for this address.',
  },
  {
    q: 'Does every wallet have a Twitter account?',
    a: 'No. Some wallets have only an ENS name or another profile in the index. A missing X handle can also mean there is no recorded check for that address.',
  },
  {
    q: 'Is this scraped from Twitter or X posts?',
    a: 'No. The lookup checks indexed links between wallets and profiles. It does not search X posts, display names or bios for addresses.',
  },
  {
    q: 'What does attested mean?',
    a: ATTESTED_SENTENCE,
  },
  {
    q: 'Why does it say a handle is suspended or reassigned?',
    a: 'A suspended account cannot receive messages. A reassigned handle belonged to a different account at the last check. Contacting it could reach someone else.',
  },
  {
    q: 'Is it really free?',
    a: `Yes. Single lookups need no account or card and have limits per network. For lists, a free account covers ${FREE_MATCHES_PER_WINDOW} matches in a rolling ${FREE_WINDOW_DAYS}-day window.`,
  },
  {
    q: 'Can I check a whole list of addresses?',
    a: `Yes. Upload a CSV on the homepage or use the batch API. ${MATCH_SENTENCE}`,
  },
  {
    q: 'How do I have my wallet removed?',
    a: 'Email the address on the privacy page to request removal. A removed wallet returns the same answer as one that was never indexed.',
  },
];

export default function FindTwitterFromWalletPage() {
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };

  const appJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Wallet to X and Farcaster lookup',
    applicationCategory: 'WebApplication',
    operatingSystem: 'Web',
    url: CANONICAL,
    description: DESCRIPTION,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(appJsonLd) }}
      />

      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <BrandLockup size="header" priority className={FOCUS_RING} />
          <Button variant="link" asChild>
            <Link prefetch={false} href="/wallet-to-social-api">
              Bulk lookup API
            </Link>
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6 sm:py-10">
        <h1 className="text-balance text-3xl font-extralight tracking-[var(--tracking-display)] sm:text-4xl">
          Find an{' '}
          <strong className="whitespace-nowrap font-semibold">X handle</strong>{' '}
          by wallet
        </h1>
        <p className="mt-3 max-w-[60ch] text-lg font-light leading-snug tracking-[var(--tracking-lead)] text-muted-foreground">
          {DESCRIPTION}
        </p>

        <WalletLookupTool />

        <section className="mt-8 border-t border-border pt-6">
          <h2 className="text-xl font-semibold tracking-[var(--tracking-title)]">
            Need X handles for a list of wallets?
          </h2>
          <p className="mt-2 text-muted-foreground">
            <FreeAccountLink /> up to {FREE_MATCHES_PER_WINDOW} matches in a
            rolling {FREE_WINDOW_DAYS}-day window. To check coverage first, sign
            in and preview {ESTIMATE_MIN_WALLETS} to {DEFAULT_PLAN.maxBatchSize}{' '}
            distinct addresses. You get counts only. The preview uses no match
            credits and needs no API key.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button asChild variant="soft">
              <Link href="/#bulk-lookup" prefetch={false}>
                Upload a CSV
              </Link>
            </Button>
            <Button asChild variant="link" size="inline">
              <Link href="/wallet-to-social-api#prepare" prefetch={false}>
                Preview CSV matches
              </Link>
            </Button>
          </div>
        </section>

        <p className="mt-8 text-sm text-muted-foreground">
          {INDEXED_WALLETS_PLUS} wallets indexed across {CHAIN_COUNT_WORD}{' '}
          onchain networks, {WALLETS_WITH_X} of them carrying a linked X handle.
        </p>

        <section className="mt-12">
          <h2 className="text-xl font-semibold tracking-[var(--tracking-title)]">
            How to read the answer
          </h2>
          <div className="mt-3 space-y-3 text-muted-foreground">
            <p>
              <strong className="text-foreground">Attested</strong> means at
              least one source records a link the wallet owner published.{' '}
              <strong className="text-foreground">Correlated</strong> means an
              index associated the wallet with a profile. Evidence applies to
              the wallet as a whole. It cannot prove who controls a specific X
              account today.
            </p>
            <p>
              An empty result means the index has no identity to show. When a
              previous check is recorded, the result gives its date. A missing
              check leaves the wallet’s status unknown.
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
              <Link
                href="/blog/find-twitter-account-from-wallet"
                className={`inline-block text-sm text-foreground underline underline-offset-2 ${FOCUS_RING}`}
              >
                How wallets link to X handles
              </Link>
              <Link
                href="/blog/farcaster-verified-addresses"
                prefetch={false}
                className={`underline underline-offset-2 ${FOCUS_RING}`}
              >
                How Farcaster verifies a wallet
              </Link>
            </div>
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-semibold tracking-[var(--tracking-title)]">
            Can I reach the person behind a handle?
          </h2>
          <p className="mt-3 text-muted-foreground">
            Of {X_HANDLES_RESOLVED} distinct handles checked on X, {X_LIVE_PCT}%
            were live, {X_SUSPENDED_PCT}% were suspended and {X_UNCLAIMED_PCT}%
            were unclaimed at the last check. A live handle can change hands.
            Check the status beside the handle before reaching out. If no status
            appears, we have no recorded check.
          </p>
          <p className="mt-3 text-sm">
            <Link
              href="/check"
              className={`underline underline-offset-2 ${FOCUS_RING}`}
            >
              Check any handle on its own
            </Link>
          </p>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-semibold tracking-[var(--tracking-title)]">
            Frequently asked questions
          </h2>
          <div className="mt-3">
            {FAQ.map(({ q, a }) => (
              <details
                key={q}
                className="group border-b border-border last:border-0"
              >
                <summary
                  className={`flex cursor-pointer list-none items-start justify-between gap-4 py-4 font-semibold transition-control hover:bg-fill-subtle ${FOCUS_RING}`}
                >
                  <span className="max-w-[65ch]">{q}</span>
                </summary>
                <p className="max-w-[65ch] pb-6 text-muted-foreground">{a}</p>
              </details>
            ))}
          </div>
        </section>

        <p className="mt-10 text-sm text-muted-foreground">
          To have a wallet or a handle removed, see the{' '}
          <Link
            href="/privacy"
            className={`underline underline-offset-2 ${FOCUS_RING}`}
          >
            privacy page
          </Link>
          . Removal is by hand and lasts until you ask us to undo it, and a
          removed wallet returns the same answer as one that was never indexed.
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
