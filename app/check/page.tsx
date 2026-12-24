import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/ui/page-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ReachabilityChecker } from '@/components/ReachabilityChecker';
import { ArrowRight } from '@phosphor-icons/react/dist/ssr';
import { WALLETS_WITH_X } from '@/lib/public-figures';

export const metadata: Metadata = {
  title: 'Check whether an X handle still reaches anyone',
  description:
    'Free, no account. Farcaster records a verified X account as a name with no recheck, so a third of them reach nobody. Check any handle against what we resolved.',
  keywords: [
    'is this twitter account still active',
    'check x handle suspended',
    'farcaster verified twitter dead',
    'wallet to twitter lookup',
  ],
  alternates: { canonical: 'https://walletlink.social/check' },
  openGraph: {
    title: 'Check whether an X handle still reaches anyone',
    description:
      'A third of X handles verified on Farcaster reach nobody. Check any one of them here, free and without an account.',
    url: 'https://walletlink.social/check',
    // Declaring an openGraph block is what cost this page the root segment's
    // opengraph-image file, so the image has to be named here. Relative,
    // resolved against the apex metadataBase, never a redirecting host.
    images: ['/opengraph-image'],
  },
  /**
   * X reads `twitter:*` in preference to `og:*`, so without this block the card
   * inherited the root layout's title and showed the generic homepage headline
   * on a page about one specific question. Every /vs page and the blog already
   * set their own; this one shipped with only an openGraph block.
   */
  twitter: {
    card: 'summary_large_image',
    title: 'Check whether an X handle still reaches anyone',
    description:
      'A third of X handles verified on Farcaster reach nobody. Free, no account, no key.',
    images: ['/twitter-image'],
  },
};

/**
 * The page that lets a stranger test the claim the product is sold on.
 *
 * Every other piece of distribution points here. The argument is that Farcaster
 * stores a verified X account as a name, written once, with no account id and
 * no recheck, so a third of them reach nobody and no tool built on those
 * verifications can say which. That is a large claim to make about other
 * people's data, and the only honest way to make it is to hand over the means
 * to check it, for free, with no account, against a handle the reader chooses.
 *
 * It costs one indexed read. Nothing metered, nothing external.
 */
export default function CheckPage() {
  return (
    <PageShell>
      {/* The one reading column, 68ch and left-aligned inside the shell,
          owning the form and the cards as well as the prose. Each paragraph
          used to cap itself at 68ch while the input and the two cards ran the
          full 1152px shell: a thousand-pixel field for one handle, and a card
          whose text filled its left half. A div rather than an article,
          because the page carries a form. gap-12 between the parts: 40px was
          not a spacing step. */}
      <div className="flex max-w-[68ch] flex-col gap-12">
        <header className="flex flex-col gap-4">
          {/* The same opening as the /vs pages and the blog: display tier,
              weight 200, the display tracking token, with the one emphasis
              span. It was 30px at 500 with `tracking-tight`, which is not one
              of the four steps, and 500 is the weight for labels and buttons.
              The two paragraphs are the 300-weight lede. */}
          <h1 className="max-w-[17ch] text-4xl font-extralight leading-[1.02] tracking-[var(--tracking-display)] sm:text-5xl">
            Does this X handle{' '}
            <em className="font-semibold not-italic text-accent-brand">
              still
            </em>{' '}
            reach anyone?
          </h1>
          <p className="text-lg font-light tracking-[var(--tracking-lead)] text-muted-foreground">
            Farcaster records a verified X account as a{' '}
            <strong className="font-semibold">name</strong>, captured once, with
            no account number and no later check. Nothing in the protocol
            notices a rename or a suspension, so every tool built on those
            verifications carries the same dead handles and none of them can
            tell you which.
          </p>
          <p className="text-lg font-light tracking-[var(--tracking-lead)] text-muted-foreground">
            We resolved ours against X itself. Check any handle below. No
            account, no key, nothing to install.
          </p>
        </header>

        <ReachabilityChecker />

        {/* Section h2: 24px at 300 with the title tracking, the same heading
            every /vs section carries. It was 18px at 500. */}
        <section className="flex flex-col gap-3 border-t border-border pt-8">
          <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
            Which wallets link to this handle?
          </h2>
          <p className="text-sm text-muted-foreground">
            One X handle can appear on several wallets. Use{' '}
            <Button asChild variant="link" size="inline">
              <Link href="/#reverse-lookup" prefetch={false}>
                reverse lookup
              </Link>
            </Button>{' '}
            to count the wallets linked to an X handle or Farcaster username for
            free. Seeing the wallet addresses requires credits.
          </p>
          {/* The forward direction, named with the words it is searched by.
              The free tool page had no inbound link from anywhere; this is
              the page most like it. Held by scripts/check-invariants.ts. */}
          <p className="text-sm text-muted-foreground">
            If you have a wallet address, you can{' '}
            <Button asChild variant="link" size="inline">
              <Link href="/find-twitter-account-from-wallet-address">
                find the X (Twitter) account behind a wallet
              </Link>
            </Button>{' '}
            for free.
          </p>
          <p className="text-sm text-muted-foreground">
            A link can outlast the account. “Last checked” tells you when we
            last verified the handle’s status. Until then, its status is
            unknown.
          </p>
        </section>

        {/* A Card, the one top-level panel, with the card-title weight on its
            heading. It was a hand-rolled box on a `bg-muted/40` wash with an
            18px title at 500. */}
        <Card className="items-start gap-4 p-6">
          <h2 className="text-lg font-semibold">
            Checking one is a demonstration. Checking your list is the product.
          </h2>
          <p className="text-sm text-muted-foreground">
            Upload a holder list and every match comes back with the same answer
            attached, across {WALLETS_WITH_X} wallets carrying an X handle. The
            handle export leaves out the ones we checked and found dead, so a
            campaign is not sending into accounts that cannot receive it.
          </p>
          {/* "Run a lookup", the same label as every other CTA for "/". The
              product calls the object a lookup ("My lookups", "Save this
              lookup"), and this was the one button calling it a list. */}
          <Button asChild>
            <Link href="/">
              Run a lookup
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </Button>
        </Card>
      </div>
    </PageShell>
  );
}
