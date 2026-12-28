import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/ui/page-shell';
import { Button } from '@/components/ui/button';
import { MATCH_SAMPLE, SAMPLE_RATE_LABEL } from '@/lib/packs';
import {
  CHAIN_MATCH_RATES,
  CHAIN_MATCH_RATES_MEASURED_ON,
  CHAIN_MATCH_SAMPLE_COLLECTIONS,
  CHAIN_MATCH_SAMPLE_HOLDERS,
} from '@/lib/public-figures';
import { DOCS_URL, PRODUCTION_URL } from '@/lib/site-url';

const title = 'How many wallets link to X or Farcaster? | walletlink.social';
const description =
  'Compare indexed NFT holder coverage by chain with a separate live wallet sample. Download the data and see how much Farcaster adds beyond X.';
const canonical = `${PRODUCTION_URL}/research`;
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical },
  openGraph: { title, description, url: canonical },
};
const names = {
  base: 'Base',
  ethereum: 'Ethereum',
  robinhood: 'Robinhood Chain',
} as const;
const data = `/research/${CHAIN_MATCH_RATES_MEASURED_ON}`;
export default function ResearchPage() {
  return (
    <PageShell>
      <article className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-4">
          <p className="text-sm font-medium text-accent-brand">
            Walletlink research ·{' '}
            <time dateTime={CHAIN_MATCH_RATES_MEASURED_ON}>
              {CHAIN_MATCH_RATES_MEASURED_ON}
            </time>
          </p>
          <h1 className="text-balance text-4xl font-extralight leading-tight tracking-[var(--tracking-display)] sm:text-5xl">
            How many wallets link to{' '}
            <em className="font-semibold not-italic text-accent-brand">
              X or Farcaster?
            </em>
          </h1>
          <p className="text-lg leading-relaxed">
            In {CHAIN_MATCH_SAMPLE_COLLECTIONS} selected NFT collections, the
            share of holder records with either profile ranged from{' '}
            {CHAIN_MATCH_RATES.ethereum.either_pct}% on Ethereum to{' '}
            {CHAIN_MATCH_RATES.base.either_pct}% on Base. The collections you
            choose can change the answer.
          </p>
        </header>
        <section className="space-y-4">
          <h2 className="text-2xl font-medium">
            How much does Farcaster add beyond X?
          </h2>
          <p>
            Subtract the X column from the share with either profile. This
            counts the extra links you would miss if you checked only X. A
            wallet with both profiles counts once.
          </p>
          <div className="divide-y divide-border rounded-lg border border-border">
            {(Object.keys(names) as (keyof typeof names)[]).map((key) => {
              const row = CHAIN_MATCH_RATES[key];
              return (
                <section
                  key={key}
                  className="grid items-center gap-3 p-4 sm:grid-cols-[2fr_3fr] sm:p-6"
                >
                  <div>
                    <h3 className="font-medium">{names[key]}</h3>
                    <p className="text-sm text-muted-foreground">
                      {row.holders.toLocaleString('en-US')} records ·{' '}
                      {row.collections} collections
                    </p>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-sm tabular-nums">
                    <div>
                      <dt className="text-muted-foreground">X</dt>
                      <dd>{row.x_pct.toFixed(1)}%</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Either</dt>
                      <dd>{row.either_pct.toFixed(1)}%</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Added</dt>
                      <dd className="font-medium text-accent-brand">
                        +{(row.either_pct - row.x_pct).toFixed(1)} pts
                      </dd>
                    </div>
                  </dl>
                </section>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            We checked {CHAIN_MATCH_SAMPLE_HOLDERS} holder records against the
            index. Each wallet counts once per collection, so the same wallet
            can appear more than once. Differences use percentages shown to one
            decimal place. Removing one Farcaster community drops Base coverage
            to 26.0%. A profile link does not establish message access or
            consent.
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm underline underline-offset-4">
            <a href={`${DOCS_URL}/concepts/coverage`}>Study methods</a>
            <a href={`${DOCS_URL}/mcp-server#research-without-an-account`}>
              Use with an AI assistant
            </a>
            <a href={`${data}/holder-matches.csv`}>Chain results (CSV)</a>
            <a href={`${data}/collections.csv`}>Collection sample (CSV)</a>
            <a href={`${data}/holder-matches.svg`}>Base chart (SVG)</a>
          </div>
        </section>
        <section className="space-y-4 border-t border-border pt-8">
          <h2 className="text-2xl font-medium">What counts as a match?</h2>
          <p>
            In a separate{' '}
            <Link
              className="underline"
              href="/blog/twenty-two-percent-match-rate"
            >
              live lookup study
            </Link>{' '}
            on {MATCH_SAMPLE.date}, {MATCH_SAMPLE.anyIdentityPct}% of{' '}
            {MATCH_SAMPLE.wallets.toLocaleString('en-US')} randomly sampled
            holders from 18 Ethereum and Robinhood Chain collections had some
            identity. Only {SAMPLE_RATE_LABEL} had an X handle or Farcaster
            account. An ENS name alone costs zero matches.
          </p>
          <p>
            The studies use different collections and methods. Neither predicts
            your own list. Check a sample of 10 to 50 distinct addresses first.
            The estimate returns counts and spends no match credits.
          </p>
          <div className="flex flex-wrap items-center gap-6">
            <Button asChild variant="soft">
              <Link href="/wallet-to-social-api#prepare" prefetch={false}>
                Estimate a CSV
              </Link>
            </Button>
            <Link
              className="text-sm underline"
              href="/find-twitter-account-from-wallet-address"
            >
              Check one wallet
            </Link>
          </div>
        </section>
      </article>
    </PageShell>
  );
}
