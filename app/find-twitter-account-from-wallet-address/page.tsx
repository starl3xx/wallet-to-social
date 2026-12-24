import type { Metadata } from 'next';
import Link from 'next/link';
import { WalletLookupTool } from '@/components/WalletLookupTool';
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
    // Declaring an openGraph block costs the root segment's opengraph-image
    // file, so the image is named here. Relative, resolved against the apex
    // metadataBase, never a redirecting host. Same trap /check hit.
    images: ['/opengraph-image'],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: ['/opengraph-image'],
  },
};

const FAQ: Array<{ q: string; a: string }> = [
  {
    q: 'How do I find a Twitter (X) account from a wallet address?',
    a: 'Paste the public wallet address (0x followed by 40 hexadecimal characters) and select Look up. If the index has a linked X handle, you can open the profile. Check the evidence before assuming who controls it.',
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
    a: `Having an account and reaching a person are different claims. Of ${X_HANDLES_RESOLVED} distinct X handles resolved against X itself, ${X_LIVE_PCT}% are live, ${X_SUSPENDED_PCT}% are suspended and ${X_UNCLAIMED_PCT}% were never claimed. A handle can be attested by its owner and reach nobody today, or be held by somebody else entirely.`,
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

      <main className="mx-auto max-w-3xl px-4 py-12 sm:py-16">
        {/* The H1 is the short tool name. The exact-match phrase is carried by
            the title tag and the subhead, which is what every ranking tool page
            examined actually does. */}
        <h1 className="text-3xl font-extralight tracking-[var(--tracking-display)] sm:text-4xl">
          Wallet to X handle lookup
        </h1>
        <p className="mt-3 max-w-[60ch] text-lg font-light leading-snug text-muted-foreground">
          {DESCRIPTION}
        </p>

        <WalletLookupTool />

        <section className="mt-8 border-t border-border pt-6">
          <h2 className="text-xl font-semibold">
            Need X handles for a list of wallets?
          </h2>
          <p className="mt-2 text-muted-foreground">
            Upload a CSV to match wallets in bulk. To estimate the cost first,
            send {ESTIMATE_MIN_WALLETS} to {DEFAULT_PLAN.maxBatchSize} distinct
            addresses to the API on the default plan. An estimate returns counts
            only. It uses one rate unit per address and no match credits.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button asChild variant="soft">
              <Link href="/#bulk-lookup" prefetch={false}>
                Upload a CSV
              </Link>
            </Button>
            <Button asChild variant="link" size="inline">
              <Link href="/wallet-to-social-api#prepare" prefetch={false}>
                Estimate a list with the API
              </Link>
            </Button>
          </div>
        </section>

        <p className="mt-8 text-sm text-muted-foreground">
          {INDEXED_WALLETS_PLUS} wallets indexed across {CHAIN_COUNT_WORD}{' '}
          onchain networks, {WALLETS_WITH_X} of them carrying a linked X handle.
        </p>

        <section className="mt-12">
          <h2 className="text-xl font-semibold">How to read the answer</h2>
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
            <Link
              href="/blog/find-twitter-account-from-wallet"
              className={`inline-block text-sm text-foreground underline underline-offset-2 ${FOCUS_RING}`}
            >
              Read how wallet addresses are linked to X handles
            </Link>
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-semibold">
            A handle is not a promise that anyone is behind it
          </h2>
          <p className="mt-3 text-muted-foreground">
            Of {X_HANDLES_RESOLVED} distinct X handles resolved against X
            itself, {X_LIVE_PCT}% are live, {X_SUSPENDED_PCT}% are suspended and{' '}
            {X_UNCLAIMED_PCT}% were never claimed. So a handle can be attested
            by its owner years ago and reach nobody today, or be held by a
            different person now. Where the check has been run, the answer above
            says which.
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
          <h2 className="text-xl font-semibold">Frequently asked questions</h2>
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
