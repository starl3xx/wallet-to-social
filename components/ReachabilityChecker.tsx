'use client';

import { useCallback, useRef, useState } from 'react';
import type { HandleCheck } from '@/lib/handle-check';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { InlineError } from '@/components/ui/inline-error';
import { XMark } from '@/components/ui/brand-marks';
import {
  CircleNotch,
  MagnifyingGlass,
  SealCheck,
  Question,
  Warning,
} from '@phosphor-icons/react';

/**
 * Check one X handle against what we resolved, with no account and no key.
 *
 * ## Why the states are coloured the way they are
 *
 * `attested` green marks a **measured fact**, never an inference presented as
 * confirmation, which is the distinction the product is sold on. So green is
 * reserved for `live`: we asked X and it answered. `caution` carries suspended
 * and unclaimed, which are also measured but are the states that cost a
 * customer something. **Unchecked is deliberately neutral**: it is the one
 * answer where we know nothing, and colouring it either way would be the exact
 * error the page exists to disprove.
 */

/**
 * One row per state, so the treatment is a lookup rather than a chain of
 * ternaries that can disagree with itself as states are added.
 */
const TREATMENT: Record<
  HandleCheck['state'],
  { tone: string; tint: string; Icon: typeof SealCheck }
> = {
  live: { tone: 'text-attested', tint: 'bg-attested-tint', Icon: SealCheck },
  suspended: { tone: 'text-caution', tint: 'bg-caution-tint', Icon: Warning },
  unclaimed: { tone: 'text-caution', tint: 'bg-caution-tint', Icon: Warning },
  unchecked: {
    tone: 'text-muted-foreground',
    tint: 'bg-muted',
    Icon: Question,
  },
  unknown: { tone: 'text-muted-foreground', tint: 'bg-muted', Icon: Question },
};

export function ReachabilityChecker() {
  const [value, setValue] = useState('');
  const [answer, setAnswer] = useState<HandleCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** Guards against an earlier request resolving after a later one. */
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  /**
   * Whether the FIELD is at fault, rather than the request. Empty, or the
   * server answered 400: a 400 is "what you sent is wrong", anything else is
   * "the request failed" and the handle typed was fine. The earlier spelling
   * of this never marked a malformed handle, which is the case somebody most
   * needs pointing at.
   */
  const [fieldInvalid, setFieldInvalid] = useState(false);

  const check = useCallback(async () => {
    const handle = value.trim();
    if (loading) return;
    /**
     * The empty case answers instead of returning silently, because the
     * submit button no longer refuses to be pressed. `disabled` on an empty
     * field removes the control from the tab order, so the keyboard user never
     * reached a dimmed button to be puzzled by: the form's only action simply
     * was not there. Saying what is missing and putting the cursor back in the
     * field carries the same meaning to everybody.
     */
    if (!handle) {
      setError('Enter an X handle to check.');
      setAnswer(null);
      setFieldInvalid(true);
      inputRef.current?.focus();
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    setFieldInvalid(false);
    try {
      const res = await fetch(
        `/api/reachability?handle=${encodeURIComponent(handle)}`
      );
      const body = await res.json();
      if (mine !== seq.current) return;
      if (!res.ok) {
        setError(body.error ?? 'Check failed');
        setAnswer(null);
        if (res.status === 400) {
          setFieldInvalid(true);
          inputRef.current?.focus();
        }
      } else {
        setAnswer(body);
      }
    } catch {
      if (mine === seq.current) {
        setError('Check failed. Try again in a moment.');
        // Clear the previous answer too, as the non-OK branch does. Leaving it
        // put a red failure message beside a stale result card, which reads as
        // "this handle failed" rather than "the check did not complete".
        setAnswer(null);
      }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [value, loading]);

  const shown = answer ? (TREATMENT[answer.state] ?? TREATMENT.unknown) : null;

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          check();
        }}
        className="flex flex-col gap-3 sm:flex-row"
      >
        <div className="relative flex-1">
          {/* Beside bare text an icon identifies; inside the field it marks the
              field's job, which is what a search affordance is for. */}
          <XMark className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              // An outstanding response describes the previous input.
              seq.current++;
              setLoading(false);
              setAnswer(null);
              setError(null);
              setValue(e.target.value);
              if (fieldInvalid) setFieldInvalid(false);
            }}
            placeholder="jack"
            aria-label="X handle to check"
            aria-invalid={fieldInvalid}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            // Mono because a handle is machine data occupying its own element.
            className="pl-9 font-mono"
          />
        </div>
        <Button type="submit" disabled={loading} className="sm:w-auto">
          {loading ? (
            <CircleNotch className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <MagnifyingGlass className="h-4 w-4" aria-hidden />
          )}
          Check
        </Button>
      </form>

      {/* The house error line, which carries `role="alert"`. It was a bare
          `role="status"` paragraph: polite, so it queued behind whatever the
          reader was saying, and this message is now also the answer to a
          submit the person just pressed. */}
      {error && <InlineError>{error}</InlineError>}

      {answer && shown && (
        /* A Card at the card padding, with the card stack (16px) as its own
           gap. It was a hand-rolled `rounded-lg border p-5` box, and 20px is
           not a spacing step. */
        <Card role="status" className="gap-4 p-6">
          <div className="flex items-start gap-3">
            <span
              className={`flex h-9 w-9 flex-none items-center justify-center rounded-full ${shown.tint}`}
            >
              <shown.Icon
                className={`h-5 w-5 ${shown.tone}`}
                weight="fill"
                aria-hidden
              />
            </span>
            <div className="flex flex-col gap-1">
              <p className="font-mono text-sm text-muted-foreground">
                @{answer.handle}
              </p>
              <p className={`text-lg font-medium ${shown.tone}`}>
                {answer.label}
              </p>
            </div>
          </div>

          <p className="max-w-[68ch] text-sm text-muted-foreground">
            {answer.detail}
          </p>

          {/* The labels are the one label style, through `Eyebrow`. They
                were hand-typed at `tracking-wide` (0.025em), the only two
                capitalised labels in the product not at 0.14em. `Eyebrow`
                has no `dt` in its `as` union, so it renders as a span inside
                the term, which keeps the list a list. gap-x-12: 40px is not
                a spacing step. */}
          {answer.state !== 'unknown' && (
            <dl className="flex flex-wrap gap-x-12 gap-y-3 border-t border-border pt-4">
              <div className="flex flex-col gap-1">
                <dt>
                  <Eyebrow as="span">Linked wallets</Eyebrow>
                </dt>
                <dd className="text-sm tabular-nums">
                  {answer.wallets.toLocaleString()}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt>
                  <Eyebrow as="span">Last checked</Eyebrow>
                </dt>
                <dd className="text-sm tabular-nums">
                  {answer.checkedAt
                    ? new Date(answer.checkedAt).toISOString().slice(0, 10)
                    : 'No date available'}
                </dd>
              </div>
            </dl>
          )}
        </Card>
      )}
    </div>
  );
}
