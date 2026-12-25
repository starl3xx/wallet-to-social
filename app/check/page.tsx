import { shareImage } from '@/lib/share-cards';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/ui/page-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ReachabilityChecker } from '@/components/ReachabilityChecker';

const title = 'Free X (Twitter) handle status checker';
const description =
  'Check whether an X username was active, unavailable or missing at the last check. See the date and linked wallet count for free, without signing in.';
const images = [shareImage('check')];
const url = 'https://walletlink.social/check';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, images },
  twitter: { card: 'summary_large_image', title, description, images },
};

export default function CheckPage() {
  return (
    <PageShell>
      <div className="flex max-w-[68ch] flex-col gap-8">
        <header className="flex flex-col gap-4">
          <h1 className="text-balance text-4xl font-extralight leading-[1.02] tracking-[var(--tracking-display)] sm:text-5xl">
            Free X (Twitter){' '}
            <em className="font-semibold not-italic text-accent-brand">
              handle checker
            </em>
          </h1>
          <p className="max-w-[52ch] text-lg font-light tracking-[var(--tracking-lead)] text-muted-foreground">
            Enter a username to see its last recorded status, the date we
            checked it and how many wallets link to it. No sign-in required.
          </p>
        </header>

        <ReachabilityChecker />

        <section className="flex flex-col gap-3 border-t border-border pt-6">
          <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
            Is this Twitter account suspended?
          </h2>
          <p className="text-muted-foreground">
            “Unavailable” can mean a suspension. X can also withhold an account,
            so this status alone can’t confirm the reason. A missing username
            can mean someone renamed their account. If we have no record or
            haven’t checked yet, the status is unknown.
          </p>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
            Has this X username changed hands?
          </h2>
          <p className="text-muted-foreground">
            A handle alone can’t tell you. Someone can take an old username
            after a rename. If you have the original address,{' '}
            <Button asChild variant="link" size="inline">
              <Link href="/find-twitter-account-from-wallet-address">
                find a wallet’s Twitter profile
              </Link>
            </Button>{' '}
            for free. When the saved and last observed account IDs differ, the
            wallet lookup flags the handle as reassigned.
          </p>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
            Which wallets link to this handle?
          </h2>
          <p className="text-muted-foreground">
            Use{' '}
            <Button asChild variant="link" size="inline">
              <Link href="/#reverse-lookup" prefetch={false}>
                reverse lookup
              </Link>
            </Button>{' '}
            to count the wallets linked to an X handle or Farcaster username for
            free. Seeing the wallet addresses requires credits.
          </p>
        </section>
        <Card className="items-start gap-4 p-6">
          <h2 className="text-lg font-semibold">Checking a list of wallets?</h2>
          <p className="text-sm text-muted-foreground">
            Start with a CSV of wallet addresses. Review the linked profiles and
            check the status of each X handle before using it.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild>
              <Link href="/#bulk-lookup" prefetch={false}>
                Upload a CSV
              </Link>
            </Button>
            <Button asChild variant="link" size="inline">
              <Link href="/wallet-to-social-api#prepare" prefetch={false}>
                Prepare a CSV
              </Link>
            </Button>
          </div>
        </Card>
      </div>
    </PageShell>
  );
}
