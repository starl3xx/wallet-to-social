import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/ui/page-shell';
import {
  chainLabel,
  holderDisplayName,
  type ListedHolderCollection,
} from '@/lib/holder-pages';
import { holderPageListing } from '@/lib/holder-build';
import { INDEXED_WALLETS_PLUS } from '@/lib/public-figures';
import { breadcrumbJsonLd } from '@/lib/breadcrumbs';

/**
 * The hub over the per-collection reports: every collection above the
 * listing floor (lib/holder-pages.ts), grouped by chain. It exists for the
 * crawl path and the reader who arrived at one report and wants the rest;
 * the grouping is by chain because the chain decides the match rate more
 * than the collection does. Each entry leads with the reachable-people
 * count, the one number a campaign can act on, rather than the sample size.
 */
// Kept a week; `/api/cron/warm-holders` regenerates it every morning (STA-77).
export const revalidate = 604800;

export const metadata: Metadata = {
  title: 'Holder reachability reports',
  description:
    'Per-collection reports on the people behind the wallets: how many holders resolve to an X or Farcaster account, and how many are still reachable.',
  alternates: { canonical: 'https://walletlink.social/holders' },
  openGraph: {
    title: 'Holder reachability reports',
    description: `How many holders of each collection resolve to reachable people, measured against an identity index of ${INDEXED_WALLETS_PLUS} wallets.`,
    url: 'https://walletlink.social/holders',
    siteName: 'walletlink.social',
    // The root segment's opengraph-image file does not reach a page that
    // declares its own openGraph block, so the hub unfurled with no image.
    // Relative, resolved against the apex metadataBase, never a redirect.
    images: ['/opengraph-image'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Holder reachability reports',
    description:
      'How many holders of each collection resolve to reachable people.',
    images: ['/twitter-image'],
  },
};

/**
 * The hub is one step below the homepage, and the label is the one the footer
 * and every report's back link already carry. This page had no ld+json block
 * of any kind, so this is a new script tag rather than an addition to one.
 */
const breadcrumbJson = breadcrumbJsonLd([
  { name: 'Holder reports', path: '/holders' },
]);

export default async function HoldersHubPage() {
  const collections = await holderPageListing();

  const byChain = new Map<string, ListedHolderCollection[]>();
  for (const c of collections) {
    const list = byChain.get(c.chain) ?? [];
    list.push(c);
    byChain.set(c.chain, list);
  }

  return (
    <PageShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJson) }}
      />
      <div className="max-w-[68ch]">
        <h1 className="mb-4 max-w-[17ch] text-4xl font-extralight leading-[1.02] tracking-[var(--tracking-display)] sm:text-5xl">
          Who holds it, and who can you{' '}
          <em className="font-semibold not-italic text-accent-brand">reach</em>?
        </h1>
        <p className="mb-10 max-w-[52ch] text-lg font-light leading-snug tracking-[var(--tracking-lead)] text-muted-foreground">
          Per-collection reports on the people behind the wallets, measured
          against the walletlink.social identity index. Pick a collection, or{' '}
          <Link href="/" className="text-accent-brand">
            run your own list
          </Link>
          .
        </p>

        {[...byChain.entries()].map(([chain, list]) => (
          <section key={chain} className="mb-10">
            <h2 className="mb-3 text-2xl font-light tracking-[var(--tracking-title)]">
              {chainLabel(chain)}
            </h2>
            <ul className="space-y-2">
              {list.map((c) => (
                <li key={c.address} className="text-muted-foreground">
                  <Link
                    href={`/holders/${c.chain}/${c.address}`}
                    className="text-accent-brand"
                  >
                    {holderDisplayName(c)}
                  </Link>{' '}
                  <span className="tabular-nums">
                    ({c.reachableAny.toLocaleString()} reachable people)
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </PageShell>
  );
}
