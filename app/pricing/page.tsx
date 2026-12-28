import { shareImage } from '@/lib/share-cards';
import Link from 'next/link';
import type { Metadata } from 'next';
import { PageShell } from '@/components/ui/page-shell';
import { PackPricing } from '@/components/PackPricing';
import { Button } from '@/components/ui/button';
import {
  PACKS,
  PACK_IDS,
  MATCH_SAMPLE,
  SAMPLE_RATE_LABEL,
  expectedMatches,
  FREE_MATCHES_PER_WINDOW,
  FREE_WINDOW_DAYS,
  CREDIT_LIFETIME_MONTHS,
} from '@/lib/packs';

/**
 * The pricing page. Until 2026-08-22 the packs rendered only inside the
 * buy-credits modal and on the six /vs pages, so a person searching
 * "walletlink pricing", or an AI agent shortlisting tools, found nothing at
 * a URL. This page is the linkable answer.
 *
 * Every number is a constant: packs and the free allowance from
 * `lib/packs.ts` through `PackPricing`, the worked example computed from
 * `MEASURED_MATCH_RATE` (a display estimate that never bills anyone). Typed
 * figures are how the /vs pages once drifted, and this page repeats none of
 * that.
 *
 * The FAQ here is visible prose for the reader on this page, and it stays
 * prose only: this page emits no FAQPage JSON-LD of its own. An answer
 * marked up for crawlers on a page that renders it differently is a
 * disagreement waiting to be found, and the pricing answer a search engine
 * wants is the pack table itself, rendered from PACKS a few lines below.
 *
 * The `<title>` names the product and the priced unit, because the title is
 * what an answer engine prints on a citation card and what a retrieval
 * pipeline prepends to every chunk of this page. "Pricing" identifies
 * nothing: it is the title of one page on every site there has ever been.
 * The fix is this one page, not a `title.template` in the root layout, which
 * would push "walletlink.social vs Addressable: Comparison (2026)" to 71
 * characters and turn the blog into "Blog - walletlink.social -
 * walletlink.social".
 */
const pricingSummary =
  'Pay per match with one-time credit packs. A wallet linked to both X and Farcaster counts once. Misses cost nothing.';

export const metadata: Metadata = {
  title: 'walletlink.social pricing: what a match costs',
  description: `Credit packs bought once, metered in matches: wallets resolved to an X or Farcaster account. Misses cost nothing. Free is ${FREE_MATCHES_PER_WINDOW} matches per rolling ${FREE_WINDOW_DAYS} days.`,
  alternates: { canonical: 'https://walletlink.social/pricing' },
  openGraph: {
    title: 'walletlink.social pricing',
    description: pricingSummary,
    url: 'https://walletlink.social/pricing',
    type: 'website',
    images: [shareImage('pricing')],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'walletlink.social pricing',
    description: pricingSummary,
    images: [shareImage('pricing')],
  },
};

/** The worked example, computed so a pack or rate change moves this page. */
const EXAMPLE_WALLETS = 10_000;
const EXAMPLE_MATCHES = expectedMatches(EXAMPLE_WALLETS);
const COVERING_PACK =
  PACK_IDS.map((id) => PACKS[id]).find((p) => p.matches >= EXAMPLE_MATCHES) ??
  PACKS.index;

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: 'What is a match?',
    a: 'A wallet we resolve to an X or Farcaster account. Matches are the only thing you are charged for, on the site and through the API alike.',
  },
  {
    q: 'What does a wallet you cannot resolve cost?',
    a: 'Nothing. A list that matches poorly spends almost none of a pack, so there is no penalty for finding out.',
  },
  {
    q: 'Is there a subscription?',
    a: `No. A pack is a one-time payment, and credits last ${CREDIT_LIFETIME_MONTHS} months. When they run out, buy another pack or run on the free allowance.`,
  },
  {
    q: 'Is there a refund?',
    a: 'No. You can estimate indexed matches before buying. The estimate uses rate capacity and spends no match credits.',
  },
  {
    q: 'What is free?',
    a: `${FREE_MATCHES_PER_WINDOW} matches in a rolling ${FREE_WINDOW_DAYS}-day window, on every account. Check your remaining balance before running a list.`,
  },
  {
    q: 'How do I buy?',
    a: 'The Buy credits button asks for the email your credits and receipt go to, then Stripe collects the card. No account is needed before you buy; the credits wait on the email you gave.',
  },
];

export default function PricingPage() {
  return (
    <PageShell>
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-4 max-w-[17ch] text-4xl font-extralight leading-[1.02] tracking-[var(--tracking-display)] sm:text-5xl">
          Pay per{' '}
          <em className="font-semibold not-italic text-accent-brand">match</em>.
          Misses cost nothing.
        </h1>
        <p className="mb-12 max-w-[52ch] text-lg font-light leading-snug tracking-[var(--tracking-lead)] text-muted-foreground">
          Credit packs, bought once. A match is a wallet we resolve to an X or
          Farcaster account, and each match carries its evidence. A wallet with
          both profiles counts once. An ENS name alone costs nothing.
        </p>

        <PackPricing />

        {/* The buy row moved into PackPricing, so the six comparison
            pages that render the same panel get it too. */}

        <section className="mt-16">
          <h2 className="mb-3 text-2xl font-light tracking-[var(--tracking-title)]">
            How many matches will my list cost?
          </h2>
          <div className="max-w-[65ch] space-y-4 text-muted-foreground">
            <p>
              If ten wallets return four identities and only three have X or
              Farcaster, the indexed batch costs three matches. Check your own
              sample before choosing a pack.
            </p>
            <Button asChild variant="soft">
              <Link href="/wallet-to-social-api#prepare" prefetch={false}>
                Prepare a CSV for a free estimate
              </Link>
            </Button>
            <p>
              In our{' '}
              <Link
                href="/blog/twenty-two-percent-match-rate"
                className="underline"
              >
                {MATCH_SAMPLE.date} sample of{' '}
                {MATCH_SAMPLE.wallets.toLocaleString('en-US')} wallets
              </Link>
              , {SAMPLE_RATE_LABEL} had X or Farcaster. At that rate, a{' '}
              {EXAMPLE_WALLETS.toLocaleString('en-US')}-wallet list would use
              about {EXAMPLE_MATCHES.toLocaleString('en-US')} matches, within
              the {COVERING_PACK.name} pack. Your results depend on the
              collection and chain. You pay for actual matches.{' '}
              <Link href="/research" className="underline">
                Compare coverage by chain
              </Link>
              .
            </p>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="mb-6 text-2xl font-light tracking-[var(--tracking-title)]">
            Questions people ask before buying
          </h2>
          <dl className="space-y-6">
            {FAQ.map(({ q, a }) => (
              <div key={q} className="border-b border-border pb-6">
                <dt className="mb-1 font-semibold">{q}</dt>
                <dd className="max-w-[65ch] text-muted-foreground">{a}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-sm text-muted-foreground">
            Something else?{' '}
            {/* The link variant at inline size: the one treatment for a text
                link inside a sentence, and it brings the underline affordance
                and the focus ring a bare anchor here lacked. */}
            <Button asChild variant="link" size="inline">
              <a href="mailto:help@walletlink.social">help@walletlink.social</a>
            </Button>{' '}
            reaches a person.
          </p>
        </section>
      </div>
    </PageShell>
  );
}
