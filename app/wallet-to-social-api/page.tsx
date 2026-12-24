import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowSquareOut } from '@phosphor-icons/react/dist/ssr';
import { PageShell } from '@/components/ui/page-shell';
import { Button } from '@/components/ui/button';
import { BatchGuide } from '@/components/BatchRequest';
import { BulkExample } from '@/components/BulkExample';
import { ESTIMATE_MIN_WALLETS } from '@/lib/api-plans';
import { DEFAULT_PLAN } from '@/lib/batch-example';
import { MATCH_SENTENCE } from '@/lib/canonical-sentences';
import { FREE_MATCHES_PER_WINDOW, FREE_WINDOW_DAYS } from '@/lib/packs';
import { DOCS_URL, PRODUCTION_URL } from '@/lib/site-url';

const title =
  'Bulk wallet to Twitter (X) and Farcaster API | walletlink.social';
const description =
  'Match a CSV of Ethereum wallets to X handles and Farcaster profiles. Estimate the cost before a batch lookup with Python, curl or TypeScript.';
const canonical = `${PRODUCTION_URL}/wallet-to-social-api`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical },
  openGraph: {
    title,
    description,
    url: canonical,
    images: ['/opengraph-image'],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: ['/opengraph-image'],
  },
};

export default function WalletToSocialApiPage() {
  return (
    <PageShell>
      <div className="space-y-8">
        <div className="grid items-center gap-6 lg:grid-cols-[1.4fr_1fr] lg:gap-12">
          <div className="space-y-4">
            <h1 className="text-balance text-4xl font-extralight leading-tight tracking-[var(--tracking-display)] sm:text-5xl">
              Wallet to Twitter (X) and Farcaster{' '}
              <em className="font-semibold not-italic text-accent-brand">
                API
              </em>
            </h1>
            <p className="max-w-[58ch] text-lg font-light tracking-[var(--tracking-lead)] text-muted-foreground">
              Send a list of EVM wallet addresses. Preview how many have an X
              handle or Farcaster profile, then fetch the profiles in a batch.
            </p>
            <p className="max-w-[60ch] text-sm">
              A free account includes {FREE_MATCHES_PER_WINDOW} matches in a
              rolling {FREE_WINDOW_DAYS}-day window across the API and app. No
              card required.
            </p>
            <Button asChild variant="soft">
              <Link href="/#bulk-lookup" prefetch={false}>
                Look up a list in the web app
              </Link>
            </Button>
          </div>
          <BulkExample />
        </div>
        <BatchGuide />
        <section className="grid min-w-0 gap-6 border-t border-border pt-8 lg:grid-cols-2 lg:gap-12">
          <div className="min-w-0 space-y-4">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              How much will my list cost?
            </h2>
            <p>{MATCH_SENTENCE}</p>
            <p>
              For {ESTIMATE_MIN_WALLETS} to {DEFAULT_PLAN.maxBatchSize} distinct
              addresses on the default plan, start with{' '}
              <code>/api/v1/estimate</code>. The{' '}
              <code className="break-all">data.would_bill_estimate.low</code>{' '}
              value counts matches in the index now. It can change before your
              next call.
            </p>
            <p>
              The file reader uses the column with the most valid wallet
              addresses and removes duplicates. Review the JSON before sending.
              For larger lists or live checks on unknown wallets, use an async
              job.
            </p>
          </div>
          <div className="min-w-0 space-y-4">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              Read a batch response
            </h2>
            <p className="text-sm text-muted-foreground">
              Simplified example using the three fictional results above.
            </p>
            <pre
              tabIndex={0}
              className="overflow-auto rounded-lg bg-muted p-4 text-xs leading-relaxed"
            >
              <code>{`{
  "data": [
    { "twitter": { "handle": "example" } },
    { "ens_name": "example.eth" },
    null
  ],
  "meta": { "requested": 3, "found": 2, "matched": 1, "not_found": 1 }
}`}</code>
            </pre>
            <p>
              <code>found</code> includes the ENS name. Only the X handle counts
              toward <code>matched</code>. A <code>null</code> row means the
              index returned no identity. Check{' '}
              <code className="break-all">meta.previously_checked</code> to see
              whether that address had already been checked.
            </p>
            <p>
              Look at <code>twitter.verified</code> for evidence of the link and{' '}
              <code>twitter.reachability</code> for the last known status of the
              handle. A missing status means it was not checked.
            </p>
          </div>
        </section>
        <nav
          aria-label="API reference"
          className="flex flex-wrap gap-4 border-t border-border pt-6"
        >
          {['estimate', 'batch', 'jobs'].map((name) => (
            <Button key={name} asChild variant="link" size="inline">
              <a href={`${DOCS_URL}/api-reference/${name}`}>
                {name === 'estimate'
                  ? 'Estimate reference'
                  : name === 'batch'
                    ? 'Batch reference'
                    : 'Async jobs'}
                <ArrowSquareOut className="size-3" aria-hidden />
              </a>
            </Button>
          ))}
        </nav>
      </div>
    </PageShell>
  );
}
