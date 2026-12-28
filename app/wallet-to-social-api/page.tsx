import { shareImage } from '@/lib/share-cards';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowSquareOut, DownloadSimple } from '@phosphor-icons/react/dist/ssr';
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
  'Match Ethereum wallets to X handles and Farcaster profiles. Estimate a CSV before a batch lookup with Python, Postman, curl or TypeScript.';
const canonical = `${PRODUCTION_URL}/wallet-to-social-api`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical },
  openGraph: {
    title,
    description,
    url: canonical,
    images: [shareImage('api')],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: [shareImage('api')],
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
            <div className="flex flex-wrap items-center gap-4">
              <Button asChild variant="soft">
                <Link href="/#bulk-lookup" prefetch={false}>
                  Look up a list in the web app
                </Link>
              </Button>
              <Button asChild variant="link" size="inline">
                <a href="#starter-kit">Python and Postman starter kit</a>
              </Button>
            </div>
          </div>
          <BulkExample />
        </div>
        <BatchGuide />
        <section
          id="starter-kit"
          className="flex scroll-mt-6 flex-wrap items-center justify-between gap-4 border-t border-border pt-8"
        >
          <div className="min-w-0 max-w-[65ch] space-y-2">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              Python and Postman starter kit
            </h2>
            <p>
              Unzip the kit and run{' '}
              <code className="text-sm">python3 estimate.py sample.csv</code> in
              the wallet-list folder. You’ll see 12 rows and 10 distinct
              wallets. This check runs offline without a key.
            </p>
            <p className="text-sm text-muted-foreground">
              For Postman, import the collection and keep your key in a private
              environment. Send the estimate first. The batch requires separate
              confirmation and can spend matches.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="soft">
              <a href="/wallet-to-social-api/starter-kit.zip" download>
                <DownloadSimple aria-hidden /> Download starter kit (ZIP)
              </a>
            </Button>
            <Button asChild variant="soft">
              <a
                href="/wallet-to-social-api/walletlink.postman_collection.json"
                download
              >
                <DownloadSimple aria-hidden /> Postman collection (JSON)
              </a>
            </Button>
          </div>
        </section>
        <section className="grid min-w-0 gap-6 border-t border-border pt-8 lg:grid-cols-2 lg:gap-12">
          <div className="min-w-0 space-y-4">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              How much will my list cost?
            </h2>
            <p>{MATCH_SENTENCE}</p>
            <p>
              Sign in and choose a file to preview the first{' '}
              {DEFAULT_PLAN.maxBatchSize} distinct wallets here. You can also
              use the API with a key.{' '}
              <Link href="/research" className="underline">
                Compare coverage by chain
              </Link>
              .
            </p>
            <p>
              For {ESTIMATE_MIN_WALLETS} to {DEFAULT_PLAN.maxBatchSize} distinct
              addresses on the default plan, start with{' '}
              <code>/api/v1/estimate</code>. The{' '}
              <code className="break-all">data.would_bill_estimate.low</code>{' '}
              value counts matches in the index now. Compare it with your
              remaining balance before running a batch.
            </p>
            <p>
              For example, suppose 10 wallets return 4 identities, 3 checked
              misses and 3 never checked. If one identity is an ENS name alone
              and the other three have X handles, a batch would use 3 matches. A
              job can find more by checking unknown wallets live.
            </p>
            <p>
              If several columns contain addresses, choose one. The reader
              removes duplicates and puts only those addresses in the JSON.
              Review it before sending. For larger lists or live checks on
              unknown wallets, use an async job.
            </p>
            <Link
              className="block text-accent-brand hover:underline"
              prefetch={false}
              href="/blog/dune-to-dms"
            >
              Try a Dune export with token and holder columns
            </Link>
            <Link
              className="block text-accent-brand hover:underline"
              prefetch={false}
              href="/blog/nft-collection-wallet-identity-guide"
            >
              Build an NFT holder snapshot at a fixed block
            </Link>
          </div>
          <div className="min-w-0 space-y-4">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              Read a batch response
            </h2>
            <p className="text-sm text-muted-foreground">
              <code>POST /api/v1/batch</code> returns one row per distinct
              address in input order. This simplified response uses the three
              fictional wallets above.
            </p>
            <pre
              tabIndex={0}
              className="overflow-auto rounded-lg bg-muted p-4 text-xs leading-relaxed"
            >
              <code>{`{
  "data": [
    {
      "twitter": { "handle": "example", "self_declared": true },
      "sources": ["onchain"]
    },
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
              Read <code>sources</code> for evidence. In this example the wallet
              owner supplied the handle. The X account never confirmed the link.
              Check <code>twitter.reachability</code> before contact. A handle
              can be inactive or reassigned. A missing status means it was not
              checked.
            </p>
          </div>
        </section>
        <section className="grid items-center gap-6 border-t border-border pt-8 lg:grid-cols-2 lg:gap-12">
          <div className="space-y-3">
            <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
              How much can one collection change the match rate?
            </h2>
            <p>
              We checked the same Base sample with and without its highest
              matching collection. The difference is a reason to estimate your
              own list before budgeting for a batch.
            </p>
            <div className="flex flex-wrap gap-4">
              <a
                className="text-accent-brand hover:underline"
                href={`${DOCS_URL}/concepts/coverage`}
              >
                Read the study
              </a>
              <a
                className="text-accent-brand hover:underline"
                href="/research/2026-12-21/holder-matches.csv"
                download
              >
                Download data (CSV)
              </a>
            </div>
          </div>
          <a href="/research/2026-12-21/holder-matches.svg">
            <img
              src="/research/2026-12-21/holder-matches.svg"
              loading="lazy"
              width="640"
              height="368"
              className="h-auto w-full"
              alt="Base holder records linked to X or Farcaster on December 21, 2026. All eight collections, 38.3%. Excluding the Farcaster collection, 26.0%."
            />
          </a>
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
