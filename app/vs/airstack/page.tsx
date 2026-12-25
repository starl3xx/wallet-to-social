import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/ui/page-shell';
import { ComparisonApiNote } from '@/components/ComparisonCsv';
import { PackPricing } from '@/components/PackPricing';
import { PACKS, FREE_MATCHES_PER_WINDOW, FREE_WINDOW_DAYS } from '@/lib/packs';
import { Button } from '@/components/ui/button';
import { Figure } from '@/components/ui/figure';
import {
  ArrowRight,
  BookOpenText,
  Check,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react/dist/ssr';
import {
  CHAIN_MATCH_RATE_RANGE,
  INDEXED_WALLETS_PLUS,
  ATTESTED_X_SHARE_PCT,
} from '@/lib/public-figures';
import { ReachabilityClaim } from '@/components/ReachabilityClaim';
import { breadcrumbJsonLd } from '@/lib/breadcrumbs';

export const metadata: Metadata = {
  title: 'Airstack alternative for Farcaster lookups (Airstack is offline)',
  description:
    'Airstack’s Farcaster APIs were deprecated on 2025-03-05 and airstack.xyz now redirects to senpi.ai. Where to take your Farcaster identity lookups instead.',
  keywords: [
    'airstack alternative',
    'airstack api deprecated',
    'farcaster api alternative',
    'farcaster wallet index',
    'reverse farcaster lookup',
  ],
  openGraph: {
    title: 'Airstack alternative for Farcaster lookups (Airstack is offline)',
    description:
      'Airstack is no longer available. This page is kept for people comparing alternatives: walletlink.social’s API covers the complete Farcaster protocol, including reverse handle-to-wallet lookups.',
    type: 'article',
    url: 'https://walletlink.social/vs/airstack',
    siteName: 'walletlink.social',
    // Not inherited: declaring an openGraph block drops the root segment's
    // opengraph-image file, and a comparison page exists to be posted.
    images: ['/opengraph-image'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Airstack alternative for Farcaster lookups',
    description:
      'Airstack is no longer available. Here’s where to migrate your Farcaster identity lookups.',
    images: ['/twitter-image'],
  },
  alternates: {
    canonical: 'https://walletlink.social/vs/airstack',
  },
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: 'Airstack alternative for Farcaster lookups (Airstack is offline)',
  description:
    'Airstack is no longer available: its Farcaster APIs were deprecated on 2025-03-05 and airstack.xyz now redirects to senpi.ai (checked 2026-08-22). A page kept for teams comparing alternatives for wallet and Farcaster identity lookups.',
  author: {
    '@type': 'Organization',
    name: 'walletlink.social',
    url: 'https://walletlink.social',
  },
  publisher: {
    '@type': 'Organization',
    name: 'walletlink.social',
    url: 'https://walletlink.social',
  },
  mainEntityOfPage: {
    '@type': 'WebPage',
    '@id': 'https://walletlink.social/vs/airstack',
  },
  datePublished: '2026-08-13',
  // The file's last authored change (`git log -1 -- app/vs/airstack/page.tsx`),
  // not the render date: a dateModified taken from the clock tells a crawler
  // every page changed today, on every request. Move it when the copy moves.
  dateModified: '2026-12-24',
  keywords:
    'airstack alternative, airstack api deprecated, farcaster wallet index, reverse farcaster lookup',
};

const breadcrumbJson = breadcrumbJsonLd([
  { name: 'Comparisons', path: '/vs' },
  { name: 'vs Airstack', path: '/vs/airstack' },
]);

export default function AirstackComparison() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJson) }}
      />
      <PageShell>
        {/* The reading column constrains measure, not position: 68ch, on the
            shell's left edge like /check and the blog index. It was centred
            with `mx-auto`, which put the text on a different horizontal line
            from the pages a reader visits before and after it. */}
        <article className="max-w-[68ch]">
          <header className="mb-12">
            {/* The emphasis span is the type system's one device: a 600-weight
                word inside a 200-weight line. Both cuts are already loaded. */}
            <h1 className="mb-4 max-w-[17ch] text-4xl font-extralight leading-[1.02] tracking-[var(--tracking-display)] sm:text-5xl">
              One answer, not an{' '}
              <em className="font-semibold not-italic text-accent-brand">
                API surface
              </em>
              .
            </h1>
            {/* The lede: 300 at 18px with the lead tracking, in the muted token.
                `text-foreground/80` was an opacity wash standing in for the
                token that already means "secondary text". */}
            <p className="max-w-[46ch] text-lg font-light leading-snug tracking-[var(--tracking-lead)] text-muted-foreground">
              Airstack gave you a query language. We give you the one join it
              was usually built to perform, as a CSV or an endpoint.
            </p>

            <div className="mt-6 flex flex-wrap gap-3">
              <Button asChild>
                <Link href="/">
                  <MagnifyingGlass className="h-4 w-4" aria-hidden />
                  Run a lookup
                </Link>
              </Button>
              <Button asChild variant="soft">
                <a
                  href="https://docs.walletlink.social"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <BookOpenText className="h-4 w-4" aria-hidden />
                  Read the API docs
                </a>
              </Button>
            </div>

            {/* The proof row closes the hero. Four figures, each appearing once,
                and the two measured ones carry the green mark: coverage, because
                it is the claim we can prove, and the reachable rate, because it
                is a range, not an average (Base measures more than three times
                Ethereum, and an average would hide the thing that decides a
                campaign). The rate used to sit in brand as "the number to act
                on", but a rate is nothing the reader can act on, and violet is
                the colour of an affordance. Green is the colour of a measured
                fact, and the hit rate is named as one. */}
            {/* Two-by-two on a phone, four across from `sm`. As a wrapping flex
                row the four figures broke 2/1/1 at 375px, and its 40/20/20px
                gaps were off the nine-step scale; these are 32, 24 and 24.
                `items-start` because Figure is a `flex-col-reverse` column:
                in a stretched grid cell it packs to the bottom, so a figure
                whose caption wraps sat a line above its neighbours. */}
            <dl className="mt-8 grid grid-cols-2 items-start gap-x-8 gap-y-6 border-t border-border pt-6 sm:grid-cols-4">
              <Figure value={INDEXED_WALLETS_PLUS} label="wallets indexed" />
              <Figure value="100%" label="Farcaster coverage" attested />
              <Figure
                value={CHAIN_MATCH_RATE_RANGE}
                label="have an X or Farcaster account"
                attested
              />
              <Figure
                value={`$${PACKS.trial.priceCents / 100}`}
                label="to start, no subscription"
              />
            </dl>
          </header>

          {/* Status first. The service is gone, so the reader learns that
              before anything compares it with us. Every statement here is
              what was observed on 2026-08-22 and nothing more. An earlier
              version said Airstack "pivoted to Senpi"; the published record
              says Senpi was spun out of Airstack, which is a different thing,
              and the page now says that. The deprecation notice named the
              provider it pointed developers to; this page does not, because
              no page on this site names a data provider. */}
          <section className="mb-12">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)] mb-4">
              What happened to Airstack?
            </h2>
            <p className="text-muted-foreground mb-4">
              Airstack was a web3 development platform best known for its
              Farcaster APIs. On 5 March 2025 it deprecated every
              Farcaster-related API, so developers could no longer fetch
              Farcaster data from it, and its docs pointed them to another
              provider.
            </p>
            <p className="text-muted-foreground">
              Checked on 22 August 2026: airstack.xyz now redirects to senpi.ai,
              an AI trading product that its founders describe as spun out of
              Airstack, and the Airstack app and API hosts are down. Nothing on
              the old endpoints accepts a request or a sign-up. If your product
              depended on Airstack for Farcaster identity data, that dependency
              needs a new home.
            </p>
          </section>

          <div className="mb-16">
            <ReachabilityClaim competitor="Airstack" retired />
          </div>

          {/* Migration table. A Check in a capability cell is green, whichever
              column it sits in: "has this" is a measured fact, and green is the
              colour of one. A cross is muted. Captioned cells put the glyph and
              its caption in one flex row; Tailwind's preflight makes svg
              `display: block`, so an icon followed by a span stacked on two
              lines with the caption indented 4px under the glyph. The cards further
              down are lists, not capability claims, and their check marks take
              the card's own text colour. */}
          <section className="mb-16">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)] mb-6">
              What Airstack offered vs what walletlink.social offers
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-4 pr-4"></th>
                    <th className="text-left py-4 px-4 bg-accent-brand-tint rounded-tl-lg">
                      <span className="font-semibold">walletlink.social</span>
                    </th>
                    <th className="text-left py-4 pl-4">
                      What Airstack offered
                    </th>
                  </tr>
                </thead>
                <tbody className="text-sm">
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">Status</td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      Live, refreshed daily
                    </td>
                    <td className="py-4 pl-4">
                      Deprecated 5 March 2025; site redirects to senpi.ai
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">
                      Farcaster coverage
                    </td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      Complete protocol: every FID’s verified and custody
                      addresses
                    </td>
                    <td className="py-4 pl-4 text-muted-foreground">
                      Was full social graph APIs
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">
                      Wallet → socials API
                    </td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      <span className="flex items-start gap-2">
                        <Check
                          alt="Yes"
                          role="img"
                          aria-label="Yes"
                          className="mt-0.5 h-4 w-4 flex-none text-attested"
                        />
                        <span className="text-xs text-muted-foreground">
                          (free key)
                        </span>
                      </span>
                    </td>
                    <td className="py-4 pl-4 text-muted-foreground">
                      Offered, no longer available
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">
                      Reverse lookup (handle → wallets)
                    </td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      <span className="flex items-start gap-2">
                        <Check
                          alt="Yes"
                          role="img"
                          aria-label="Yes"
                          className="mt-0.5 h-4 w-4 flex-none text-attested"
                        />
                        <span className="text-xs text-muted-foreground">
                          (any Farcaster handle)
                        </span>
                      </span>
                    </td>
                    <td className="py-4 pl-4 text-muted-foreground">
                      Offered, no longer available
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">Bulk CSV lookups</td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      <span className="flex items-start gap-2">
                        <Check
                          alt="Yes"
                          role="img"
                          aria-label="Yes"
                          className="mt-0.5 h-4 w-4 flex-none text-attested"
                        />
                        <span className="text-xs text-muted-foreground">
                          (no code required)
                        </span>
                      </span>
                    </td>
                    <td className="py-4 pl-4">
                      <X
                        alt="No"
                        role="img"
                        aria-label="No"
                        className="h-4 w-4 text-muted-foreground"
                      />
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">Pricing</td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      <span className="font-semibold text-accent-brand">
                        ${PACKS.trial.priceCents / 100} - $
                        {PACKS.index.priceCents / 100}
                      </span>{' '}
                      per paid pack
                    </td>
                    <td className="py-4 pl-4">Was usage-based subscription</td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-4 pr-4 font-medium">
                      Onchain data queries
                    </td>
                    <td className="py-4 px-4 bg-accent-brand-tint">
                      <span className="flex items-start gap-2">
                        <X
                          alt="No"
                          role="img"
                          aria-label="No"
                          className="mt-0.5 h-4 w-4 flex-none text-muted-foreground"
                        />
                        <span className="text-xs text-muted-foreground">
                          (identity only)
                        </span>
                      </span>
                    </td>
                    <td className="py-4 pl-4 text-muted-foreground">
                      Was token balances, transfers
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* What is walletlink.social */}
          <section className="mb-12">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)] mb-4">
              What is walletlink.social?
            </h2>
            <p className="text-muted-foreground mb-4">
              We turn wallet addresses into social profiles, in the browser or
              over a simple REST API. Our index covers {INDEXED_WALLETS_PLUS}{' '}
              wallets with complete Farcaster protocol coverage: every account’s
              verified and custody addresses, usernames, and follower counts,
              refreshed daily. Over {ATTESTED_X_SHARE_PCT}% of X matches are
              user-attested: most through an X account verified on Farcaster,
              the rest through an onchain record such as ENS, an attested social
              sign-in or a manually verified record.
            </p>
            <p className="text-muted-foreground">
              If you used Airstack for Farcaster identity resolution, you can
              look up profiles by wallet or use reverse lookup to find linked
              wallets by Farcaster handle. If you only need a one-off
              enrichment, skip the API entirely and upload a CSV.
            </p>
          </section>

          {/* Migrating from Airstack */}
          <section className="mb-16">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)] mb-6">
              Migrating from Airstack
            </h2>
            <div className="border rounded-lg p-6 bg-accent-brand-tint border-accent-brand">
              <h3 className="font-semibold mb-4 text-accent-brand">
                How to migrate your Airstack integration
              </h3>
              <ul className="space-y-3 text-sm">
                <li className="flex items-start gap-2">
                  <Check className="h-4 w-4 mt-0.5 text-accent-brand flex-shrink-0" />
                  <span>
                    Choose the lookup direction. Start with a wallet address for
                    profiles or a handle for linked wallets.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="h-4 w-4 mt-0.5 text-accent-brand flex-shrink-0" />
                  <span>
                    <Button asChild variant="link" size="inline">
                      <a href="https://docs.walletlink.social/quickstart#get-a-key">
                        Create a free API key
                      </a>
                    </Button>{' '}
                    in your account menu. The app and API share the same match
                    balance.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="h-4 w-4 mt-0.5 text-accent-brand flex-shrink-0" />
                  <span>
                    For a wallet list,{' '}
                    <Button asChild variant="link" size="inline">
                      <Link
                        prefetch={false}
                        href="/wallet-to-social-api#prepare"
                      >
                        prepare an estimate
                      </Link>
                    </Button>{' '}
                    first. It uses rate capacity and spends no matches. A batch
                    lookup spends one match per wallet with X or Farcaster.
                  </span>
                </li>
              </ul>
            </div>
          </section>

          {/* Pricing. The section owns the rhythm: space-y-6 separates the
              heading, the pack grid and the callouts, so the h2 carries no margin
              of its own and the callouts carry no mt. Gap and margin must not both
              own the same space. */}
          <section className="mb-16 space-y-6">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              Pricing after Airstack
            </h2>

            <PackPricing />

            <div className="p-6 border rounded-lg bg-accent-brand-tint border-accent-brand">
              <ComparisonApiNote />
            </div>
          </section>

          {/* Closing CTA. The Button primitive on a Link, the same as the hero:
              this used to paste Button's class string onto the Link, which drifted
              the moment Button changed (it had already lost the focus ring). The
              label is the one the product uses for this action everywhere, so the
              hero and the close name the same destination the same way. */}
          <section className="text-center py-12 border-t">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)] mb-4">
              Ready to find your wallet holders?
            </h2>
            <p className="text-muted-foreground mb-6">
              Try walletlink.social free: {FREE_MATCHES_PER_WINDOW} matches in a
              rolling {FREE_WINDOW_DAYS}-day window, no credit card required.
            </p>
            <Button asChild>
              <Link href="/">
                Run a lookup
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </Button>
          </section>

          {/* Related comparisons. Each link is the `link` variant at `inline`
              size, the one treatment for a text link in a list or a sentence;
              these were grey and underlined at rest, a third look for the same
              meaning. The names match the footer's Compare column, so one
              destination has one name wherever it is linked. */}
          <nav className="py-8 border-t" aria-label="Related comparisons">
            <h2 className="text-lg font-semibold mb-4">Related comparisons</h2>
            <ul className="flex flex-wrap gap-4 text-sm">
              <li>
                <Button asChild variant="link" size="inline">
                  <Link href="/vs/addressable">vs Addressable</Link>
                </Button>
              </li>
              <li>
                <Button asChild variant="link" size="inline">
                  <Link href="/vs/cookie3">vs Cookie3</Link>
                </Button>
              </li>
              <li>
                <Button asChild variant="link" size="inline">
                  <Link href="/vs/blaze">vs Blaze</Link>
                </Button>
              </li>
              <li>
                <Button asChild variant="link" size="inline">
                  <Link href="/vs/holder">vs Holder</Link>
                </Button>
              </li>
              <li>
                <Button asChild variant="link" size="inline">
                  <Link href="/vs/formo">vs Formo</Link>
                </Button>
              </li>
            </ul>
          </nav>
        </article>
      </PageShell>
    </>
  );
}
