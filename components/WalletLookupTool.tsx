'use client';

import { useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { Button, FOCUS_RING } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Analytics } from '@/lib/client-analytics';

/**
 * The answer machine at the top of /find-twitter-account-from-wallet-address.
 *
 * Every free tool page that ranks does the same three things above the fold:
 * one input whose placeholder shows the SHAPE of the accepted value, one
 * button, and a clickable example beside them. The example is the part people
 * skip and it is the one that matters: most visitors arrive without an address
 * to hand, and a tool that cannot demonstrate itself to them is a landing page.
 *
 * The answer renders in place, under the input, on the same screen. It is never
 * a navigation.
 */

/** A well known address, so the example answers rather than misses. */
const EXAMPLE = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';

interface Answer {
  data: {
    wallet: string;
    attested?: boolean;
    ens_name?: string;
    lens?: string;
    github?: string;
    sources?: string[];
    twitter?: {
      handle: string;
      url?: string;
      verified?: boolean;
      self_declared?: boolean;
      reachability?: string;
    };
    farcaster?: {
      username: string;
      url?: string;
      fid?: number | null;
      verified?: boolean;
    };
  } | null;
  wallet: string;
  found: boolean;
  checked_at: string | null;
}

/**
 * All four states, named the way the product names them.
 *
 * `reassigned` is the one that gets left out of summaries, and it is the harm
 * case: the handle is live, somebody is behind it, and it is not the person who
 * attested it. A tool that showed three states would quietly present the
 * dangerous one as fine.
 */
const REACHABILITY: Record<string, { label: string; tone: string }> = {
  live: { label: 'live', tone: 'text-attested' },
  suspended: { label: 'suspended', tone: 'text-caution' },
  unclaimed: { label: 'nobody holds it', tone: 'text-caution' },
  reassigned: { label: 'held by someone else now', tone: 'text-caution' },
};

export function WalletLookupTool() {
  const [address, setAddress] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Whether the FIELD is at fault, rather than the request.
   *
   * The rule, and it is the same one in the other two public lookups: the box
   * is empty, or the server answered 400. A 400 means "what you sent is
   * wrong"; a 429 or a 503 means the request failed and the value was fine.
   * `aria-invalid` used to be `Boolean(error) && !address.trim()`, which got
   * half of it: it never marked a malformed address, so somebody who mistyped
   * a hex digit was told something went wrong and not where.
   */
  const [fieldInvalid, setFieldInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);

  const run = useCallback(async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError(null);
    setAnswer(null);
    setFieldInvalid(false);
    try {
      const response = await fetch('/api/wallet-socials', {
        method: 'POST',
        signal: request.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: trimmed }),
      });
      const json = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok) {
        setError(json.error ?? 'Something went wrong. Try again.');
        if (response.status === 400) {
          setFieldInvalid(true);
          inputRef.current?.focus();
        }
        return;
      }
      const result = json as Answer;
      setAnswer(result);
      Analytics.walletPreviewLookup(result.found);
    } catch {
      if (!request.signal.aborted) {
        setError(
          'Could not reach the lookup. Check your connection and retry.'
        );
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, []);

  const tryExample = useCallback(() => {
    setAddress(EXAMPLE);
    void run(EXAMPLE);
  }, [run]);

  return (
    <div className="mt-6">
      <form
        /**
         * Submit stays enabled on an empty field, and validates on submit.
         *
         * It used to carry `disabled={!address.trim()}`, which reads as a
         * courtesy and is not one. `disabled` takes a button out of the tab
         * order in every browser, so the keyboard user tabbing this page did
         * not find a dimmed button to wonder about: they found no button, and
         * the page's single action was invisible to them. A reader that did
         * reach it got "dimmed" with no reason attached, because a disabled
         * control cannot explain itself.
         *
         * Pressing it empty now says what is missing and puts the cursor in
         * the field to fix it, which is the same information the dimming was
         * gesturing at, in a form that can actually be heard.
         */
        onSubmit={(e) => {
          e.preventDefault();
          if (!address.trim()) {
            setError('Enter a wallet address to look up.');
            setAnswer(null);
            setFieldInvalid(true);
            inputRef.current?.focus();
            return;
          }
          void run(address);
        }}
        className="flex flex-col gap-3 sm:flex-row"
      >
        <Input
          ref={inputRef}
          value={address}
          onChange={(e) => {
            // A delayed answer must never appear under a different wallet.
            pending.current?.abort();
            pending.current = null;
            setBusy(false);
            setAnswer(null);
            setError(null);
            setAddress(e.target.value);
            if (fieldInvalid) setFieldInvalid(false);
          }}
          // The placeholder shows the shape of the value, not an instruction.
          placeholder="0x…"
          aria-label="Wallet address"
          aria-invalid={fieldInvalid}
          aria-describedby={error ? 'lookup-error' : undefined}
          spellCheck={false}
          autoComplete="off"
          className="font-mono sm:flex-1"
        />
        <Button type="submit" disabled={busy}>
          {busy ? 'Looking up…' : 'Look up'}
        </Button>
      </form>

      <p className="mt-2 text-sm text-muted-foreground">
        No address handy?{' '}
        <button
          type="button"
          onClick={tryExample}
          disabled={busy}
          className={`underline underline-offset-2 hover:text-foreground ${FOCUS_RING}`}
        >
          Try an example
        </button>
        .
      </p>

      {error && (
        // `alert`, not `status`: this is the answer to something the visitor
        // just pressed, and it has to arrive before they move on.
        <p
          id="lookup-error"
          role="alert"
          className="mt-4 rounded-lg border border-border bg-muted p-4 text-sm"
        >
          {error}
        </p>
      )}

      {answer && !answer.found && (
        <div className="mt-4 rounded-lg border border-border bg-muted p-4">
          <p className="font-semibold">No identity found in the index.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {answer.checked_at
              ? `We last checked this address on ${new Date(answer.checked_at).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })} UTC.`
              : 'There is no recorded check for this address. Its owner may still have a social profile.'}
          </p>
          <p className="mt-3 text-sm">
            <Link
              href="/check"
              className={`underline underline-offset-2 ${FOCUS_RING}`}
            >
              Check an X handle
            </Link>{' '}
            or{' '}
            <button
              type="button"
              onClick={tryExample}
              className={`underline underline-offset-2 ${FOCUS_RING}`}
            >
              try an example wallet
            </button>
            .
          </p>
        </div>
      )}

      {answer?.found && answer.data && (
        <div className="mt-4 rounded-lg border border-border bg-surface-raised p-4">
          <dl className="space-y-3 [overflow-wrap:anywhere]">
            {answer.data.twitter ? (
              <div>
                <dt className="text-sm text-muted-foreground">X handle</dt>
                <dd className="flex flex-wrap items-baseline gap-2">
                  <a
                    href={answer.data.twitter.url ?? '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`font-semibold underline underline-offset-2 ${FOCUS_RING}`}
                  >
                    @{answer.data.twitter.handle}
                  </a>
                  {answer.data.twitter.reachability && (
                    <span
                      className={`text-sm ${
                        REACHABILITY[answer.data.twitter.reachability]?.tone ??
                        'text-muted-foreground'
                      }`}
                    >
                      {REACHABILITY[answer.data.twitter.reachability]?.label ??
                        answer.data.twitter.reachability}
                    </span>
                  )}
                </dd>
                {answer.data.twitter.self_declared && (
                  <dd className="mt-1 text-sm text-muted-foreground">
                    The wallet owner listed this handle. We have no confirmation
                    from the X account.
                  </dd>
                )}
              </div>
            ) : (
              <div>
                <dt className="text-sm text-muted-foreground">X handle</dt>
                <dd className="font-semibold">
                  No X handle found in the index.
                </dd>
              </div>
            )}

            {answer.data.farcaster && (
              <div>
                <dt className="text-sm text-muted-foreground">Farcaster</dt>
                <dd className="flex flex-wrap items-baseline gap-2">
                  {answer.data.farcaster.url ? (
                    <a
                      href={answer.data.farcaster.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`font-semibold underline underline-offset-2 ${FOCUS_RING}`}
                    >
                      {answer.data.farcaster.username}
                    </a>
                  ) : (
                    <span className="font-semibold">
                      {answer.data.farcaster.username}
                    </span>
                  )}
                  {answer.data.farcaster.fid != null && (
                    <span className="text-sm tabular-nums text-muted-foreground">
                      FID {answer.data.farcaster.fid}
                    </span>
                  )}
                </dd>
              </div>
            )}

            {[
              ['ENS', answer.data.ens_name],
              ['Lens', answer.data.lens],
              ['GitHub', answer.data.github],
            ].map(([label, value]) =>
              value ? (
                <div key={label}>
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="font-semibold">{value}</dd>
                </div>
              ) : null
            )}

            {answer.data.sources && answer.data.sources.length > 0 && (
              <div>
                <dt className="text-sm text-muted-foreground">
                  Wallet evidence
                </dt>
                <dd className="text-sm">
                  <span className="inline-block rounded-sm bg-muted px-2 py-1 text-xs font-medium">
                    {answer.data.attested ? 'Attested' : 'Correlated'}
                  </span>{' '}
                  ({answer.data.sources.join(', ')})
                  <p className="mt-1 text-muted-foreground">
                    {answer.data.attested
                      ? 'The owner published at least one link for this wallet.'
                      : 'The index associated this wallet with a profile. We have no owner-published link to show.'}
                  </p>
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}
