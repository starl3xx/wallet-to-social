'use client';

import { useRef, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { AuthModal } from '@/components/AuthModal';
import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/ui/inline-error';
import { PREVIEW_RETURN_PATHS, type PreviewSource } from '@/lib/lookup-view';

export function EstimatePreview({
  source,
  body,
  count,
}: {
  source: PreviewSource;
  body: string;
  count: number;
}) {
  const { user, isLoading } = useAuth();
  const [open, setOpen] = useState(false);
  if (isLoading) return null;
  if (!user)
    return (
      <div className="space-y-2">
        <Button type="button" variant="soft" onClick={() => setOpen(true)}>
          Sign in to preview matches
        </Button>
        <p className="text-xs text-muted-foreground">
          No key needed.{' '}
          {source === 'home'
            ? 'Add your list again after signing in.'
            : 'Choose your file again after signing in.'}
        </p>
        {open && (
          <AuthModal
            open
            onOpenChange={setOpen}
            next={PREVIEW_RETURN_PATHS[source]}
          />
        )}
      </div>
    );
  // A different account, file or column must never inherit a previous answer.
  return <Sample key={user.id + body} body={body} count={count} />;
}

function Sample({ body, count }: { body: string; count: number }) {
  const [result, setResult] = useState<{
    matches: number;
    unknown: number;
    available: number | null;
    remaining: number;
    measuredAt: number;
  }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  async function run() {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        mode: 'same-origin',
        redirect: 'error',
      });
      if (!response.ok) {
        const wait = Number(response.headers.get('Retry-After'));
        setError(
          response.status === 429
            ? wait > 0
              ? `Preview limit reached. Try again in ${Math.ceil(wait / 60)} min.`
              : 'Preview limit reached. Try again later.'
            : response.status === 401
              ? 'Sign in again to preview this sample.'
              : 'Preview unavailable. Try again later.'
        );
        return;
      }
      const { requested, matches, unknown, available, remaining, measuredAt } =
        await response.json();
      if (
        requested !== count ||
        !Number.isSafeInteger(measuredAt) ||
        !Number.isInteger(remaining) ||
        remaining < 0 ||
        (available !== null &&
          (!Number.isInteger(available) || available < 0)) ||
        !Number.isInteger(matches) ||
        !Number.isInteger(unknown) ||
        matches < 0 ||
        unknown < 0 ||
        matches + unknown > count
      )
        throw new Error();
      setResult({ matches, unknown, available, remaining, measuredAt });
    } catch {
      setError('Preview unavailable. Try again later.');
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }
  return (
    <div className="space-y-2 rounded-lg bg-muted p-4">
      {result ? (
        <div className="space-y-2" role="status">
          <p className="font-medium">
            {result.matches} of {count} wallets have X or Farcaster links.
          </p>
          <p>{result.unknown} unchecked. A live lookup may find more.</p>
          <p>
            {result.available === null ? (
              'This account has unmetered access.'
            ) : (
              <>
                At this snapshot a batch of this sample would use{' '}
                {result.matches} {result.matches === 1 ? 'match' : 'matches'}.
                You have {result.available.toLocaleString()} available.
                {result.matches > result.available &&
                  ' This sample exceeds your balance.'}
              </>
            )}{' '}
            This preview spent no match credits.
          </p>
          <p className="text-xs text-muted-foreground">
            Checked {new Date(result.measuredAt).toLocaleString()}. Results and
            balances can change. You can preview {result.remaining} more
            addresses in the rolling hour.
          </p>
        </div>
      ) : (
        <>
          <p>
            Send only these {count} addresses to Walletlink for counts. No key
            or match credits needed.
          </p>
          <Button type="button" disabled={loading} onClick={run}>
            {loading ? 'Checking…' : 'Preview matches'}
          </Button>
          {error && <InlineError>{error}</InlineError>}
        </>
      )}
    </div>
  );
}
