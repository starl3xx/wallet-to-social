/**
 * What an X handle currently resolves to.
 *
 * Every X handle in the graph is a string somebody chose, and they can change it
 * whenever they like without telling anyone. Measured across the whole index:
 * of 494,537 handles resolved, X_UNREACHABLE_PCT reach nobody (see
 * lib/public-figures.ts; the share is derived from suspended + unclaimed).
 *
 * ## Why this is a table about handles, not a column on wallets
 *
 * 1,210,671 rows carry a handle, but there are only 490,700 distinct handles we
 * hold: 2.47 rows per handle. Resolving per row would pay 2.47 times over for
 * the same answer. More importantly, "does this string reach anyone" is a fact about the
 * string, and storing a fact about a string on a row about a wallet is how a
 * column comes to mean two things.
 *
 * ## What this does NOT do, and it matters
 *
 * It records **who currently holds a handle**. That is not **who owns the
 * wallet**, and treating them as the same would be the most expensive mistake
 * available here. If somebody renamed and a stranger took their old handle, this
 * resolver returns the stranger: a real, live account. Writing that id onto the
 * wallet would turn a stale string into a confident wrong answer.
 *
 * So `social_graph.twitter_user_id` is left alone. That column means "an account
 * id a source attested *alongside this wallet*", which is a stronger claim, and
 * only sources that link the two may write it. The value here is the
 * comparison: where we hold an attested id AND this table resolves the handle to
 * a different id, the handle has moved and the row now points at the wrong
 * person. Nothing else can see that, and it works today on the 81,412 rows that
 * carry an attested id.
 *
 * ## Why a paid API and not the public web
 *
 * x.com's robots.txt refuses automated clients outright, so scraping it is not
 * available to us on any terms we would accept: a pass over this index is
 * hundreds of thousands of requests, and no volume of them becomes acceptable
 * because the refusal is explicit rather than rate-shaped.
 *
 * A paid API is the permitted route, and it is also the better one. It returns
 * the numeric account id alongside the handle, which the public HTML never
 * would, and that id is the only thing that can tell a renamed handle from a
 * handle that a stranger now holds.
 */
import { getDb } from '@/db';
import { isConfigured, resolverHeaders, resolverUrl } from './x-resolver';
import { sql } from 'drizzle-orm';

/**
 * The provider's own rule for a handle: 1 to 15 of `[A-Za-z0-9_]`.
 *
 * Here rather than in `lib/clanker.ts`, where it was, because the batched
 * resolve moved here and validating what came back is part of the resolve. One
 * definition, imported by the caller, so the two cannot disagree about what a
 * handle is.
 */
export const isHandle = (s: string) => /^[A-Za-z0-9_]{1,15}$/.test(s);

// Endpoint and key both come from the environment. See lib/x-resolver.ts.

/**
 * The provider documents 200 QPS per client. Measured throughput here is about
 * 1.4 requests per second per worker, so 50 workers is roughly 70 QPS: fast
 * enough for a full pass inside two hours, and comfortably below a ceiling that
 * we have no reason to sit against.
 */
/**
 * Per-request ceiling. Deliberately far below the route's 300s: a resolver that
 * has stopped answering should cost one handle's worth of time, not a run's.
 */
const REQUEST_TIMEOUT_MS = 15_000;

const CONCURRENCY = 50;

/**
 * Credits per lookup, from the published prices.
 *
 * Single lookups by handle cost 18. Batched lookups by id cost 10 once a
 * request carries 100 or more, which is why `resolveByIds` chunks at exactly
 * that size.
 *
 * What this comment used to say, and what was not true: that "the second pass
 * and every pass after it goes by id". No pass did. `CREDITS_PER_BATCHED_LOOKUP`
 * was exported and referenced by nothing, and `last_live_user_id` was written,
 * indexed and read by nothing, for as long as both existed. The sweep in this
 * file still resolves by handle, because the rows it checks are the ones with
 * no stored id to use. The batched price is real and is now actually charged
 * against, by `resolveByIds`, which is the only caller that has an id to spend
 * it on.
 */
export const CREDITS_PER_LOOKUP = 18;
export const CREDITS_PER_BATCHED_LOOKUP = 10;

/**
 * Ids per batched request.
 *
 * Exactly the threshold the batched price applies at. A smaller chunk is not
 * a smaller bill in any way this repo has measured, and what a short chunk
 * actually bills is undocumented, so the size is pinned to the one number the
 * price is quoted against rather than tuned.
 */
const BATCH_BY_ID_CHUNK = 100;

/**
 * A known-live and a known-dead handle, re-checked during the run.
 *
 * This is the difference between a result and a disaster. If the API starts
 * answering "user not found" to everything, every remaining handle is recorded
 * as gone and the sweep confidently destroys the column it exists to fill. The
 * controls are checked every CONTROL_EVERY lookups and the run stops if either
 * flips, because a partial sweep is recoverable and a wrong one is not.
 */
const LIVE_CONTROL = 'jack';
const DEAD_CONTROL = 'zzzznotarealhandle99123';
const CONTROL_EVERY = 2000;

/** `resolve` retries at most this many times, so a handle costs at most this. */
const MAX_ATTEMPTS_PER_HANDLE = 3;

/**
 * What happened when we asked.
 *
 * `not_found` and `unavailable` are kept apart deliberately. A handle nobody
 * holds is a name that has been freed and may already belong to somebody else. A
 * suspended or withheld account still belongs to the same person, and may come
 * back. Both are unreachable today; only one means the record might now point at
 * a stranger, and collapsing them would hide exactly the case worth acting on.
 */
export type XAccountStatus = 'live' | 'not_found' | 'unavailable';

export interface XAccount {
  handle: string;
  userId: string | null;
  displayName: string | null;
  followers: number | null;
  status: XAccountStatus;
  unavailableReason: string | null;
}

export interface SweepProgress {
  checked: number;
  live: number;
  notFound: number;
  unavailable: number;
  failed: number;
  creditsSpent: number;
  /**
   * HTTP requests actually issued, retries included. `creditsSpent` is derived
   * from this rather than from the handle count, because billing is per
   * request and `resolve` makes up to three.
   */
  requestsIssued: number;
}

interface ApiUser {
  id?: string;
  userName?: string;
  name?: string;
  followers?: number;
  unavailable?: boolean;
  unavailableReason?: string;
  message?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Resolve one handle.
 *
 * Returns null on a transport failure, which is deliberately different from a
 * `not_found` result. Null means "ask again later" and is never written; a
 * status means the API answered. Collapsing the two would let a bad afternoon on
 * the network look exactly like 8% of X disappearing.
 *
 * The not-found shape (`status: "error"`, `msg: "user not found"`) is OBSERVED,
 * not documented. If the provider changes it, this falls through to the final
 * `return null`, so the handle is retried rather than recorded as gone. That is
 * the right way round for a shape we do not control.
 */
async function resolve(
  handle: string,
  key: string,
  /**
   * Called once per HTTP request actually issued, including retries.
   *
   * Billing is per request and this function makes up to three, but the caller
   * used to charge itself exactly one per handle. During the provider outage
   * that triggers the retries, real spend ran up to three times the number the
   * credit cap was checking, which is precisely when the cap needs to hold.
   */
  onRequest?: () => void
): Promise<XAccount | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      onRequest?.();
      const res = await fetch(
        resolverUrl(
          `/twitter/user/info?userName=${encodeURIComponent(handle)}`
        ),
        {
          headers: { 'x-api-key': key },
          redirect: 'error',
          /**
           * Without this the request inherits undici's default header timeout
           * of 300s, which equals the cron route's entire maxDuration. One
           * provider socket that accepts and never answers would consume the
           * whole run and every row already paid for in the buffer.
           */
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }
      );

      if (res.status === 429 || res.status >= 500) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      if (!res.ok) return null;

      const body = (await res.json()) as {
        status?: string;
        msg?: string;
        data?: ApiUser | null;
      };

      if (body.status === 'error' && /not found/i.test(body.msg ?? '')) {
        return {
          handle,
          userId: null,
          displayName: null,
          followers: null,
          status: 'not_found',
          unavailableReason: null,
        };
      }
      if (body.status !== 'success' || !body.data) return null;
      const u = body.data;

      /**
       * A suspended account answers `success` with `unavailable: true`, a
       * `message` of "User is suspended", and **no id at all**. Requiring an id
       * here counted every one of them as a transport failure: 482 of the first
       * 2,000 handles, 24%, silently reclassified as "ask again later" and left
       * out of the numbers. The absence of an id is the tell, so it cannot also
       * be the error condition.
       */
      if (u.unavailable) {
        return {
          handle,
          userId: u.id ?? null,
          displayName: u.name ?? null,
          followers: null,
          status: 'unavailable',
          unavailableReason: u.unavailableReason ?? u.message ?? 'unavailable',
        };
      }
      if (!u.id) return null;
      return {
        handle,
        userId: u.id!,
        displayName: u.name ?? null,
        followers: typeof u.followers === 'number' ? u.followers : null,
        status: 'live',
        unavailableReason: null,
      };
    } catch {
      await sleep(1000 * (attempt + 1));
    }
  }
  return null;
}

/**
 * What one batched-by-id response is worth as evidence.
 *
 * Pure and exported so the refusal can be tested by feeding it a body rather
 * than by mocking a socket. That matters more here than anywhere else in this
 * file, because the trap is not an HTTP status.
 *
 * `res.ok` is not the test. This resolver reports its own failures as HTTP 200
 * with `status: "error"` and a message: out of credits, rate limited, upstream
 * trouble. `resolve()` above already knows this. Reading those bodies as
 * answers is the bug the caller must be immune to, because an id absent from
 * `users` in a body we wrongly called successful is an id we then treat as
 * denied, and five of those in a row retire an account that was fine. An
 * outage must not be able to manufacture evidence.
 *
 * A missing `users` array is an unrecognised shape rather than an empty
 * result, and the shape is not ours to rely on, so it is not an answer either.
 * Both fall through, which is the safe direction.
 */
export function parseBatchByIds(body: unknown): {
  /** Account id to current handle, for the ids the resolver knew. */
  resolved: Map<string, string>;
  /** Whether this body is evidence about the ids that were asked for. */
  answered: boolean;
} {
  const resolved = new Map<string, string>();
  const b = body as {
    status?: string;
    users?: Array<{ id?: string; userName?: string }>;
  } | null;
  if (!b || b.status !== 'success' || !Array.isArray(b.users)) {
    return { resolved, answered: false };
  }
  for (const u of b.users) {
    if (u.id && u.userName && isHandle(u.userName)) {
      resolved.set(u.id, u.userName);
    }
  }
  return { resolved, answered: true };
}

/**
 * Resolve numeric account ids to their current handles, batched.
 *
 * The id is the durable half of an X account: a rename changes the handle and
 * leaves the id alone, so this is the only question whose answer survives one.
 *
 * Lifted here from `lib/clanker.ts`, which had the only implementation, for
 * two reasons. The provider's HTTP-200-with-status-error habit is understood
 * in this file and nowhere else, so the parse belongs beside `resolve()` that
 * already guards it. And the original call passed only headers, so it
 * inherited undici's default 300s header timeout, which equals the cron
 * route's entire maxDuration: one provider socket that accepts and never
 * answers would consume a whole run.
 */
export interface ResolveByIdsResult {
  resolved: Map<string, string>;
  /**
   * The ids the resolver actually answered about, whether or not it knew them.
   *
   * The load-bearing half. "The resolver told us it has no such user" and "we
   * could not reach the resolver" both leave an id unresolved, and only the
   * first is evidence about the id.
   */
  answered: Set<string>;
  /** At the published batched price, for the caller's budget accounting. */
  creditsSpent: number;
}

export async function resolveByIds(ids: string[]): Promise<ResolveByIdsResult> {
  const resolved = new Map<string, string>();
  const answered = new Set<string>();
  let creditsSpent = 0;
  if (!isConfigured() || ids.length === 0) {
    return { resolved, answered, creditsSpent };
  }

  for (let i = 0; i < ids.length; i += BATCH_BY_ID_CHUNK) {
    const chunk = ids.slice(i, i + BATCH_BY_ID_CHUNK);
    try {
      const res = await fetch(
        resolverUrl(
          `/twitter/user/batch_info_by_ids?userIds=${chunk.join(',')}`
        ),
        {
          headers: resolverHeaders(),
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }
      );
      if (res.status === 410 || res.status === 401 || res.status === 403) break;
      if (!res.ok) continue;
      const { resolved: got, answered: isEvidence } = parseBatchByIds(
        await res.json()
      );
      if (!isEvidence) continue;

      // Only now is the chunk evidence. An id absent from `users` in a
      // successful response is one the resolver denies knowing.
      creditsSpent += chunk.length * CREDITS_PER_BATCHED_LOOKUP;
      for (const id of chunk) answered.add(id);
      for (const [id, handle] of got) resolved.set(id, handle);
    } catch {
      // Leave them unresolved and unanswered; the next run tries again.
    }
    await sleep(200);
  }
  return { resolved, answered, creditsSpent };
}

/** One reading of the controls. */
async function controlsPass(key: string): Promise<boolean> {
  const [live, dead] = await Promise.all([
    resolve(LIVE_CONTROL, key),
    resolve(DEAD_CONTROL, key),
  ]);
  return (
    live?.status === 'live' && !!live.userId && dead?.status === 'not_found'
  );
}

/**
 * Confirmed twice before it is believed, because a single reading is not enough
 * to stop a three-hour run.
 *
 * The first version aborted on one failed check and did exactly that: a run
 * stopped at 48,237 of 440,700 lookups, and both controls answered correctly
 * again the moment it was checked by hand. Under 50 concurrent requests a
 * momentary blip is ordinary, and treating it as evidence of systematic failure
 * throws away hours of legitimate work.
 *
 * The safety property is unchanged. What this guards against is the resolver
 * quietly answering "not found" to everything, and that condition does not
 * repair itself in two seconds. Requiring two consecutive failures separated by
 * a pause distinguishes a flake from a fault, which is the distinction the guard
 * was always meant to be making.
 */
async function controlsHold(key: string): Promise<boolean> {
  if (await controlsPass(key)) return true;
  await sleep(2000);
  return controlsPass(key);
}

type BalanceReading =
  | { balance: number; failure: null; status: number }
  | {
      balance: null;
      failure: 'gone' | 'http' | 'invalid' | 'timeout' | 'network';
      status: number | null;
    };

function creditAmount(value: unknown): number {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))
    value = Number(value);
  return typeof value === 'number' && value >= 0 && Number.isFinite(value)
    ? value
    : NaN;
}

/** Safe to record. Never propagate response bodies, headers, URLs or exceptions. */
export async function readResolverBalance(
  key: string
): Promise<BalanceReading> {
  let status: number | null = null;
  try {
    const res = await fetch(resolverUrl('/oapi/my/info'), {
      headers: { 'x-api-key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    status = res.status;
    if (!res.ok)
      return {
        balance: null,
        failure: status === 410 ? 'gone' : 'http',
        status,
      };
    const b = await res.json();
    const balance =
      creditAmount(b?.recharge_credits) +
      creditAmount(
        b?.total_bonus_credits === undefined ? 0 : b.total_bonus_credits
      );
    if (
      (b?.status !== undefined && b.status !== 'success') ||
      !Number.isFinite(balance) ||
      balance > Number.MAX_SAFE_INTEGER
    )
      return { balance: null, failure: 'invalid', status };
    return { balance: Math.floor(balance), failure: null, status };
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      ['TimeoutError', 'AbortError'].includes(error.name);
    return {
      balance: null,
      failure: timedOut ? 'timeout' : status === null ? 'network' : 'invalid',
      status,
    };
  }
}

export async function remainingCredits(key: string): Promise<number | null> {
  return (await readResolverBalance(key)).balance;
}

/**
 * Note that these handles were tried and produced nothing.
 *
 * Deliberately does NOT touch `x_accounts`. A failed attempt is not a
 * resolution, and every published reachability figure counts rows in that
 * table, so recording failures there would change what those numbers mean.
 */
async function recordAttempts(handles: string[]): Promise<void> {
  const db = getDb();
  if (!db || handles.length === 0) return;
  try {
    await db.execute(sql`
      INSERT INTO x_handle_attempts (handle, attempts, last_attempt_at, last_reason)
      SELECT h, 1, now(), 'no result'
      FROM unnest(${sql.param(handles.map((h) => h.toLowerCase()))}::text[]) AS h
      ON CONFLICT (handle) DO UPDATE SET
        attempts        = x_handle_attempts.attempts + 1,
        last_attempt_at = now(),
        last_reason     = EXCLUDED.last_reason
    `);
  } catch (error) {
    // Accounting must never break the work it measures.
    console.error('recordAttempts failed:', error);
  }
}

/** A handle that resolved has nothing outstanding. */
async function clearAttempts(handles: string[]): Promise<void> {
  const db = getDb();
  if (!db || handles.length === 0) return;
  try {
    await db.execute(sql`
      DELETE FROM x_handle_attempts
      WHERE handle = ANY(${sql.param(handles.map((h) => h.toLowerCase()))}::text[])
    `);
  } catch (error) {
    console.error('clearAttempts failed:', error);
  }
}

/** Persist a batch. Handles are stored lowercased, which is how they are read. */
async function persist(accounts: XAccount[]): Promise<void> {
  const db = getDb();
  if (!db || accounts.length === 0) return;

  await db.execute(sql`
    INSERT INTO x_accounts
      (handle, user_id, last_live_user_id, display_name, followers, status,
       unavailable_reason, checked_at)
    SELECT lower(t.handle), nullif(t.user_id, ''), nullif(t.user_id, ''),
           nullif(t.display_name, ''),
           nullif(t.followers, '')::int, t.status, nullif(t.reason, ''), now()
    FROM unnest(
      ${sql.param(accounts.map((a) => a.handle.toLowerCase()))}::text[],
      ${sql.param(accounts.map((a) => a.userId ?? ''))}::text[],
      ${sql.param(accounts.map((a) => a.displayName ?? ''))}::text[],
      ${sql.param(accounts.map((a) => (a.followers === null ? '' : String(a.followers))))}::text[],
      ${sql.param(accounts.map((a) => a.status))}::text[],
      ${sql.param(accounts.map((a) => a.unavailableReason ?? ''))}::text[]
    ) AS t(handle, user_id, display_name, followers, status, reason)
    ON CONFLICT (handle) DO UPDATE SET
      -- "the id this handle resolves to NOW". Cleared on purpose when a handle
      -- stops resolving, because that is the true answer and the rename
      -- detection depends on it meaning exactly this.
      user_id            = EXCLUDED.user_id,
      -- "the id this handle pointed at the last time it pointed anywhere".
      -- Never cleared. A suspended or vacated handle resolves with no id, so
      -- the old assignment above used to destroy the only durable identifier
      -- the row had, permanently, the first time a live handle went away. It
      -- has cost nothing yet only because there has been one pass; rechecks
      -- begin 2026-10-01. This is also what a batched-by-id lookup needs, which
      -- is 10 credits against 18.
      last_live_user_id  = coalesce(EXCLUDED.user_id, x_accounts.last_live_user_id),
      display_name       = EXCLUDED.display_name,
      followers          = EXCLUDED.followers,
      -- What it moved FROM, and WHEN it moved. Both advance only on a real
      -- transition, and both read the pre-UPDATE row: every SET expression in
      -- an ON CONFLICT sees the old tuple, so the x_accounts.status read below
      -- is the status being replaced, not the one assigned further down.
      -- Verified against Postgres on a throwaway table rather than assumed,
      -- because if it were false these would record the new status and never
      -- advance, silently.
      --
      -- IS DISTINCT FROM, never the inequality operator. They agree only while
      -- status is NOT NULL: against a NULL side inequality yields NULL, the
      -- CASE falls to its ELSE, and the transition is dropped without a trace.
      -- A nullable state added later would reintroduce the exact bug these
      -- columns exist to prevent, through the comparison rather than the
      -- schema.
      previous_status    = CASE
                             WHEN EXCLUDED.status IS DISTINCT FROM x_accounts.status
                             THEN x_accounts.status
                             ELSE x_accounts.previous_status
                           END,
      status_changed_at  = CASE
                             WHEN EXCLUDED.status IS DISTINCT FROM x_accounts.status
                             THEN now()
                             ELSE x_accounts.status_changed_at
                           END,
      status             = EXCLUDED.status,
      unavailable_reason = EXCLUDED.unavailable_reason,
      -- Unconditional, and deliberately different from the two above.
      -- checked_at answers "when did we last look", which is true on every
      -- pass; the recheck scheduler reads it to decide what is stale. Making it
      -- conditional would freeze a handle that never changes into permanent
      -- staleness and it would be rechecked forever.
      checked_at         = now()
  `);
}

/**
 * Handles still needing a look: never checked, or checked longer ago than their
 * own threshold. Oldest first, so an interrupted pass resumes where it stopped
 * rather than starting over.
 *
 * ## Why the threshold is per handle and not a constant
 *
 * A fixed threshold turns any bulk pass into a time bomb. The first full sweep
 * resolved 417,998 handles inside a four-hour window on 2026-08-17, so at a
 * flat 90 days every one of them would have become stale within hours of the
 * others in mid-November: a backlog appearing overnight that the daily job
 * needs about three months to clear, while the published figures blend fresh
 * checks with three-month-old ones.
 *
 * Clearing the current 28,172 backlog would have built a second cohort with the
 * same fault, and every bulk ingest after that another. The cliff is the
 * default behaviour, not a one-off.
 *
 * So each handle gets its own threshold: `STALE_BASE_DAYS` plus a deterministic
 * offset derived from the handle itself, spread across `STALE_SPREAD_DAYS`.
 * Deterministic matters. A random offset would move every time the query ran,
 * so a handle could be eligible on one run and not the next, and nothing would
 * ever converge.
 *
 * Measured over all 417,998 rows: the offset is 0 to 89 across 90 even buckets,
 * mean 44.48 against an expected 44.5, and never negative. The busiest single
 * day expires 4,802 handles against a daily capacity of about 5,112, so the
 * wave never exceeds what one run can absorb.
 *
 * Base 45 rather than 90 on purpose. Re-checks then begin around 2026-10-01
 * instead of mid-November, which uses capacity that would otherwise sit idle
 * once the backlog clears, and finishes dispersing the cohort before it can
 * pile up. The mean threshold still lands at 89.5 days, so the intended cycle
 * is unchanged; only its synchronisation is broken.
 *
 * **Nothing rewrites `checked_at`.** Spreading the expiry is a policy about when
 * we choose to look again. Editing the timestamps would be a claim about when we
 * looked, which is a measurement, and this product does not adjust those.
 */
export const STALE_BASE_DAYS = Number(process.env.X_STALE_BASE_DAYS ?? 45);
export const STALE_SPREAD_DAYS = Number(process.env.X_STALE_SPREAD_DAYS ?? 90);

export async function pendingHandles(
  limit: number,
  staleDays = STALE_BASE_DAYS,
  spreadDays = STALE_SPREAD_DAYS
): Promise<string[]> {
  const db = getDb();
  if (!db) return [];
  const result = (await db.execute(sql`
    SELECT lower(g.twitter_handle) AS handle, min(x.checked_at) AS checked_at
    FROM social_graph g
    LEFT JOIN x_accounts x ON x.handle = lower(g.twitter_handle)
    LEFT JOIN x_handle_attempts a ON a.handle = lower(g.twitter_handle)
    WHERE g.twitter_handle IS NOT NULL
      AND (
        x.handle IS NULL
        OR x.checked_at < now() - make_interval(
             days => ${staleDays}
                   + (('x' || left(md5(x.handle), 8))::bit(32)::bigint % ${spreadDays})::int)
      )
      /**
       * Back off handles that have already produced nothing.
       *
       * Never-checked handles sort first, so without this the 22,828 that
       * returned no result on 2026-08-17 sit permanently at the head of the
       * queue and a capped daily run never reaches anything else. The delay
       * doubles with each failed attempt and is capped at 30 days. The
       * exponent is attempts minus one, so the first failure waits ONE day.
       * Raising 2 to attempts itself waited two, and a handle that failed once
       * to a blip recovered a day later than the comment claimed. So the delays
       * are 1, 2, 4, 8, 16, then 30.
       *
       * No backticks in this comment: it sits inside a tagged template literal,
       * and one would end the string. That is what broke the first attempt.
       *
       * A transient failure is retried tomorrow, while a handle
       * that can never resolve stops consuming the budget without ever being
       * recorded as resolved. It stays unchecked, which is the truth about it.
       */
      AND (
        a.handle IS NULL
        OR a.last_attempt_at < now() - make_interval(
             days => least(30, power(2, least(a.attempts, 6) - 1)::int))
      )
    GROUP BY 1
    -- Never-checked first, then random within that group. Without the random
    -- tie-break Postgres returns them in storage order, which here is
    -- effectively alphabetical: the first 2,000 handles of the first run were
    -- ALL '0'-prefixed, so the interim not-found rate read 15.28% against a
    -- measured 8.47%. A partial pass has to be a fair sample of the whole, or
    -- every number it reports on the way is wrong.
    ORDER BY checked_at NULLS FIRST, random()
    LIMIT ${limit}
  `)) as unknown as { rows: Array<{ handle: string }> };
  return result.rows.map((r) => r.handle);
}

/**
 * Resolve a list of handles and record what they point at.
 *
 * Stops loudly if the controls stop holding, or if the run would exceed
 * `creditCap`. Neither is defensive decoration. A resolver that has quietly
 * started failing writes "gone" across the whole graph, and an unbounded loop
 * against a metered API is how the holder index came to be hard-blocked by its
 * provider in the middle of a working day.
 */
export async function sweepHandles(
  handles: string[],
  key: string,
  opts: {
    creditCap: number;
    /**
     * Absolute epoch-ms ceiling. Reached is a planned stop, not an error: the
     * buffer is flushed and what was resolved is kept. Without it a Vercel kill
     * at maxDuration discards up to a full batch of rows already paid for.
     */
    deadlineAt?: number;
    /**
     * Lookups between control checks. Defaults to the long-run value; a short
     * scheduled run should pass something much smaller, because a run capped
     * below the default gets no mid-flight check at all and its entire output
     * rests on the single pre-flight one.
     */
    controlEvery?: number;
    onProgress?: (p: SweepProgress) => void;
  }
): Promise<SweepProgress> {
  const controlEvery = opts.controlEvery ?? CONTROL_EVERY;
  const progress: SweepProgress = {
    checked: 0,
    live: 0,
    notFound: 0,
    unavailable: 0,
    failed: 0,
    creditsSpent: 0,
    requestsIssued: 0,
  };
  if (handles.length === 0) return progress;

  if (!(await controlsHold(key))) {
    throw new Error(
      'x-accounts sweep: controls failed before starting, refusing to run'
    );
  }

  const queue = [...handles];
  let buffer: XAccount[] = [];
  let failedHandles: string[] = [];
  let sinceControl = 0;
  /**
   * A holder rather than a bare `let`: TypeScript's control-flow analysis does
   * not see assignments made inside the worker closures below, so a plain
   * variable narrows to `null` and then to `never` at the check after the loop.
   *
   * `planned` is a field rather than something inferred from the message. It
   * used to be `state.stopped.startsWith('credit cap')`, and when a deadline
   * stop was added its message did not start with that, so a run that filled
   * its working window threw after persisting real work and the cron reported
   * an outage. The doc on `deadlineAt` said "a planned stop, not an error" in
   * the same commit that made it an error. Whether a stop is expected is a
   * property of the stop, not of how its sentence begins.
   */
  const state: { stopped: { reason: string; planned: boolean } | null } = {
    stopped: null,
  };

  /**
   * Record a stop. **An unplanned stop can never be lost.**
   *
   * `state.stopped` is one slot shared by 50 workers. A worker sitting inside
   * `controlsHold`, which awaits several network calls, can record a control
   * failure while another worker is hitting the deadline; a plain assignment
   * let the deadline land second and overwrite it. The run then flushed its
   * batch, did not throw, and reported success, having possibly just written
   * `not_found` across live handles because the resolver had started answering
   * that to everything. That is the single most expensive thing this function
   * can do, and the guard against it was being overwritten by a routine event.
   *
   * The rule: nothing displaces an unplanned stop, and an unplanned stop
   * displaces a planned one. Between two of the same kind the first wins,
   * because the first is what actually ended the work.
   */
  const recordStop = (reason: string, planned: boolean) => {
    const current = state.stopped;
    if (current === null || (current.planned && !planned)) {
      state.stopped = { reason, planned };
    }
  };

  const flush = async () => {
    if (failedHandles.length > 0) {
      const failed = failedHandles;
      failedHandles = [];
      await recordAttempts(failed);
    }
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    await persist(batch);
    // A handle that resolved has no outstanding attempt to defer.
    await clearAttempts(batch.map((a) => a.handle));
  };

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length && !state.stopped) {
        /**
         * Reserve the WORST case before starting a handle, not the best.
         *
         * `resolve` can issue three requests, so charging one up front let a
         * run finish over its cap during exactly the provider trouble that
         * causes retries. Reserving three and refunding the unused part keeps
         * the cap a ceiling rather than an estimate.
         */
        const worstCase = CREDITS_PER_LOOKUP * MAX_ATTEMPTS_PER_HANDLE;
        if (progress.creditsSpent + worstCase > opts.creditCap) {
          recordStop(`credit cap of ${opts.creditCap} reached`, true);
          return;
        }
        if (opts.deadlineAt !== undefined && Date.now() >= opts.deadlineAt) {
          recordStop('deadline reached', true);
          return;
        }
        const handle = queue.shift()!;
        /**
         * Charged inside the callback, not from a delta afterwards.
         *
         * The first version captured `requestsIssued` before the call and
         * subtracted after, which is a read-modify-write across an await with
         * 50 workers running. Every worker's delta included every other
         * worker's requests: a real run of 11 handles issuing 11 requests
         * reported 66, because the deltas summed 1+2+...+11. The callback body
         * has no await, so incrementing there is atomic in this runtime and
         * counts exactly the requests this handle caused.
         */
        const account = await resolve(handle, key, () => {
          progress.requestsIssued++;
          progress.creditsSpent += CREDITS_PER_LOOKUP;
        });
        progress.checked++;

        if (!account) {
          progress.failed++;
          /**
           * Recorded, so the next run does not serve this handle first again.
           *
           * Nothing is written to `x_accounts`: the handle stays genuinely
           * unchecked and nothing about it is published. Only the retry is
           * deferred. Without this the 22,828 handles that produced nothing on
           * 2026-08-17 sit permanently at the front of `pendingHandles`, and a
           * capped daily run would spend its whole budget on them forever.
           */
          failedHandles.push(handle);
        } else {
          buffer.push(account);
          if (account.status === 'live') progress.live++;
          else if (account.status === 'not_found') progress.notFound++;
          else progress.unavailable++;
        }

        if (buffer.length >= 500) await flush();

        sinceControl++;
        if (sinceControl >= controlEvery) {
          sinceControl = 0;
          if (!(await controlsHold(key))) {
            recordStop(
              `controls failed after ${progress.checked} lookups`,
              false
            );
            return;
          }
          opts.onProgress?.({ ...progress });
        }
      }
    })
  );

  await flush();
  // Only an unplanned stop is an error. A cap or a deadline did its job.
  if (state.stopped && !state.stopped.planned) {
    throw new Error(`x-accounts sweep: ${state.stopped.reason}, stopped early`);
  }
  opts.onProgress?.({ ...progress });
  return progress;
}
