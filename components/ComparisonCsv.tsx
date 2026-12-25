import type { ReactNode } from 'react';
import Link from 'next/link';
import { DownloadSimple } from '@phosphor-icons/react/dist/ssr';
import { Button } from '@/components/ui/button';

// Each example refers to the same synthetic export used by the Dune walkthrough.
// Keep file handling in the preparer. No upload or account needed on this page.
export function ComparisonCsv({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-12 flex flex-col gap-4">
      <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
        {title}
      </h2>
      {children}
      <p className="text-sm text-muted-foreground">
        Try the synthetic CSV. Pick <code>holder_address</code> to get 10
        distinct wallets from 12 rows. Preparation runs in your browser for
        free. No lookup runs until you send a request.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="soft">
          <a href="/examples/dune-holders.csv" download>
            <DownloadSimple aria-hidden />
            Get sample CSV
          </a>
        </Button>
        <Button asChild variant="link" size="inline">
          <Link href="/wallet-to-social-api#prepare" prefetch={false}>
            Prepare my CSV
          </Link>
        </Button>
      </div>
    </section>
  );
}

// Packs add capacity. They are not a prerequisite for issuing a key.
export function ComparisonApiNote() {
  return (
    <p className="text-sm">
      API keys are free. You can{' '}
      <Button asChild variant="link" size="inline">
        <Link href="/wallet-to-social-api#prepare" prefetch={false}>
          prepare a CSV
        </Link>
      </Button>{' '}
      before running a lookup. The app and API share a match balance. A one-time
      pack adds more matches.
    </p>
  );
}
