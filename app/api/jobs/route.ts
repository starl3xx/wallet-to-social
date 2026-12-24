import { NextRequest, NextResponse, after } from 'next/server';
import { cookies } from 'next/headers';
import { createJob, processJobChunk } from '@/lib/job-processor';
import { handOnToWorker } from '@/lib/worker-kick';
import { getStarterWallets } from '@/lib/starter-collections';
import { canSubmit, legacyTierIsUnmetered } from '@/lib/credits';
import { FREE_MATCHES_PER_WINDOW, FREE_WINDOW_DAYS } from '@/lib/packs';
import { getUserAccess, incrementWalletsUsed } from '@/lib/access';
import { trackEvent } from '@/lib/analytics';
import { browserInputSource } from '@/lib/history';
import { validateSession, SESSION_COOKIE_NAME } from '@/lib/auth';
import { isAnonUserId } from '@/lib/user-id';
import { ANON_MATCHES_PER_JOB } from '@/lib/match-gate';
import { crawlerFrom, CRAWLER_REFUSAL_EVENT, CRAWLER_SKIP } from '@/lib/bots';
import {
  checkIpRateLimit,
  getClientIp,
  getAnonMatchBudget,
  consumeAnonMatchBudget,
  formatRateLimitHeaders,
} from '@/lib/ip-rate-limiter';

// Jobs with this many wallets or fewer are processed inline (no cron wait)
const INLINE_PROCESSING_THRESHOLD = 10;

export const runtime = 'nodejs';
/**
 * Declared, not left to the platform default, because the kick below runs
 * slices inside this invocation and holds the job's lease while it does. The
 * lease (`LEASE_SECONDS` in lib/job-processor.ts) is safe only while it
 * outlasts every holder, so every route that calls `processJobChunk` states a
 * duration below it. Asserted in scripts/check-invariants.ts.
 */
export const maxDuration = 300;

interface JobRequest {
  wallets?: string[];
  /**
   * In place of `wallets`: one of our own seeded collections, expanded here.
   *
   * It exists so a visitor who has brought nothing still has a first action.
   * The list is the only part we supply; see the expansion below.
   */
  collection?: { chain: string; address: string };
  originalData?: Record<string, Record<string, string>>;
  saveToHistory?: boolean;
  historyName?: string;
  includeENS?: boolean;
  fastMode?: boolean;
  userId?: string;
  /**
   * The browser session, so a lookup can be joined to the visit that started
   * it. Validated as a UUID before it is used: this is a request body.
   */
  sessionId?: string;
  email?: string;
  wallet?: string;
  /** Read through `browserInputSource`: a body may name any value here. */
  inputSource?: unknown;
  /**
   * Set for a contract import, so the job records WHAT was looked up.
   *
   * Not read for a `collection` run: that one is filled in from the seeded
   * row, because the body's account of what it asked for is not evidence.
   */
  sourceContract?: {
    contractAddress: string;
    chain: string;
    tokenName?: string;
    tokenSymbol?: string;
    contractType?: string;
    totalHolders?: number;
    truncated?: boolean;
  };
}

export async function POST(request: NextRequest) {
  /**
   * A crawler never starts a lookup (STA-56).
   *
   * Every holder report links “Run these holders” to `/?collection=…`, and
   * the homepage submits that collection on arrival. A crawler that renders
   * JavaScript and follows links ran one lookup per report it read: 28 of
   * them in thirteen minutes on 2026-09-30, each counted as a person trying
   * the product and each spending the upstream calls a lookup costs.
   *
   * First, before the session read, the rate limiter and the body, because
   * it needs none of them and a refused crawler should cost none of them. A
   * person is never refused here: the match is on a vendor's own product
   * token, never on a pattern a browser could carry (lib/bots.ts).
   *
   * Answered with a 200 that starts nothing rather than an error status. The
   * homepage reads a response with no `jobId` as “not started” and goes back
   * to the front page, so the crawler renders an ordinary page instead of a
   * broken one. The refusal is recorded, with the token and without the
   * User-Agent, so the growth report can say the rule is firing.
   *
   * Only this route. `/api/v1/jobs` and `/api/mcp` serve programs by design.
   */
  const crawler = crawlerFrom(request.headers.get('user-agent'));
  if (crawler) {
    await trackEvent(CRAWLER_REFUSAL_EVENT, {
      metadata: { bot: true, crawler },
    });
    return NextResponse.json(CRAWLER_SKIP);
  }

  // Check for authenticated session - authenticated users bypass IP rate limits
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = sessionToken
    ? await validateSession(sessionToken)
    : { user: null };

  // Hoisted: the anonymous match meter further down bounds the SAME address
  // this limiter bounds, and reading the header twice invites the two to
  // disagree about who the caller is.
  const clientIp = getClientIp(request);

  // Apply IP rate limiting only for unauthenticated requests
  if (!session.user) {
    const rateLimitResult = await checkIpRateLimit(clientIp, '/api/jobs');

    if (!rateLimitResult.allowed) {
      return NextResponse.json(
        {
          // Signing in is not unlimited: it is the free allowance, which is
          // the number that earns the signup, so it is the number to say.
          error: `Rate limit exceeded. Sign in for ${FREE_MATCHES_PER_WINDOW} free matches every ${FREE_WINDOW_DAYS} days.`,
          retryAfter: rateLimitResult.retryAfter,
        },
        {
          status: 429,
          headers: formatRateLimitHeaders(rateLimitResult),
        }
      );
    }
  }

  try {
    const body: JobRequest = await request.json();
    const {
      collection,
      originalData = {},
      saveToHistory = false,
      historyName,
      includeENS = false,
      fastMode = false,
      userId,
      sessionId,
      email,
      wallet,
      inputSource,
      sourceContract,
    } = body;

    /**
     * The browser session, so the lookup can be joined to the visit.
     *
     * Sanitised rather than trusted: it arrives in a request body and lands in
     * a column the funnel groups by. `crypto.randomUUID()` is what the client
     * writes, so anything that is not a UUID is not one of ours and is dropped
     * rather than stored.
     */
    const browserSession =
      typeof sessionId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        sessionId
      )
        ? sessionId
        : undefined;

    /**
     * A collection stands in for a list of wallets, and is expanded here.
     *
     * Here, at the top, so that everything below sees an ordinary lookup: the
     * IP rate limit, `canSubmit`, the per-lookup ceiling, the credit meter and
     * the analytics all apply to a starter run exactly as they apply to an
     * uploaded file. That is the point of it. The only thing this branch does
     * is supply the list, so there is deliberately no new gate, no separate
     * allowance and no way in that skips the meter.
     *
     * `getStarterWallets` refuses anything that is not a row in
     * `seeded_contracts`, before it reads a wallet. Without that this would be
     * a free bypass of the paid contract importer for any contract on any
     * chain (lib/starter-collections.ts).
     */
    const starter = collection
      ? await getStarterWallets(collection.chain, collection.address)
      : null;

    if (collection && !starter) {
      return NextResponse.json(
        {
          error:
            'We do not hold a holder list for that collection. Pick one from the homepage, or import a contract.',
        },
        { status: 404 }
      );
    }

    const wallets = starter ? starter.wallets : body.wallets;

    if (!wallets || wallets.length === 0) {
      return NextResponse.json(
        { error: 'No wallets provided' },
        { status: 400 }
      );
    }

    /**
     * `userId` off the body is the anonymous browser id and nothing else.
     *
     * The browser writes `crypto.randomUUID()` into localStorage and sends that,
     * so anything else came from a harness. Two such values are in `lookup_jobs`
     * from 2026-06-26, `walletlink-test-...` and `wl-eval-...`, written by
     * something outside this repo, and they are the reason a join from this
     * column to `lifecycle_emails.user_id` throws instead of returning rows.
     *
     * Rejected rather than coerced. A NULL `user_id` marks a **system** job, and
     * `app/api/jobs/[id]/route.ts` withholds a system job's partial results from
     * every caller, so null-coercing a malformed id would silently strip an
     * anonymous visitor of their own results. That bug has been fixed here once
     * already.
     *
     * This validates only the body field. `effectiveUserId` below may be a
     * session id, and `userId: email` is written deliberately in three places
     * further down; neither goes through here.
     */
    if (userId !== undefined && !isAnonUserId(userId)) {
      return NextResponse.json(
        { error: 'Invalid userId', code: 'INVALID_USER_ID' },
        { status: 400 }
      );
    }

    // Check if database is configured
    if (!process.env.DATABASE_URL) {
      return NextResponse.json(
        { error: 'Database not configured: job queue requires DATABASE_URL' },
        { status: 500 }
      );
    }

    // Access tier is derived from the validated SESSION only. Previously email
    // and wallet came from the request body, so an anonymous caller could pass
    // a whitelisted wallet (public onchain) or a known paid user's email to
    // getUserAccess and be handed Infinity walletLimit, bypassing the free
    // cap. Authenticated users keep their tier via the session; anonymous
    // callers get free tier regardless of what the body claims.
    // (A signed-wallet path could restore wallet-based whitelist access later.)
    const authedEmail = session.user?.email;
    const access = await getUserAccess(authedEmail);
    // Silence unused-var lint for body fields we intentionally no longer trust
    void email;
    void wallet;

    /**
     * The credit check, for accounts the ledger applies to.
     *
     * Runs before the per-lookup limit below, because it is the real meter now
     * and its message is the useful one: "you have N matches left" tells a
     * caller what to do, where a bare per-lookup cap ("500 wallets at a time")
     * tells them to split the file, which is exactly the behaviour the ledger
     * exists to end.
     *
     * Only for signed-in accounts. An anonymous caller has no identity to meter
     * against (`userId` is a localStorage value that a cleared cache resets), so
     * anonymous keeps the per-lookup cap and the IP rate limit, which is the
     * demo that earns the signup.
     */
    let creditsCoverThisLookup = false;

    if (session.user) {
      const verdict = await canSubmit(
        session.user.id,
        wallets.length,
        access.tier
      );

      if (!verdict.allowed) {
        trackEvent('limit_hit', {
          sessionId: browserSession,
          userId: session.user.email,
          metadata: {
            tier: access.tier,
            reason: 'credits',
            available: verdict.balance.available,
            attempted: wallets.length,
            onFreeAllowance: verdict.balance.onFreeAllowance,
          },
        });

        return NextResponse.json(
          {
            error: verdict.reason,
            // A frozen account is not offered a purchase (STA-41).
            upgradeRequired: !verdict.frozen,
            ...(verdict.frozen ? { code: 'ACCOUNT_SUSPENDED' } : {}),
            tier: access.tier,
            creditsAvailable: verdict.balance.available,
            maxWallets: verdict.maxWallets,
            onFreeAllowance: verdict.balance.onFreeAllowance,
            freeWindowResetsAt: verdict.balance.freeWindowResetsAt,
            requested: wallets.length,
          },
          { status: 403 }
        );
      }

      /**
       * Purchased credits supersede the per-lookup ceiling. Legacy tiers do
       * not, and that distinction cost a round of review.
       *
       * The first version exempted every unmetered tier, which handed legacy
       * `pro` an infinite per-lookup limit instead of the 5,000 it was sold.
       * `unlimited` was already infinite so nothing changed there, but `pro`
       * would have quietly received more than it paid for, and the published
       * copy still promises exactly that cap. Honouring a legacy purchase means
       * both directions: never metering it, and never silently enlarging it.
       *
       * The free allowance does not supersede it either: it is the demo, and
       * 100 matches should not unlock unlimited submission size.
       */
      creditsCoverThisLookup = !verdict.balance.onFreeAllowance;
    }

    /**
     * The legacy per-lookup ceiling, and who it still applies to.
     *
     * A pack purchase leaves `users.tier` as `free`, so `getUserAccess` hands
     * back a 500-wallet limit for someone holding 25,000 matches. Applying it
     * would block an Index buyer at 500 wallets a lookup, which is the tier
     * model reaching past its own retirement to cap a customer who paid to
     * escape it.
     *
     * Credits carry their own ceiling and it is the right one: submitted
     * wallets are bounded at ten times the remaining balance, checked above.
     * So this applies only where no credits do, which is an anonymous caller
     * or a signed-in account that has never bought anything.
     */
    const effectiveLimit = creditsCoverThisLookup
      ? Number.POSITIVE_INFINITY
      : access.walletLimit;

    if (wallets.length > effectiveLimit) {
      // Track limit hit event
      trackEvent('limit_hit', {
        sessionId: browserSession,
        userId: email || userId,
        metadata: {
          tier: access.tier,
          limit: effectiveLimit,
          attempted: wallets.length,
        },
      });

      /**
       * Three audiences, three sentences.
       *
       * The free cap is a per-lookup ceiling on an account that has not bought
       * anything, so the way past it is a pack, and the message says so. It
       * used to read "Free tier limited to 500 wallets", which names a tier
       * nobody is sold and tells the caller nothing about what to do next.
       *
       * Legacy `pro` keeps the sentence it was sold with: 5,000 wallets per
       * lookup is the product that account bought, and there is nothing to
       * buy past it. `unlimited` has no finite limit and never reaches here.
       */
      const limit = access.walletLimit.toLocaleString();
      const errorMessage =
        access.tier === 'pro'
          ? `Pro is limited to ${limit} wallets per lookup.`
          : session.user
            ? `A free account can look up ${limit} wallets at a time. Buy a pack to run larger lists.`
            : `Without an account you can look up ${limit} wallets at a time. Sign in, then buy a pack to run larger lists.`;

      return NextResponse.json(
        {
          error: errorMessage,
          upgradeRequired: true,
          tier: access.tier,
          limit: effectiveLimit,
          requested: wallets.length,
          walletsUsed: access.walletsUsed,
        },
        { status: 403 }
      );
    }

    // Create job in database with tier context
    // Use session user ID for authenticated users (ensures history is linked correctly)
    const effectiveUserId = session.user?.id || userId;

    /**
     * The anonymous day's allowance, decided here because this is the only
     * place the caller's address is known: the gate is applied later, in a
     * worker with no request.
     *
     * Only for callers with no session. A signed-in account is metered by
     * credits and the free window, and charging it an address-shaped bound as
     * well would refuse a customer for sharing an office with a stranger, which
     * is the same argument `/api/reverse` already makes.
     */
    let anonMatchGate: number | undefined;
    if (!session.user?.id) {
      const budget = await getAnonMatchBudget(clientIp);
      if (budget.remaining <= 0) {
        return NextResponse.json(
          {
            error: `You have used today’s ${budget.limit} free matches. Create a free account to keep going, or come back after ${budget.resetAt.toISOString().slice(11, 16)} UTC.`,
            code: 'ANON_DAILY_LIMIT',
            resetAt: budget.resetAt.toISOString(),
          },
          { status: 429 }
        );
      }
      anonMatchGate = Math.min(ANON_MATCHES_PER_JOB, budget.remaining);
      // Spent on the gate granted, not on what it delivers. The doc on
      // consumeAnonMatchBudget explains why settling later is the worse trade.
      await consumeAnonMatchBudget(clientIp, anonMatchGate);
    }

    const jobId = await createJob(wallets, originalData, {
      /**
       * Credits unlock the deep scan, not a tier.
       *
       * `access.canUseENS` is tier-derived, and a pack buyer's tier is `free`,
       * so the client would offer the deep scan, the server would strip it, and
       * the progress bar would mark a stage complete that never ran. "Deep scan
       * with onchain ENS" is listed under "Every pack includes".
       */
      includeENS: includeENS && (access.canUseENS || creditsCoverThisLookup),
      fastMode,
      saveToHistory,
      // The client cannot name a starter run, because the name belongs to the
      // seeded row rather than to anything the caller sent.
      historyName: starter ? `Holders of ${starter.name}` : historyName,
      userId: effectiveUserId,
      sessionId: browserSession,
      // Undefined for a signed-in caller, which is what keeps the gate off it.
      anonMatchGate,
      // Only a signed-in account can be debited; see JobOptions.meteredUserId.
      meteredUserId: session.user?.id,
      tier: access.tier,
      // Priority score and follower counts: every pack, and the legacy tiers.
      paidData: legacyTierIsUnmetered(access.tier) || creditsCoverThisLookup,
      canUseNeynar: access.canUseNeynar,
      canUseENS: access.canUseENS || creditsCoverThisLookup,
      // Set here rather than taken from the body, so the funnel can tell the
      // action that needed nothing from the one that needed a contract. The
      // body's value goes through the browser allowlist, so a request cannot
      // label its lookup `api` and have it counted as API spend.
      inputSource: starter
        ? 'starter_collection'
        : browserInputSource(inputSource),
      // Recorded so the admin Jobs table can name the contract behind a lookup.
      // Only meaningful for a contract import or a starter run; undefined for
      // an upload.
      sourceContract: starter
        ? {
            contractAddress: starter.address,
            chain: starter.chain,
            tokenName: starter.name,
          }
        : sourceContract,
    });

    // Lifetime usage record. It gates nothing now that Starter's quota is gone,
    // but it is the only measure of how much work an account has actually run.
    if (authedEmail) {
      await incrementWalletsUsed(authedEmail, wallets.length);
    }

    // Track lookup started event
    trackEvent('lookup_started', {
      userId: effectiveUserId || email,
      sessionId: browserSession,
      metadata: {
        jobId,
        walletCount: wallets.length,
        tier: access.tier,
        includeENS: includeENS && (access.canUseENS || creditsCoverThisLookup),
        // The choice the user made, kept alongside the flags it resolved to.
        // `includeENS` alone cannot tell a fast scan from a free account's deep
        // scan: both arrive as false, and they mean opposite things.
        scanDepth: fastMode ? 'fast' : 'deep',
        saveToHistory,
      },
    });

    /**
     * One pipeline, started now rather than at the next cron tick.
     *
     * Small jobs run inline, so the response can carry the finished job. A
     * larger one is kicked after the response is sent: `after()` works it in
     * this invocation, slice after slice while `INVOCATION_BUDGET_MS` lasts,
     * which finishes most jobs outright (a fast scan of 10,000 addresses
     * among them), and then the worker takes over through `handOnToWorker`
     * (STA-77: the worker cron is hourly now). Every
     * slice goes through the claim in `processJobChunk`, so the kick and a
     * worker run cannot work the job at once; whichever claims first does the
     * slice and the other finds it held and does nothing. A kick that fails
     * or is refused leaves the job `pending` for the hourly tick.
     *
     * Jobs over ten addresses went to Inngest until 2026-09-24 (STA-44). The
     * cron worker raced it on every such job and finalized nearly all of them,
     * so it is now the only pipeline.
     */
    if (wallets.length <= INLINE_PROCESSING_THRESHOLD) {
      try {
        await processJobChunk(jobId);
      } catch (error) {
        console.error(
          'Inline processing error (the worker will retry):',
          error instanceof Error ? error.message : error
        );
      }
      after(() => handOnToWorker());
    } else {
      after(async () => {
        try {
          await processJobChunk(jobId);
        } catch (error) {
          console.error(
            'Job kick failed (the worker will retry):',
            error instanceof Error ? error.message : error
          );
        }
        await handOnToWorker();
      });
    }

    return NextResponse.json({
      jobId,
      status: 'pending',
      walletCount: wallets.length,
      message: 'Job queued for processing',
      // Only a starter run has a name the client did not already have: a
      // ?collection= link carries an address, not a collection's name.
      ...(starter ? { collectionName: starter.name } : {}),
    });
  } catch (error) {
    // Log the real error server-side; return a generic message. This route is
    // unauthenticated, so echoing error.message could leak DB/driver internals.
    console.error('Job creation error:', error);
    return NextResponse.json(
      { error: 'Failed to create job' },
      { status: 500 }
    );
  }
}
