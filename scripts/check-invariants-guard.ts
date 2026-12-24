/**
 * Does `check-invariants.ts` actually catch anything?
 *
 * The same question `check-palette-guard.mjs` asks of the palette guard, and
 * for the same reason: a guard verified only against code that already passes
 * proves nothing. This repo has now had three guards report clean over live
 * violations, twice for the palette and once for the published figures.
 *
 * The invariants guard nearly made it four. On the day it was written, three
 * of its assertions passed while the code they claimed to protect was deleted:
 *
 *   - the TTL assertion signed the wrong message, so the request was refused
 *     by the message binding and the TTL was never reached
 *   - the HMAC assertion recomputed the HMAC locally, so it verified itself
 *   - the backup assertion used `[a-z_]+`, which cannot match a table name
 *     with digits in it, and `x402_recovery_redemptions` has three
 *
 * Each mutation below reintroduces a defect that was really in this codebase,
 * or really nearly was. The guard must fail on every one of them, and the file
 * is restored afterwards whatever happens.
 *
 * Run: npx tsx scripts/check-invariants-guard.ts
 *
 * CI runs it in parallel shards, `--shard=i/N` (scripts/guard-shard.ts). Every
 * shard checks every anchor; each applies only its own mutations.
 */
import { readFileSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { inShard, parseShard, type Shard } from './guard-shard';

interface Mutation {
  name: string;
  file: string;
  from: string;
  to: string;
}

const MUTATIONS: Mutation[] = [
  {
    name: 'an unreached wallet is cached as empty (Bugbot, 2026-08-25, High)',
    file: 'lib/job-processor.ts',
    from: '            if (apiFailedWallets.has(wl)) return null;\n',
    to: '',
  },
  {
    // A real reorder, not an extra copy. The first version of this mutation
    // added a second check after the branch and left the first in place, so the
    // code stayed correct and the guard reported it undetected: a mutation that
    // introduces no defect proves nothing about the assertion above it.
    name: 'the unreached check runs after the branch that caches the negative',
    file: 'lib/job-processor.ts',
    from: '            if (apiFailedWallets.has(wl)) return null;\n            const r = results.get(wl)!;',
    to: '            const r = results.get(wl)!;\n            if (apiFailedWallets.has(wl) && r.source.length > 0) return null;',
  },

  {
    name: 'the deadline skips wallets without recording them as unreached',
    file: 'lib/web3bio.ts',
    from: '        errorCount++;\n        opts?.failedWallets?.add(wallet.toLowerCase());\n      }\n      break;',
    to: '      }\n      break;',
  },
  {
    name: 'a truncated batch is reported as an upstream failure',
    file: 'lib/web3bio.ts',
    from: '      abandonedAt !== null\n        ? `deadline: stopped at ${abandonedAt} of ${wallets.length} after ${latencyMs}ms`\n        : errorCount > 0',
    to: '      errorCount > 0',
  },
  {
    name: 'the per-request timeout goes back to fifteen seconds',
    file: 'lib/web3bio.ts',
    from: 'const API_TIMEOUT_MS = 6000;',
    to: 'const API_TIMEOUT_MS = 15000;',
  },
  {
    name: 'the deadline stops scaling with the work',
    file: 'lib/web3bio.ts',
    from: '  return Math.max(MIN_BATCH_DEADLINE_MS, waves * WAVE_BUDGET_MS);',
    to: '  return MIN_BATCH_DEADLINE_MS;',
  },
  {
    name: 'the ceiling is widened until it can never bind',
    file: 'lib/web3bio.ts',
    from: 'const WAVE_BUDGET_MS = 4000;',
    to: 'const WAVE_BUDGET_MS = 40000;',
  },

  // The post-deploy cache warm GETs production after every deploy, so each
  // promise that makes it safe to run is broken here once: when it runs, how
  // many requests it has in flight, and that every wait and retry ends.
  {
    name: 'cache warm: the workflow also runs on every push',
    file: '.github/workflows/cache-warm.yml',
    from: 'on:\n  deployment_status:\n',
    to: 'on:\n  deployment_status:\n  push:\n',
  },
  {
    name: 'cache warm: the job runs for a failed or pending deployment too',
    file: '.github/workflows/cache-warm.yml',
    from: "      github.event.deployment_status.state == 'success' &&\n",
    to: '',
  },
  {
    name: 'cache warm: the job runs for preview deployments too',
    file: '.github/workflows/cache-warm.yml',
    from: " &&\n      github.event.deployment.environment == 'Production'",
    to: '',
  },
  {
    name: 'cache warm: either half of the condition is enough',
    file: '.github/workflows/cache-warm.yml',
    from: "'success' &&\n      github.event.deployment.environment",
    to: "'success' ||\n      github.event.deployment.environment",
  },
  {
    name: 'cache warm: the job loses its timeout-minutes',
    file: '.github/workflows/cache-warm.yml',
    from: '    timeout-minutes: 30\n',
    to: '',
  },
  {
    name: 'cache warm: a newer deploy no longer cancels the older warm',
    file: '.github/workflows/cache-warm.yml',
    from: '  cancel-in-progress: true\n',
    to: '  cancel-in-progress: false\n',
  },
  {
    name: 'cache warm: every run shares the production group, so a preview’s run cancels a production warm',
    file: '.github/workflows/cache-warm.yml',
    from: "format('cache-warm-{0}', github.run_id)",
    to: "'cache-warm-production'",
  },
  {
    name: 'cache warm: each production warm gets a group of its own, so two can run at once',
    file: '.github/workflows/cache-warm.yml',
    from: "&& 'cache-warm-production' ||",
    to: "&& format('cache-warm-p{0}', github.run_id) ||",
  },
  {
    name: 'cache warm: the workflow can write',
    file: '.github/workflows/cache-warm.yml',
    from: '  statuses: read\n',
    to: '  statuses: write\n',
  },
  {
    name: 'cache warm: the script never learns the deployed commit, so it never checks which deployment is live',
    file: '.github/workflows/cache-warm.yml',
    from: '          DEPLOY_SHA: ${{ github.event.deployment.sha }}\n',
    to: '',
  },
  {
    name: 'cache warm: eight requests at a time, the load that took 16 s a page',
    file: 'scripts/warm-cache.mjs',
    from: 'export const CONCURRENCY = 2;',
    to: 'export const CONCURRENCY = 8;',
  },
  {
    name: 'cache warm: the pool starts every page at once',
    file: 'scripts/warm-cache.mjs',
    from: 'Array.from({ length: Math.min(limit, items.length) }, lane)',
    to: 'Array.from({ length: items.length }, lane)',
  },
  {
    name: 'cache warm: the pool keeps starting pages after its budget',
    file: 'scripts/warm-cache.mjs',
    from: '      if (Date.now() >= deadline) return;\n',
    to: '',
  },
  {
    name: 'cache warm: the run hands the pool no budget',
    file: 'scripts/warm-cache.mjs',
    from: '    started + WARM_BUDGET_MS\n',
    to: '    Infinity\n',
  },
  {
    name: 'cache warm: a request that never answers is waited on forever',
    file: 'scripts/warm-cache.mjs',
    from: '      signal: AbortSignal.timeout(timeoutMs),\n',
    to: '',
  },
  {
    name: 'cache warm: the wait for the new deployment never gives up',
    file: 'scripts/warm-cache.mjs',
    from: '    if (waitedMs + pollMs > waitMs) return { live: false, seen, waitedMs };\n',
    to: '',
  },
  {
    name: 'cache warm: the sitemap is retried without limit',
    file: 'scripts/warm-cache.mjs',
    from: 'for (let attempt = 1; attempt <= attempts; attempt++)',
    to: 'for (let attempt = 1; ; attempt++)',
  },
  {
    name: 'cache warm: a sitemap URL on another host is warmed too',
    file: 'scripts/warm-cache.mjs',
    from: '    if (url.origin !== origin) continue;\n',
    to: '',
  },
  {
    name: 'cache warm: a stale answer no longer pauses its lane',
    file: 'scripts/warm-cache.mjs',
    from: "  if (result.cache === 'STALE') await sleep(pauseMs);\n",
    to: '',
  },
  {
    // The defect this was written with: HTML writes the separator `&amp;`,
    // so an id read only after `?` or `&` is never found and every run
    // waited out its five minutes.
    name: 'cache warm: the deployment id is read only after ? or &, and misses &amp;dpl=',
    file: 'scripts/warm-cache.mjs',
    from: '/\\bdpl=(dpl_',
    to: '/[?&]dpl=(dpl_',
  },
  {
    name: 'cache warm: a pending Vercel status names the deployment to wait for',
    file: 'scripts/warm-cache.mjs',
    from: "(s) => s?.context === 'Vercel' && s?.state === 'success'",
    to: "(s) => s?.context === 'Vercel'",
  },
  {
    name: 'cache warm: the warm budget outgrows the job’s timeout-minutes',
    file: 'scripts/warm-cache.mjs',
    from: 'export const WARM_BUDGET_MS = 15 * 60_000;',
    to: 'export const WARM_BUDGET_MS = 25 * 60_000;',
  },
  {
    name: 'cache warm: the runbook the workflow points to is gone',
    file: 'docs/OPERATIONS.md',
    from: '## Cache warm after a production deploy\n',
    to: '## Cache warming\n',
  },

  {
    name: 'lookup_started loses its session, so the funnel cannot join a visit',
    file: 'app/api/jobs/route.ts',
    from: "    trackEvent('lookup_started', {\n      userId: effectiveUserId || email,\n      sessionId: browserSession,",
    to: "    trackEvent('lookup_started', {\n      userId: effectiveUserId || email,",
  },
  {
    name: 'the session is used for one event but never stored on the job',
    file: 'app/api/jobs/route.ts',
    // Re-anchored 2026-09-16: the anonymous match gate now sits between the
    // session line and that comment, so the old two-line anchor no longer
    // matched and the guard reported the defect undetected rather than the
    // anchor stale. The seeded defect is unchanged: delete the session from the
    // job insert and see whether anything notices.
    from: '      sessionId: browserSession,\n      // Undefined for a signed-in caller, which is what keeps the gate off it.',
    to: '      // Undefined for a signed-in caller, which is what keeps the gate off it.',
  },
  {
    name: 'a posted session id is trusted instead of validated',
    file: 'app/api/jobs/route.ts',
    from: '.test(\n        sessionId\n      )',
    to: '.test(String(Math.random()))',
  },
  {
    name: 'the partial-write completion stops carrying the session',
    file: 'lib/job-processor.ts',
    // Anchored on the comment above it, not on the line alone. `history_saved`
    // now emits the same line at the same indentation a few dozen lines up, so
    // the bare anchor matched twice and the guard reported SETUP rather than
    // testing anything. A mutation that cannot be applied protects nothing, and
    // it fails loudly here precisely so it cannot quietly stop protecting.
    from:
      '        // that survives the queue.\n' +
      '        sessionId: job.sessionId ?? undefined,',
    to: '        // that survives the queue.',
  },
  {
    name: 'history_saved stops being emitted, so the save rate reads 0% again',
    file: 'lib/job-processor.ts',
    from: "      trackEvent('history_saved', {",
    to: '      const unusedTrack = () => ({',
  },
  {
    name: 'the signup event fires on every sign-in, not only on account creation',
    file: 'lib/access.ts',
    from: '  if (existing) return existing;',
    to: '  if (existing) {\n  }',
  },
  {
    name: 'a raw-SQL window bound goes back to the local-offset Date',
    file: 'lib/analytics.ts',
    from: "return d.toISOString().replace('T', ' ').replace('Z', '');",
    to: 'return String(d);',
  },
  {
    name: 'the wall cohort reports a zero average for accounts that ran lookups (Bugbot, 2026-08-26)',
    file: 'lib/analytics.ts',
    from: 'avgLookups: mean(hitTheWallLookups, hitTheWallCount),',
    to: 'avgLookups: 0,',
  },
  {
    name: 'a cohort average goes back to being asserted from its own definition',
    file: 'lib/analytics.ts',
    from: 'avgLookups: mean(almostConvertedLookups, almostConvertedCount),',
    to: 'avgLookups: 3,',
  },
  {
    name: 'the mean of an empty cohort becomes 0 instead of unmeasured',
    file: 'lib/analytics.ts',
    from: 'const mean = (total: number, n: number) => (n > 0 ? total / n : null);',
    to: 'const mean = (total: number, n: number) => (n > 0 ? total / n : 0);',
  },
  {
    name: 'a session-funnel alias loses its quotes and folds to lower case',
    file: 'lib/analytics.ts',
    from: 'count(*) FILTER (WHERE ran_lookup)::int AS "ranLookup",',
    to: 'count(*) FILTER (WHERE ran_lookup)::int AS ranLookup,',
  },
  {
    name: 'the free count resolves wallet addresses to build itself',
    file: 'app/api/reverse/route.ts',
    from: 'await countBySecondaryHandle(handle) : 0;',
    to: '(await walletsBySecondaryHandle(handle)).length : 0;',
  },
  {
    name: 'the secondary match goes back to a correlated EXISTS over 5.1M rows',
    file: 'app/api/v1/reverse/twitter/[handle]/route.ts',
    from: 'inArray(socialGraph.wallet, secondary)',
    to: 'sql`EXISTS (SELECT 1 FROM handle_conflicts c WHERE c.wallet = ${socialGraph.wallet})`',
  },
  {
    name: 'the secondary gate drops the public source allowlist',
    file: 'lib/handle-reachability.ts',
    from: '      AND w.their_source = ANY(${sql.param(MAPPED_SOURCE_IDS)}::text[])\n',
    to: '',
  },
  {
    name: 'the count and the list stop sharing one FROM clause',
    file: 'lib/handle-reachability.ts',
    // The count lost its DISTINCT when the FROM clause gained a DISTINCT ON,
    // so this anchored on text that no longer existed and the guard reported
    // SETUP rather than testing anything.
    from: 'sql`SELECT count(*)::int AS n ${secondaryHandleFrom(normalized)}`',
    to: 'sql`SELECT count(*)::int AS n FROM handle_conflicts c WHERE lower(c.theirs) = ${normalized}`',
  },
  {
    name: 'a reverse match returns a wallet whose row shows a different second handle (Bugbot, 2026-08-27)',
    file: 'lib/handle-reachability.ts',
    from: '      ORDER BY c.wallet, (c.their_user_id IS NOT NULL) DESC, c.last_seen_at DESC\n    ) w\n    WHERE w.theirs = ${normalized}',
    to: '        AND lower(c.theirs) = ${normalized}\n      ORDER BY c.wallet, (c.their_user_id IS NOT NULL) DESC, c.last_seen_at DESC\n    ) w',
  },
  {
    name: 'the public reverse route stops filling twitter.also (Bugbot, 2026-08-27)',
    file: 'app/api/v1/reverse/twitter/[handle]/route.ts',
    from: '      also: also.get(result.wallet.toLowerCase()) ?? null,\n',
    to: '',
  },
  {
    name: 'the app reverse route stops stamping the second account',
    file: 'app/api/reverse/route.ts',
    from: '  await stampAlsoOnX(results);',
    to: '',
  },
  {
    name: 'an inert closure can never be reopened when a handle revives (Bugbot, 2026-08-27)',
    file: 'lib/conflict-resolution.ts',
    from: "       AND (o.status = 'live' OR t.status = 'live')",
    to: '       AND false',
  },
  {
    name: 'an inert conflict is closed on a stale reading',
    file: 'lib/conflict-resolution.ts',
    from: '       AND o.checked_at > now() - make_interval(days => ${recheckDays})\n',
    to: '',
  },
  {
    name: 'the both-dead close swallows a row where theirs is still live',
    file: 'lib/conflict-resolution.ts',
    // The two-line pair, because the challenger-dead close (2026-09-20)
    // carries the same t-side line and a one-line anchor seeded the defect
    // into the wrong statement.
    from: "       AND o.status IN ('not_found', 'unavailable')\n       AND t.status IN ('not_found', 'unavailable')",
    to: "       AND o.status IN ('not_found', 'unavailable')",
  },
  {
    name: 'the challenger-dead close swallows a row where theirs is still live',
    file: 'lib/conflict-resolution.ts',
    from: "       AND o.status = 'live'\n       AND t.status IN ('not_found', 'unavailable')",
    to: "       AND o.status = 'live'",
  },
  {
    name: 'the reassigned rung swaps without confirming the challenger id',
    file: 'lib/conflict-resolution.ts',
    from: '        AND ox.user_id <> g.twitter_user_id\n        AND c.their_user_id IS NOT NULL AND c.their_user_id = tx.user_id`',
    to: '        AND ox.user_id <> g.twitter_user_id`',
  },
  {
    // The removed id-anchored rung, reintroduced exactly: a branch that
    // swaps a live ours on the challenger's evidence alone. The refusal
    // assertion must catch its return.
    name: 'a swap branch appears with no condition on ours at all',
    file: 'lib/conflict-resolution.ts',
    from: "      : sql`ox.status = 'live'\n        AND ox.checked_at >= now() - make_interval(days => ${recheckDays}::int)\n        AND ox.user_id IS NOT NULL\n        AND g.twitter_user_id IS NOT NULL\n        AND ox.user_id <> g.twitter_user_id\n        AND c.their_user_id IS NOT NULL AND c.their_user_id = tx.user_id`;",
    to: '      : sql`g.twitter_user_id IS NULL\n        AND c.their_user_id IS NOT NULL AND c.their_user_id = tx.user_id`;',
  },

  {
    name: 'a gifted pack silently ends the welcome sequence again',
    file: 'lib/welcome-sequence.ts',
    from: '    WHERE cl.user_id = u.id AND cl.amount_cents > 0\n  )',
    to: '    WHERE cl.user_id = u.id\n  )',
  },
  {
    name: 'the sales email is sent to an account that already holds credits',
    file: 'lib/welcome-sequence.ts',
    from: 'AND ${REQUIRES_NO_CREDITS.has(e.key) ? HOLDS_NO_CREDITS : sql`TRUE`}',
    to: 'AND ${sql`TRUE`}',
  },
  {
    name: 'welcome-1 tells a gifted account it has the free allowance (Bugbot, 2026-08-27)',
    file: 'lib/welcome-sequence.ts',
    from: '        holdsCredits\n          ?',
    to: '        false && holdsCredits\n          ?',
  },
  {
    name: 'the first-touch runner sends one form of welcome-1 to everybody',
    file: 'lib/welcome-sequence.ts',
    from: '      contentFor(first, { holdsCredits: r.holdsCredits })',
    to: '      contentFor(first, { holdsCredits: false })',
  },
  {
    name: 'the check-in offers a pack to an account holding a partly-spent one',
    file: 'lib/checkin-campaign.ts',
    from: "    variant: !r.holds_lot\n      ? 'no-credits'",
    to: "    variant: r.spent_lot\n      ? 'no-credits'",
  },
  {
    name: 'a pause switch that cannot be read lets the campaign keep sending',
    file: 'lib/checkin-campaign.ts',
    from: "    console.error('check-in pause check failed, refusing to send:', error);\n    return true;",
    to: "    console.error('check-in pause check failed:', error);\n    return false;",
  },
  {
    name: 'the campaign selects its recipients before checking the pause switch',
    file: 'lib/checkin-campaign.ts',
    from: '  if (await isPaused()) {\n    outcome.paused = true;\n    return outcome;\n  }',
    to: '',
  },
  {
    name: 'the check-in ledger row is written after the send, so it records a race (Bugbot, 2026-08-27)',
    file: 'lib/checkin-campaign.ts',
    from: '    if (claim.rows.length === 0) {\n      outcome.claimedElsewhere += 1;\n      continue;\n    }',
    to: '',
  },
  {
    name: 'an unredeemed check-in claim is never freed, costing that account its email',
    file: 'lib/checkin-campaign.ts',
    from: '  outcome.reclaimed = await reclaimStaleCheckinClaims();',
    to: '',
  },
  {
    name: 'the check-in heartbeat reports ok while every send failed',
    file: 'app/api/cron/checkin-nonbuyers/route.ts',
    from: 'ok: outcome.failed === 0,',
    to: 'ok: true,',
  },
  {
    name: 'the health pane stops expecting the check-in, so its silence is invisible',
    file: 'app/api/admin/health/dependencies/route.ts',
    from: "    subtype: 'checkin_nonbuyers',",
    to: "    subtype: 'checkin_nonbuyers_unlisted',",
  },
  {
    name: 'the check-in cron drops its secret, so anyone can trigger a send',
    file: 'app/api/cron/checkin-nonbuyers/route.ts',
    from: '  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {',
    to: '  if (false && authHeader !== `Bearer ${cronSecret}`) {',
  },
  {
    name: 'the plain sender stops requiring a working unsubscribe',
    file: 'lib/email.ts',
    from: "  const unsub = unsubscribeUrl(options.to);\n  if (!unsub) {\n    console.error('EMAIL_UNSUBSCRIBE_SECRET missing: plain send refused');\n    return { success: false, error: 'Unsubscribe secret not configured' };\n  }",
    to: "  const unsub = unsubscribeUrl(options.to) ?? '';",
  },
  {
    name: 'the Stripe pack grant stops booking the sale',
    file: 'lib/credits.ts',
    from: "    await bookSale(userId, pack, amountCents, 'stripe', stripePaymentId);\n",
    to: '',
  },
  {
    name: 'the onchain pack grant stops booking the sale',
    file: 'lib/credits.ts',
    from: "    await bookSale(userId, pack, amountCents, 'x402', settlementId, client);\n",
    to: '',
  },
  {
    name: 'the Stripe pack grant stops recording its rail',
    file: 'lib/credits.ts',
    from: "      rail: 'stripe',\n",
    to: '',
  },
  {
    name: "the browser input-source allowlist lets any string through, 'api' included",
    file: 'lib/history.ts',
    from: '  return (BROWSER_INPUT_SOURCES as readonly unknown[]).includes(value)\n',
    to: "  return typeof value === 'string'\n",
  },
  {
    name: 'the browser job route takes its inputSource straight from the body',
    file: 'app/api/jobs/route.ts',
    from: '        : browserInputSource(inputSource),\n',
    to: '        : inputSource,\n',
  },
  {
    name: 'an onchain buyer’s referrer is kept whole, query string and all',
    file: 'lib/buyer-client.ts',
    from: "    referrer: referrerHost(headers.get('referer'), SELF_HOST),\n",
    to: "    referrer: headers.get('referer'),\n",
  },
  {
    name: 'a buyer’s user agent is kept unmasked',
    file: 'lib/buyer-client.ts',
    from: '  const cleaned = redact(printable).slice(0, USER_AGENT_MAX_LENGTH).trim();\n',
    to: '  const cleaned = printable.slice(0, USER_AGENT_MAX_LENGTH).trim();\n',
  },
  {
    name: 'a buyer’s user agent is kept at any length',
    file: 'lib/buyer-client.ts',
    from: '  const cleaned = redact(printable).slice(0, USER_AGENT_MAX_LENGTH).trim();\n',
    to: '  const cleaned = redact(printable).trim();\n',
  },
  {
    name: 'a buyer’s user agent keeps its control characters, so it can forge a log line',
    file: 'lib/buyer-client.ts',
    from: "    .replace(/[^\\x20-\\x7e]+/g, ' ')\n",
    to: '',
  },
  {
    name: 'the onchain grant is not handed the client',
    file: 'app/api/x402/buy/route.ts',
    from: '      quantity,\n      client\n    );\n',
    to: '      quantity\n    );\n',
  },
  {
    name: 'the onchain sale event drops its client',
    file: 'lib/credits.ts',
    from: "    await bookSale(userId, pack, amountCents, 'x402', settlementId, client);\n",
    to: "    await bookSale(userId, pack, amountCents, 'x402', settlementId);\n",
  },
  {
    name: 'the sale is left floating, so a serverless runtime may discard it',
    file: 'lib/credits.ts',
    from: "    await bookSale(userId, pack, amountCents, 'stripe', stripePaymentId);",
    to: "    bookSale(userId, pack, amountCents, 'stripe', stripePaymentId);",
  },

  {
    name: 'a chain loses its mark, so the tile renders empty',
    file: 'components/ui/chain-marks.tsx',
    from: '  robinhood: RobinhoodMark,',
    to: '',
  },
  {
    name: 'the Base mark is put on a plate and rounded like the others',
    file: 'components/ui/chain-marks.tsx',
    from: '      <path\n        fill="#00F"',
    to: '      <rect width="24" height="24" rx="6" fill="#00F" />\n      <path\n        fill="#00F"',
  },
  {
    name: 'a plate is rounded but its clip is not, so the mark spills the corners',
    file: 'components/ui/chain-marks.tsx',
    from: '        <clipPath id={`arbitrum-one__a-${uid}`}>\n          <rect width="24" height="24" rx="6" />',
    to: '        <clipPath id={`arbitrum-one__a-${uid}`}>\n          <rect width="24" height="24" />',
  },

  {
    name: 'attribution is collected without the policy saying so',
    file: 'app/privacy/page.tsx',
    from: 'Where you arrived from.',
    to: 'How you found us.',
  },

  {
    name: 'the referrer is stored whole, query string and all',
    file: 'lib/first-touch.ts',
    from: '    host = new URL(referrer).hostname.toLowerCase();',
    to: '    host = referrer.toLowerCase();',
  },
  {
    name: 'a self-referral counts as an acquisition',
    file: 'lib/first-touch.ts',
    from: '  if (bare === self) return null;',
    to: '  if (false) return null;',
  },
  {
    name: 'campaign tags stop being sanitised',
    file: 'lib/first-touch.ts',
    from: "    .replace(/[^a-z0-9._-]/g, '')\n    .slice(0, TAG_MAX_LENGTH);",
    to: '    .slice(0, TAG_MAX_LENGTH);',
  },
  {
    name: 'the origin summary loses its length bound',
    file: 'lib/first-touch.ts',
    from: '  return summary.slice(0, ACQUISITION_MAX_LENGTH);',
    to: '  return summary;',
  },
  {
    name: 'a posted acquisition is trusted as sent',
    file: 'lib/first-touch.ts',
    from: "    .replace(/[^a-z0-9._:/-]/g, '')\n    .slice(0, ACQUISITION_MAX_LENGTH);",
    to: '    .slice(0, ACQUISITION_MAX_LENGTH);',
  },
  {
    name: 'attribution is written into the x402 rail column (Bugbot, 2026-08-25)',
    file: 'lib/access.ts',
    from: '.values({ email: normalizedEmail, acquisition: acquisition ?? null })',
    to: '.values({ email: normalizedEmail, origin: acquisition ?? null })',
  },
  {
    name: 'the free allowance stops keying on the rail column',
    file: 'lib/credits.ts',
    from: "if (account?.origin === 'x402') {",
    to: 'if (false) {',
  },
  {
    name: 'last touch wins, so every login rewrites the acquisition source',
    file: 'lib/access.ts',
    from: '  if (existing) return existing;',
    to: '  if (existing) {\n    await db.update(users).set({ acquisition: acquisition ?? null });\n    return existing;\n  }',
  },
  {
    name: 'the origin never travels with the token, so verify sees nothing',
    file: 'lib/auth.ts',
    from: '      acquisition: acquisition\n        ? acquisition.slice(0, ACQUISITION_MAX_LENGTH)\n        : null,',
    to: '',
  },

  {
    name: 'both networks get the coverage excuse again (Bugbot, 2026-08-25)',
    file: 'lib/reverse-access.ts',
    from: '    return `No wallet in the index is attested to this ${network} handle. ${MISS_EXPLANATION[platform]}`;',
    to: '    return `No wallet in the index is attested to this ${network} handle. That is a fact about our coverage, not about the account.`;',
  },
  {
    name: 'the two networks swap their miss explanations',
    file: 'lib/reverse-access.ts',
    from: '    return `No wallet in the index is attested to this ${network} handle. ${MISS_EXPLANATION[platform]}`;',
    to: "    return `No wallet in the index is attested to this ${network} handle. ${MISS_EXPLANATION[platform === 'twitter' ? 'farcaster' : 'twitter']}`;",
  },
  {
    name: 'the empty state goes back to its own copy of the Farcaster sentence',
    file: 'components/ReverseLookup.tsx',
    from: '            MISS_EXPLANATION.farcaster',
    to: "            'Farcaster coverage is complete, so this account genuinely has no addresses attached.'",
  },

  {
    name: 'the locked branch returns rows it sliced instead of never reading them',
    file: 'app/api/reverse/route.ts',
    from: '  if (!entitled) {\n    return NextResponse.json(lockedReverseBody(platform, handle, totalCount));\n  }',
    to: '',
  },
  {
    name: 'the free branch loses its rate limit, so the count enumerates the index',
    file: 'lib/ip-rate-limiter.ts',
    from: "  '/api/reverse': { limit: 60, windowHours: 1 },",
    to: '',
  },
  {
    name: 'the limiter is registered but the route stops calling it',
    file: 'app/api/reverse/route.ts',
    from: "const rate = await checkIpRateLimit(getClientIp(request), '/api/reverse');",
    to: 'const rate = { allowed: true, retryAfter: 0 };',
  },
  {
    name: 'a locked body leaks one address as a taste',
    file: 'lib/reverse-access.ts',
    from: '    results: [],',
    to: "    results: ['0x699727f9e01a822efdcf7333073f0461e5914b4e'] as never[],",
  },
  {
    name: 'the count is zeroed, so the free half stops being worth anything',
    file: 'lib/reverse-access.ts',
    from: '      total_count: Math.max(0, Math.trunc(totalCount) || 0),',
    to: '      total_count: 0,',
  },
  {
    name: 'the endpoint goes back to refusing anonymous callers',
    file: 'app/api/reverse/route.ts',
    from: '  const session = token ? await validateSession(token) : { user: null };',
    to: "  if (!token) return NextResponse.json({ error: 'Sign in to use reverse lookup' }, { status: 401 });\n  const session = await validateSession(token);",
  },

  {
    name: 'the exclusion list stops normalising case, so a contract slips back in',
    file: 'scripts/concierge-filters.ts',
    from: "const key = raw.trim().toLowerCase().replace(/^@+/, '');",
    to: 'const key = raw.trim();',
  },
  {
    name: 'only the contract counts as an identity, so a handle repeats',
    file: 'scripts/concierge-filters.ts',
    from: 'for (const identity of [\n    candidate.address,\n    candidate.handle,\n    candidate.name,\n  ]) {',
    to: 'for (const identity of [candidate.address]) {',
  },
  {
    name: 'an empty exclusion entry becomes a key that matches nothing safely',
    file: 'scripts/concierge-filters.ts',
    from: '    if (key) out.add(key);',
    to: '    out.add(String(part).toLowerCase());',
  },
  {
    name: 'exclusion runs before dedupe, so the merged copy survives',
    file: 'scripts/concierge-signals.ts',
    from: 'const fresh = [...best.values()].filter((c) => !isExcluded(c, excluded));',
    to: 'const fresh = [...best.values()];',
  },
  {
    name: 'the shortlist is sliced from the unfiltered set',
    file: 'scripts/concierge-signals.ts',
    from: 'const ranked = fresh.slice(0, limit);',
    to: 'const ranked = [...best.values()].slice(0, limit);',
  },

  {
    name: 'the Farcaster lane stops filtering by age (shipped, found 2026-08-25)',
    file: 'scripts/concierge-signals.ts',
    from: 'const ts = freshCastTime(c.timestamp, now, FARCASTER_MAX_AGE_DAYS);',
    to: "const ts =\n          typeof c.timestamp === 'number' ? new Date(c.timestamp) : null;",
  },
  {
    name: 'the lane keeps calling the gate but ignores the refusal',
    file: 'scripts/concierge-signals.ts',
    from: 'if (!ts) {\n          stale += 1;\n          continue;\n        }',
    to: 'if (!ts) {\n          stale += 1;\n        }',
  },
  {
    name: 'a missing timestamp reads as fresh',
    file: 'scripts/concierge-filters.ts',
    from: "if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;",
    to: "if (typeof raw !== 'number') return now.getTime();",
  },
  {
    name: 'the age window is compared the wrong way round',
    file: 'scripts/concierge-filters.ts',
    from: 'if (age > maxAgeDays * 24 * 60 * 60 * 1000) return null;',
    to: 'if (age < maxAgeDays * 24 * 60 * 60 * 1000) return null;',
  },
  {
    name: 'a far-future timestamp is accepted',
    file: 'scripts/concierge-filters.ts',
    from: 'if (age < -FUTURE_SKEW_MS) return null;',
    to: 'if (false) return null;',
  },
  {
    name: 'the gate refuses everything, so every refusal assertion passes',
    file: 'scripts/concierge-filters.ts',
    from: '  return new Date(raw);',
    to: '  return null;',
  },

  {
    name: 'the naive Drizzle code check (shipped, found 2026-08-25)',
    file: 'lib/credits.ts',
    from: "if ((e as { code?: unknown }).code === '23505') return true;",
    to: 'if (false) return true;',
  },
  {
    name: 'settlementIdFor stops lowercasing',
    file: 'lib/x402.ts',
    from: 'return `${BASE_MAINNET}:${from}:${nonce}`;',
    to: 'return `${BASE_MAINNET}:${String(auth?.from)}:${nonce}`;',
  },
  {
    name: 'settlementIdFor tolerates a missing nonce',
    file: 'lib/x402.ts',
    from: 'if (!from || !nonce) return null;',
    to: 'if (!from) return null;',
  },
  {
    name: 'the recovery HMAC stops covering issuedAt',
    file: 'lib/x402-recovery.ts',
    from: '.update(`${wallet.toLowerCase()}:${issuedAt}`)',
    to: '.update(`${wallet.toLowerCase()}`)',
  },
  {
    name: 'the challenge TTL check is dropped',
    file: 'lib/x402-recovery.ts',
    from: 'if (!Number.isFinite(age) || age < 0 || age > CHALLENGE_TTL_MS) {',
    to: 'if (false) {',
  },
  {
    name: 'the future-date refusal is dropped',
    file: 'lib/x402-recovery.ts',
    from: 'if (!Number.isFinite(age) || age < 0 || age > CHALLENGE_TTL_MS) {',
    to: 'if (!Number.isFinite(age) || age > CHALLENGE_TTL_MS) {',
  },
  {
    name: 'the challenge signature check is dropped',
    file: 'lib/x402-recovery.ts',
    from: "return valid ? { ok: true } : { ok: false, reason: 'bad_signature' };",
    to: 'return { ok: true };',
  },
  {
    name: 'the token comparison is dropped',
    file: 'lib/x402-recovery.ts',
    from: 'if (a.length !== b.length || !timingSafeEqual(a, b)) {',
    to: 'if (false) {',
  },
  {
    name: 'the zero-cost gate starts refusing the free endpoints again',
    file: 'lib/api-auth.ts',
    from: 'if (credits > 0 && balance.available <= 0) {',
    to: 'if (balance.available <= 0) {',
  },
  {
    name: 'the balance gate is deleted and metered calls run at zero balance',
    file: 'lib/api-auth.ts',
    from: 'if (credits > 0 && balance.available <= 0) {',
    to: 'if (false) {',
  },
  {
    name: 'the local signed-amount assertion is deleted, trusting the facilitator alone',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (!signedMatches) {',
    to: '  if (false) {',
  },
  {
    name: 'the wholesale reissue answers a proof that failed',
    file: 'app/api/x402/recover/route.ts',
    from: '  if (!proof.ok) {',
    to: '  if (false) {',
  },
  {
    name: 'the wholesale reissue stops spending the challenge first',
    file: 'app/api/x402/recover/route.ts',
    from: '  if (!(await consumeChallenge(token, wallet, issuedAt))) {',
    to: '  if (false) {',
  },
  {
    name: 'the wholesale revoke loses its owner scope, revoking every account at once',
    file: 'lib/api-keys.ts',
    from: 'WHERE user_id = ${userId} AND is_active = true AND revoked_at IS NULL AND oauth_grant_id IS NULL',
    to: 'WHERE is_active = true AND revoked_at IS NULL AND oauth_grant_id IS NULL',
  },
  {
    name: 'the wholesale revoke sweeps up OAuth grant rows as a side effect',
    file: 'lib/api-keys.ts',
    from: 'WHERE user_id = ${userId} AND is_active = true AND revoked_at IS NULL AND oauth_grant_id IS NULL',
    to: 'WHERE user_id = ${userId} AND is_active = true AND revoked_at IS NULL',
  },
  {
    name: 'the Agent pack leaks into PACKS, reaching Stripe checkout',
    file: 'lib/packs.ts',
    from: 'export const PACKS: Record<PackId, Pack> = {',
    to: "export const PACKS: Record<string, Pack> = { agent: { id: 'agent' as PackId, name: 'Agent', priceCents: 100, matches: 12, fits: 'x', priceEnvVar: 'X' },",
  },
  {
    // Every one of these four is a price that renders correctly, sells
    // correctly and is wrong. They exist because three call sites find a pack
    // by walking PACK_IDS, and seven pages publish PACK_IDS[0] as the entry
    // price, on four properties nobody had written down.
    name: 'the cheapest pack undercuts the next rung per match',
    file: 'lib/packs.ts',
    from: '    priceCents: 2900,\n    matches: 250,',
    to: '    priceCents: 1500,\n    matches: 250,',
  },
  {
    name: 'the pack every surface calls the entry price is not the cheapest',
    file: 'lib/packs.ts',
    from: '    priceCents: 2900,\n    matches: 250,',
    to: '    priceCents: 10000,\n    matches: 250,',
  },
  {
    name: 'PACK_IDS stops ascending, so the pack finder recommends too large a pack',
    file: 'lib/packs.ts',
    from: '    matches: 250,\n    // ~1,055 wallets',
    to: '    matches: 2000,\n    // ~1,055 wallets',
  },
  {
    name: 'two packs resolve to the same Stripe price (the env var copy-paste)',
    file: 'lib/packs.ts',
    from: "    priceEnvVar: 'STRIPE_PRICE_PACK_TRIAL',",
    to: "    priceEnvVar: 'STRIPE_PRICE_PACK_CAMPAIGN',",
  },
  {
    // A working email, a working link, and the wrong shelf. Nothing else in
    // the repo can see it, which is why it is asserted rather than reviewed.
    name: 'the sales email goes back to naming a rung by hand',
    file: 'lib/welcome-sequence.ts',
    from: 'const ENTRY_PACK = PACKS[PACK_IDS[0]];',
    to: 'const ENTRY_PACK = PACKS.index;',
  },

  // --- the starter collection ---------------------------------------------

  {
    name: 'the starter link accepts any chain, not only a supported one',
    file: 'lib/starter-collections.ts',
    from: 'if (!SUPPORTED_CHAINS.includes(chain as SupportedChain)) return null;',
    to: '',
  },
  {
    name: 'the starter link accepts a malformed address',
    file: 'lib/starter-collections.ts',
    from: 'if (!/^0x[a-fA-F0-9]{40}$/.test(rawAddress)) return null;',
    to: '',
  },
  {
    // Not a reorder: the gate is removed outright, which is the form the naive
    // index comparison used to pass over, because indexOf answers -1 for an
    // identifier that is gone and -1 sorts before everything.
    name: 'the seeded-contract gate is dropped, so any contract can be expanded',
    file: 'lib/starter-collections.ts',
    from: '  const collection = await getHolderCollection(link.chain, link.address);\n  if (!collection) return null;',
    to: '  const collection = { name: link.address, symbol: null, address: link.address };',
  },
  {
    name: 'a starter run is sized to take the whole free allowance',
    file: 'lib/starter-collections.ts',
    from: 'export const STARTER_WALLET_CAP = Math.round(FREE_MATCHES_PER_WINDOW / 4);',
    to: 'export const STARTER_WALLET_CAP = FREE_MATCHES_PER_WINDOW;',
  },
  {
    // The mutation the first version of that assertion passed over: the call
    // stays, only the refusal goes, and `collection?.` keeps it compiling.
    name: 'the seeded-contract lookup is kept but its refusal is deleted',
    file: 'lib/starter-collections.ts',
    from: '  const collection = await getHolderCollection(link.chain, link.address);\n  if (!collection) return null;',
    to: '  const collection = await getHolderCollection(link.chain, link.address);',
  },
  {
    name: 'a collection run takes the caller’s wallets instead of the seeded list',
    file: 'app/api/jobs/route.ts',
    from: 'const wallets = starter ? starter.wallets : body.wallets;',
    to: 'const wallets = body.wallets ?? starter?.wallets;',
  },
  {
    // Anchored on the list's new last entry plus the declaration after it:
    // BACKUP_TABLES gained 'suppressed_identifiers' with removal stage 1, so
    // the old `'credit_ledger',\n];` anchor stopped matching, and both
    // arrays now end with the same entry, so the trailing context is what
    // keeps this applying to the dump list and not the read-only list.
    name: 'BACKUP_TABLES diverges from the pg_dump list',
    file: 'scripts/migrate-grant-readonly.ts',
    from: "  'sanctions_freeze_releases',\n];\n\nconst GRANTS",
    to: "  'sanctions_freeze_releases',\n  'x402_recovery_redemptions',\n];\n\nconst GRANTS",
  },

  // --- the MCP server's OAuth flow ----------------------------------------

  {
    name: 'the loopback match drops the path, so any path on a declared loopback host works',
    file: 'lib/oauth/clients.ts',
    from: "  return `http://${m[1]}${m[3] ?? ''}`;",
    to: '  return `http://${m[1]}`;',
  },
  {
    name: 'the loopback match ignores a query, so a smuggled state parameter rides along',
    file: 'lib/oauth/clients.ts',
    from: '(?::(\\d{1,5}))?(\\/[^#]*)?$/;',
    to: '(?::(\\d{1,5}))?(\\/[^?#]*)?(?:\\?[^#]*)?$/;',
  },
  {
    name: 'the consent screen names the first registered host, not the reply host of the request',
    file: 'lib/oauth/clients.ts',
    from: '    reply = new URL(redirectUri);',
    to: '    reply = new URL(client.redirectUris[0] ?? redirectUri);',
  },
  {
    name: 'any https origin is trusted for automatic error and decline redirects',
    file: 'lib/oauth/clients.ts',
    from: '      TRUSTED_REDIRECT_ORIGINS.includes(u.origin)',
    to: '      true',
  },
  {
    name: 'the consent view is built from the registered list, not the pending request',
    file: 'app/oauth/authorize/page.tsx',
    from: 'consentView(client, pending.redirectUri)',
    to: 'consentView(client, client.redirectUris[0])',
  },
  {
    name: 'the consent screen stops re-checking the redirect before it is shown',
    file: 'app/oauth/authorize/page.tsx',
    from: '  if (!redirectUriAllowed(pending.redirectUri, client.redirectUris)) {',
    to: '  if (false) {',
  },
  {
    name: 'an error is redirected to any declared address, vetted or not',
    file: 'app/oauth/authorize/page.tsx',
    from: '    if (redirectIsTrusted(redirectUri)) {',
    to: '    if (true) {',
  },
  {
    name: 'the loopback warning is never shown',
    file: 'app/oauth/authorize/ConsentScreen.tsx',
    from: '        {local && (',
    to: '        {false && (',
  },
  {
    name: 'a decline writes a nearby column instead, so the request stays pending and a reload can approve it',
    file: 'lib/oauth/requests.ts',
    from: '    .set({ codeHash: `declined:${id}`, expiresAt: sql`now()` })',
    to: '    .set({ codeExpiresAt: sql`now()` })',
  },
  {
    name: 'a decline that lost the race to an approval still reports declined',
    file: 'app/api/oauth/authorize/route.ts',
    from: '    if (!(await declineRequest(pending.id))) {',
    to: '    if (!(await declineRequest(pending.id)) && false) {',
  },
  {
    name: 'the loopback key drops the host, so a declared localhost admits 127.0.0.1 and [::1]',
    file: 'lib/oauth/clients.ts',
    from: "  return `http://${m[1]}${m[3] ?? ''}`;",
    to: "  return `http://loopback${m[3] ?? ''}`;",
  },
  {
    name: 'the loopback rule stops parsing, so a port past 65535 passes the gate and crashes later',
    file: 'lib/oauth/clients.ts',
    from: '  try {\n    new URL(uri);\n  } catch {\n    return null;\n  }\n',
    to: '',
  },
  {
    name: 'userinfo on the trusted origin itself is trusted for automatic redirects',
    file: 'lib/oauth/clients.ts',
    from: '      !u.username &&\n      !u.password &&\n',
    to: '',
  },
  {
    name: 'https loopback aliases stop being marked local, so no warning is shown',
    file: 'lib/oauth/clients.ts',
    from: '  const local = isLoopbackRedirect(redirectUri) || isLocalHostname(replyHost);',
    to: '  const local = isLoopbackRedirect(redirectUri);',
  },
  {
    name: 'a registered loopback client is named by what it calls itself',
    file: 'lib/oauth/clients.ts',
    from: "        ? 'An application on this computer'",
    to: "        ? (client.claimedName ?? 'An application on this computer')",
  },
  {
    name: 'the connection label puts the self-declared name first again',
    file: 'lib/oauth/clients.ts',
    from: '      ? `${client.displayHost} (calls itself ${client.claimedName})`',
    to: '      ? `${client.claimedName} (${client.displayHost})`',
  },
  {
    name: "a registered client's label uses the name it gave itself",
    file: 'lib/oauth/clients.ts',
    from: "  return `${reply ?? 'an unverified application'} (unverified)`;",
    to: "  return `${client.claimedName ?? reply ?? 'an unverified application'} (unverified)`;",
  },
  {
    name: 'a self-declared name is no longer capped',
    file: 'lib/oauth/clients.ts',
    from: '    .slice(0, 60)',
    to: '    .slice(0, 600)',
  },
  {
    name: 'a metadata document may declare a redirect with a fragment or userinfo again',
    file: 'lib/oauth/clients.ts',
    from: '  if (candidate.hash || candidate.username || candidate.password) {',
    to: '  if (false) {',
  },
  {
    name: 'repeated parameters stop being found',
    file: 'lib/oauth/params.ts',
    from: '  return ONCE_PARAMS.find((key) => Array.isArray(params[key])) ?? null;',
    to: '  return null;',
  },
  {
    name: 'only the first requested resource is checked',
    file: 'lib/oauth/params.ts',
    from: '  return values.every((r) => sameResource(r, ours));',
    to: '  return values.slice(0, 1).every((r) => sameResource(r, ours));',
  },
  {
    name: 'the loopback warning is shown only to verified clients, so MCP Inspector loses it',
    file: 'app/oauth/authorize/ConsentScreen.tsx',
    from: '        {local && (',
    to: '        {local && verified && (',
  },
  {
    name: 'the loopback warning names the client by the name a document claimed',
    file: 'app/oauth/authorize/ConsentScreen.tsx',
    from: 'can ask in ${subject}’s name.',
    to: 'can ask in ${claimedName ?? subject}’s name.',
  },
  {
    name: 'the page overrides the consent subject with the self-declared name',
    file: 'app/oauth/authorize/page.tsx',
    from: '        {...view}\n',
    to: '        {...view}\n        subject={client.claimedName ?? view.subject}\n',
  },
  {
    name: 'a decline is redirected to an untrusted callback',
    file: 'app/api/oauth/authorize/route.ts',
    from: '    if (!redirectIsTrusted(pending.redirectUri)) {',
    to: '    if (false) {',
  },
  {
    name: 'a loopback redirect matches any other loopback redirect',
    file: 'lib/oauth/clients.ts',
    from: '  if (declared.includes(requested)) return true;',
    to: '  if (declared.includes(requested) || isLoopbackRedirect(requested)) return true;',
  },
  {
    name: 'the sign-in return path accepts a protocol-relative URL',
    file: 'lib/auth.ts',
    from: 'const RETURN_PATH = /^\\/oauth\\/authorize\\?req=[A-Za-z0-9-]{36}$/;',
    to: 'const RETURN_PATH = /oauth\\/authorize/;',
  },
  {
    name: 'the metadata stops advertising client_id metadata documents, silently forcing registration on every connection',
    file: 'lib/oauth/metadata.ts',
    from: '    client_id_metadata_document_supported: true,',
    to: '    client_id_metadata_document_supported: false,',
  },
  {
    name: 'the token endpoint advertises client_secret_basic, which no client here can use',
    file: 'lib/oauth/metadata.ts',
    from: "    token_endpoint_auth_methods_supported: ['none'],",
    to: "    token_endpoint_auth_methods_supported: ['client_secret_basic'],",
  },
  {
    name: 'the plain PKCE method is advertised alongside S256',
    file: 'lib/oauth/metadata.ts',
    from: "    code_challenge_methods_supported: ['S256'],",
    to: "    code_challenge_methods_supported: ['S256', 'plain'],",
  },
  {
    name: 'the 401 points at a metadata path that has no rewrite',
    file: 'lib/oauth/metadata.ts',
    from: '    `resource_metadata="${getSiteUrl()}/.well-known/oauth-protected-resource/api/mcp"`',
    to: '    `resource_metadata="${getSiteUrl()}/.well-known/oauth-protected-resource/mcp"`',
  },
  {
    name: 'the PKCE transform stops hashing, so the challenge is the verifier',
    file: 'lib/oauth/requests.ts',
    from: "  return createHash('sha256').update(verifier).digest('base64url');",
    to: '  return verifier;',
  },
  {
    name: 'the PKCE comparison always succeeds',
    file: 'lib/oauth/requests.ts',
    from: '  return timingSafeEqual(computed, stored);',
    to: '  return true;',
  },
  {
    name: 'the client_id host check stops refusing link-local, reaching cloud metadata',
    file: 'lib/oauth/clients.ts',
    from: "  ['169.254.0.0', 16],\n",
    to: '',
  },
  {
    name: 'the client_id host check refuses 172.15 and 172.32 as well, an off-by-one on the private block',
    file: 'lib/oauth/clients.ts',
    from: "  ['172.16.0.0', 12],",
    to: "  ['172.0.0.0', 8],",
  },
  {
    name: 'a mixed batch skips the credential challenge by appending a handshake method',
    file: 'lib/mcp-gate.ts',
    from: '  return methods.some((method) => METERED_METHODS.has(method));',
    to: '  return methods.every((method) => METERED_METHODS.has(method));',
  },
  {
    name: 'a mixed batch skips the IP limit by appending a tool call',
    file: 'lib/mcp-gate.ts',
    from: '  return methods.every((method) => METERED_METHODS.has(method));',
    to: '  return methods.some((method) => METERED_METHODS.has(method));',
  },
  {
    name: 'the OAuth access-token prefix drifts from the one validateApiKey accepts',
    file: 'lib/oauth/grants.ts',
    from: "export const ACCESS_TOKEN_PREFIX = 'wts_mcp_';",
    to: "export const ACCESS_TOKEN_PREFIX = 'wts_oauth_';",
  },
  {
    name: 'the key cap counts OAuth access tokens, revoking a dashboard key on connect',
    file: 'lib/api-keys.ts',
    from: '        AND oauth_grant_id IS NULL\n',
    to: '',
  },
  {
    name: 'the key list shows OAuth access tokens, offering a revoke button that achieves nothing',
    file: 'lib/api-keys.ts',
    from: '.where(and(eq(apiKeys.userId, userId), isNull(apiKeys.oauthGrantId)))',
    to: '.where(eq(apiKeys.userId, userId))',
  },
  {
    name: "the session cookie becomes sameSite none, removing the consent screen's only CSRF defence",
    file: 'lib/auth.ts',
    from: "  sameSite: 'lax' as const,",
    to: "  sameSite: 'none' as const,",
  },
  {
    // Same re-anchoring as the BACKUP_TABLES divergence mutation above: the
    // dump list's last entry is now 'suppressed_identifiers'.
    name: 'a grant table joins the nightly dump, so a restore resurrects a revoked connection',
    file: 'scripts/migrate-grant-readonly.ts',
    from: "  'sanctions_freeze_releases',\n];\n\nconst GRANTS",
    to: "  'sanctions_freeze_releases',\n  'oauth_grants',\n];\n\nconst GRANTS",
  },
  {
    name: 'a refresh rotates in its own statement again, so a failed mint burns the token',
    file: 'lib/oauth/grants.ts',
    from: '  const rotated = await rotateAndMint({',
    to: '  await db.update(oauthGrants).set({ previousRefreshTokenHash: hash }).where(eq(oauthGrants.refreshTokenHash, hash));\n  const rotated = await rotateAndMint({',
  },
  {
    name: 'a refresh retires the access tokens of every grant, not the one it rotated',
    file: 'lib/oauth/grants.ts',
    from: '      WHERE oauth_grant_id IN (SELECT id FROM rotated) AND revoked_at IS NULL',
    to: '      WHERE oauth_grant_id IS NOT NULL AND revoked_at IS NULL',
  },
  {
    name: 'the rotation stops re-checking the client, so the binding fails under a race',
    file: 'lib/oauth/grants.ts',
    from: '        AND (${input.clientId}::text IS NULL OR client_id = ${input.clientId})\n',
    to: '',
  },
  {
    name: 'a refresh from another client is accepted',
    file: 'lib/oauth/grants.ts',
    from: '  if (input.clientId !== null && input.clientId !== row.clientId) {',
    to: '  if (false) {',
  },
  {
    name: 'a grant made for another server can still be refreshed',
    file: 'lib/oauth/grants.ts',
    from: "  if (!isOurResource(row.resource)) {\n    return { ok: false, reason: 'wrong_grant_resource' };",
    to: "  if (false) {\n    return { ok: false, reason: 'wrong_grant_resource' };",
  },
  {
    name: 'a refresh naming another resource is accepted',
    file: 'lib/oauth/grants.ts',
    from: '  if (!resourcesAreOurs(input.resources, row.resource!)) {',
    to: '  if (false) {',
  },
  {
    name: 'the MCP gate accepts a token issued for another server',
    file: 'lib/oauth/grants.ts',
    from: "  if (!isOurResource(row.resource)) {\n    return { ok: false, reason: 'audience' };",
    to: "  if (false) {\n    return { ok: false, reason: 'audience' };",
  },
  {
    name: 'a refresh that fails inside answers a bare 500 again',
    file: 'app/api/oauth/token/route.ts',
    from: "    { status: 503, headers: { ...NO_STORE, 'Retry-After': '5' } }",
    to: '    { status: 500, headers: NO_STORE }',
  },
  {
    name: 'the refresh drops the client_id it was sent',
    file: 'app/api/oauth/token/route.ts',
    from: "    clientId: form.get('client_id') || null,",
    to: '    clientId: null,',
  },
  {
    name: 'a wrong requested resource answers invalid_grant, not invalid_target',
    file: 'app/api/oauth/token/route.ts',
    from: "    if (result.reason === 'wrong_resource') {",
    to: '    if (false) {',
  },
  {
    name: 'a resource with a fragment is accepted',
    file: 'lib/oauth/params.ts',
    from: "      !requested.includes('#') &&\n",
    to: '',
  },
  {
    name: 'a refresh checks only the first resource value, so ours plus another server gets tokens',
    file: 'app/api/oauth/token/route.ts',
    from: "    resources: form.getAll('resource'),",
    to: "    resources: form.getAll('resource').slice(0, 1),",
  },
  {
    name: 'a bare trailing # passes the fragment rule again',
    file: 'lib/oauth/params.ts',
    from: "      !requested.includes('#') &&",
    to: '      !new URL(requested).hash &&',
  },
  {
    name: 'an empty client_id on a refresh counts as a client named nothing',
    file: 'app/api/oauth/token/route.ts',
    from: "    clientId: form.get('client_id') || null,",
    to: "    clientId: form.get('client_id'),",
  },
  {
    name: 'a refresh without client_id is refused, so hosted Claude re-consents every hour',
    file: 'lib/oauth/grants.ts',
    from: '  if (input.clientId !== null && input.clientId !== row.clientId) {',
    to: "  if (input.clientId === null) return { ok: false, reason: 'wrong_client' };\n  if (input.clientId !== null && input.clientId !== row.clientId) {",
  },
  {
    name: 'an empty resource value is compared instead of counting as absent',
    file: 'lib/oauth/params.ts',
    from: "  return values.filter((v) => v !== '');",
    to: '  return values;',
  },
  {
    name: 'an empty resource at authorization is stored as an empty string',
    file: 'app/oauth/authorize/page.tsx',
    from: '    resource: resource || mcpResource(),',
    to: '    resource: resource ?? mcpResource(),',
  },
  {
    name: 'the code exchange compares the first resource by exact string again',
    file: 'app/api/oauth/token/route.ts',
    from: "    !resourcesAreOurs(form.getAll('resource'), row.resource)",
    to: "    form.get('resource') !== null &&\n    form.get('resource') !== row.resource",
  },
  {
    name: 'a repeated token parameter is no longer found',
    file: 'lib/oauth/params.ts',
    from: '  return TOKEN_ONCE_PARAMS.find((key) => form.getAll(key).length > 1) ?? null;',
    to: '  return null;',
  },
  {
    name: 'the token endpoint stops refusing a repeated parameter',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (repeated) {\n    return oauthError(',
    to: '  if (false) {\n    return oauthError(',
  },
  {
    name: 'the 503 drops Retry-After',
    file: 'app/api/oauth/token/route.ts',
    from: "    { status: 503, headers: { ...NO_STORE, 'Retry-After': '5' } }",
    to: '    { status: 503, headers: NO_STORE }',
  },
  {
    name: 'the pre-read stops matching the previous token, so a reuse is never revoked',
    file: 'lib/oauth/grants.ts',
    from: '  return sql`${oauthGrants.refreshTokenHash} = ${hash} OR ${oauthGrants.previousRefreshTokenHash} = ${hash} OR ${oauthGrants.refreshGraceHashes} @> ARRAY[${hash}]::text[]`;',
    to: '  return sql`${oauthGrants.refreshTokenHash} = ${hash}`;',
  },
  {
    name: 'the reuse and stale lookups swap columns, so a reuse answers expired and revokes nothing',
    file: 'lib/oauth/grants.ts',
    from: 'sql`${oauthGrants.previousRefreshTokenHash} = ${hash} OR ${oauthGrants.refreshGraceHashes} @> ARRAY[${hash}]::text[]`',
    to: 'sql`${oauthGrants.refreshTokenHash} = ${hash}`',
  },
  {
    name: 'a revoked grant can still be refreshed, and its new token works on /v1',
    file: 'lib/oauth/grants.ts',
    from: '        AND revoked_at IS NULL\n        AND refresh_expires_at > now()\n',
    to: '        AND refresh_expires_at > now()\n',
  },
  {
    name: 'an expired refresh token keeps working',
    file: 'lib/oauth/grants.ts',
    from: '        AND refresh_expires_at > now()\n',
    to: '',
  },
  {
    name: 'a refreshed access token lives as long as the refresh token',
    file: 'lib/oauth/grants.ts',
    from: '${CREDIT_API_PLAN}, now() + make_interval(secs => ${accessTtlS}), id\n      FROM rotated',
    to: '${CREDIT_API_PLAN}, now() + make_interval(secs => ${refreshTtlS}), id\n      FROM rotated',
  },
  {
    name: 'a JS Date expiry crosses into the rotation',
    file: 'lib/oauth/grants.ts',
    from: '          refresh_expires_at = now() + make_interval(secs => ${refreshTtlS}),',
    to: '          refresh_expires_at = ${new Date(Date.now() + REFRESH_TOKEN_TTL_MS)},',
  },
  {
    name: 'the rotation is split off as raw SQL before the statement',
    file: 'lib/oauth/grants.ts',
    from: '  const rotated = await rotateAndMint({',
    to: '  await db.execute(sql`UPDATE oauth_grants SET previous_refresh_token_hash = ${hash} WHERE refresh_token_hash = ${hash}`);\n  const rotated = await rotateAndMint({',
  },
  {
    name: 'isOurResource accepts any resource',
    file: 'lib/oauth/params.ts',
    from: '  return resource !== null && sameResource(resource, mcpResource());',
    to: '  return resource !== null;',
  },
  {
    name: 'isOurResource compares against the site, not the MCP endpoint, so every real grant fails',
    file: 'lib/oauth/params.ts',
    from: '  return resource !== null && sameResource(resource, mcpResource());',
    to: "  return resource !== null && sameResource(resource, mcpResource().replace(/\\/api\\/mcp$/, ''));",
  },
  {
    name: 'a probe with the wrong resource revokes the connection',
    file: 'lib/oauth/grants.ts',
    from: "  if (!resourcesAreOurs(input.resources, row.resource!)) {\n    return { ok: false, reason: 'wrong_resource' };",
    to: "  if (!resourcesAreOurs(input.resources, row.resource!)) {\n    await revokeGrant(row.id, 'probe');\n    return { ok: false, reason: 'wrong_resource' };",
  },
  {
    name: 'the two resource checks swap, so a grant for another server answers invalid_target',
    file: 'lib/oauth/grants.ts',
    from: "  if (!isOurResource(row.resource)) {\n    return { ok: false, reason: 'wrong_grant_resource' };\n  }\n  if (!resourcesAreOurs(input.resources, row.resource!)) {\n    return { ok: false, reason: 'wrong_resource' };\n  }",
    to: "  if (!resourcesAreOurs(input.resources, row.resource!)) {\n    return { ok: false, reason: 'wrong_resource' };\n  }\n  if (!isOurResource(row.resource)) {\n    return { ok: false, reason: 'wrong_grant_resource' };\n  }",
  },
  {
    name: 'the MCP gate lets an audience failure through',
    file: 'lib/mcp-gate.ts',
    from: "  if (cred.kind === 'dead-token') {",
    to: "  if (cred.kind === 'dead-token' && cred.reason !== 'audience') {",
  },
  {
    name: 'the code is spent before the exchange is validated (Bugbot, 2026-08-25)',
    file: 'app/api/oauth/token/route.ts',
    from: '  const loaded = await loadCode(code);',
    to: '  await redeemCode(code);\n  const loaded = await loadCode(code);',
  },
  {
    name: 'the PKCE check is dropped from the exchange',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (!pkceMatches(verifier, row.codeChallenge)) {',
    to: '  if (false) {',
  },
  {
    name: 'the client binding is dropped from the exchange',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (row.clientId !== clientId) {',
    to: '  if (false) {',
  },
  {
    name: 'redirect_uri is compared only when the caller supplies it (Bugbot, 2026-08-25)',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (redirectUri !== row.redirectUri) {',
    to: '  if (redirectUri !== null && redirectUri !== row.redirectUri) {',
  },
  {
    name: 'createGrant prunes again, so a lost approval revokes a live connection (Bugbot, 2026-08-25)',
    file: 'lib/oauth/grants.ts',
    from: '  return grant ?? null;',
    to: '  if (grant) await pruneGrants(input.userId);\n  return grant ?? null;',
  },
  {
    name: 'a lost approval leaves its grant behind, holding a slot in the cap',
    file: 'app/api/oauth/authorize/route.ts',
    from: "    await revokeGrant(grant.id, 'approval lost its race');\n",
    to: '',
  },
  {
    name: 'every failed consume is read as a replay, revoking on a clock race (Bugbot, 2026-08-25)',
    file: 'app/api/oauth/token/route.ts',
    from: "  if (spent.outcome === 'replayed') {",
    to: "  if (spent.outcome !== 'issued') {",
  },
  {
    name: 'the code is spent in its own statement again, so a failed mint burns it',
    file: 'lib/oauth/grants.ts',
    from: '  const spent = await spendAndMint({',
    to: '  await getDb()!.execute(sql`UPDATE oauth_authorization_requests SET consumed_at = now() WHERE code_hash = ${sha256(code)}`);\n  const spent = await spendAndMint({',
  },
  {
    name: 'an expired code can be spent',
    file: 'lib/oauth/grants.ts',
    from: '        AND code_expires_at > now()\n',
    to: '',
  },
  {
    name: 'a spent code can be spent again',
    file: 'lib/oauth/grants.ts',
    from: '        AND consumed_at IS NULL\n',
    to: '',
  },
  {
    name: 'a late code brings a revoked grant back to life',
    file: 'lib/oauth/grants.ts',
    from: '      WHERE id IN (SELECT grant_id FROM consumed) AND revoked_at IS NULL',
    to: '      WHERE id IN (SELECT grant_id FROM consumed)',
  },
  {
    name: 'every grant gets a refresh hash written, offline_access or not',
    file: 'lib/oauth/grants.ts',
    from: "      SET refresh_token_hash = CASE\n            WHEN ${OFFLINE_SCOPE} = ANY (string_to_array(scope, ' '))\n            THEN ${input.refreshHash} ELSE refresh_token_hash END,",
    to: '      SET refresh_token_hash = ${input.refreshHash},',
  },
  {
    name: 'a refresh token is handed out without offline_access',
    file: 'lib/oauth/grants.ts',
    from: '      refreshToken: spent.refreshed ? refreshToken : null,',
    to: '      refreshToken,',
  },
  {
    name: 'a code spent on a revoked grant drops out of the result and reads as a replay',
    file: 'lib/oauth/grants.ts',
    from: 'FROM consumed c LEFT JOIN granted g ON g.id = c.grant_id',
    to: 'FROM consumed c JOIN granted g ON g.id = c.grant_id',
  },
  {
    name: 'a code on a revoked grant is no longer told apart, so it throws into a 503',
    file: 'lib/oauth/grants.ts',
    from: "  if (!spent.grant_id) return { outcome: 'inactive' };\n",
    to: '',
  },
  {
    name: 'every unspent code is read as a replay',
    file: 'lib/oauth/grants.ts',
    from: '  if (!spent) return { outcome: await unspentCodeReason(code) };',
    to: "  if (!spent) return { outcome: 'replayed' };",
  },
  {
    name: 'the first access token lives as long as the refresh token',
    file: 'lib/oauth/grants.ts',
    from: '${CREDIT_API_PLAN}, now() + make_interval(secs => ${accessTtlS}), id\n      FROM granted',
    to: '${CREDIT_API_PLAN}, now() + make_interval(secs => ${refreshTtlS}), id\n      FROM granted',
  },
  {
    name: 'a code spent on a revoked grant revokes it as if it were a replay',
    file: 'app/api/oauth/token/route.ts',
    from: "  if (spent.outcome === 'replayed') {",
    to: "  if (spent.outcome === 'replayed' || spent.outcome === 'inactive') {",
  },
  {
    name: 'the code exchange is returned unawaited, so its failure escapes the catch as a bare 500',
    file: 'app/api/oauth/token/route.ts',
    from: "    if (grantType === 'authorization_code') return await exchangeCode(form, ip);",
    to: "    if (grantType === 'authorization_code') return exchangeCode(form, ip);",
  },
  {
    name: 'the refresh is returned unawaited, so its failure escapes the catch as a bare 500',
    file: 'app/api/oauth/token/route.ts',
    from: "    if (grantType === 'refresh_token') return await exchangeRefresh(form, ip);",
    to: "    if (grantType === 'refresh_token') return exchangeRefresh(form, ip);",
  },
  {
    name: 'the code exchange runs outside the catch',
    file: 'app/api/oauth/token/route.ts',
    from: "  try {\n    if (grantType === 'authorization_code') return await exchangeCode(form, ip);",
    to: "  if (grantType === 'authorization_code') return await exchangeCode(form, ip);\n  try {",
  },
  {
    name: 'a token-endpoint failure answers 503 without a log line, so a persistent one is invisible',
    file: 'app/api/oauth/token/route.ts',
    from: '    console.error(\n      `Token request (${grantType}) failed on /api/oauth/token:`,\n      error\n    );\n',
    to: '',
  },
  {
    name: 'a token-endpoint failure answers a bare 500 again',
    file: 'app/api/oauth/token/route.ts',
    from: '    return tokenServiceUnavailable();\n  }\n  return oauthError(',
    to: '    throw error;\n  }\n  return oauthError(',
  },
  {
    name: 'the exchange writes the hash of the access token as the refresh hash, so the first refresh fails',
    file: 'lib/oauth/grants.ts',
    from: '    refreshHash: sha256(refreshToken),',
    to: '    refreshHash: sha256(access),',
  },
  {
    name: 'the refresh-hash CASE is inverted, so an offline grant keeps no refresh hash',
    file: 'lib/oauth/grants.ts',
    from: '            THEN ${input.refreshHash} ELSE refresh_token_hash END,',
    to: '            THEN refresh_token_hash ELSE ${input.refreshHash} END,',
  },
  {
    name: 'a refresh writes the hash of the access token as the next refresh hash',
    file: 'lib/oauth/grants.ts',
    from: '    nextHash: sha256(next),',
    to: '    nextHash: sha256(access),',
  },
  {
    name: 'the exchange result alias folds to lower case, so a committed exchange reads as failed',
    file: 'lib/oauth/grants.ts',
    from: 'g.refreshed,\n           (SELECT id FROM minted) AS minted_id',
    to: 'g.refreshed,\n           (SELECT id FROM minted) AS mintedId',
  },
  {
    name: 'the code is spent before the resource binding is checked',
    file: 'app/api/oauth/token/route.ts',
    from: "  if (\n    row.resource !== null &&\n    !resourcesAreOurs(form.getAll('resource'), row.resource)\n  ) {",
    to: "  await redeemCode(code);\n  if (\n    row.resource !== null &&\n    !resourcesAreOurs(form.getAll('resource'), row.resource)\n  ) {",
  },
  {
    name: 'a replayed code past its window reads as expired, and the Node clock decides',
    file: 'lib/oauth/requests.ts',
    from: "  if (existing.consumedAt) return 'replayed';",
    to: "  if (existing.consumedAt && existing.codeExpiresAt! > new Date()) return 'replayed';",
  },
  {
    name: 'a code that vanished reads as a replay and revokes',
    file: 'lib/oauth/requests.ts',
    from: "  if (!existing) return 'unknown';",
    to: "  if (!existing) return 'replayed';",
  },
  {
    name: 'a grace interval lets an expired code be spent',
    file: 'lib/oauth/grants.ts',
    from: '        AND code_expires_at > now()\n',
    to: "        AND code_expires_at > now() - interval '5 minutes'\n",
  },
  {
    name: 'the first access token is not linked to its grant, so a disconnect leaves it working on /v1',
    file: 'lib/oauth/grants.ts',
    from: '${accessTtlS}), id\n      FROM granted',
    to: '${accessTtlS}), NULL\n      FROM granted',
  },
  {
    name: 'a refreshed access token is not linked to its grant',
    file: 'lib/oauth/grants.ts',
    from: '${accessTtlS}), id\n      FROM rotated',
    to: '${accessTtlS}), NULL\n      FROM rotated',
  },
  {
    name: 'the balance tool drops unmetered again, so a null balance is unexplained',
    file: 'app/api/mcp/route.ts',
    from: '          unmetered: asBoolean(credits.unmetered, false),\n',
    to: '',
  },
  {
    name: '/v1 X reverse returns rows known only through correlated sources again',
    file: 'app/api/v1/reverse/twitter/[handle]/route.ts',
    from: '    eq(socialGraph.twitterHandle, normalizedHandle),\n    everySourceAttested()\n',
    to: '    eq(socialGraph.twitterHandle, normalizedHandle)\n',
  },
  {
    name: '/v1 Farcaster reverse returns correlated rows again',
    file: 'app/api/v1/reverse/farcaster/[username]/route.ts',
    from: '    eq(socialGraph.farcaster, normalizedUsername),\n    everySourceAttested()\n',
    to: '    eq(socialGraph.farcaster, normalizedUsername)\n',
  },
  {
    name: '/v1 Farcaster reverse counts every row but pages only attested ones',
    file: 'app/api/v1/reverse/farcaster/[username]/route.ts',
    from: '    .where(matchesName);',
    to: '    .where(eq(socialGraph.farcaster, normalizedUsername));',
  },
  {
    name: "the site's reverse search returns correlated rows again",
    file: 'app/api/reverse/route.ts',
    from: '  const primary = and(eq(primaryColumn, handle), everySourceAttested());',
    to: '  const primary = and(eq(primaryColumn, handle));',
  },
  {
    name: 'a row with no sources at all passes as attested',
    file: 'lib/social-graph.ts',
    from: "sql`(cardinality(array_remove(${socialGraph.sources}, 'none')) > 0 AND array_remove(${socialGraph.sources}, 'none') <@",
    to: "sql`(array_remove(${socialGraph.sources}, 'none') <@",
  },
  {
    name: 'a second account from a correlated source is matched again',
    file: 'lib/handle-reachability.ts',
    from: '      AND w.their_source = ANY(${sql.param(ATTESTED_SOURCE_ID_LIST)}::text[])\n',
    to: '',
  },
  {
    name: 'the attested filter moves before the winner pick, so a search can return a wallet showing another second handle',
    file: 'lib/handle-reachability.ts',
    from: '        AND (c.their_user_id IS NULL OR c.their_user_id = t.user_id)\n      ORDER BY c.wallet, (c.their_user_id IS NOT NULL) DESC, c.last_seen_at DESC\n    ) w',
    to: '        AND (c.their_user_id IS NULL OR c.their_user_id = t.user_id)\n        AND c.their_source = ANY(${sql.param(ATTESTED_SOURCE_ID_LIST)}::text[])\n      ORDER BY c.wallet, (c.their_user_id IS NOT NULL) DESC, c.last_seen_at DESC\n    ) w',
  },
  {
    name: 'the none marker is no longer ignored, so 71 attested rows drop out of reverse',
    file: 'lib/social-graph.ts',
    from: "array_remove(${socialGraph.sources}, 'none') <@",
    to: '${socialGraph.sources} <@',
  },
  {
    name: 'the second-account pick filters on ours again before choosing, so it can pick a conflict the display never shows',
    file: 'lib/handle-reachability.ts',
    from: '        AND (c.their_user_id IS NULL OR c.their_user_id = t.user_id)\n      ORDER BY c.wallet, (c.their_user_id IS NOT NULL) DESC, c.last_seen_at DESC\n    ) w',
    to: '        AND (c.their_user_id IS NULL OR c.their_user_id = t.user_id)\n        AND lower(c.ours) = lower(g.twitter_handle)\n      ORDER BY c.wallet, (c.their_user_id IS NOT NULL) DESC, c.last_seen_at DESC\n    ) w',
  },
  {
    name: '/check counts wallets the reverse lookup will not return',
    file: 'app/api/reachability/route.ts',
    from: '            AND ${everySourceAttested()}) AS wallets,',
    to: ') AS wallets,',
  },
  {
    name: 'the homepage hero shows a wallet the reverse lookup leaves out',
    file: 'lib/identity-hero/server.ts',
    from: '          eq(socialGraph.farcasterVerified, true),\n',
    to: '          eq(socialGraph.farcasterVerified, true)\n',
  },
  {
    name: '/v1 X reverse pages drop the attested predicate while the count keeps it',
    file: 'app/api/v1/reverse/twitter/[handle]/route.ts',
    from: '        ? matchesHandle\n        : and(matchesHandle, afterCursor)',
    to: '        ? eq(socialGraph.twitterHandle, normalizedHandle)\n        : and(eq(socialGraph.twitterHandle, normalizedHandle), afterCursor)',
  },
  {
    name: 'the refresh grace widens to a day',
    file: 'lib/oauth/grants.ts',
    from: 'export const REFRESH_REUSE_GRACE_MS = 30 * 1000;',
    to: 'export const REFRESH_REUSE_GRACE_MS = 24 * 60 * 60 * 1000;',
  },
  {
    name: 'the rotation stops stamping refresh_rotated_at, so the grace never applies',
    file: 'lib/oauth/grants.ts',
    from: '          refresh_rotated_at = now(),\n',
    to: '',
  },
  {
    name: 'a replay inside the grace revokes anyway',
    file: 'lib/oauth/grants.ts',
    from: "      return { ok: false, reason: 'just_rotated' };",
    to: "      await revokeGrant(reused.id, 'refresh token reused');\n      return { ok: false, reason: 'just_rotated' };",
  },
  {
    name: 'the grace holds off a replay on a revoked grant',
    file: 'lib/oauth/grants.ts',
    from: '    if (reused.rotatedJustNow === true && !reused.revokedAt) {',
    to: '    if (reused.rotatedJustNow === true) {',
  },
  {
    name: 'a NULL rotation stamp counts as recent, so no pre-grace grant ever revokes',
    file: 'lib/oauth/grants.ts',
    from: '    if (reused.rotatedJustNow === true && !reused.revokedAt) {',
    to: '    if (reused.rotatedJustNow !== false && !reused.revokedAt) {',
  },
  {
    name: 'the refresh grace is judged by the Node clock',
    file: 'lib/oauth/grants.ts',
    from: 'rotatedJustNow: sql<boolean>`${oauthGrants.refreshRotatedAt} > now() - make_interval(secs => ${graceS})`,',
    to: 'rotatedJustNow: sql<boolean>`${oauthGrants.refreshRotatedAt} > ${new Date(Date.now() - REFRESH_REUSE_GRACE_MS)}`,',
  },
  {
    name: 'a held-off replay answers invalid_grant, so the MCP SDK deletes the winner’s tokens',
    file: 'app/api/oauth/token/route.ts',
    from: "    if (result.reason === 'just_rotated') {",
    to: '    if (false) {',
  },
  {
    name: 'the hold-off 503 invites a retry again, which after the window revokes',
    file: 'app/api/oauth/token/route.ts',
    from: '        { status: 503, headers: NO_STORE }\n      );\n    }',
    to: "        { status: 503, headers: { ...NO_STORE, 'Retry-After': '1' } }\n      );\n    }",
  },
  {
    name: 'the hold-off 503 no longer says which 503 it is',
    file: 'app/api/oauth/token/route.ts',
    from: '          token_rotated: true,\n',
    to: '',
  },
  {
    name: 'the pre-read stops finding a token rotated out in the burst, so it answers invalid_grant',
    file: 'lib/oauth/grants.ts',
    from: ' OR ${oauthGrants.refreshGraceHashes} @> ARRAY[${hash}]::text[]`;',
    to: '`;',
  },
  {
    name: 'an older burst token revokes after the window, where it was unknown',
    file: 'lib/oauth/grants.ts',
    from: '    if (reused.direct === true) {',
    to: '    if (true) {',
  },
  {
    name: 'a burst grows without bound',
    file: 'lib/oauth/grants.ts',
    from: '${REFRESH_GRACE_HASHES - 2}',
    to: '${100000}',
  },
  {
    name: 'a burst never resets after a quiet spell',
    file: 'lib/oauth/grants.ts',
    from: '            ELSE ARRAY[${input.hash}::text]\n',
    to: '            ELSE (coalesce(refresh_grace_hashes, ARRAY[]::text[])) || ${input.hash}::text\n',
  },
  {
    name: 'the rotation stamp is commented out in SQL',
    file: 'lib/oauth/grants.ts',
    from: '          refresh_rotated_at = now(),\n',
    to: '          -- refresh_rotated_at = now(),\n',
  },
  {
    name: 'the fresh read maps revokedAt to another column',
    file: 'lib/oauth/grants.ts',
    from: '      revokedAt: oauthGrants.revokedAt,\n      rotatedJustNow',
    to: '      revokedAt: oauthGrants.lastUsedAt,\n      rotatedJustNow',
  },
  // The OAuth endpoint limits (Linear STA-39, C2). Hosted clients call the
  // token and revocation endpoints from shared outbound addresses, so the
  // token endpoint counts per connection and sorts before it charges.
  {
    name: 'a failed verifier is answered without being counted anywhere',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (!pkceMatches(verifier, row.codeChallenge)) {\n    return unknownCredential(\n      ip,\n',
    to: "  if (!pkceMatches(verifier, row.codeChallenge)) {\n    return oauthError(\n      'invalid_grant',\n",
  },
  {
    name: 'the connection is counted before the caller proves it holds the verifier',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (row.clientId !== clientId) {\n    return unknownCredential(',
    to: "  await checkIpRateLimit(`grant:${row.grantId ?? row.id}`, '/api/oauth/token:grant');\n  if (row.clientId !== clientId) {\n    return unknownCredential(",
  },
  {
    name: 'revocation sends each token shape to the other lookup',
    file: 'app/api/oauth/revoke/route.ts',
    from: '  if (isRefresh) {\n',
    to: '  if (!isRefresh) {\n',
  },
  {
    name: 'revocation of an access token finds its row and discards the grant id',
    file: 'app/api/oauth/revoke/route.ts',
    from: '    grantId = key?.grantId ?? null;',
    to: '    grantId = null;',
  },
  {
    name: 'the refresh-token lookup returns the user, so revoke ends nothing and one bucket covers every connection',
    file: 'lib/oauth/grants.ts',
    from: '    .select({ id: oauthGrants.id })\n    .from(oauthGrants)\n    .where(matchesRefreshHash(sha256(raw)))',
    to: '    .select({ id: oauthGrants.userId })\n    .from(oauthGrants)\n    .where(matchesRefreshHash(sha256(raw)))',
  },
  {
    name: 'revocation peeks at the token endpoint bucket, which it never charges',
    file: 'app/api/oauth/revoke/route.ts',
    from: "  const status = await getIpRateLimitStatus(ip, '/api/oauth/revoke');",
    to: "  const status = await getIpRateLimitStatus(ip, '/api/oauth/token');",
  },
  {
    name: 'revocation peeks at a bucket keyed by the token, so the limit never refuses',
    file: 'app/api/oauth/revoke/route.ts',
    from: "  const status = await getIpRateLimitStatus(ip, '/api/oauth/revoke');",
    to: "  const status = await getIpRateLimitStatus(token, '/api/oauth/revoke');",
  },
  {
    name: 'a code exchange is counted by client_id, which every user of a hosted client shares',
    file: 'app/api/oauth/token/route.ts',
    from: '    `grant:${row.grantId ?? row.id}`,',
    to: '    `client:${clientId}`,',
  },
  {
    name: 'the token endpoint charges the address before the form is parsed',
    file: 'app/api/oauth/token/route.ts',
    from: 'export async function POST(request: NextRequest): Promise<NextResponse> {\n  let form: URLSearchParams;',
    to: "export async function POST(request: NextRequest): Promise<NextResponse> {\n  await checkIpRateLimit(getClientIp(request), '/api/oauth/token');\n  let form: URLSearchParams;",
  },
  {
    name: 'a well-formed credential that names nothing is answered without being counted',
    file: 'app/api/oauth/token/route.ts',
    from: "  const limit = await checkIpRateLimit(ip, '/api/oauth/token');\n  if (!limit.allowed) {\n    return tooManyRequests(limit, 'Too many token requests from this address.');\n  }\n",
    to: '',
  },
  {
    name: 'a malformed code is read from the database again',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (!isWellFormedCode(code)) {',
    to: '  if (!code) {',
  },
  {
    name: 'a malformed refresh token is looked up again',
    file: 'app/api/oauth/token/route.ts',
    from: '  if (!isWellFormedRefreshToken(token)) {',
    to: '  if (!token) {',
  },
  {
    name: 'a refresh that names a grant is counted per address again',
    file: 'app/api/oauth/token/route.ts',
    from: "    `grant:${grantId}`,\n    '/api/oauth/token:grant'",
    to: "    ip,\n    '/api/oauth/token'",
  },
  {
    name: 'a refresh token that names nothing is answered without being counted',
    file: 'app/api/oauth/token/route.ts',
    from: "    return unknownCredential(ip, 'The refresh token is unknown.');",
    to: "    return oauthError('invalid_grant', 'The refresh token is unknown.');",
  },
  {
    name: 'isWellFormedRefreshToken accepts any string, so every string costs a read',
    file: 'lib/oauth/grants.ts',
    from: '    raw.startsWith(REFRESH_TOKEN_PREFIX) &&\n    TOKEN_BODY.test(raw.slice(REFRESH_TOKEN_PREFIX.length))',
    to: '    raw.length >= 0',
  },
  {
    name: 'isWellFormedAccessToken accepts any string, so revocation looks up every one',
    file: 'lib/oauth/grants.ts',
    from: '    raw.startsWith(ACCESS_TOKEN_PREFIX) &&\n    TOKEN_BODY.test(raw.slice(ACCESS_TOKEN_PREFIX.length))',
    to: '    raw.length >= 0',
  },
  {
    name: 'isWellFormedCode accepts any string',
    file: 'lib/oauth/requests.ts',
    from: '  return /^[A-Za-z0-9_-]{43}$/.test(raw);',
    to: '  return raw.length >= 0;',
  },
  {
    // Proves the shape checks are tested against the real mints: a mint that
    // drifts from the shape would refuse every real credential as malformed.
    name: 'the code mint drifts from the shape the token endpoint accepts',
    file: 'lib/oauth/requests.ts',
    from: "  return randomBytes(32).toString('base64url');",
    to: "  return randomBytes(32).toString('hex');",
  },
  {
    name: 'the token mint drifts from the shape the token endpoint accepts',
    file: 'lib/oauth/grants.ts',
    from: "  return `${prefix}${randomBytes(32).toString('base64url')}`;",
    to: "  return `${prefix}${randomBytes(24).toString('base64url')}`;",
  },
  {
    name: 'the limiter stops finding a refresh token rotated out in the burst, so it disagrees with a refresh',
    file: 'lib/oauth/grants.ts',
    from: '    .where(matchesRefreshHash(sha256(raw)))',
    to: '    .where(eq(oauthGrants.refreshTokenHash, sha256(raw)))',
  },
  {
    name: 'registration loses its limit, an unbounded unauthenticated write',
    file: 'app/api/oauth/register/route.ts',
    from: "  const limit = await checkIpRateLimit(\n    getClientIp(request),\n    '/api/oauth/register'\n  );",
    to: '  const limit = { allowed: true, retryAfter: 0 };',
  },
  {
    name: 'registration is charged before the body is read, so a malformed request counts',
    file: 'app/api/oauth/register/route.ts',
    from: 'export async function POST(request: NextRequest): Promise<NextResponse> {\n  // RFC 7591',
    to: "export async function POST(request: NextRequest): Promise<NextResponse> {\n  await checkIpRateLimit(getClientIp(request), '/api/oauth/register');\n  // RFC 7591",
  },
  {
    name: 'registration is charged but never refused',
    file: 'app/api/oauth/register/route.ts',
    from: "  if (!limit.allowed) {\n    return NextResponse.json(\n      {\n        error: 'temporarily_unavailable',\n        error_description: 'Too many registrations from this address.',",
    to: "  if (!limit.allowed && limit.remaining < 0) {\n    return NextResponse.json(\n      {\n        error: 'temporarily_unavailable',\n        error_description: 'Too many registrations from this address.',",
  },
  {
    name: 'the authorize page loses its limit',
    file: 'app/oauth/authorize/page.tsx',
    from: "  const limit = await checkIpRateLimit(\n    clientIpFromHeaders(await headers()),\n    '/oauth/authorize'\n  );",
    to: '  const limit = { allowed: true, retryAfter: 0 };',
  },
  {
    name: 'the client is resolved before the authorize request is counted',
    file: 'app/oauth/authorize/page.tsx',
    from: "  const limit = await checkIpRateLimit(\n    clientIpFromHeaders(await headers()),\n    '/oauth/authorize'\n  );",
    to: "  await resolveClient(clientId);\n  const limit = await checkIpRateLimit(\n    clientIpFromHeaders(await headers()),\n    '/oauth/authorize'\n  );",
  },
  {
    name: 'an authorize request over the limit is sent to a reply address nobody has checked',
    file: 'app/oauth/authorize/page.tsx',
    from: '  if (!limit.allowed) {\n    const minutes',
    to: '  if (!limit.allowed) {\n    redirect(redirectUri);\n    const minutes',
  },
  {
    name: 'the consent step is counted too, so one connection costs two units',
    file: 'app/oauth/authorize/page.tsx',
    from: '  if (requestId) return renderConsent(requestId);',
    to: "  await checkIpRateLimit(clientIpFromHeaders(await headers()), '/oauth/authorize');\n  if (requestId) return renderConsent(requestId);",
  },
  {
    name: 'revocation charges every well-formed token before the lookup',
    file: 'app/api/oauth/revoke/route.ts',
    from: "  const status = await getIpRateLimitStatus(ip, '/api/oauth/revoke');",
    to: "  const status = await checkIpRateLimit(ip, '/api/oauth/revoke');",
  },
  {
    name: 'revocation refuses with 429, which RFC 7009 does not define',
    file: 'app/api/oauth/revoke/route.ts',
    from: "        status: 503,\n        headers: {\n          'Cache-Control': 'no-store',\n          'Retry-After': String(status.retryAfter",
    to: "        status: 429,\n        headers: {\n          'Cache-Control': 'no-store',\n          'Retry-After': String(status.retryAfter",
  },
  {
    name: 'revocation looks up any string, whatever its shape',
    file: 'app/api/oauth/revoke/route.ts',
    from: '  if (!isRefresh && !isWellFormedAccessToken(token)) return OK;\n',
    to: '',
  },
  {
    name: 'revocation counts a token that named a grant, at the shared address a hosted client disconnects from',
    file: 'app/api/oauth/revoke/route.ts',
    from: "  if (grantId) {\n    await revokeGrant(grantId, 'revoked by the client');\n    return OK;\n  }\n",
    to: "  await checkIpRateLimit(ip, '/api/oauth/revoke');\n  if (grantId) {\n    await revokeGrant(grantId, 'revoked by the client');\n    return OK;\n  }\n",
  },
  {
    name: 'the client address trusts the first X-Forwarded-For hop',
    file: 'lib/ip-rate-limiter.ts',
    from: '    if (hops.length) return hops[hops.length - 1];',
    to: '    if (hops.length) return hops[0];',
  },
  {
    name: 'getClientIp reads a header of its own instead of the shared rules',
    file: 'lib/ip-rate-limiter.ts',
    from: '  return clientIpFromHeaders(request.headers);',
    to: "  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';",
  },
  {
    name: 'the status read states no wait when it refuses',
    file: 'lib/ip-rate-limiter.ts',
    from: "      retryAfter,\n    };\n  } catch (error) {\n    console.error('IP rate limit status check error:', error);",
    to: "    };\n  } catch (error) {\n    console.error('IP rate limit status check error:', error);",
  },
  {
    name: 'the status read takes its bucket key from a second clock reading',
    file: 'lib/ip-rate-limiter.ts',
    from: '  const bucketKey = getHourlyBucketKey(now);\n  const previousBucketKey = getHourlyBucketKey(\n    new Date(now.getTime() - 60 * 60 * 1000)\n  );\n\n  try {',
    to: '  const bucketKey = getHourlyBucketKey();\n  const previousBucketKey = getHourlyBucketKey(\n    new Date(now.getTime() - 60 * 60 * 1000)\n  );\n\n  try {',
  },
  {
    name: '/v1 X reverse serves a key bought with USDC and no account',
    file: 'app/api/v1/reverse/twitter/[handle]/route.ts',
    from: '  if (await isWalletOnlyAccount(context.key.userId)) {',
    to: '  if (false) {',
  },
  {
    name: '/v1 Farcaster reverse serves a key bought with USDC and no account',
    file: 'app/api/v1/reverse/farcaster/[username]/route.ts',
    from: '  if (await isWalletOnlyAccount(context.key.userId)) {',
    to: '  if (false) {',
  },
  {
    name: 'an unreadable account passes as a real one, so the refusal fails open',
    file: 'lib/x402-account.ts',
    from: '  return !row || isWalletOnlyEmail(row.email);',
    to: '  return !!row && isWalletOnlyEmail(row.email);',
  },
  {
    name: 'the wallet-only test misses an upper-case synthetic email',
    file: 'lib/x402-account.ts',
    from: '    email.toLowerCase().endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)',
    to: '    email.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)',
  },
  {
    name: 'the UD signer is compared strictly, so no record validates',
    file: 'lib/ud-validations.ts',
    from: '    return signer.toLowerCase() === UD_TWITTER_SIGNER;',
    to: '    return signer === UD_TWITTER_SIGNER;',
  },
  {
    name: 'a 0x handle is hashed as text, not as the bytes UD signed',
    file: 'lib/ud-validations.ts',
    from: "        v.startsWith('0x') ? sdkHexToBytes(v) : ethers.toUtf8Bytes(v)",
    to: '        ethers.toUtf8Bytes(v)',
  },
  {
    name: 'a non-hex pair throws where the SDK reads it as 0',
    file: 'lib/ud-validations.ts',
    from: '    bytes.push(Number.isNaN(n) ? 0 : n & 0xff);',
    to: '    bytes.push(n & 0xff || 1);',
  },
  {
    name: 'the legacy CNS records are no longer scanned',
    file: 'lib/ud-validations.ts',
    from: '        [CNS_SET, KEY_HASHES],\n        [CNS_SET, null, KEY_HASHES],\n',
    to: '',
  },
  {
    name: 'a bridged domain binds to its stale Ethereum copy',
    file: 'lib/ud-validations.ts',
    from: '    const chain: UdChain = p && p.owner !== ethers.ZeroAddress ? 137 : 1;',
    to: '    const chain: UdChain = 1;',
  },
  {
    name: 'the UD harvest ingests handles that are not live',
    file: 'scripts/harvest-ud-validations.ts',
    from: "  const live = links.filter((l) => status.get(l.handle) === 'live');",
    to: '  const live = links;',
  },
  {
    name: 'a handle UD verified for several owners is ingested for all of them',
    file: 'scripts/harvest-ud-validations.ts',
    from: '    (l) => !contestedHandles.has(l.handle)',
    to: '    (l) => !!l.handle',
  },
  {
    name: 'a live lookup unmarks a handle the UD harvest ingested',
    file: 'lib/social-graph.ts',
    from: "      s === 'ud_twitter_validation' ||\n",
    to: '',
  },
  {
    name: 'loadCode judges expiry again, so two clocks decide (Bugbot, 2026-08-25)',
    file: 'lib/oauth/requests.ts',
    from: '  return row ? { ok: true, row } : { ok: false };',
    to: '  if (row?.codeExpiresAt && row.codeExpiresAt.getTime() <= Date.now())\n    return { ok: false };\n  return row ? { ok: true, row } : { ok: false };',
  },
  {
    name: 'a spent code that has aged out reports as expired, so a late replay revokes nothing',
    file: 'lib/oauth/requests.ts',
    from: "  if (existing.consumedAt) return 'replayed';\n  return 'expired';",
    to: "  if (existing.codeExpiresAt && existing.codeExpiresAt.getTime() <= Date.now())\n    return 'expired';\n  if (existing.consumedAt) return 'replayed';\n  return 'expired';",
  },
  {
    name: 'uploaded CSV columns overwrite the fields the pipeline owns (shipped, found 2026-08-25)',
    file: 'lib/job-processor.ts',
    from: '          ...walletData,\n          wallet: walletLower,\n          source: [],\n          holdings,',
    to: '          wallet: walletLower,\n          source: [],\n          holdings,\n          ...walletData,',
  },
  {
    // The 2026-08-25 job's actual failure: `.some is not a function`, thrown
    // from the write path because nothing normalised `source` before reading it.
    name: 'the index write takes source on trust, so a joined string reaches .some',
    file: 'lib/social-graph.ts',
    from: '    source: asSourceList(r.source),',
    to: '    source: r.source,',
  },
  {
    name: 'the index write calls transaction() without asking the driver, as it did on 2026-08-22',
    file: 'lib/social-graph.ts',
    from: '  if (supportsTransactions()) {\n    return await db.transaction(async (tx) => writeAll(tx));\n  }\n  return await writeAll(db);',
    to: '  return await db.transaction(async (tx) => writeAll(tx));',
  },
  {
    name: 'the transaction capability is re-derived locally instead of read from the driver module',
    file: 'lib/social-graph.ts',
    from: '  if (supportsTransactions()) {',
    to: "  if (process.env.USE_CONNECTION_POOLING === 'true') {",
  },
  {
    name: 'a TypeError from this process is retried three times against the database',
    file: 'lib/social-graph.ts',
    from: '  if (\n    error instanceof TypeError &&\n    /is not a function|is not iterable|Cannot read properties of/.test(\n      error.message\n    )\n  ) {\n    return true;\n  }',
    to: '',
  },
  {
    // The regression Bugbot caught in the first version of the classifier:
    // `neon-http` runs every query through `fetch`, and Node rejects a network
    // failure as `TypeError: fetch failed`, so the broad rule stopped retrying
    // the faults the retry exists for.
    name: 'every TypeError is called permanent, so a failed fetch is never retried',
    file: 'lib/social-graph.ts',
    from: '  if (\n    error instanceof TypeError &&\n    /is not a function|is not iterable|Cannot read properties of/.test(\n      error.message\n    )\n  ) {\n    return true;\n  }',
    to: '  if (error instanceof TypeError) return true;',
  },
  {
    name: 'the driver refusing transactions is treated as a transient fault',
    file: 'lib/social-graph.ts',
    from: "  if (message.includes('no transactions support')) return true;",
    to: '',
  },
  {
    // The way a set of refusal assertions passes while protecting nothing.
    name: 'the retry classifier is widened until every error looks permanent',
    file: 'lib/social-graph.ts',
    from: '  if (\n    error instanceof TypeError &&\n    /is not a function|is not iterable|Cannot read properties of/.test(\n      error.message\n    )\n  ) {\n    return true;\n  }',
    to: '  return true;',
  },
  {
    // The regression Bugbot caught in the fallback added by PR #201.
    name: 'a retry without a transaction restarts, double-counting lookup_count',
    file: 'lib/social-graph.ts',
    from: 'for (let i = progress?.rowsCommitted ?? 0; i < rows.length; i += 100) {',
    to: 'for (let i = 0; i < rows.length; i += 100) {',
  },
  {
    // A run that wrote 900 of 1,000 wallets and then lost the connection
    // recorded 'failed' and logged "persist completely failed".
    name: 'an exhausted retry reports a committed prefix as a total loss',
    file: 'lib/social-graph.ts',
    from: '    succeeded: committed,\n    failed: validResults.length - committed,',
    to: '    succeeded: 0,\n    failed: validResults.length,',
  },
  {
    name: 'the resume cursor is carried even where the driver rolls back, so a retry skips work',
    file: 'lib/social-graph.ts',
    from: '  const progress: WriteProgress | undefined = supportsTransactions()\n    ? undefined\n    : { rowsCommitted: 0, auditCommitted: 0 };',
    to: '  const progress: WriteProgress | undefined = {\n    rowsCommitted: 0,\n    auditCommitted: 0,\n  };',
  },
  {
    name: 'asSourceList stops recovering a joined string, so a re-uploaded export loses its evidence',
    file: 'lib/api-sources.ts',
    from: "  if (typeof value === 'string') {",
    to: '  if (false) {',
  },
  {
    name: 'asSourceList passes a string through, so spreading it yields characters',
    file: 'lib/api-sources.ts',
    from: '  if (Array.isArray(value)) {',
    to: "  if (typeof value === 'string') return value as unknown as string[];\n  if (Array.isArray(value)) {",
  },
  {
    name: 'a resumed job reloads its partial results without normalising them',
    file: 'lib/job-processor.ts',
    from: 'results.set(r.wallet, { ...r, source: asSourceList(r.source) });',
    to: 'results.set(r.wallet, r);',
  },
  {
    name: 'the admin job viewer maps over source directly again',
    file: 'app/admin/page.tsx',
    from: '{asSourceList(result.source).map((s) => (',
    to: '{result.source?.map((s) => (',
  },
  {
    name: 'the privacy policy restates a retention period as a digit instead of reading the constant',
    file: 'app/privacy/page.tsx',
    from: '`${IP_BUCKET_RETENTION_HOURS} hours`',
    to: "'24 hours'",
  },
  {
    name: 'the cleanup job stops deleting expired sessions, so the stated period is fiction',
    file: 'app/api/cron/cleanup/route.ts',
    from: '  const auth = await cleanupExpiredAuth();',
    to: '  const auth = { sessionsDeleted: 0, tokensDeleted: 0 };',
  },
  {
    name: 'the cleanup job is written but never scheduled',
    file: 'vercel.json',
    from: '      "path": "/api/cron/cleanup",',
    to: '      "path": "/api/cron/cleanup-disabled",',
  },
  {
    name: 'analytics events lose their expiry, so a browser id is kept forever',
    file: 'app/api/cron/cleanup/route.ts',
    from: '    .delete(analyticsEvents)',
    to: '    .delete(apiMetrics)',
  },
  {
    name: 'the entity is spelled out on the privacy policy instead of read from the constant',
    file: 'app/privacy/page.tsx',
    from: '          {LEGAL_ENTITY}. Write to <Mail /> about anything on this page; a',
    to: '          Starl3xx Labs LLC. Write to <Mail /> about anything on this page; a',
  },
  {
    name: 'the privacy policy is dropped from the footer, so nobody can find it',
    file: 'components/ui/site-footer.tsx',
    from: '            <FooterLink href="/privacy">Privacy</FooterLink>\n',
    to: '',
  },
  {
    name: 'a grant table is dropped from READ_ONLY_TABLES, so CI cannot read it',
    file: 'scripts/migrate-grant-readonly.ts',
    from: "  'oauth_grants',\n  'oauth_authorization_requests',",
    to: "  'oauth_authorization_requests',",
  },
  {
    name: 'the keyed job-status route hands any valid key any job',
    file: 'app/api/v1/jobs/[id]/route.ts',
    from: '  if (!job || job.userId !== context.key.userId) {',
    to: '  if (!job) {',
  },

  // --- preview builds and Neon --------------------------------------------

  {
    // The plausible "improvement": previews are everything that is not
    // production, so widen the guard. It freezes local builds too, and the
    // invariant requires the one string that is true only on a preview.
    name: 'the preview guard loosens to not-production, freezing local builds too',
    file: 'app/api/public-stats/route.ts',
    from: "process.env.VERCEL_ENV === 'preview'",
    to: "process.env.VERCEL_ENV !== 'production'",
  },
  {
    // The catastrophic direction: a truthy test is true in production as
    // well, so the live site serves frozen constants that age silently.
    name: 'the preview guard becomes a truthy test, so production serves the frozen answer',
    file: 'app/api/starter-collections/route.ts',
    from: "if (process.env.VERCEL_ENV === 'preview') {",
    to: 'if (process.env.VERCEL_ENV) {',
  },
  {
    // Re-seeded 2026-09-17. The old defect removed a preview-only branch, and
    // that branch is gone: prerendering the corpus in production while previews
    // skipped it is what failed every production build for eight days. The
    // defect worth seeding now is the reintroduction of the build-time read
    // itself, on any environment.
    name: 'holder pages go back to prerendering the whole corpus at build time',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: 'export async function generateStaticParams() {\n  return [];\n}',
    to: 'export async function generateStaticParams() {\n  const collections = await listHolderCollections();\n  return collections.map((c) => ({ chain: c.chain, address: c.address }));\n}',
  },
  {
    name: 'the hub and sitemap listing goes back to reading Neon on preview builds',
    file: 'lib/holder-pages.ts',
    from: "  if (process.env.VERCEL_ENV === 'preview') return [];\n  const db = getDb();",
    to: '  const db = getDb();',
  },

  // --- right-to-removal stage 1 -------------------------------------------

  {
    // The mutation the synthesis names first. Without the pre-flight, a
    // suppressed wallet with no cached row runs the full external pipeline,
    // and the trigger then blocks upsertNegativeWallets, so it runs it again
    // on EVERY lookup: re-collection moving from monthly to per-lookup.
    name: 'the pre-flight filter is deleted, so a suppressed wallet runs the full pipeline',
    file: 'lib/job-processor.ts',
    from:
      '    const activeWallets =\n' +
      '      suppressedWallets.size === 0\n' +
      '        ? walletsToProcess\n' +
      '        : walletsToProcess.filter(\n' +
      '            (w) => !suppressedWallets.has(w.toLowerCase())\n' +
      '          );',
    to: '    const activeWallets = walletsToProcess;',
  },
  {
    name: 'the graph-error fallback walks every submitted wallet, suppressed included',
    file: 'lib/job-processor.ts',
    from: '      walletsNeedingLookup.push(...activeWallets);',
    to: '      walletsNeedingLookup.push(...walletsToProcess);',
  },
  {
    name: 'the finalize save skips the last scrub, so a mid-job removal is written to history',
    file: 'lib/job-processor.ts',
    // Deletes the scrub but leaves the surrounding read and if-block, so
    // the assertion must anchor on the scrub statement itself rather than
    // on loadSuppressionList being called somewhere nearby.
    from:
      '    for (let i = 0; i < results.length; i++) {\n' +
      '      results[i] = scrubResultRow(results[i], suppression);\n' +
      '    }\n',
    to: '',
  },
  {
    // The recompute after the finalize scrub is what keeps billing equal
    // to what is served: without it a mid-job removal is billed as a match
    // the customer never receives, and the stats-vs-rows off-by-one is a
    // removal oracle.
    name: 'the finalize keeps pre-scrub stats, billing a match the scrub removed',
    file: 'lib/job-processor.ts',
    from: '    anySocialFound = results.filter(\n      (r) => r.twitter_handle || r.farcaster\n    ).length;\n',
    to: '',
  },
  // --- one lookup pipeline (STA-44) --------------------------------------

  {
    // The dispatch this change removed, put back beside the kick. The two
    // pipelines then race on the job row again, which is the defect.
    name: 'a job route sends the lookup event to Inngest again, so two pipelines race',
    file: 'app/api/jobs/route.ts',
    from: '      after(async () => {\n        try {\n          await processJobChunk(jobId);',
    to: "      after(async () => {\n        try {\n          await inngest.send({ name: 'wallet/lookup.requested', data: { jobId } });\n          await processJobChunk(jobId);",
  },
  {
    name: 'the Inngest route registers a lookup function again',
    file: 'app/api/inngest/route.ts',
    from: '  functions: [],',
    to: '  functions: [walletLookup],',
  },
  {
    name: 'the API route stops kicking the worker, so a large job waits for a tick',
    file: 'app/api/v1/jobs/route.ts',
    from: '    after(async () => {\n      try {\n        await processJobChunk(jobId);',
    to: '    after(async () => {\n      try {\n        void jobId;',
  },
  {
    // The race itself: a claim that ignores the lease takes a job a live
    // holder is working, so a tick and a kick run one job at once.
    name: 'the claim ignores a live lease, so the cron and a kick work one job at once',
    file: 'lib/job-processor.ts',
    from: "        inArray(lookupJobs.status, ['pending', 'processing']),\n        claimable()\n",
    to: "        inArray(lookupJobs.status, ['pending', 'processing'])\n",
  },
  {
    name: 'a refused claim still writes the row another invocation holds',
    file: 'lib/job-processor.ts',
    from: '    return { completed: false, busy: true, ...stats };',
    to: "    await db\n      .update(lookupJobs)\n      .set({ status: 'processing', updatedAt: new Date() })\n      .where(eq(lookupJobs.id, jobId));\n    return { completed: false, busy: true, ...stats };",
  },
  {
    // A lease shorter than a holder's life runs out under it, and the next
    // tick takes the job while the first is still working it.
    name: 'the lease is shorter than the routes that hold it',
    file: 'lib/job-processor.ts',
    from: 'export const LEASE_SECONDS = 330;',
    to: 'export const LEASE_SECONDS = 120;',
  },
  {
    name: 'the worker route outlives the lease it holds',
    file: 'app/api/jobs/worker/route.ts',
    from: 'export const maxDuration = 300;',
    to: 'export const maxDuration = 800;',
  },
  {
    // An undeclared duration is the platform default, which this repo cannot
    // read and Vercel has changed before.
    name: 'the API route stops declaring how long it can hold a lease',
    file: 'app/api/v1/jobs/route.ts',
    from: 'export const maxDuration = 300;\n',
    to: '',
  },
  {
    name: 'a lease that has not run out is free to take',
    file: 'lib/job-processor.ts',
    from: '    ${lookupJobs.leasedUntil} <= now()\n',
    to: '    ${lookupJobs.leasedUntil} IS NOT NULL\n',
  },
  {
    // A processing row with no lease belongs to a pre-lease holder that may
    // still be running: the Inngest step in flight at the deploy.
    name: 'a processing job with no lease is taken at once, racing the holder from before the deploy',
    file: 'lib/job-processor.ts',
    from: '      ${lookupJobs.leasedUntil} IS NULL\n      AND (',
    to: '      ${lookupJobs.leasedUntil} IS NULL\n      OR (',
  },
  {
    // The Drizzle raw-SQL trap: updated_at holds UTC wall time, and a bare
    // now() reads through the session zone.
    name: 'the pre-lease wait compares UTC wall time with the session zone',
    file: 'lib/job-processor.ts',
    from: "OR ${lookupJobs.updatedAt} < (now() AT TIME ZONE 'UTC') - make_interval",
    to: 'OR ${lookupJobs.updatedAt} < now() - make_interval',
  },
  {
    name: 'a slice keeps its lease, so the job sits out five minutes between slices',
    file: 'lib/job-processor.ts',
    from: '      // Handed back for the next slice. Now, not NULL: see claimable().\n      leasedUntil: sql`now()`,\n',
    to: '',
  },
  {
    name: 'a slice hands the lease back as NULL, which reads as a holder from before leases',
    file: 'lib/job-processor.ts',
    from: '      // Handed back for the next slice. Now, not NULL: see claimable().\n      leasedUntil: sql`now()`,\n',
    to: '      leasedUntil: null,\n',
  },
  {
    name: 'a failed job keeps its lease',
    file: 'lib/job-processor.ts',
    from: '        retryCount: job.retryCount + 1,\n        updatedAt: new Date(),\n        leasedUntil: sql`now()`,\n',
    to: '        retryCount: job.retryCount + 1,\n        updatedAt: new Date(),\n',
  },
  {
    name: 'a completed job keeps its lease',
    file: 'lib/job-processor.ts',
    from: '    matchesDelivered,\n    leasedUntil: sql`now()`,\n',
    to: '    matchesDelivered,\n',
  },
  {
    // Admitted against the wallet budget, then refused by the claim: the
    // tick spends its budget on a job it cannot work.
    name: "the worker's candidate read admits jobs another invocation holds",
    file: 'lib/job-processor.ts',
    from: ".where(and(eq(lookupJobs.status, 'processing'), claimable()))",
    to: ".where(eq(lookupJobs.status, 'processing'))",
  },
  {
    // Review of #393: the claim's WHERE was checked for its status clause
    // and claimable(), not for the row key. Without it the UPDATE leases every
    // claimable job and returns the first, and this slice works another
    // customer's wallets into this job's row.
    name: "the claim is not keyed on the job id, so one invocation leases every claimable job and works another customer's",
    file: 'lib/job-processor.ts',
    from: '      and(\n        eq(lookupJobs.id, jobId),\n        inArray(',
    to: '      and(\n        inArray(',
  },
  {
    // Review of #393: a substring check kept passing with this, and no job
    // is ever claimable again: the queue stops.
    name: 'the lease test and the no-lease test are ANDed, so no job is ever claimable',
    file: 'lib/job-processor.ts',
    from: '    ${lookupJobs.leasedUntil} <= now()\n    OR (\n',
    to: '    ${lookupJobs.leasedUntil} <= now()\n    AND (\n',
  },
  {
    // Review of #393: the fragment `<= now()` survives a suffix, and every
    // live 330-second lease is free to the next tick.
    name: 'a lease is free before it runs out',
    file: 'lib/job-processor.ts',
    from: '    ${lookupJobs.leasedUntil} <= now()\n',
    to: "    ${lookupJobs.leasedUntil} <= now() + interval '6 minutes'\n",
  },
  {
    // The finding the review confirmed: writes after the claim matched on the
    // id alone, so a holder resumed after its lease ran out cut a completed,
    // billed job back to its own stale rows.
    name: 'a write after the claim matches the job id alone, so a stale holder overwrites a completed job',
    file: 'lib/job-processor.ts',
    from: '    .where(owned(job.id, job.leaseToken!))',
    to: '    .where(eq(lookupJobs.id, job.id))',
  },
  {
    name: 'the fence drops the token, so any holder of a running job can write it',
    file: 'lib/job-processor.ts',
    from: '    eq(lookupJobs.leaseToken, token),\n',
    to: '',
  },
  {
    // A stale holder's catch would then write 'failed' over a job another
    // invocation had just completed.
    name: 'the fence drops the running check, so a stale holder can write a finished job',
    file: 'lib/job-processor.ts',
    from: "    eq(lookupJobs.leaseToken, token),\n    eq(lookupJobs.status, 'processing')\n",
    to: '    eq(lookupJobs.leaseToken, token)\n',
  },
  {
    name: 'a fenced write that matched nothing carries on, so a holder that lost the job keeps working it',
    file: 'lib/job-processor.ts',
    from: '  if (rows.length === 0) throw new LeaseLostError(job.id);\n',
    to: '',
  },
  {
    name: 'every claim keeps the old token, so a stale holder still matches the fence',
    file: 'lib/job-processor.ts',
    from: '      leaseToken: sql`gen_random_uuid()`,\n',
    to: '',
  },
  {
    name: 'a stage write bypasses the fence',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, { currentStage: stage, updatedAt: new Date() });',
    to: '  await db\n    .update(lookupJobs)\n    .set({ currentStage: stage, updatedAt: new Date() })\n    .where(eq(lookupJobs.id, job.id));',
  },
  {
    name: 'a holder that lost the job marks it failed anyway, over the invocation that holds it',
    file: 'lib/job-processor.ts',
    from: '    if (error instanceof LeaseLostError) {\n      console.warn(error.message);\n',
    to: '    if (!error) {\n      console.warn(String(error));\n',
  },
  {
    name: 'a lost lease in the failure write escapes as an error, reporting a job this holder never failed',
    file: 'lib/job-processor.ts',
    from: '      if (!(writeError instanceof LeaseLostError)) throw writeError;',
    to: '      throw writeError;',
  },
  {
    name: 'finalize charges without re-asserting the claim',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, {\n    processedCount: job.wallets.length,',
    to: '  if (options.fastMode) await writeOwned(db, job, {\n    processedCount: job.wallets.length,',
  },
  {
    // A second history row for one job, the duplicate the review found.
    name: 'finalize saves history without re-asserting the claim',
    file: 'lib/job-processor.ts',
    from: '    await renewLease(db, job);\n    try {\n      // Always keyed on the job',
    to: '    try {\n      // Always keyed on the job',
  },
  {
    name: 'finalize writes the graph without re-asserting the claim',
    file: 'lib/job-processor.ts',
    from: '    await renewLease(db, job);\n    const writeResult = await upsertSocialGraphWithRetry(',
    to: '    const writeResult = await upsertSocialGraphWithRetry(',
  },
  {
    // A slice the platform kills never reaches its catch, so without the
    // count it is retaken for as long as the upstream stays slow.
    name: 'the claim stops counting attempts, so a slice killed every time is retaken for ever',
    file: 'lib/job-processor.ts',
    from: '      sliceAttempts: sql`${lookupJobs.sliceAttempts} + 1`,\n',
    to: '',
  },
  {
    name: 'a saved slice keeps its attempt count, so ordinary progress walks a job into the cap',
    file: 'lib/job-processor.ts',
    from: '      leasedUntil: sql`now()`,\n      sliceAttempts: 0,\n    });\n\n    return {\n      completed: false,',
    to: '      leasedUntil: sql`now()`,\n    });\n\n    return {\n      completed: false,',
  },
  {
    name: 'an exhausted job keeps its count, so an admin rerun fails again at once',
    file: 'lib/job-processor.ts',
    from: '          errorMessage: message,\n          updatedAt: new Date(),\n          leasedUntil: sql`now()`,\n          sliceAttempts: 0,\n',
    to: '          errorMessage: message,\n          updatedAt: new Date(),\n          leasedUntil: sql`now()`,\n',
  },
  {
    name: 'a killed slice is retried at full size, so it is killed again the same way',
    file: 'lib/job-processor.ts',
    from: '  return CHUNK_SIZE >> Math.min(Math.max(attempts - 1, 0), 3);',
    to: '  return CHUNK_SIZE;',
  },
  {
    name: 'the slice ignores the attempt count',
    file: 'lib/job-processor.ts',
    from: '      startIndex + sliceSizeFor(job.sliceAttempts)',
    to: '      startIndex + CHUNK_SIZE',
  },
  {
    name: 'the attempt cap never fires',
    file: 'lib/job-processor.ts',
    from: '    if (job.sliceAttempts > MAX_SLICE_ATTEMPTS) {',
    to: '    if (job.sliceAttempts > MAX_SLICE_ATTEMPTS * 100) {',
  },
  {
    name: 'the attempt cap is raised until it never binds',
    file: 'lib/job-processor.ts',
    from: 'export const MAX_SLICE_ATTEMPTS = 5;',
    to: 'export const MAX_SLICE_ATTEMPTS = 500;',
  },
  {
    // The review's trigger: 60 serial batches, each able to wait out a
    // 15-second RPC timeout, outrun a 300-second invocation.
    name: 'ENS reverse resolution ignores the deadline',
    file: 'lib/ens.ts',
    from: '    if (ensPastDeadline(opts?.deadline, wallets.slice(i), opts?.failedWallets))\n      break;\n',
    to: '',
  },
  {
    name: 'ENS text records ignore the deadline',
    file: 'lib/ens.ts',
    from: '    if (\n      ensPastDeadline(\n        opts?.deadline,\n        walletsWithENS.slice(i).map(([wallet]) => wallet),\n        opts?.failedWallets\n      )\n    )\n      break;\n',
    to: '',
  },
  {
    // Bugbot's 2026-08-25 High, on the ENS side: a wallet nobody reached is
    // cached as "checked, has nothing" and stored as a negative.
    name: 'ENS wallets past the deadline are not recorded as failed, so they are cached as empty',
    file: 'lib/ens.ts',
    from: '  for (const wallet of unreached) failedWallets?.add(wallet.toLowerCase());\n',
    to: '',
  },
  {
    name: 'the worker gives ENS no deadline',
    file: 'lib/job-processor.ts',
    from: '              deadline: ensDeadline,\n',
    to: '',
  },
  {
    name: 'the worker drops what ENS skipped from the failed set, so it is stored as a negative',
    file: 'lib/job-processor.ts',
    from: '        apiFailedWallets.add(wallet);\n        if (ensDeadline === invocationDeadline) cutShort.add(wallet);',
    to: '        if (ensDeadline === invocationDeadline) cutShort.add(wallet);',
  },
  // --- the verify pass on #393 ---------------------------------------------
  {
    // Finding 6: the renewal's body was never read. A rotated token makes the
    // next fenced write find the job lost after its charge, and every job
    // then ends failed and billed.
    name: 'a renewal rotates the token, so the write after the charge finds the job lost',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n  });\n}',
    to: '  await writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n    leaseToken: sql`gen_random_uuid()`,\n  });\n}',
  },
  {
    name: 'a renewal hands the lease back just before the history save and the graph write',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n  });\n}',
    to: '  await writeOwned(db, job, {\n    leasedUntil: sql`now()`,\n  });\n}',
  },
  {
    name: 'a renewal is not awaited, so a holder that lost the job saves and writes the graph anyway',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n  });\n}',
    to: '  void writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n  });\n}',
  },
  {
    name: 'a renewal swallows a lost lease',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n  });\n}',
    to: '  await writeOwned(db, job, {\n    leasedUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,\n  }).catch(() => {});\n}',
  },
  {
    // Finding 7: a substring check passed a conditional renewal.
    name: 'the renewal before the history save is conditional, so a stale holder saves a second copy',
    file: 'lib/job-processor.ts',
    from: '  if (options.saveToHistory) {\n    await renewLease(db, job);',
    to: '  if (options.saveToHistory) {\n    if (options.fastMode) await renewLease(db, job);',
  },
  {
    name: 'the renewal before the graph write is conditional',
    file: 'lib/job-processor.ts',
    from: '  if (positiveResults.length > 0) {\n    await renewLease(db, job);',
    to: '  if (positiveResults.length > 0) {\n    if (options.fastMode) await renewLease(db, job);',
  },
  {
    // Findings 0 and 4: without the save, a job billed and then killed goes
    // back through the providers, counts toward the cap, and can end failed
    // with the debit standing.
    name: 'the finished rows are not saved before the charge, so a job killed after it can be failed billed',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, {\n    processedCount: job.wallets.length,\n    partialResults: results,\n',
    to: '  await writeOwned(db, job, {\n',
  },
  {
    // Final check on #393: past the cap, a saved job must be finished.
    name: 'the attempt cap fails a job whose rows are all saved',
    file: 'lib/job-processor.ts',
    from: '      if (!saved) {\n        const message',
    to: '      if (true) {\n        const message',
  },
  {
    // Past the cap a billed, unsaved job must stop: retrying it for ever is
    // what an admin rerun of a billed job under a persistent error did.
    name: 'a billed job that never saves is retried past the cap for ever',
    file: 'lib/job-processor.ts',
    from: '      if (!saved) {\n        const message',
    to: '      if (!saved && !billed) {\n        const message',
  },
  {
    name: 'a billed job stopped at the cap is told to submit again, and charged twice when it does',
    file: 'lib/job-processor.ts',
    from: '        const message = billed ? BILLED_STOPPED : SLICES_EXHAUSTED;',
    to: '        const message = SLICES_EXHAUSTED;',
  },
  {
    name: 'a billed job stops at the cap with no line for ops to act on',
    file: 'lib/job-processor.ts',
    from: '        if (billed) {\n          console.error(',
    to: '        if (billed) {\n          console.log(',
  },
  {
    name: 'the charged-job answer tells the customer to submit again',
    file: 'lib/job-processor.ts',
    from: "  'Processing stopped after this lookup was charged. Contact help@walletlink.social for a rerun or a refund.';",
    to: "  'Processing stopped after this lookup was charged. Submit the list again.';",
  },
  {
    name: 'the failure path fails a job whose charge has landed',
    file: 'lib/job-processor.ts',
    from: '      if (saved || billed) {',
    to: '      if (saved) {',
  },
  {
    // The final check's finding: this is the form that read correctly and
    // never matched, because Drizzle renders both columns unqualified.
    name: 'the ledger check correlates through columns again, so it compares credit_ledger to itself',
    file: 'lib/job-processor.ts',
    from: "exists (select 1 from credit_ledger cl where cl.job_id = ${jobId}::uuid and cl.paid_from <> 'unlock')",
    // The same bug in the names in scope here: `${lookupJobs.id}` renders as
    // a bare "id", which inside the subquery is credit_ledger's own id.
    to: "exists (select 1 from credit_ledger where job_id = ${lookupJobs.id} and paid_from <> 'unlock')",
  },
  {
    name: 'an unlock row counts as the charge',
    file: 'lib/job-processor.ts',
    from: "cl.job_id = ${jobId}::uuid and cl.paid_from <> 'unlock')",
    to: 'cl.job_id = ${jobId}::uuid)',
  },
  {
    // Finding 1 of the verify pass: ungated saves carried no job id, so
    // nothing stopped a second.
    name: 'an ungated job saves history without its job id, so a second finalize saves it again',
    file: 'lib/job-processor.ts',
    from: '        { jobId: job.id, matchesDelivered, leaseToken: job.leaseToken! }\n',
    to: '        matchesDelivered !== null\n          ? { jobId: job.id, matchesDelivered, leaseToken: job.leaseToken! }\n          : undefined\n',
  },
  {
    name: "a second pass keeps the first pass's gate, so a saved copy of a gated job opens every match",
    file: 'lib/history.ts',
    from: 'DO UPDATE SET matches_delivered = excluded.matches_delivered WHERE',
    to: 'DO UPDATE SET matches_delivered = lookup_history.matches_delivered WHERE',
  },
  {
    name: "a job's history save goes back to DO NOTHING, and the gate decided later never reaches history",
    file: 'lib/history.ts',
    from: 'ON CONFLICT (job_id) DO UPDATE SET matches_delivered = excluded.matches_delivered WHERE excluded.matches_delivered IS NOT NULL AND lookup_history.matches_delivered IS DISTINCT FROM excluded.matches_delivered',
    to: 'ON CONFLICT (job_id) DO NOTHING',
  },
  {
    name: 'a gate correction counts as a save, so history_saved fires twice for one lookup',
    file: 'lib/history.ts',
    from: '  if (row) return row.inserted ? row.id : null;',
    to: '  if (row) return row.id;',
  },
  {
    // Final check on #393: the rerun's results never reached saved history.
    name: "an admin rerun keeps the old saved lookup attached, so the rerun's results are never saved",
    file: 'app/api/admin/jobs/route.ts',
    from: '      await db\n        .update(lookupHistory)\n        .set({ jobId: null })\n        .where(eq(lookupHistory.jobId, id));\n',
    to: '',
  },
  {
    name: 'history_saved counts a save that wrote nothing',
    file: 'lib/job-processor.ts',
    from: '      if (lookupId) {\n',
    to: '      if (lookupId || true) {\n',
  },
  {
    name: 'the history index is not unique, so ON CONFLICT has nothing to meet',
    file: 'scripts/migrate-job-lease.ts',
    from: 'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS lookup_history_job_id_key',
    to: 'CREATE INDEX CONCURRENTLY IF NOT EXISTS lookup_history_job_id_key',
  },
  {
    // Findings 2 and 3: the admin's retry kept the kills of the run it
    // replaced, and the next claim failed the job before any work.
    name: 'an admin retry keeps the attempt count, so a job killed five times fails at its first claim',
    file: 'app/api/admin/jobs/route.ts',
    from: "          // old attempt is fenced out, since the row is no longer its token's.\n          sliceAttempts: 0,\n",
    to: "          // old attempt is fenced out, since the row is no longer its token's.\n",
  },
  {
    name: 'an admin retry keeps the old lease, so the rerun waits out a holder that is gone',
    file: 'app/api/admin/jobs/route.ts',
    from: "          // old attempt is fenced out, since the row is no longer its token's.\n          sliceAttempts: 0,\n          leasedUntil: null,\n",
    to: "          // old attempt is fenced out, since the row is no longer its token's.\n          sliceAttempts: 0,\n",
  },
  {
    // Finding 8: an unbounded budget lets a slow RPC run the slice to the kill.
    name: 'the ENS deadline is widened past the invocation',
    file: 'lib/job-processor.ts',
    from: 'export const ENS_SLICE_BUDGET_MS = 120_000;',
    to: 'export const ENS_SLICE_BUDGET_MS = 1_200_000;',
  },
  {
    // Finding 9: only `.update(lookupJobs)` was counted.
    name: 'a stage write goes through raw SQL, around the fence',
    file: 'lib/job-processor.ts',
    from: '  await writeOwned(db, job, { currentStage: stage, updatedAt: new Date() });',
    to: '  await db.execute(\n    sql`UPDATE lookup_jobs SET current_stage = ${stage} WHERE id = ${job.id}`\n  );',
  },
  {
    // Finding 10: every job path names every schema column.
    name: 'the schema names the attempt column differently from the migration',
    file: 'db/schema.ts',
    from: "    sliceAttempts: integer('slice_attempts').default(0).notNull(),",
    to: "    sliceAttempts: integer('slice_attempt').default(0).notNull(),",
  },
  {
    name: 'the migration adds an attempt column the schema does not name',
    file: 'scripts/migrate-job-lease.ts',
    from: 'ADD COLUMN IF NOT EXISTS slice_attempts integer NOT NULL DEFAULT 0',
    to: 'ADD COLUMN IF NOT EXISTS slice_attempt integer NOT NULL DEFAULT 0',
  },
  {
    // A job Inngest left mid-run: processed_count is its count, and no rows
    // were saved, so trusting it completes the job without those wallets.
    name: 'a resume trusts processed_count alone, and finishes a job without the wallets before it',
    file: 'lib/job-processor.ts',
    from: '  const job = resumeFromSavedPrefix(claimed);',
    to: '  const job = claimed;',
  },
  {
    name: 'a restart keeps the counts from the run it discards, counting matches twice',
    file: 'lib/job-processor.ts',
    from: '        twitterFound: 0,\n        farcasterFound: 0,\n        anySocialFound: 0,\n        cacheHits: 0,\n      };',
    to: '      };',
  },
  {
    // The job's wallets keep the submitted case; the saved rows are lowered.
    name: "the resume check compares case, so the worker's own progress restarts every slice",
    file: 'lib/job-processor.ts',
    from: "typeof w === 'string' ? w.toLowerCase() : w",
    to: 'w',
  },
  {
    name: 'the resume check compares lengths, so a repeated address restarts the job for ever',
    file: 'lib/job-processor.ts',
    from: '  const upTo = Math.min(job.processedCount, job.wallets.length);\n',
    to: '  const upTo = Math.min(job.processedCount, job.wallets.length);\n  if (saved.size < upTo) return { ...job, processedCount: 0 };\n',
  },
  {
    // The retention sweep nulls the wallets of a job untouched for 30 days,
    // and this runs before the failure handler exists.
    name: 'the resume check throws on a stripped wallet list, stranding the job under its lease',
    file: 'lib/job-processor.ts',
    from: "typeof w === 'string' ? w.toLowerCase() : w",
    to: '(w as string).toLowerCase()',
  },
  // --- one invocation, many slices (STA-44) -------------------------------
  // An invocation worked one slice and left the rest to the cron, so a
  // 10,000-address fast scan took four ticks. It now takes slices while its
  // budget lasts; each mutation below breaks the budget, the stop, or the
  // claim each slice goes through.
  {
    name: 'slice loop: the budget runs to the route end, so a late slice is killed before it saves',
    file: 'lib/job-processor.ts',
    from: 'export const INVOCATION_BUDGET_MS = 240_000;',
    to: 'export const INVOCATION_BUDGET_MS = 290_000;',
  },
  {
    name: 'slice loop: the budget cannot hold an ENS budget, so the first slice loses ENS to it',
    file: 'lib/job-processor.ts',
    from: 'export const INVOCATION_BUDGET_MS = 240_000;',
    to: 'export const INVOCATION_BUDGET_MS = 150_000;',
  },
  {
    // The stop condition without its estimate: the loop starts a slice at
    // 200 s of 240 and it ends at 250.
    name: 'slice loop: a slice starts with no estimate of its length, so the last one overruns the budget',
    file: 'lib/job-processor.ts',
    from: '    if (now() + estimateMs > invocationDeadline) return result;',
    to: '    if (now() > invocationDeadline) return result;',
  },
  {
    name: 'slice loop: nothing stops it for time, so it runs slices into the platform kill',
    file: 'lib/job-processor.ts',
    from: '    if (now() + estimateMs > invocationDeadline) return result;\n',
    to: '',
  },
  {
    name: 'slice loop: the budget restarts with every slice, so an invocation never runs out of it',
    file: 'lib/job-processor.ts',
    from: '  const invocationDeadline = now() + budgetMs;\n  let savedThrough = -1;\n  for (;;) {\n',
    to: '  let savedThrough = -1;\n  for (;;) {\n    const invocationDeadline = now() + budgetMs;\n',
  },
  {
    name: "slice loop: each slice is handed its own deadline, so a late slice's sources run past the invocation",
    file: 'lib/job-processor.ts',
    from: '    const result = await slice(invocationDeadline);',
    to: '    const result = await slice(now() + budgetMs);',
  },
  {
    // The lease between slices: a slice that found the job held, or lost it
    // part-way, comes back busy, and the next claim is refused the same way.
    name: 'slice loop: it keeps claiming a job another invocation holds, spinning on refused claims until the budget ends',
    file: 'lib/job-processor.ts',
    from: '    if (result.completed || result.busy || result.error !== undefined) {',
    to: '    if (result.completed || result.error !== undefined) {',
  },
  {
    name: 'slice loop: a slice that ended in an error is retried at once',
    file: 'lib/job-processor.ts',
    from: '    if (result.completed || result.busy || result.error !== undefined) {',
    to: '    if (result.completed || result.busy) {',
  },
  {
    name: 'slice loop: it takes another slice of a finished job',
    file: 'lib/job-processor.ts',
    from: '    if (result.completed || result.busy || result.error !== undefined) {',
    to: '    if (result.busy || result.error !== undefined) {',
  },
  {
    name: 'slice loop: a slice that saved nothing is taken again, and again',
    file: 'lib/job-processor.ts',
    from: '    if (result.processedCount <= savedThrough) return result;\n',
    to: '',
  },
  {
    name: 'slice loop: processJobChunk works one slice again, so a fast scan waits on the cron',
    file: 'lib/job-processor.ts',
    from: '  return runSlices(\n    (invocationDeadline) => processJobSlice(jobId, invocationDeadline),\n    budgetMs\n  );',
    to: '  return processJobSlice(jobId, Date.now() + budgetMs);',
  },
  {
    name: 'slice loop: the cron worker widens its own budget past the margin',
    file: 'app/api/jobs/worker/route.ts',
    from: '          const result = await processJobChunk(job.id);',
    to: '          const result = await processJobChunk(job.id, 600_000);',
  },
  {
    name: "slice loop: a late slice's ENS pass ignores the invocation deadline and reads into the kill",
    file: 'lib/job-processor.ts',
    from: '  return Math.min(sliceStartedAt + ENS_SLICE_BUDGET_MS, invocationDeadline);',
    to: '  return sliceStartedAt + ENS_SLICE_BUDGET_MS;',
  },
  {
    // The other half: counted from the invocation, a slice started 100 s in
    // gets 20 s of ENS, and every wallet after that is recorded unreached.
    name: "slice loop: a later slice's ENS budget is counted from the invocation, so its wallets go unreached",
    file: 'lib/job-processor.ts',
    from: '  return Math.min(sliceStartedAt + ENS_SLICE_BUDGET_MS, invocationDeadline);',
    to: '  return Math.min(\n    invocationDeadline - INVOCATION_BUDGET_MS + ENS_SLICE_BUDGET_MS,\n    invocationDeadline\n  );',
  },
  {
    name: 'slice loop: the slice gives ENS its per-slice deadline alone',
    file: 'lib/job-processor.ts',
    from: '      const ensDeadline = ensDeadlineFor(sliceStartedAt, invocationDeadline);',
    to: '      const ensDeadline = sliceStartedAt + ENS_SLICE_BUDGET_MS;',
  },
  {
    name: 'slice loop: the slice gives Web3Bio no deadline, so a late slice runs its waves into the kill',
    file: 'lib/job-processor.ts',
    from: '            deadline: invocationDeadline,\n',
    to: '',
  },
  // --- the prefix save (review of #397) -----------------------------------
  // A late slice slower than the one before it lost the tail of its Web3Bio
  // pass to the invocation deadline with every upstream healthy, and saved
  // those wallets as done. Each mutation below puts part of that back.
  {
    name: 'prefix save: the slice saves past the wallets the deadline cut, so they finish as misses never asked',
    file: 'lib/job-processor.ts',
    from: '    const newProcessedCount = startIndex + reached;',
    to: '    const newProcessedCount = startIndex + walletsToProcess.length;',
  },
  {
    name: 'prefix save: the stats count the wallets handed on, so the next slice counts them twice',
    file: 'lib/job-processor.ts',
    from: '    const chunkResults = walletsToProcess\n      .slice(0, reached)\n',
    to: '    const chunkResults = walletsToProcess\n',
  },
  {
    name: 'prefix save: the saved prefix ignores what was cut',
    file: 'lib/job-processor.ts',
    from: '  if (cutShort.size === 0) return wallets.length;\n  const at = wallets.findIndex(',
    to: '  if (cutShort.size >= 0) return wallets.length;\n  const at = wallets.findIndex(',
  },
  {
    name: 'prefix save: the saved prefix runs to the last wallet cut, not the first',
    file: 'lib/job-processor.ts',
    from: '  const at = wallets.findIndex((w) => cutShort.has(w.toLowerCase()));',
    to: '  const at = wallets.findLastIndex((w) => cutShort.has(w.toLowerCase()));',
  },
  {
    name: 'prefix save: a cut slice keeps the rows it handed on, so the next slice merges into half-done rows',
    file: 'lib/job-processor.ts',
    from: '      results.delete(wallet);\n      if (cacheHitWallets.has(wallet)) cacheHits--;',
    to: '      if (cacheHitWallets.has(wallet)) cacheHits--;',
  },
  {
    // A repeated address answers for its earlier place: dropping its row
    // leaves the saved part short a row, and the resume check restarts the job.
    name: 'prefix save: the drop takes a row the saved part still needs',
    file: 'lib/job-processor.ts',
    from: '      .filter((w) => !kept.has(w))\n',
    to: '',
  },
  {
    name: 'prefix save: cache hits keep the wallets handed on, so they are counted again',
    file: 'lib/job-processor.ts',
    from: '      if (cacheHitWallets.has(wallet)) cacheHits--;\n',
    to: '',
  },
  {
    name: 'prefix save: ENS wallets the invocation cut are saved as done',
    file: 'lib/job-processor.ts',
    from: '        if (ensDeadline === invocationDeadline) cutShort.add(wallet);\n',
    to: '',
  },
  {
    // ENS's own budget stopping it is a degraded upstream: unchecked, not
    // retried, as on main. Handing those on too would redo them every slice.
    name: "prefix save: ENS's own budget is taken for the invocation's, and its skips are retried every slice",
    file: 'lib/job-processor.ts',
    from: '        if (ensDeadline === invocationDeadline) cutShort.add(wallet);',
    to: '        cutShort.add(wallet);',
  },
  {
    name: 'prefix save: the worker gives Web3Bio no cut set, so its cut wallets are saved as done',
    file: 'lib/job-processor.ts',
    from: '            deadline: invocationDeadline,\n            cutShort,\n',
    to: '            deadline: invocationDeadline,\n',
  },
  {
    name: "prefix save: Web3Bio calls every unreached wallet cut, its own ceiling's included",
    file: 'lib/web3bio.ts',
    from: '        if (callerCuts) opts?.cutShort?.add(wallet.toLowerCase());',
    to: '        opts?.cutShort?.add(wallet.toLowerCase());',
  },
  {
    name: 'prefix save: Web3Bio never records a cut wallet',
    file: 'lib/web3bio.ts',
    from: '        if (callerCuts) opts?.cutShort?.add(wallet.toLowerCase());\n',
    to: '',
  },
  {
    name: 'prefix save: Web3Bio takes any caller deadline for a cut, even one past its own ceiling',
    file: 'lib/web3bio.ts',
    from: '    callerDeadline < startTime + batchDeadlineMs(walletCount)',
    to: '    callerDeadline > 0',
  },
  {
    name: 'slice loop: the estimate is not scaled to the next slice, so a full slice after a halved one is under-gated',
    file: 'lib/job-processor.ts',
    from: '        ? (lastSliceMs * result.nextSliceSize) / result.sliceSize\n',
    to: '        ? lastSliceMs\n',
  },
  {
    name: "slice loop: the next slice's size is reported as the one just taken",
    file: 'lib/job-processor.ts',
    from: '      nextSliceSize: Math.min(\n        sliceSizeFor(1),',
    to: '      nextSliceSize: Math.min(\n        walletsToProcess.length,',
  },
  {
    name: "slice loop: the loop's default clock is not the wall clock, so every deadline it hands a slice is in 1970 and ENS and Web3Bio reach no wallet",
    file: 'lib/job-processor.ts',
    from: '  now: () => number = Date.now\n',
    to: '  now: () => number = () => performance.now()\n',
  },
  {
    name: 'a saved or billed job handed back after an error reports no error, so the loop reclaims it at once',
    file: 'lib/job-processor.ts',
    from: "          cacheHits: job.cacheHits,\n          error: error instanceof Error ? error.message : 'Unknown error',\n        };\n      }\n      await writeOwned(db, job, {\n        status: 'failed',",
    to: "          cacheHits: job.cacheHits,\n        };\n      }\n      await writeOwned(db, job, {\n        status: 'failed',",
  },
  {
    name: 'slice loop: the scan depth page states a slice size the code does not use',
    file: 'docs-site/concepts/scan-depth.mdx',
    from: 'Every lookup works its list 3,000 addresses at a time',
    to: 'Every lookup works its list 2,000 addresses at a time',
  },
  {
    name: 'slice loop: the API description states a pass budget the code does not use',
    file: 'docs-site/openapi.yaml',
    from: 'worker takes a job 3,000 addresses at a time for up to four minutes,',
    to: 'worker takes a job 3,000 addresses at a time for up to five minutes,',
  },
  {
    name: 'slice loop: the scan depth page promises a list of any size in seconds again',
    file: 'docs-site/concepts/scan-depth.mdx',
    from: '    of 10,000 addresses comes back in seconds.',
    to: '    of any size comes back in seconds.',
  },
  {
    name: "slice loop: Web3Bio ignores the caller's deadline",
    file: 'lib/web3bio.ts',
    from: '    callerDeadline ?? Infinity',
    to: '    Infinity',
  },
  {
    name: 'slice loop: the Web3Bio batch drops the deadline it was given',
    file: 'lib/web3bio.ts',
    from: '  const deadline = waveDeadline(startTime, wallets.length, opts?.deadline);',
    to: '  const deadline = waveDeadline(startTime, wallets.length);',
  },

  {
    // The load-bearing order: suppression rows commit FIRST, then the
    // erasure. Fired without awaiting, the deletes race an in-flight sweep
    // batch that can re-insert the mapping before any guard exists.
    name: 'the erasure runs before the suppression rows exist, reopening the re-insert window',
    file: 'app/api/admin/removal/route.ts',
    from: '    outcomes = await insertSuppressions(db, targets, lane, reason);',
    to: '    outcomes = new Map();\n    void insertSuppressions(db, targets, lane, reason);',
  },
  {
    // The exact shape of propagateManualCorrection, which is correct there
    // and forbidden here: a swallowed amend failure is masked by the
    // serve-time filter forever, while the operator reads "removed".
    name: 'the jsonb amend goes fail-soft, copying the manual-correction shape',
    file: 'lib/removal-admin.ts',
    from:
      '  const historyRows = await amendSavedCopies(\n' +
      '    db,\n' +
      "    'lookup_history',\n" +
      "    'results',\n" +
      '    identifier,\n' +
      '    RESULT_MATCH_KEY[kind],\n' +
      '    RESULT_STRIP[kind],\n' +
      "    kind === 'twitter'\n" +
      '  );',
    to:
      '  const historyRows = await amendSavedCopies(\n' +
      '    db,\n' +
      "    'lookup_history',\n" +
      "    'results',\n" +
      '    identifier,\n' +
      '    RESULT_MATCH_KEY[kind],\n' +
      '    RESULT_STRIP[kind],\n' +
      "    kind === 'twitter'\n" +
      '  ).catch((error) => {\n' +
      "    console.error('lookup_history amend failed:', error);\n" +
      '    return 0;\n' +
      '  });',
  },
  {
    // The triggers only guard writes: with the forward filter gone, a
    // restored backup or a failed erasure keeps serving the mapping to
    // every keyed caller until some write happens to hit the trigger.
    name: 'the single forward lookup stops asking the suppression list',
    file: 'app/api/v1/wallet/[address]/route.ts',
    from: "  if (isKindSuppressed(suppression, 'wallet', normalizedAddress)) {\n",
    to: '  if (false) {\n',
  },
  {
    name: 'the batch serves suppressed wallets straight off the index again',
    file: 'app/api/v1/batch/route.ts',
    from: "    if (isKindSuppressed(suppression, 'wallet', r.wallet)) return false;\n",
    to: '    if (false) return false;\n',
  },
  {
    name: 'the endpoint writes its own timestamps, defeating the per-row jitter',
    file: 'lib/removal-admin.ts',
    from:
      '      INSERT INTO suppressed_identifiers (kind, identifier, reason, lane)\n' +
      '      VALUES (${t.kind}, ${t.identifier}, ${reason}, ${lane})',
    to:
      '      INSERT INTO suppressed_identifiers (kind, identifier, reason, lane, requested_at, created_at)\n' +
      '      VALUES (${t.kind}, ${t.identifier}, ${reason}, ${lane}, now(), now())',
  },
  {
    name: 'the jitter collapses to a shared now(), so co-batched rows re-join by equality',
    file: 'scripts/migrate-suppression.ts',
    from: "const JITTERED_DEFAULT = `(now() - random() * interval '4 hours')`;",
    to: 'const JITTERED_DEFAULT = `now()`;',
  },
  {
    // EXCLUDED reflects BEFORE INSERT edits, so an INSERT-only guard leaks
    // a suppressed handle back through COALESCE(EXCLUDED.x, stored.x) and
    // through every literal-set UPDATE writer.
    name: 'the guard fires on INSERT alone, so the upsert conflict branch keeps the handle',
    file: 'scripts/migrate-suppression.ts',
    from: '             BEFORE INSERT OR UPDATE ON ${a.table}',
    to: '             BEFORE INSERT ON ${a.table}',
  },
  {
    // The coverage assertion's whole reason to exist: an identity-carrying
    // table added later, with no trigger and no boundary entry, must fail
    // the build rather than quietly falsify the promise.
    name: 'a new identity-carrying table ships with no trigger and no boundary entry',
    file: 'db/schema.ts',
    from: 'export type SuppressedIdentifier = typeof suppressedIdentifiers.$inferSelect;',
    to:
      "export const probeContacts = pgTable('probe_contacts', {\n" +
      "  wallet: text('wallet').primaryKey(),\n" +
      '});\n\n' +
      'export type SuppressedIdentifier = typeof suppressedIdentifiers.$inferSelect;',
  },
  {
    name: 'a guarded table quietly leaves the attachment list',
    file: 'scripts/migrate-suppression.ts',
    from:
      '  {\n' +
      "    table: 'known_agents',\n" +
      "    fn: 'suppression_guard_skip',\n" +
      "    args: `'wallet=wallet', 'twitter=twitter_handle', 'farcaster=farcaster'`,\n" +
      '  },\n',
    to: '',
  },
  {
    name: 'the quarantine table joins the nightly dump, stretching 30 days into a 90-day artifact',
    file: 'scripts/migrate-grant-readonly.ts',
    from: "  'sanctions_freeze_releases',\n];\n\nconst GRANTS",
    to: "  'sanctions_freeze_releases',\n  'suppression_quarantine',\n];\n\nconst GRANTS",
  },
  {
    name: 'the suppression list leaves the dump, so a restore un-removes everyone who asked',
    file: 'scripts/migrate-grant-readonly.ts',
    // Re-anchored 2026-09-25: `sanctions_screenings` now follows it in the
    // list, so the seeded defect deletes this line alone.
    from: "  'suppressed_identifiers',\n  // Added 2026-09-25 with sanctions screening",
    to: '  // Added 2026-09-25 with sanctions screening',
  },
  {
    // The refusal is deleted but the logging stays, which is how fail-open
    // usually looks in review: the error is "handled" and the stored payload
    // ships unfiltered anyway.
    name: 'a failed serve-time filter falls through to the stored payload',
    file: 'app/api/v1/jobs/[id]/route.ts',
    from:
      "      console.error('Suppression filter failed on /v1/jobs read:', error);\n" +
      '      return apiError(',
    to:
      "      console.error('Suppression filter failed on /v1/jobs read:', error);\n" +
      '      void apiError(',
  },
  {
    // The free count above the paywall becomes an existence oracle: a
    // nonzero total for a suppressed handle is exactly the confirmation the
    // calibrated-disclosure decision forbids.
    name: 'the reverse count stops asking the suppression list',
    file: 'app/api/reverse/route.ts',
    from: '    handleSuppressed = (await isSuppressed(platform, [handle])).size > 0;',
    to: '    handleSuppressed = false;',
  },

  {
    // 44.5% of the name corpus is expired and still resolving. Without this
    // block the harvest emits pairs for names anybody can buy today.
    name: 'the expiry filter is deleted, so expired names emit pairs again',
    file: 'lib/basenames.ts',
    from:
      '      if (expires <= BigInt(nowSeconds)) {\n' +
      '        drops.expired++;\n' +
      '        return;\n' +
      '      }\n',
    to: '',
  },
  {
    // Fail-open, the shape this repo keeps finding: an expiry that could not
    // be read is treated as an expiry that passed.
    name: 'an unreadable expiry becomes a pass instead of a refusal',
    file: 'lib/basenames.ts',
    from:
      '      if (expires === null) {\n' +
      '        drops.expiryUnreadable++;\n' +
      '        return;\n' +
      '      }\n',
    to: '',
  },
  {
    // The filter still runs, on the wrong name. An owner whose primary name is
    // a different name of theirs gets THAT name's expiry checked, and the
    // guard reports a clean pass over a name nobody owns.
    name: 'the recovered label is no longer hashed back to the node it came from',
    file: 'lib/basenames.ts',
    from: '      if (!name || !match || rawBaseNode(match[1]) !== n.node) {',
    to: '      if (!name || !match) {',
  },
  {
    // Back to repairing free text: `x.com/name` becomes `xcom` and an email
    // becomes a handle belonging to somebody else.
    name: 'the record normaliser stops refusing values that are not handles',
    file: 'lib/basenames.ts',
    from: '  if (!/^[A-Za-z0-9_]{1,15}$/.test(candidate))\n',
    to: '  if (false)\n',
  },
  {
    // A normaliser nothing consults is a pure function with a passing test and
    // no effect on the index.
    name: 'the pipeline stops acting on what the normaliser refused',
    file: 'lib/basenames.ts',
    from:
      '      if (normalisedRecord.handle === null) {\n' +
      "        if (normalisedRecord.reject === 'numeric') drops.handleNumeric++;\n" +
      "        else if (normalisedRecord.reject === 'tooShort') drops.handleTooShort++;\n" +
      "        else if (normalisedRecord.reject === 'reservedPath')\n" +
      '          drops.handleReservedPath++;\n' +
      '        else drops.handleMalformed++;\n' +
      '        onReject?.(raw, normalisedRecord.reject);\n' +
      '        return;\n' +
      '      }\n',
    to: '',
  },
  {
    // The defect the raw-label derivation exists for. `namehash` normalises
    // and this registrar does not, so it silently reads a DIFFERENT
    // registration's expiry: `SemperAltius` and `semperaltius` are two live
    // names with two different expiry dates.
    name: 'the label is hashed with namehash again, so the expiry is read for the wrong registration',
    file: 'lib/basenames.ts',
    from: 'const rawBaseNode = (label: string): string =>\n',
    to:
      'const rawBaseNode = (label: string): string =>\n' +
      '  ethers.namehash(`${label}.base.eth`) ??\n',
  },
  {
    // ~770 wrong pairs, each landing on a real stranger: nine of the ten
    // commonest short values in the corpus are live X accounts.
    name: 'one to three character records are accepted again',
    file: 'lib/basenames.ts',
    from: '  if (candidate.length < MIN_HANDLE_LENGTH)\n',
    to: '  if (false)\n',
  },
  {
    // `x.com/intent/user?screen_name=victim` becomes `@intent`: the right
    // answer discarded and a different real account substituted for it.
    name: 'a link to a page of X is read as a handle again',
    file: 'lib/basenames.ts',
    from: '  if (url && X_RESERVED_PATHS.has(url[1].toLowerCase()))\n',
    to: '  if (false)\n',
  },
  {
    // Relying on the trigger alone is what attaches this source's name to a
    // handle it never attested: the trigger nulls the handle, the CASE arm is
    // not taken, and the ELSE appends the source anyway.
    name: 'the name-record harvest stops filtering suppressed identifiers',
    file: 'lib/basenames.ts',
    from: '    const links = await dropSuppressed(candidateLinks, stats.dropped);',
    to: '    const links = candidateLinks;',
  },
  {
    // 42P18. The same defect that turned the Neynar credit ceiling off for 19
    // days: the checkpoint never advances and every run reports clean.
    name: 'the name-record checkpoint parameter loses its cast',
    file: 'lib/basenames.ts',
    from: "jsonb_build_object('lastBlock', ${lastBlock}::bigint)",
    to: "jsonb_build_object('lastBlock', ${lastBlock})",
  },
  {
    // 20 + 30 + 30 = 80 crosses the 70 trust line on the strength of one owner
    // publishing the same unverified handle in two places.
    name: 'a name record stacks with an ENS record and crosses the trust line',
    file: 'lib/social-graph.ts',
    from:
      "        if (!sources.includes('ens') && !sources.includes('ens_onchain'))\n" +
      '          score += 30;',
    to: '        score += 30;',
  },
  {
    // The class that says a service checked the account, for evidence where
    // nobody checked the handle at all.
    name: 'a name record is published as a service attestation',
    file: 'lib/api-sources.ts',
    from: "  basename_record: 'onchain',",
    to: "  basename_record: 'attested-social',",
  },
  {
    // The inflation review caught: the upstream evidences the ACCOUNT half
    // with a dated ledger and the WALLET half with nothing, so publishing the
    // pair as owner-attested claims a proof nobody has. It would also inflate
    // the published owner-attested share with rows nobody attested.
    name: 'the creator profile is published as owner-attested again',
    file: 'lib/api-sources.ts',
    from: "  zora_profile: 'aggregated',",
    to: "  zora_profile: 'attested-social',",
  },
  {
    // The score half of the same claim: 45 puts it with the attested sources
    // instead of with the other correlated one.
    name: 'the creator profile is scored as an attestation rather than as corroboration',
    file: 'lib/social-graph.ts',
    from: "      case 'zora_profile':\n",
    to: "      case 'zora_profile_moved':\n",
  },

  {
    // The ENS-reverse-name trap, verified live: an address the platform never
    // saw returns a record whose `handle` is a stranger's ENS name. Trusting
    // it writes that stranger into the index as an attested account name.
    name: 'the account gate falls back to the handle field, so a stranger name is read as an identity',
    file: 'lib/zora-profiles.ts',
    from:
      '  const username = asString(profile.username);\n' +
      '  const linkedWallets = profile.linkedWallets;\n' +
      '  if (\n' +
      '    username === null ||\n' +
      '    !isRecord(profile.socialAccounts) ||\n' +
      '    !isRecord(linkedWallets) ||\n' +
      '    !Array.isArray(linkedWallets.edges)\n' +
      '  ) {\n' +
      '    refusals.not_an_account++;\n' +
      '    return empty;\n' +
      '  }\n',
    to:
      '  const username = asString(profile.username) ?? asString(profile.handle);\n' +
      '  const linkedWallets = isRecord(profile.linkedWallets)\n' +
      '    ? profile.linkedWallets\n' +
      '    : { edges: [] };\n',
  },
  {
    // A custodial address the person never chose, asserted to belong to their
    // X account.
    name: 'a platform-provisioned wallet is emitted beside the account',
    file: 'lib/zora-profiles.ts',
    from: "    if (node.walletType !== 'EXTERNAL') continue;\n",
    to: '',
  },
  {
    name: 'a blocked profile is harvested anyway',
    file: 'lib/zora-profiles.ts',
    from: '  if (profile.platformBlocked === true) {',
    to: '  if (false) {',
  },
  {
    name: 'a blocked list row is no longer skipped at enumeration',
    file: 'lib/zora-profiles.ts',
    from:
      '    if (node.platformBlocked === true || creator?.platformBlocked === true) {\n' +
      '      refusals.platform_blocked++;\n' +
      '      continue;\n' +
      '    }\n',
    to: '',
  },
  {
    // The ledger is the whole attestation. Without an entry behind it, an
    // account merely sitting on a profile is an unexplained record.
    name: 'an account with no link event behind it counts as attested',
    file: 'lib/zora-profiles.ts',
    from: '  return latest !== null && latest.linked;',
    to: '  return latest === null || latest.linked;',
  },
  {
    name: 'a malformed username is repaired into a plausible stranger rather than refused',
    file: 'lib/zora-profiles.ts',
    from: '  } else if (!X_HANDLE.test(xUsername)) {',
    to: '  } else if (false) {',
  },
  {
    // Asking a third party about a suppressed address is re-collection whether
    // or not the answer is ever stored.
    name: 'the address walk asks about suppressed addresses and filters afterwards',
    file: 'scripts/harvest-zora-profiles.ts',
    from:
      '      const askable = wallets.filter(\n' +
      "        (w) => !isKindSuppressed(sets, 'wallet', w)\n" +
      '      );',
    to: '      const askable = wallets;',
  },
  {
    // What the Sybil import really did on 2026-08-22: a new attested source
    // that the figure's own list does not name makes the published share fall
    // as the index improves.
    name: 'an attested source is dropped from the published-share list',
    file: 'scripts/check-published-figures.ts',
    from: "'basename_record','owner_attested']",
    to: "'basename_record']",
  },
  {
    // The opposite direction, and the one that matters more now that the two
    // lists have legitimately diverged. Dropping an attested source makes the
    // share fall, which looks like a regression and gets investigated. ADDING
    // a correlated source makes it RISE, which looks like good news while
    // inflating a published claim that the owner attested those rows.
    name: 'a correlated source is counted towards the published owner-attested share',
    file: 'scripts/check-published-figures.ts',
    from: "'basename_record','owner_attested']",
    to: "'basename_record','owner_attested','zora_profile']",
  },
  {
    // The refused platform gets somewhere to land. Nothing else has to change
    // for a Discord identity to start reaching the graph.
    name: 'the shared link shape grows a field for the platform that was refused',
    file: 'lib/attested-links.ts',
    from:
      'export interface AttestedLink {\n' +
      '  wallet: string;\n' +
      '  handle: string;',
    to:
      'export interface AttestedLink {\n' +
      '  wallet: string;\n' +
      '  discord: string | null;\n' +
      '  handle: string;',
  },
  {
    name: 'robots.txt blocks the stylesheet, fonts and JavaScript every page renders with',
    file: 'app/robots.txt/route.ts',
    from: "const ALLOW = ['/api/public-stats', '/_next/static', '/_next/image', '/'];",
    to: "const ALLOW = ['/api/public-stats', '/'];",
  },
  {
    // The state this shipped in for one round of testing. The rules compile
    // into the manifest with the right regex and the right `has`, and never
    // run: a page always answers first, so afterFiles is never consulted.
    name: 'the negotiation rewrites move after the filesystem, where every page beats them',
    file: 'next.config.ts',
    from: '      beforeFiles: [',
    to: '      afterFiles: [',
  },
  {
    // Next anchors a `has` value at both ends, so the bare media type matches
    // only a request whose whole Accept header is those fourteen characters.
    // Fails closed, silently, for every real client.
    name: 'the Accept matcher loses the wildcards that let a real Accept header match',
    file: 'next.config.ts',
    from: "  value: '.*text/markdown.*',",
    to: "  value: 'text/markdown',",
  },
  {
    // /blog/:slug matches /blog/a-post.md with the slug "a-post.md", so
    // without this rule above it the explicit markdown URL 404s for exactly
    // the client careful enough to send both the path and the header.
    name: 'the explicit /blog/<slug>.md rewrite is dropped, leaving the path to the negotiated rule',
    file: 'next.config.ts',
    from: "          source: '/blog/:slug.md',\n",
    to: '',
  },
  {
    name: 'a markdown body is served typed as plain text, which is not negotiation',
    file: 'app/api/markdown/[[...path]]/route.ts',
    from: "      'Content-Type': 'text/markdown; charset=utf-8',\n      Vary: 'Accept',",
    to: "      'Content-Type': 'text/plain; charset=utf-8',\n      Vary: 'Accept',",
  },
  {
    // Without it a shared cache can replay one agent's markdown to the next
    // person who opens the page in a browser.
    name: 'the negotiated response stops declaring that it varies by Accept',
    file: 'app/api/markdown/[[...path]]/route.ts',
    from: "      Vary: 'Accept',\n      Link:",
    to: '      Link:',
  },
  {
    // The HTML report noindexes a placeholder-named collection. A twin that
    // does not is the same page, indexable, at a second representation.
    name: 'the markdown holder report keeps an index invitation the page refuses',
    file: 'app/api/markdown/[[...path]]/route.ts',
    from: '      noindex: !holderReportIsIndexable(collection),\n',
    to: '',
  },
  {
    // `meetsListingFloor` is two conditions, and the count is the
    // non-binding one on any large holder set: at the import cap the rate
    // floor is 100 reachable, not 20. Stating one floor teaches an agent to
    // expect reports that will never appear. Bugbot, PR #353.
    name: 'the holders twin states one listing floor where the rule has two',
    file: 'app/api/markdown/documents.ts',
    from: 'A collection is listed here once it clears both floors: at least ${LISTING_MIN_REACHABLE} reachable holders, and reachable holders at least ${Math.round(LISTING_MIN_RATE * 100)}% of the ones measured. The second is the binding one on any large holder set.',
    to: 'A collection appears here once at least ${LISTING_MIN_REACHABLE} of its holders are reachable.',
  },
  {
    // `lib/blog.ts` fills an unset description with '', not null, so a filter
    // that drops only null publishes `description: ""`: a declared field
    // asserting the post has no description. Bugbot, PR #353.
    name: 'an unset frontmatter field is published as an empty value instead of omitted',
    file: 'app/api/markdown/documents.ts',
    from: '    .filter((entry): entry is [string, string] => Boolean(entry[1]))',
    to: '    .filter((entry): entry is [string, string] => entry[1] !== null)',
  },
  {
    // A rewrite with no branch behind it answers 404 to a client that asked
    // politely for markdown, and nothing else changes.
    name: 'a negotiable path loses the handler branch that answers it',
    file: 'app/api/markdown/[[...path]]/route.ts',
    from: "  if (segments.length === 1 && first === 'pricing') {",
    to: "  if (segments.length === 1 && first === 'prices') {",
  },
  {
    // The homepage Link header is how a client that issues a HEAD, and never
    // receives a body to parse, finds the catalog at all.
    name: 'the homepage stops advertising the catalog in a Link header',
    file: 'next.config.ts',
    from: '              \'</.well-known/api-catalog>; rel="api-catalog"\',\n',
    to: '',
  },
  {
    // RFC 8288 resolves a relative reference against the request URL. Made
    // absolute, a preview deployment hands a discovery client production's
    // catalog: it resolves, it returns 200, it describes another deployment.
    name: 'the catalog link becomes absolute, so a preview advertises production',
    file: 'next.config.ts',
    from: '              \'</.well-known/api-catalog>; rel="api-catalog"\',',
    to: '              \'<https://walletlink.social/.well-known/api-catalog>; rel="api-catalog"\',',
  },
  {
    // RFC 9264 requires a relation's value to be an array "even if there is
    // only one link target object". Written as the object it obviously is,
    // the document still parses, still reads correctly to a person, and is
    // not a linkset.
    name: 'a single link target is written as an object rather than the array the format requires',
    file: 'app/api/api-catalog/route.ts',
    from:
      "      'service-doc': [\n" +
      '        {\n' +
      '          href: `${DOCS_URL}/agent-pack`,\n' +
      "          type: 'text/html',\n" +
      "          title: 'Buying credits with USDC over x402, no account',\n" +
      '        },\n' +
      '      ],',
    to:
      "      'service-doc': {\n" +
      '        href: `${DOCS_URL}/agent-pack`,\n' +
      "        type: 'text/html',\n" +
      "        title: 'Buying credits with USDC over x402, no account',\n" +
      '      },',
  },
  {
    // The media type is the specification. Served as application/json it is
    // a JSON document that happens to look like a catalog, and nothing
    // discovering it is obliged to treat it as one.
    name: 'the catalog loses the linkset media type and the RFC 9727 profile',
    file: 'app/api/api-catalog/route.ts',
    from: '    \'Content-Type\': `application/linkset+json; profile="${CATALOG_PROFILE}"`,',
    to: "    'Content-Type': 'application/json',",
  },
  {
    // A SHALL in section 2. Next derives HEAD from GET on its own, so
    // deleting the export leaves it working today and resting on a framework
    // behavior that is not in the documentation.
    name: 'the explicit HEAD handler the RFC requires is deleted as redundant',
    file: 'app/api/api-catalog/route.ts',
    from:
      'export function HEAD(): Response {\n' +
      '  return new Response(null, { headers: catalogHeaders() });\n' +
      '}\n',
    to: '',
  },
  {
    // Nothing errors: /api/api-catalog keeps answering, and the well-known
    // URI every client actually requests starts 404ing.
    name: 'the catalog stops being reachable at the well-known URI',
    file: 'next.config.ts',
    from:
      '        {\n' +
      "          source: '/.well-known/api-catalog',\n" +
      "          destination: '/api/api-catalog',\n" +
      '        },\n',
    to: '',
  },
  {
    name: 'the pages stop pointing at the catalog, leaving it to be guessed',
    file: 'app/layout.tsx',
    from: '        <link rel="api-catalog" href="/.well-known/api-catalog" />\n',
    to: '',
  },
  {
    // A typo in a hand-written URL sends a discovery client to an origin
    // this project does not control, and the document still validates.
    name: 'a catalog href points at a host the project does not own',
    file: 'app/api/api-catalog/route.ts',
    from: '          href: `${DOCS_URL}/openapi.yaml`,',
    to: "          href: 'https://docs.walletlink.example/openapi.yaml',",
  },
  {
    // Relative references resolve against whichever origin the client
    // fetched the document from, which is the same class of defect as
    // publishing a URL that redirects.
    name: 'a catalog href becomes a relative reference',
    file: 'app/api/api-catalog/route.ts',
    from: '          href: `${PRODUCTION_URL}/skill.md`,',
    to: "          href: '/skill.md',",
  },
  // ---------------------------------------- the API index at the base URL
  {
    // The state the 2026-09-27 audit measured: the URL every reference
    // gives as the base answered with the site's HTML 404.
    name: 'api index: the base URL goes back to answering 404',
    file: 'app/api/v1/route.ts',
    from: '  return NextResponse.json(apiIndexDocument(new Date().toISOString()), {\n',
    to:
      "  return NextResponse.json({ error: 'Not found' }, { status: 404 });\n" +
      '  return NextResponse.json(apiIndexDocument(new Date().toISOString()), {\n',
  },
  {
    // The OpenAPI description promises OPTIONS on every path.
    name: 'api index: the preflight stops answering 204',
    file: 'app/api/v1/route.ts',
    from: '  return new NextResponse(null, { status: 204, headers: corsHeaders });\n',
    to: '  return new NextResponse(null, { status: 405 });\n',
  },
  {
    name: 'api index: the index drops the open CORS every path under /api/v1 has',
    file: 'app/api/v1/route.ts',
    from: '      ...corsHeaders,\n      Link: LINKS,\n',
    to: '      Link: LINKS,\n',
  },
  {
    // An endpoint that exists and that the index no longer names.
    name: 'api index: an endpoint drops out of the index',
    file: 'lib/api-index.ts',
    from:
      '  {\n' +
      "    method: 'GET',\n" +
      "    path: '/usage',\n" +
      "    summary: 'Your key, balance and usage',\n" +
      "    docsPage: 'usage',\n" +
      '  },\n',
    to: '',
  },
  {
    // The other direction: a real new operation, shipped in a route file,
    // with neither the index nor the OpenAPI description told.
    name: 'api index: a new operation ships without the index or the spec naming it',
    file: 'app/api/v1/stats/route.ts',
    from:
      'export async function OPTIONS() {\n' +
      '  return new NextResponse(null, { status: 204, headers: corsHeaders });\n' +
      '}\n',
    to:
      'export async function OPTIONS() {\n' +
      '  return new NextResponse(null, { status: 204, headers: corsHeaders });\n' +
      '}\n' +
      '\n' +
      'export async function POST() {\n' +
      '  return new NextResponse(null, { status: 204 });\n' +
      '}\n',
  },
  {
    name: 'api index: a summary drifts from the OpenAPI description',
    file: 'lib/api-index.ts',
    from: "    summary: 'Index coverage',\n",
    to: "    summary: 'Index statistics',\n",
  },
  {
    name: 'api index: an endpoint links a reference page that does not exist',
    file: 'lib/api-index.ts',
    from: "    docsPage: 'reverse-twitter',\n",
    to: "    docsPage: 'reverse-x',\n",
  },
  // ------------------------------- search-result titles and descriptions
  {
    // The 88-character title the 2026-09-27 audit measured.
    name: 'search titles: the homepage title grows past a search result again',
    file: 'lib/home-metadata.ts',
    from: "  'Wallet to Twitter (X) and Farcaster lookup | walletlink.social';\n",
    to: "  'walletlink.social | Find your DeFi users, NFT holders & AI agents on Twitter & Farcaster';\n",
  },
  {
    name: 'search titles: the homepage description grows past 160 characters again',
    file: 'lib/home-metadata.ts',
    from: ' No sales calls.`;\n',
    to: ' With complete Farcaster coverage and owner-attested Twitter matches. No sales calls, instant access.`;\n',
  },
  {
    // A literal in the layout is a title nothing measures.
    name: 'search titles: the layout writes its title back as a literal',
    file: 'app/layout.tsx',
    from: '  title: HOME_TITLE,\n  description: HOME_DESCRIPTION,\n',
    to:
      '  title:\n' +
      "    'walletlink.social | Find your DeFi users, NFT holders & AI agents on Twitter & Farcaster',\n" +
      '  description: HOME_DESCRIPTION,\n',
  },
  {
    // The 291-character description the audit measured.
    name: 'search titles: the /mcp description grows back to 291 characters',
    file: 'app/mcp/page.tsx',
    from: '  description: `A remote MCP server at ${MCP_URL}: ${TOOLS.length} tools that resolve wallets to X and Farcaster accounts, over OAuth, an API key or USDC.`,\n',
    to: '  description: `A remote MCP server at ${MCP_URL}. ${TOOLS.length} tools that resolve wallets to the X and Farcaster accounts their owners published, over OAuth or an API key, on the same credits as the REST API. An agent holding a wallet can buy its own access with USDC and never make an account.`,\n',
  },
  {
    // Not on the named list: found by the walk, which is the point of it.
    name: 'search titles: a comparison page title outgrows a search result',
    file: 'app/vs/airstack/page.tsx',
    from: "Metadata = {\n  title: 'Airstack alternative for Farcaster lookups (Airstack is offline)',\n",
    to:
      'Metadata = {\n  title:\n' +
      "    'Airstack alternative for Farcaster lookups (Airstack is no longer available)',\n",
  },
  {
    // It would inherit the homepage description: a duplicate across URLs.
    name: 'search titles: a static page drops its own description',
    file: 'app/holders/page.tsx',
    from:
      '  description:\n' +
      "    'Per-collection reports on the people behind the wallets: how many holders resolve to an X or Farcaster account, and how many are still reachable.',\n",
    to: '',
  },
  {
    // Mintlify appends the site name, so this rendered twice.
    name: 'search titles: the docs home is titled with the site name again',
    file: 'docs-site/index.mdx',
    from: "title: 'Wallet to X and Farcaster lookup API'\n",
    to: "title: 'walletlink.social'\n",
  },
  {
    // What the doubled name was first replaced with: short, and no search
    // for the product contains it.
    name: 'search titles: the docs home is titled with a generic label again',
    file: 'docs-site/index.mdx',
    from: "title: 'Wallet to X and Farcaster lookup API'\n",
    to: "title: 'Overview'\n",
  },
  {
    name: 'search titles: the docs home title drops Farcaster',
    file: 'docs-site/index.mdx',
    from: "title: 'Wallet to X and Farcaster lookup API'\n",
    to: "title: 'Wallet to X lookup API'\n",
  },
  {
    // The fitted title the review found: the shutdown notice first, and
    // "alternative" as the last word.
    name: 'search titles: a retired comparison page opens its title with the shutdown notice again',
    file: 'app/vs/airstack/page.tsx',
    from: "Metadata = {\n  title: 'Airstack alternative for Farcaster lookups (Airstack is offline)',\n",
    to: "Metadata = {\n  title: 'Airstack is no longer available: a Farcaster lookup alternative',\n",
  },
  {
    name: 'search titles: the Blaze title drops its head term',
    file: 'app/vs/blaze/page.tsx',
    from: "Metadata = {\n  title: 'Blaze alternative for wallet-to-X lookups (Blaze is offline)',\n",
    to: "Metadata = {\n  title: 'Blaze is no longer available: a wallet-to-X lookup alternative',\n",
  },
  {
    name: 'search titles: a retired page’s social card keeps a title of its own',
    file: 'app/vs/airstack/page.tsx',
    from: "  openGraph: {\n    title: 'Airstack alternative for Farcaster lookups (Airstack is offline)',\n",
    to: "  openGraph: {\n    title:\n      'Airstack alternative for Farcaster lookups (Airstack is no longer available)',\n",
  },
  {
    name: 'search titles: a retired page’s Article headline drifts from its title',
    file: 'app/vs/blaze/page.tsx',
    from: "  headline: 'Blaze alternative for wallet-to-X lookups (Blaze is offline)',\n",
    to: "  headline:\n    'Blaze alternative for wallet-to-X lookups (Blaze is no longer available)',\n",
  },
  {
    name: 'search titles: the Holder page stops leading with its head term',
    file: 'app/vs/holder/page.tsx',
    from: "  title: 'Holder alternative for wallet-based CRM (Holder shut down)',\n  description:",
    to: "  title: 'Holder shut down: a wallet-based CRM alternative',\n  description:",
  },
  {
    name: 'search titles: a docs API page is described by its endpoint alone again',
    file: 'docs-site/api-reference/usage.mdx',
    from: "description: 'Your key’s plan, rate limit windows, consumption history and remaining match credits; it costs no credits and answers even at a zero balance.'\n",
    to: "description: 'GET /v1/usage'\n",
  },
  {
    // Mintlify serves the docs host's catalog only with download-spec on,
    // and advertises the link either way.
    name: 'search titles: the docs drop the option that serves their advertised API catalog',
    file: 'docs-site/docs.json',
    from: '    "options": ["download-spec"]\n',
    to: '    "options": ["copy"]\n',
  },
  {
    // RFC 9116 section 3 requires the utf-8 charset. Without it the file
    // still reads fine in a browser, and a strict consumer may refuse it.
    name: 'security.txt loses the charset RFC 9116 requires on its media type',
    file: 'app/api/security-txt/route.ts',
    from: "      'Content-Type': 'text/plain; charset=utf-8',",
    to: "      'Content-Type': 'text/plain',",
  },
  {
    // One character, and vulnerability reports go to a domain anyone can
    // register. The file still validates.
    name: 'security.txt mails a domain anyone can register, from a one-letter typo',
    file: 'lib/security-contact.ts',
    from: "export const SECURITY_EMAIL = 'help@walletlink.social';",
    to: "export const SECURITY_EMAIL = 'help@walletlink.socia1';",
  },
  {
    // RFC 2142 makes security@ the obvious name, and no such mailbox exists
    // (decided 2026-09-25). Published anyway, every report sent to it
    // bounces, and the file still validates.
    name: 'security.txt names security@, a mailbox that does not exist',
    file: 'lib/security-contact.ts',
    from: "export const SECURITY_EMAIL = 'help@walletlink.social';",
    to: "export const SECURITY_EMAIL = 'security@walletlink.social';",
  },
  {
    // A misspelled repository is a report form on somebody else's
    // repository, or a 404 that reads as the form being down.
    name: 'security.txt sends reports to a misspelled repository',
    file: 'lib/security-contact.ts',
    from: "  'https://github.com/starl3xx/wallet-to-social/security/advisories/new';",
    to: "  'https://github.com/starl3xx/wallet-to-socail/security/advisories/new';",
  },
  {
    // One channel left, and it is the one that depends on mail delivery.
    name: 'security.txt drops the private GitHub report, leaving one channel',
    file: 'lib/security-contact.ts',
    from: '    `Contact: ${SECURITY_REPORT_URL}`,\n',
    to: '',
  },
  {
    // RFC 9116 section 2.5.3 makes the first Contact the preferred one, so
    // a reorder tells every consumer to prefer the mailbox over the channel
    // that is confidential and independent of mail delivery.
    name: 'security.txt prefers the mailbox over the confidential channel',
    file: 'lib/security-contact.ts',
    from:
      '    `Contact: ${SECURITY_REPORT_URL}`,\n' +
      '    `Contact: mailto:${SECURITY_EMAIL}`,\n',
    to:
      '    `Contact: mailto:${SECURITY_EMAIL}`,\n' +
      '    `Contact: ${SECURITY_REPORT_URL}`,\n',
  },
  {
    // A delivery test is recorded and the date beside it is not moved: the
    // file claims to have expired before anybody checked its contacts.
    // Anchored on the line that uses the value, never on the date literal,
    // so a renewal cannot strand the anchor.
    name: 'security.txt expires before its contacts were last proven',
    file: 'lib/security-contact.ts',
    from: '    `Expires: ${SECURITY_TXT_EXPIRES}`,',
    to: '    `Expires: 2026-09-01T00:00:00Z`,',
  },
  {
    // A renewal that skips the delivery test and pushes the date out
    // instead. Section 2.5.5 recommends less than a year.
    name: 'security.txt Expires is pushed years out without a new delivery test',
    file: 'lib/security-contact.ts',
    from: '    `Expires: ${SECURITY_TXT_EXPIRES}`,',
    to: '    `Expires: 2099-01-01T00:00:00Z`,',
  },
  {
    // Section 2.5.5: Expires MUST appear exactly once. Two values leave a
    // consumer to pick one.
    name: 'security.txt states Expires twice',
    file: 'lib/security-contact.ts',
    from: '    `Expires: ${SECURITY_TXT_EXPIRES}`,',
    to:
      '    `Expires: ${SECURITY_TXT_EXPIRES}`,\n' +
      '    `Expires: ${SECURITY_TXT_EXPIRES}`,',
  },
  {
    // A relative Canonical resolves against whichever host served the file,
    // so a preview deployment would name itself the canonical contact.
    name: 'security.txt Canonical becomes relative, so a preview claims to be canonical',
    file: 'lib/security-contact.ts',
    from: '    `Canonical: ${SECURITY_TXT_URL}`,',
    to: "    'Canonical: /.well-known/security.txt',",
  },
  {
    // Section 2.2: every line ends in a newline, the last one included.
    // Nothing looks different in a browser.
    name: 'security.txt loses the newline on its last line',
    file: 'lib/security-contact.ts',
    from: "  return `${lines.join('\\n')}\\n`;",
    to: "  return lines.join('\\n');",
  },
  {
    // A Policy that 404s sends a researcher looking for the rules to
    // nothing, from the one file that exists to point at them.
    name: 'security.txt Policy points at a page GitHub does not serve',
    file: 'lib/security-contact.ts',
    from: "  'https://github.com/starl3xx/wallet-to-social/security/policy';",
    to: "  'https://github.com/starl3xx/wallet-to-social/security/policies';",
  },
  {
    // Nothing errors: /api/security-txt keeps answering and the well-known
    // URI every consumer requests starts 404ing.
    name: 'security.txt stops being reachable at the well-known URI',
    file: 'next.config.ts',
    from:
      '        {\n' +
      "          source: '/.well-known/security.txt',\n" +
      "          destination: '/api/security-txt',\n" +
      '        },\n',
    to: '',
  },
  {
    // The legacy path is the one scanners still try first. Without the
    // redirect it 404s, and the file looks absent to them.
    name: 'security.txt at the legacy path stops redirecting',
    file: 'next.config.ts',
    from:
      '      {\n' +
      "        source: '/security.txt',\n" +
      "        destination: '/.well-known/security.txt',\n" +
      '        permanent: true,\n' +
      '      },\n',
    to: '',
  },
  {
    // The name trap. The runbook's pattern, widened to the bare file name,
    // also ignores the public policy at the root, and a fresh clone of the
    // repository then has no SECURITY.md to add.
    name: 'SECURITY.md is hidden by widening the runbook ignore pattern',
    file: '.gitignore',
    from: 'docs/SECURITY.md\n',
    to: 'SECURITY.md\n',
  },
  {
    // Deleted as a tidy-up once "SECURITY.md is public now", and the private
    // runbook still on disk in the main checkout becomes committable.
    name: 'the private runbook path stops being ignored, so a checkout can commit it',
    file: '.gitignore',
    from: 'docs/SECURITY.md\n',
    to: '',
  },
  {
    // The policy a person reads loses the channel the machine file prefers.
    name: 'SECURITY.md loses the private report link security.txt publishes',
    file: 'SECURITY.md',
    from: '   <https://github.com/starl3xx/wallet-to-social/security/advisories/new>.\n',
    to: '',
  },
  {
    // The two documents name different mailboxes, so one of them is wrong
    // and a researcher has to guess which. help@ is still named further
    // down the policy, for content errors, which is why the check reads the
    // reporting section and not the whole file.
    name: 'SECURITY.md reporting list names security@ where security.txt names help@',
    file: 'SECURITY.md',
    from: '2. **Or email <help@walletlink.social>.**',
    to: '2. **Or email <security@walletlink.social>.**',
  },
  {
    // The policy recommends the mailbox first while security.txt prefers the
    // private report: two documents, two different answers.
    name: 'SECURITY.md recommends the mailbox first, against the Contact order',
    file: 'SECURITY.md',
    from:
      '1. **Preferred: a private report on GitHub.** Open one at\n' +
      '   <https://github.com/starl3xx/wallet-to-social/security/advisories/new>.\n' +
      '   Only you and the maintainers can read it, and it does not depend on email.\n' +
      '2. **Or email <help@walletlink.social>.** Put “Security” in the subject.\n',
    to:
      '1. **Email <help@walletlink.social>.** Put “Security” in the subject.\n' +
      '2. **Or a private report on GitHub.** Open one at\n' +
      '   <https://github.com/starl3xx/wallet-to-social/security/advisories/new>.\n' +
      '   Only you and the maintainers can read it, and it does not depend on email.\n',
  },
  {
    // The claim a reviewer found false, restored: help@ is not the reply-to
    // on sign-in or purchase mail, which go out from noreply@ with none.
    name: 'security contact prose calls help@ every reply-to again',
    file: 'lib/security-contact.ts',
    from: '/** The support mailbox a person reads. The second channel. */',
    to: '/** The mailbox a person reads, and every reply-to. The second channel. */',
  },
  {
    // The docs still say lifecycle email replies to help@ after the one
    // sender that sets it stops, so the stated reason for the channel is
    // false about the code.
    name: 'security contact prose keeps the lifecycle reply-to after sendLifecycleEmail drops it',
    file: 'lib/email.ts',
    from: "      replyTo: 'help@walletlink.social',\n",
    to: '',
  },
  {
    // The first draft's date, left behind by a rebase that re-dated the
    // CHANGELOG entry and AGENT-SYSTEM but not this note.
    name: 'security contact ship date disagrees in the house-style note',
    file: 'scripts/check-house-style.mjs',
    from: ' * SECURITY.md joined on 2026-09-26.',
    to: ' * SECURITY.md joined on 2026-09-24.',
  },
  {
    // Paragraph (c) of the policy makes deletion the dangerous edit: an
    // omitted signal is a refusal to answer, not a quiet no, so this reads
    // as tidying and is a withdrawal.
    name: 'a content signal is deleted rather than answered, which withdraws the preference',
    file: 'app/robots.txt/route.ts',
    from: "const CONTENT_SIGNAL = 'search=yes, ai-input=yes, ai-train=yes';",
    to: "const CONTENT_SIGNAL = 'search=yes, ai-input=yes';",
  },
  {
    // Cloudflare's own robots.txt makes exactly this mistake. The line still
    // appears in the file and still reads correctly; it is simply scoped to
    // nothing, or to whichever group happens to precede it.
    name: 'the content signal is emitted outside the group, so it scopes to no crawler',
    file: 'app/robots.txt/route.ts',
    from: "    'User-Agent: *',\n    `Content-Signal: ${CONTENT_SIGNAL}`,\n",
    to: "    'User-Agent: *',\n",
  },
  {
    // Without the definition the signal is a token nobody has agreed a
    // meaning for, and the Article 4 reservation, the only part with legal
    // weight, is gone. A paraphrase looks like an improvement.
    name: 'the content signals policy is paraphrased, dropping the Article 4 reservation',
    file: 'app/robots.txt/route.ts',
    from: '# ANY RESTRICTIONS EXPRESSED VIA CONTENT SIGNALS ARE EXPRESS RESERVATIONS OF RIGHTS UNDER ARTICLE 4 OF THE EUROPEAN UNION DIRECTIVE 2019/790 ON COPYRIGHT AND RELATED RIGHTS IN THE DIGITAL SINGLE MARKET.',
    to: '# Restrictions expressed above are a reservation of rights.',
  },
  {
    name: 'a source that reported no total has its zero published as a holder count',
    file: 'lib/holder-pages.ts',
    from:
      '  const total =\n' +
      '    collection.totalHolders !== null && collection.totalHolders > 0\n' +
      '      ? collection.totalHolders\n' +
      '      : null;',
    to: '  const total = collection.totalHolders;',
  },
  {
    name: 'a run that hit the import cap is described as a complete holder set',
    file: 'lib/holder-pages.ts',
    from: "  if (measured >= HOLDER_IMPORT_CAP) return { kind: 'capped', measured };",
    to: '',
  },
  {
    name: 'the holder page compares the two counts itself again, so prose and Dataset can drift',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from:
      '  const totalHoldersIsKnown =\n' +
      "    basis.kind === 'sample' || basis.kind === 'complete';",
    to:
      '  const totalHoldersIsKnown =\n' +
      '    collection.totalHolders !== null &&\n' +
      '    collection.totalHolders > collection.holdersImported;',
  },

  {
    // The defect corrected on 2026-09-07, put back exactly. Three numbers were
    // in public circulation while the server answered eight to anyone who
    // asked it, with no credential.
    name: 'a comparison page undercounts the MCP tools again',
    file: 'app/vs/formo/page.tsx',
    from: '(eight tools, on every pack and the free allowance)',
    to: '(seven tools, on every pack and the free allowance)',
  },
  {
    // Proves the count is DERIVED. A guard holding a hardcoded 8 passes this,
    // because every copy surface still says eight while the server registers
    // seven: the tool is renamed out of the `walletlink_` namespace and stays
    // valid TypeScript.
    name: 'a tool leaves the namespace the published count is derived from',
    file: 'app/api/mcp/route.ts',
    from: "      'walletlink_account_balance',\n",
    to: "      'account_balance',\n",
  },
  {
    // The other half, and the one a stale-number check cannot catch on its
    // own: a surface stops stating the count at all. Nothing then disagrees
    // with anything, the assertion above passes over it, and that surface is
    // silently outside the guard from that day on.
    name: 'a surface stops stating the tool count, leaving nothing to be stale',
    file: 'components/ApiKeysModal.tsx',
    from: 'eight tools over the same balance.',
    to: 'tools over the same balance.',
  },

  {
    // Exactly how the fabricated dates shipped the first time, removed on
    // 2026-08-22 (CHANGELOG.md:2523): every crawler was told all 29 posts had
    // been edited today, on every request.
    name: 'the blog modification date goes back to being read from the clock',
    file: 'app/blog/[slug]/page.tsx',
    from: '    ...(post.updatedAt ? { dateModified: post.updatedAt } : {}),\n',
    to: '    dateModified: new Date().toISOString(),\n',
  },
  {
    // The value check passes over a page carrying no dates at all, so a
    // deletion has to fail separately or the structured data can quietly lose
    // the field that stops it contradicting the prose.
    name: 'a comparison page loses its publication date entirely',
    file: 'app/vs/formo/page.tsx',
    from: "  datePublished: '2026-08-22',\n",
    to: '',
  },

  {
    // The defect itself: the listing that feeds the hub, the sitemap and
    // generateStaticParams filtering on NULL alone, which published two
    // reports titled "Unknown Token holders on ...".
    name: 'the holder listing goes back to filtering on NULL alone',
    file: 'lib/holder-pages.ts',
    from: 'WHERE sc.holders_imported > 0 AND ${namedContract}',
    to: 'WHERE sc.holders_imported > 0',
  },
  {
    // The same defect one level down, where every filter in the file keeps its
    // shape: the predicate both queries call stops refusing the placeholder.
    name: 'the shared name rule decays to a NULL check',
    file: 'lib/holder-pages.ts',
    from: '  return Boolean(name && !PLACEHOLDER_NAME.test(name));',
    to: '  return Boolean(name);',
  },
  {
    // Dropping a page from the listing does not deindex it: it stays live at
    // its own URL, and a URL already submitted in a sitemap does not leave the
    // index by being withdrawn from one.
    name: 'a placeholder-named report loses the noindex that keeps it out of the index',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '    ...(isNamed(collection.name) ? {} : { robots: { index: false } }),\n',
    to: '',
  },
  {
    // The form that reads correctly and is not. `robots: undefined` is a
    // present key, and Next merges metadata key by key, so it overrides the
    // ancestor rather than inheriting from it. This shipped once and stripped
    // the directive from all 123 named reports while looking right.
    name: 'the noindex becomes a conditional value, which strips inheritance from the named reports',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '    ...(isNamed(collection.name) ? {} : { robots: { index: false } }),',
    to: '    robots: isNamed(collection.name) ? undefined : { index: false },',
  },
  {
    // The defect Bugbot caught on 2026-09-07, put back exactly. It read
    // correctly in the visible sentence, which passes an empty suffix, and
    // garbled the Dataset node, which is what a machine reads.
    name: 'a trailing clause follows the collection suffix and garbles the Dataset phrase',
    file: 'lib/holder-pages.ts',
    from: '      return `the ${n} ${subject.measuredNoun}${subject.ofCollection}`;',
    to: '      return `the ${n} ${subject.measuredNoun}${subject.ofCollection} the index imported`;',
  },
  // --- STA-80: a partial NFT holder list that said it was complete -------
  {
    name: 'an NFT import stops after the first page of owners again',
    file: 'lib/contract-holders.ts',
    from: '  for (let read = 1; page.pageKey; read++) {',
    to: '  for (let read = 1; false; read++) {',
  },
  {
    name: 'a cut-off NFT list reports its own length as the total',
    file: 'lib/contract-holders.ts',
    from: '    totalHolders: incomplete ? 0 : uniqueOwners.length,',
    to: '    totalHolders: uniqueOwners.length,',
  },
  {
    name: 'a holder list that stopped early is not marked truncated',
    file: 'lib/contract-holders.ts',
    from: '  if (result.incomplete) return true;',
    to: '',
  },
  {
    name: 'an owner on two pages keeps only the last page of items',
    file: 'lib/contract-holders.ts',
    from: 'String(total + Number(balances.get(addr) || 0))',
    to: 'String(total)',
  },
  // --- STA-79: streams that never end, and a check that skipped itself ----
  {
    name: 'the MCP server advertises change notifications again, so a listen stream never ends',
    file: 'app/api/mcp/route.ts',
    from: '    capabilities: { tools: { listChanged: false } },',
    to: '    capabilities: { tools: { listChanged: true } },',
  },
  {
    name: 'the registration check starts at the head, so it never sees a re-registration',
    file: 'lib/basenames.ts',
    from: '    let block = Math.min(...chunk.map((c) => c.writtenAt));',
    to: '    let block = headBlock;',
  },
  {
    name: 'a registration check that cannot run passes every name again',
    file: 'lib/basenames.ts',
    from: '          throw new Error(\n            `Basenames: the registration check failed at block',
    to: '          return candidates;\n          throw new Error(\n            `Basenames: the registration check failed at block',
  },
  {
    name: 'a refused log range is asked for again on every quiet page',
    file: 'lib/log-window.ts',
    from: '    this.width = Math.min(this.width * 2, this.ceiling);',
    to: '    this.width = this.width * 2;',
  },
  // --- STA-39 C: who pays for MCP discovery ------------------------------
  {
    name: 'credentialed discovery keys on the shared egress address again',
    file: 'lib/mcp-gate.ts',
    from: '      subject: `user:${cred.userId}`,',
    to: '      subject: ip,',
  },
  {
    name: 'any credential string buys an account bucket',
    file: 'app/api/mcp/route.ts',
    from: "  return key ? { kind: 'account', userId: key.userId } : { kind: 'unverified' };",
    to: "  return { kind: 'account', userId: key?.userId ?? bearer };",
  },
  {
    name: 'an account gets less discovery headroom than a stranger',
    file: 'lib/ip-rate-limiter.ts',
    from: "  '/api/mcp:account': { limit: 600, windowHours: 1 },",
    to: "  '/api/mcp:account': { limit: 60, windowHours: 1 },",
  },
  {
    name: 'a dead access token is challenged on tool calls only again, the audited defect',
    file: 'lib/mcp-gate.ts',
    from: "  if (cred.kind === 'dead-token') {",
    to: "  if (cred.kind === 'dead-token' && body !== undefined && callsATool(body)) {",
  },
  {
    name: 'a mistyped key on a tool call is answered with a consent screen',
    file: 'lib/mcp-gate.ts',
    from: "  if (body !== undefined && callsATool(body) && cred.kind === 'none') {",
    to: "  if (body !== undefined && callsATool(body) && cred.kind !== 'account') {",
  },
  {
    name: 'a connected account is told to configure an API key again',
    file: 'lib/mcp-gate.ts',
    from: '  return `This account sent more than ${limit} connection and listing requests in the last hour. Tool calls are not counted. Try again after the time in Retry-After.`;',
    to: '  return `Too many requests (${limit}). Configure a walletlink.social API key, or try again later.`;',
  },
  {
    name: 'every caller gets the anonymous refusal text',
    file: 'lib/mcp-gate.ts',
    from: "  if (cred.kind === 'account') return accountDiscoveryLimited(limits.account);\n",
    to: '',
  },
  {
    name: 'the MCP bucket is keyed on the raw bearer string',
    file: 'app/api/mcp/route.ts',
    from: '        : await checkIpRateLimit(decision.subject, decision.endpoint);',
    to: '        : await checkIpRateLimit(\n            bearerFrom(request) ?? decision.subject,\n            decision.endpoint\n          );',
  },
  {
    name: 'a dead access token on GET or DELETE is read as no credential, credential read moved into the POST branch',
    file: 'app/api/mcp/route.ts',
    from: '  const cred = await credentialFor(bearerFrom(request), body);\n',
    to: "  const cred: McpCredential =\n    request.method === 'POST'\n      ? await credentialFor(bearerFrom(request), body)\n      : { kind: 'none' };\n",
  },
  {
    name: 'a dead access token on GET or DELETE is treated as no credential',
    file: 'app/api/mcp/route.ts',
    from: "  if (!bearer) return { kind: 'none' };",
    to: "  if (!bearer || body === undefined) return { kind: 'none' };",
  },
  {
    name: 'the route drops the challenge for a request with no body',
    file: 'app/api/mcp/route.ts',
    from: "  if (decision.action === 'challenge') {",
    to: "  if (decision.action === 'challenge' && body !== undefined) {",
  },
  {
    name: 'an access token names its own row, so the account bucket resets on every refresh',
    file: 'lib/oauth/grants.ts',
    from: '      userId: apiKeys.userId,',
    to: '      userId: apiKeys.id,',
  },
  {
    name: 'an API key names its own row, so each key multiplies the account bucket',
    file: 'lib/api-keys.ts',
    from: '  return found ? { keyId: found.key.id, userId: found.key.userId } : null;',
    to: '  return found ? { keyId: found.key.id, userId: found.key.id } : null;',
  },
  {
    name: 'the MCP page publishes an account limit the limiter does not enforce',
    file: 'docs-site/mcp-server.mdx',
    from: '  limit is 600 requests an hour per account. Every key and connection on the',
    to: '  limit is 1,000 requests an hour per account. Every key and connection on the',
  },
  // --- STA-40: the self-declared flag -------------------------------------
  {
    name: 'a mixed row is flagged self-declared, though another source may have supplied the handle',
    file: 'lib/api-sources.ts',
    from: 'list.every((s) => SELF_DECLARED_SOURCE_IDS.has(s))',
    to: 'list.some((s) => SELF_DECLARED_SOURCE_IDS.has(s))',
  },
  {
    name: 'the negative marker counts as a source, so no self-declared row is ever flagged',
    file: 'lib/api-sources.ts',
    from: "asSourceList(sources).filter((s) => s !== 'none');",
    to: 'asSourceList(sources);',
  },
  {
    name: 'a governance profile handle is treated as checked by the account',
    file: 'lib/api-sources.ts',
    from: "  'snapshot_profile',\n  'lens_profile',\n]);",
    to: "  'lens_profile',\n]);",
  },
  {
    name: 'the X field serves self_declared: false, which reads as confirmed',
    file: 'lib/handle-reachability.ts',
    from: '  if (input.selfDeclared) field.self_declared = true;',
    to: '  field.self_declared = !!input.selfDeclared;',
  },
  {
    name: 'the single lookup never flags a self-declared handle',
    file: 'app/api/v1/wallet/[address]/route.ts',
    from: 'selfDeclared: isSelfDeclared(result.sources),',
    to: 'selfDeclared: false,',
  },
  {
    name: 'the jobs route never flags a self-declared handle',
    file: 'app/api/v1/jobs/[id]/route.ts',
    from: 'selfDeclared: selfDeclared.has(r.wallet.toLowerCase()),',
    to: 'selfDeclared: false,',
  },
  {
    name: 'the jobs read flags a handle from a graph row about a different handle',
    file: 'lib/handle-reachability.ts',
    from: '      if (!served || row.twitter_handle.toLowerCase() !== served) continue;\n',
    to: '      if (!served) continue;\n',
  },
  {
    name: 'the MCP trim drops self_declared, so an agent never sees it',
    file: 'app/api/mcp/route.ts',
    from: '    if (twitter.self_declared === true) x.self_declared = true;\n',
    to: '',
  },
  // --- STA-39 D: the metadata fetch, spent-token cleanup, registration grants ---
  {
    name: 'the metadata request drops its pinned lookup, so the socket resolves the host on its own',
    file: 'lib/oauth/clients.ts',
    from: '        lookup: pinnedLookup(resolve),\n',
    to: '',
  },
  {
    name: 'a lookup answer is refused only when every address in it is private',
    file: 'lib/oauth/clients.ts',
    from: '        if (answer.some((a) => isPrivateAddress(a.address, a.family))) {',
    to: '        if (answer.every((a) => isPrivateAddress(a.address, a.family))) {',
  },
  {
    name: 'the connected peer is no longer checked',
    file: 'lib/oauth/clients.ts',
    from: '        if (isPrivateAddress(remote, isIP(remote))) {',
    to: '        if (false) {',
  },
  {
    name: 'the byte cap is not enforced as the body arrives',
    file: 'lib/oauth/clients.ts',
    from: '    if (received > maxBytes) {',
    to: '    if (false) {',
  },
  {
    name: 'a declared length over the cap is read anyway',
    file: 'lib/oauth/clients.ts',
    from: "  if (Number(res.headers['content-length']) > maxBytes) {",
    to: '  if (false) {',
  },
  {
    name: 'a body with a content-encoding is accepted',
    file: 'lib/oauth/clients.ts',
    from: "  if (encoding !== undefined && encoding.trim().toLowerCase() !== 'identity') {",
    to: '  if (false) {',
  },
  {
    name: 'the deadline stops at the headers, so a body that never ends holds the function',
    file: 'lib/oauth/clients.ts',
    from: "    req.on('response', (res: IncomingMessage) =>\n      readDocument(res, maxBytes, finish)\n    );",
    to: "    req.on('response', (res: IncomingMessage) => {\n      clearTimeout(deadline);\n      readDocument(res, maxBytes, finish);\n    });",
  },
  {
    name: 'link-local narrows to fe80::/16, so the rest of fe80::/10 passes',
    file: 'lib/oauth/clients.ts',
    from: "  ['fe80::', 10],",
    to: "  ['fe80::', 16],",
  },
  {
    name: 'the two address lists are merged, so the mapped-IPv4 rule refuses every IPv4 address, claude.ai included',
    file: 'lib/oauth/clients.ts',
    from: "    if (family === 4) return NON_PUBLIC_V4.check(address, 'ipv4');",
    to: "    if (family === 4)\n      return (\n        NON_PUBLIC_V4.check(address, 'ipv4') ||\n        NON_PUBLIC_V6.check(address, 'ipv4')\n      );",
  },
  {
    name: 'a client_id URL over plain http is fetched',
    file: 'lib/oauth/clients.ts',
    from: "  if (url.protocol !== 'https:') return 'a client_id URL must be https';",
    to: "  if (false) return 'a client_id URL must be https';",
  },
  {
    name: 'a client_id URL carrying credentials is fetched',
    file: 'lib/oauth/clients.ts',
    from: '  if (url.username || url.password) {',
    to: '  if (false) {',
  },
  {
    name: 'a client_id URL carrying a fragment is fetched',
    file: 'lib/oauth/clients.ts',
    from: "  if (url.hash || id.includes('#')) {",
    to: '  if (false) {',
  },
  {
    name: 'a client_id URL naming an IP address is fetched, with no resolution for the checks to attach to',
    file: 'lib/oauth/clients.ts',
    from: "  if (isIP(url.hostname.replace(/^\\[|\\]$/g, '')) !== 0) {",
    to: '  if (false) {',
  },
  {
    name: 'a client_id URL not in canonical form is fetched',
    file: 'lib/oauth/clients.ts',
    from: '  if (url.href !== id) {',
    to: '  if (false) {',
  },
  {
    name: 'the authorize page shows an error’s own text again',
    file: 'app/oauth/authorize/page.tsx',
    from: '        ? error.publicMessage\n',
    to: '        ? error.message\n',
  },
  {
    name: 'a refused registration is told about client_credentials whatever it asked for',
    file: 'lib/oauth/clients.ts',
    from: '      description: `grant_types must include authorization_code. This server issues tokens only through the authorization code flow with PKCE, renewed with refresh_token${without}${consent}.`,',
    to: "      description: `Unsupported grant_types: ${unsupported.join(', ')}. This server issues authorization codes only; there is no client_credentials grant, because every connection needs a person to consent to it.`,",
  },
  {
    name: 'a registration naming one grant this server does not issue is refused whole again',
    file: 'lib/oauth/clients.ts',
    from: "  if (!registered.includes('authorization_code')) {",
    to: "  if (unsupported.length > 0 || !registered.includes('authorization_code')) {",
  },
  {
    name: 'the metadata advertises a grant that registration does not keep',
    file: 'lib/oauth/metadata.ts',
    from: '    grant_types_supported: [...GRANT_TYPES_SUPPORTED],',
    to: "    grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],",
  },
  {
    name: 'the token cleanup loses its grant fence',
    file: 'app/api/cron/cleanup/route.ts',
    from: '        WHERE oauth_grant_id IS NOT NULL\n          AND starts_with',
    to: '        WHERE starts_with',
  },
  {
    name: 'the token cleanup loses its prefix fence',
    file: 'app/api/cron/cleanup/route.ts',
    from: '\n          AND starts_with(key_prefix, ${ACCESS_TOKEN_PREFIX})',
    to: '',
  },
  {
    name: 'a spent token is aged from when it was made',
    file: 'app/api/cron/cleanup/route.ts',
    from: '          AND LEAST(expires_at, revoked_at) < now()',
    to: '          AND created_at < now()',
  },
  {
    name: 'the token retention falls below the admin window and the month',
    file: 'app/api/cron/cleanup/route.ts',
    from: 'export const OAUTH_TOKEN_RETENTION_DAYS = 400;',
    to: 'export const OAUTH_TOKEN_RETENTION_DAYS = 30;',
  },
  {
    name: 'the privacy policy restates the token period as a digit',
    file: 'app/privacy/page.tsx',
    from: '`Deleted ${OAUTH_TOKEN_RETENTION_DAYS} days after',
    to: '`Deleted 400 days after',
  },
  {
    name: 'the privacy policy restates the backup period as a digit in its table',
    file: 'app/privacy/page.tsx',
    from: 'suppression list: ${BACKUP_RETENTION_DAYS} days from each nightly copy`,',
    to: 'suppression list: 90 days from each nightly copy`,',
  },
  {
    name: 'the privacy policy restates the backup period as a digit for GitHub',
    file: 'app/privacy/page.tsx',
    from: '              holds, and each is kept for {BACKUP_RETENTION_DAYS} days.',
    to: '              holds, and each is kept for 90 days.',
  },
  {
    name: 'the privacy policy restates the withdrawal email period as a digit',
    file: 'app/privacy/page.tsx',
    from: "            from a backup; we delete that email after {BACKUP_RETENTION_DAYS}{' '}\n            days,",
    to: '            from a backup; we delete that email after 90\n            days,',
  },
  {
    name: 'the privacy policy goes back to deleting the removal thread once the removal is done',
    file: 'app/privacy/page.tsx',
    from: '            together. We keep the email thread, your message and our replies,\n            for {BACKUP_RETENTION_DAYS} days after the removal is done, so that\n            we can apply the removal again if we ever restore our database from\n            a backup, and then delete it.',
    to: '            together, and once the removal is done we delete the email thread,\n            your message and our replies.',
  },
  {
    name: 'the privacy policy keeps the withdrawal email with no stated end',
    file: 'app/privacy/page.tsx',
    from: "; we delete that email after {BACKUP_RETENTION_DAYS}{' '}\n            days, when no backup older than it is left.",
    to: '.',
  },
  {
    name: 'the privacy policy drops the retention row for support-inbox emails',
    file: 'app/privacy/page.tsx',
    from: "                    [\n                      'Removal emails in our support inbox',\n                      `A removal request with our replies, and the email a withdrawal on the claim page sends us: ${BACKUP_RETENTION_DAYS} days after the removal is done, so that we can apply it again after restoring a backup, then deleted`,\n                    ],\n",
    to: '',
  },
  {
    name: 'the backup constant the privacy policy reads drifts from the workflow',
    file: 'lib/backup-retention.ts',
    from: 'export const BACKUP_RETENTION_DAYS = 90;',
    to: 'export const BACKUP_RETENTION_DAYS = 30;',
  },
  {
    name: 'the backup workflow keeps each copy longer than the privacy policy says',
    file: '.github/workflows/db-backup.yml',
    from: '          retention-days: 90',
    to: '          retention-days: 120',
  },
  {
    name: 'the privacy policy says Cloudflare forwards our mail again',
    file: 'app/privacy/page.tsx',
    from: '              domain and runs the assistant on this site and on the',
    to: '              domain, forwards mail sent to us, and runs the assistant on this site and on the',
  },
  {
    name: 'the privacy policy restates the sanctions record period as a digit',
    file: 'app/privacy/page.tsx',
    from: '`${SANCTIONS_SCREENING_RETENTION_YEARS} years, then deleted.',
    to: '`5 years, then deleted.',
  },
  {
    name: 'the privacy policy restates the API request record period as a digit',
    file: 'app/privacy/page.tsx',
    from: '                      `${API_USAGE_RETENTION_MONTHS} months`,',
    to: "                      '13 months',",
  },
  {
    name: 'the privacy policy promises payment records are deleted while the purchase-record purge is off',
    file: 'app/privacy/page.tsx',
    from: '                      PURCHASE_RECORD_PURGE_ENABLED\n                        ?',
    to: '                      true\n                        ?',
  },
  // --- STA-39 D review: the dropped request and every range edge ---------
  {
    name: 'a refused metadata request is rejected but never dropped, so the socket goes on to the peer',
    file: 'lib/oauth/clients.ts',
    from: '        req?.destroy();\n',
    to: '',
  },
  {
    name: 'the documentation range 203.0.113.0/24 is dropped from the refused list',
    file: 'lib/oauth/clients.ts',
    from: "  ['203.0.113.0', 24],\n",
    to: '',
  },
  {
    name: 'the private 10/8 block is narrowed to 10.0.0.0/16',
    file: 'lib/oauth/clients.ts',
    from: "  ['10.0.0.0', 8],",
    to: "  ['10.0.0.0', 16],",
  },
  {
    name: 'the local-use NAT64 prefix is dropped from the refused list',
    file: 'lib/oauth/clients.ts',
    from: "  ['64:ff9b:1::', 48],\n",
    to: '',
  },
  {
    name: 'the unique-local block is widened to fc00::/6, refusing public space',
    file: 'lib/oauth/clients.ts',
    from: "  ['fc00::', 7],",
    to: "  ['fc00::', 6],",
  },
  {
    name: 'a pass whose charge threw writes its null gate over a real one, reopening every locked match in history',
    file: 'lib/history.ts',
    from: 'excluded.matches_delivered IS NOT NULL AND lookup_history.matches_delivered',
    to: 'lookup_history.matches_delivered',
  },
  {
    name: 'the history save drops its fence, so a holder that lost the job still saves a linked copy (Bugbot, #393)',
    file: 'lib/history.ts',
    from: "\nWHERE EXISTS (SELECT 1 FROM lookup_jobs WHERE id = ${values.jobId}::uuid AND lease_token = ${leaseToken}::uuid AND status = 'processing' FOR SHARE)",
    to: '',
  },
  {
    name: 'the history fence does not lock the job row, so a save racing the admin reset lands after the detach',
    file: 'lib/history.ts',
    from: "status = 'processing' FOR SHARE)",
    to: "status = 'processing')",
  },
  {
    name: 'the history fence ignores the token, so any running attempt of the job can save',
    file: 'lib/history.ts',
    from: 'AND lease_token = ${leaseToken}::uuid ',
    to: '',
  },
  {
    name: 'a fenced save that wrote nothing is taken as agreement, so a holder that lost the job carries on',
    file: 'lib/history.ts',
    from: '  if (!held) throw new LeaseLostError(gate.jobId);\n',
    to: '',
  },
  {
    name: 'the worker logs a lost lease from the history save and carries on',
    file: 'lib/job-processor.ts',
    from: '      if (error instanceof LeaseLostError) throw error;\n',
    to: '',
  },
  {
    name: 'the admin detaches history before the reset, leaving a gap for a stale save to land linked',
    file: 'app/api/admin/jobs/route.ts',
    from: "      // Reset failed or completed job to pending to reprocess\n      const [updated] = await db\n        .update(lookupJobs)\n        .set({\n          status: 'pending',\n          errorMessage: null,\n          processedCount: 0,\n          currentStage: null,\n          partialResults: null,\n          twitterFound: 0,\n          farcasterFound: 0,\n          anySocialFound: 0,\n          cacheHits: 0,\n          startedAt: null,\n          completedAt: null,\n          updatedAt: new Date(),\n          options: updatedOptions,\n          // A clean start for the worker's claim (lib/job-processor.ts): no\n          // kills carried over from the run being retried, which would fail\n          // it at the first claim, and no lease or token. A NULL lease on a\n          // pending row is claimable at once, and a holder still running the\n          // old attempt is fenced out, since the row is no longer its token's.\n          sliceAttempts: 0,\n          leasedUntil: null,\n          leaseToken: null,\n        })\n        .where(eq(lookupJobs.id, id))\n        .returning();\n\n      if (!updated) {\n        return NextResponse.json({ error: 'Job not found' }, { status: 404 });\n      }\n\n      /**\n       * The previous run's saved lookup is detached from the job, so the\n       * rerun saves a fresh one. `lookup_history.job_id` is unique and a\n       * job's save only corrects the gate on a conflict, so without this the\n       * rerun's results would never reach the customer's saved lookups.\n       *\n       * AFTER the reset, not before. A holder still running the old attempt\n       * saves history in one statement fenced on its token, and that fence\n       * locks the job row FOR SHARE until the insert commits, so the reset\n       * above waited for any such save, and every later one finds the token\n       * gone and inserts nothing. Detaching now therefore catches every row\n       * the old attempt could write. Detaching first left a gap: a save\n       * landing between the detach and the reset still passed the fence and\n       * stayed linked (Bugbot on #393).\n       *\n       * The old copy stays as it was, results and gate. Once detached, an\n       * unlock of this job (`clearLookupGate`, keyed on job_id) reaches only\n       * the rerun's copy; a gated old copy keeps its lock.\n       */\n      await db\n        .update(lookupHistory)\n        .set({ jobId: null })\n        .where(eq(lookupHistory.jobId, id));\n",
    to: "      await db\n        .update(lookupHistory)\n        .set({ jobId: null })\n        .where(eq(lookupHistory.jobId, id));\n\n      // Reset failed or completed job to pending to reprocess\n      const [updated] = await db\n        .update(lookupJobs)\n        .set({\n          status: 'pending',\n          errorMessage: null,\n          processedCount: 0,\n          currentStage: null,\n          partialResults: null,\n          twitterFound: 0,\n          farcasterFound: 0,\n          anySocialFound: 0,\n          cacheHits: 0,\n          startedAt: null,\n          completedAt: null,\n          updatedAt: new Date(),\n          options: updatedOptions,\n          // A clean start for the worker's claim (lib/job-processor.ts): no\n          // kills carried over from the run being retried, which would fail\n          // it at the first claim, and no lease or token. A NULL lease on a\n          // pending row is claimable at once, and a holder still running the\n          // old attempt is fenced out, since the row is no longer its token's.\n          sliceAttempts: 0,\n          leasedUntil: null,\n          leaseToken: null,\n        })\n        .where(eq(lookupJobs.id, id))\n        .returning();\n\n      if (!updated) {\n        return NextResponse.json({ error: 'Job not found' }, { status: 404 });\n      }\n\n",
  },
  {
    // Bugbot on #393: the restart lived only in memory, so the cap read the
    // Inngest-shaped row (a full count, no rows) as saved and let it through.
    name: 'a restart is not written down, so the cap reads a full count with no rows as saved and retries it without bound',
    file: 'lib/job-processor.ts',
    from: '    if (job !== claimed) {\n      await writeOwned(db, job, {\n        processedCount: 0,',
    to: '    if (job !== claimed && false) {\n      await writeOwned(db, job, {\n        processedCount: 0,',
  },
  // ------------- STA-46: a removal reaches retry copies and the claim record
  {
    name: 'STA-46 a replay serves the stored body unfiltered again',
    file: 'app/api/v1/batch/route.ts',
    from: '      return NextResponse.json(replayed, {',
    to: '      return NextResponse.json(prior.response, {',
  },
  {
    name: 'STA-46 an unreadable suppression list lets the replay through unfiltered',
    file: 'app/api/v1/batch/route.ts',
    from:
      "        console.error('Suppression check failed on /v1/batch replay:', error);\n" +
      '        return apiError(',
    to:
      "        console.error('Suppression check failed on /v1/batch replay:', error);\n" +
      '        replaySuppression = new Map();\n' +
      '      }\n' +
      '      if (!replaySuppression) {\n' +
      '        return apiError(',
  },
  {
    name: 'STA-46 the removal deletes the retry copy, so the retry bills again',
    file: 'lib/removal-admin.ts',
    from:
      '        UPDATE idempotency_keys\n' +
      '        SET response = ${JSON.stringify(scrubbed)}::jsonb\n' +
      '        WHERE key_id = ${row.key_id}',
    to: '        DELETE FROM idempotency_keys\n        WHERE key_id = ${row.key_id}',
  },
  {
    name: 'STA-46 the rewrite loses its condition and can put back an older body',
    file: 'lib/removal-admin.ts',
    from: '          AND md5(response::text) = ${row.digest}\n',
    to: '',
  },
  {
    name: 'STA-46 the erase stops reaching the retry copies',
    file: 'lib/removal-admin.ts',
    from: '  const retryRows = await amendRetryCopies(db, kind, identifier);',
    to: '  const retryRows = 0;',
  },
  {
    name: 'STA-46 a lost write race is reported clean instead of re-read',
    file: 'lib/removal-admin.ts',
    from: '      row = again.rows[0];',
    to: '      row = undefined;',
  },
  {
    name: 'STA-46 a driver returning jsonb as text turns the amend into a silent no-op',
    file: 'lib/removal-admin.ts',
    from: "    typeof value === 'string' ? (JSON.parse(value) as unknown) : value;",
    to: '    value;',
  },
  {
    name: 'STA-46 the candidate read turns case-sensitive and misses a mixed-case handle',
    file: 'lib/removal-admin.ts',
    from: '      AND strpos(lower(response::text), ${needle}) > 0',
    to: '      AND strpos(response::text, ${needle}) > 0',
  },
  {
    name: "STA-46 a removed wallet's checked stamp survives the replay",
    file: 'lib/idempotency.ts',
    from: "      ([wallet]) => !isKindSuppressed(sets, 'wallet', wallet)",
    to: '      () => true',
  },
  {
    name: 'STA-46 the replayed counts keep what the original held',
    file: 'lib/idempotency.ts',
    from:
      '      matched: data.filter(\n' +
      '        (entry) => isRecord(entry) && (entry.twitter || entry.farcaster)\n' +
      '      ).length,\n',
    to: '',
  },
  {
    name: 'STA-46 a replayed row left with no identity keeps its wallet',
    file: 'lib/idempotency.ts',
    from: '    return hasSocials ? next : null;',
    to: '    return next;',
  },
  {
    name: 'STA-46 a removed second X handle rides back in on the replay',
    file: 'lib/idempotency.ts',
    from: "        isKindSuppressed(sets, 'twitter', entry.twitter.also.handle)",
    to: '        false',
  },
  {
    name: 'STA-46 the claim is withdrawn before the amends, so a failed amend strands the signed retry',
    file: 'lib/removal-admin.ts',
    from: '  const historyRows = await amendSavedCopies(\n',
    to:
      "  if (kind === 'wallet' || kind === 'twitter') {\n" +
      '    await withdrawClaimRecords(db, kind, identifier);\n' +
      '  }\n' +
      '  const historyRows = await amendSavedCopies(\n',
  },
  {
    name: 'STA-46 an emailed removal leaves the claim record naming the pair (the gap as it was)',
    file: 'lib/removal-admin.ts',
    from: '    const claims = await withdrawClaimRecords(db, kind, identifier);',
    to: '    const claims = { withdrawn: 0, quarantined: 0 };',
  },
  {
    name: 'STA-46 an X handle removal no longer reaches the claim record',
    file: 'lib/removal-admin.ts',
    from:
      "  if (kind === 'wallet' || kind === 'twitter') {\n" +
      '    const claims = await withdrawClaimRecords(db, kind, identifier);',
    to:
      "  if (kind === 'wallet') {\n" +
      '    const claims = await withdrawClaimRecords(db, kind, identifier);',
  },
  {
    name: 'STA-46 the claim withdrawal clears the grant key, so the grant can be farmed',
    file: 'lib/removal-admin.ts',
    from:
      "      SET status        = 'withdrawn',\n" +
      '          x_user_id     = NULL,\n',
    to:
      "      SET status        = 'withdrawn',\n" +
      '          x_user_id_hmac = NULL,\n' +
      '          x_user_id     = NULL,\n',
  },
  {
    name: 'STA-46 a pending claim survives the removal and can complete after it',
    file: 'lib/removal-admin.ts',
    from:
      '      WHERE ${match}\n' +
      "        AND t.status IN ('completed', 'awaiting_x')",
    to: '      WHERE ${match}\n' + "        AND t.status = 'completed'",
  },
  {
    name: "STA-46 a pending claim's authorization is kept in quarantine",
    file: 'lib/removal-admin.ts',
    from: "      FROM snap\n      WHERE snap.status = 'completed'\n",
    to: '      FROM snap\n',
  },
  {
    name: 'STA-46 un-suppress restores a claim a sibling suppression still covers',
    file: 'lib/removal-admin.ts',
    from:
      "               OR (x.kind = 'twitter'\n" +
      "                   AND x.identifier = lower(s.row_data ->> 'x_handle'))\n",
    to: '',
  },
  {
    name: 'STA-46 the claim withdrawal loses its join and withdraws every claim in the table',
    file: 'lib/removal-admin.ts',
    from: '      FROM snap\n      WHERE g.id = snap.id\n      RETURNING g.id\n',
    to: '      FROM snap\n      RETURNING g.id\n',
  },
  {
    name: 'STA-46 the claim withdrawal clears only pending rows, so a completed claim keeps naming the pair',
    file: 'lib/removal-admin.ts',
    from: '      WHERE g.id = snap.id\n',
    to: "      WHERE g.id = snap.id AND snap.status = 'awaiting_x'\n",
  },
  {
    name: 'STA-46 a refused claim restore deletes the only quarantine copy',
    file: 'lib/removal-admin.ts',
    from: "        AND (src.row_data ->> 'id')::uuid IN (SELECT id FROM upd)\n",
    to: '',
  },
  {
    name: 'STA-46 a restored claim comes back completed with no handle',
    file: 'lib/removal-admin.ts',
    from: "            x_handle   = s.row_data ->> 'x_handle',\n",
    to: '',
  },
  {
    name: 'STA-46 un-suppressing an X handle never restores its claim',
    file: 'lib/removal-admin.ts',
    from:
      "  if (kind === 'wallet' || kind === 'twitter') {\n" +
      '    const res = (await db.execute(sql`\n' +
      '      WITH src AS (',
    to:
      "  if (kind === 'wallet') {\n" +
      '    const res = (await db.execute(sql`\n' +
      '      WITH src AS (',
  },
  {
    name: 'STA-46 a removed wallet whose only trace is its checked stamp keeps it (the body counts as unchanged)',
    file: 'lib/idempotency.ts',
    from: '    if (kept.length !== checked.length) {\n      touched = true;\n',
    to: '    if (kept.length !== checked.length) {\n',
  },
  {
    name: 'STA-46 a claim pending across a handle removal completes with that handle',
    file: 'lib/claim-callback.ts',
    from: "    const hits = await isSuppressed('twitter', [handle]);",
    to: '    const hits = new Set<string>();',
  },
  {
    name: 'STA-46 a failed handle suppression read lets the claim complete',
    file: 'lib/claim-callback.ts',
    from:
      "    console.error('claim handle suppression read failed; refusing:', error);\n" +
      "    return back('unavailable', claim.id);",
    to: "    console.error('claim handle suppression read failed; refusing:', error);",
  },
  // --- STA-45: retention the privacy page states, and identifiers in logs ---
  {
    name: 'the month bucket is aged by created_at again, so the cleanup resets a month’s quota a few days in',
    file: 'lib/rate-limiter.ts',
    from: '    OR (${r}.bucket_type = \'month\' AND ${r}.bucket_key COLLATE "C" < ${keys.month})',
    to: "    OR (${r}.bucket_type = 'month' AND ${r}.created_at < now() - make_interval(days => 2))",
  },
  {
    name: 'the month cutoff is read at now, so last month’s bucket goes the moment the month ends',
    file: 'lib/rate-limiter.ts',
    from: "    month: getBucketKey('month', cutoff),",
    to: "    month: getBucketKey('month', now),",
  },
  {
    name: 'the day comparison becomes <=, so a day’s bucket goes before two days have passed',
    file: 'lib/rate-limiter.ts',
    from: '(${r}.bucket_type = \'day\' AND ${r}.bucket_key COLLATE "C" < ${keys.day})',
    to: '(${r}.bucket_type = \'day\' AND ${r}.bucket_key COLLATE "C" <= ${keys.day})',
  },
  {
    name: 'the cleanup stops calling cleanupOldBuckets, so API buckets are kept forever',
    file: 'app/api/cron/cleanup/route.ts',
    from: '    apiBuckets = await cleanupOldBuckets(\n      API_BUCKET_RETENTION_DAYS,\n      retentionDeadline,\n      db\n    );',
    to: '    apiBuckets = 0;',
  },
  {
    name: 'the cleanup stops calling cleanExpiredCache, so the cache period is the period a row is used, not kept',
    file: 'app/api/cron/cleanup/route.ts',
    from: '    walletCacheRows = await cleanExpiredCache(retentionDeadline, db);',
    to: '    walletCacheRows = 0;',
  },
  {
    name: 'the cache delete stops re-checking the row, so an address cached again mid-batch is deleted',
    file: 'lib/cache.ts',
    from: '    WHERE w.wallet = expired.wallet AND w.cached_at < ${cutoff}',
    to: '    WHERE w.wallet = expired.wallet',
  },
  {
    name: 'cleanExpiredCache answers zero whatever it deleted',
    file: 'lib/cache.ts',
    from: '  return (result.rows ?? []).length;',
    to: '  return 0;',
  },
  {
    name: 'API usage is kept 11 months, shorter than the admin journey reads',
    file: 'app/api/cron/cleanup/route.ts',
    from: 'export const API_USAGE_RETENTION_MONTHS = 13;',
    to: 'export const API_USAGE_RETENTION_MONTHS = 11;',
  },
  {
    name: 'the usage delete names the wrong table, so api_usage is never trimmed',
    file: 'lib/retention.ts',
    from: '      DELETE FROM api_usage u USING due',
    to: '      DELETE FROM api_metrics u USING due',
  },
  {
    name: 'payment records are kept one year instead of seven',
    file: 'app/api/cron/cleanup/route.ts',
    from: 'export const PAYMENT_RECORD_RETENTION_YEARS = 7;',
    to: 'export const PAYMENT_RECORD_RETENTION_YEARS = 1;',
  },
  {
    name: 'the lot and Stripe-id purge is switched on before its replay key, loyalty count and has-bought marker outlive the lot',
    file: 'app/api/cron/cleanup/route.ts',
    from: 'export const PURCHASE_RECORD_PURGE_ENABLED = false;',
    to: 'export const PURCHASE_RECORD_PURGE_ENABLED = true;',
  },
  {
    name: 'the lot purge runs whatever the flag says',
    file: 'app/api/cron/cleanup/route.ts',
    from: '    if (PURCHASE_RECORD_PURGE_ENABLED) {',
    to: '    if (true) {',
  },
  {
    name: 'a lot past seven years is purged while it is still live',
    file: 'lib/retention.ts',
    from: '\n    AND ${r}.expires_at <= ${UTC_NOW}`;',
    to: '`;',
  },
  {
    name: 'the ledger purge forgets live lots, so it deletes the debits a live balance was drawn from',
    file: 'lib/retention.ts',
    from: '    AND NOT EXISTS (\n      SELECT 1 FROM credit_lots l\n      WHERE l.user_id = ${r}.user_id\n        AND l.created_at <= ${r}.created_at\n        AND l.expires_at > ${UTC_NOW}\n    )\n',
    to: '',
  },
  {
    name: 'the ledger purge deletes a gated job’s unlock row, so a retried unlock can charge twice',
    file: 'lib/retention.ts',
    from: "\n          OR (${r}.paid_from = 'unlock' AND j.matches_delivered IS NOT NULL))",
    to: ')',
  },
  {
    name: 'the cleanup stops reporting the cache count, so a failed branch reads as nothing to do',
    file: 'app/api/cron/cleanup/route.ts',
    from: '    walletCacheRows,\n  });',
    to: '  });',
  },
  {
    name: 'the webhook logs the buyer’s email in full',
    file: 'app/api/webhook/route.ts',
    from: 'to ${maskEmail(email)} via ${via}`',
    to: 'to ${email} via ${via}`',
  },
  {
    name: 'a purchase sign-in failure logs the buyer’s email in full',
    file: 'lib/pack-fulfilment.ts',
    from: '`No sign-in link for ${maskEmail(email)}: ${tokenResult.error}`',
    to: '`No sign-in link for ${email}: ${tokenResult.error}`',
  },
  {
    name: 'the settled-but-not-granted log prints the payer’s wallet in full',
    file: 'app/api/x402/buy/route.ts',
    from: 'payer=${maskWallet(payer)}',
    to: 'payer=${payer}',
  },
  {
    name: 'the key-reissue log prints the wallet in full',
    file: 'app/api/x402/recover/route.ts',
    from: 'key reissued wallet=${maskWallet(wallet.toLowerCase())}',
    to: 'key reissued wallet=${wallet.toLowerCase()}',
  },
  {
    name: 'the ENS failure log prints the wallet in full',
    file: 'lib/ens.ts',
    from: '`ENS lookup failed for ${maskWallet(wallet)}:`',
    to: '`ENS lookup failed for ${wallet}:`',
  },
  {
    name: 'the console net is written but never installed, so an error object prints its params raw',
    file: 'instrumentation.ts',
    from: '    redactConsole(console, format);',
    to: '    void redactConsole;',
  },
  {
    name: 'the console net installs on the edge runtime only',
    file: 'instrumentation.ts',
    from: "  if (process.env.NEXT_RUNTIME === 'nodejs') {",
    to: "  if (process.env.NEXT_RUNTIME === 'edge') {",
  },
  {
    name: 'redact looks for 64-digit hashes instead of 40-digit addresses, so no wallet is masked',
    file: 'lib/redact.ts',
    from: 'const WALLET_IN_TEXT = /\\b0x[0-9a-fA-F]{40}\\b/g;',
    to: 'const WALLET_IN_TEXT = /\\b0x[0-9a-fA-F]{64}\\b/g;',
  },
  {
    name: 'the email pattern’s local part is unbounded again, so a long log line takes quadratic time',
    file: 'lib/redact.ts',
    from: '/[A-Za-z0-9._%+-]{1,64}@',
    to: '/[A-Za-z0-9._%+-]+@',
  },
  {
    name: 'maskEmail returns the address unchanged',
    file: 'lib/redact.ts',
    from: '  return `${local.slice(0, keep)}***${email.slice(at)}`;',
    to: '  return email;',
  },
  {
    name: 'a line the net cannot format is printed raw instead of withheld',
    file: 'lib/redact.ts',
    from: "        line = '[log line withheld: it could not be formatted for redaction]';",
    to: "        line = args.map(String).join(' ');",
  },
  {
    name: 'sessions take a user agent again',
    file: 'lib/auth.ts',
    from: '  userId: string\n): Promise<{ token: string } | { error: string }> {',
    to: '  userId: string,\n  userAgent?: string\n): Promise<{ token: string } | { error: string }> {',
  },
  {
    name: 'the user-agent migration writes without --commit',
    file: 'scripts/migrate-clear-session-user-agents.ts',
    from: "  const commit = process.argv.includes('--commit');",
    to: '  const commit = true;',
  },
  {
    name: 'the month bucket is compared with the day cutoff, so the month’s quota resets every day',
    file: 'lib/rate-limiter.ts',
    from: '    OR (${r}.bucket_type = \'month\' AND ${r}.bucket_key COLLATE "C" < ${keys.month})',
    to: '    OR (${r}.bucket_type = \'month\' AND ${r}.bucket_key COLLATE "C" < ${keys.day})',
  },
  {
    name: 'the live-lot guard joins lots on the job id, so it never matches and the debits a live lot paid for go',
    file: 'lib/retention.ts',
    from: '      WHERE l.user_id = ${r}.user_id',
    to: '      WHERE l.user_id = ${r}.job_id',
  },
  {
    name: 'the job guard joins jobs on the user id, so a running job’s charge and a gated unlock go',
    file: 'lib/retention.ts',
    from: '      WHERE j.id = ${r}.job_id',
    to: '      WHERE j.id = ${r}.user_id',
  },
  {
    name: 'the live-lot guard counts a lot as live ten years past its expiry',
    file: 'lib/retention.ts',
    from: '        AND l.expires_at > ${UTC_NOW}\n',
    to: "        AND l.expires_at > ${UTC_NOW} + interval '10 years'\n",
  },
  {
    name: 'the ledger purge shortens the period to one year inside the predicate',
    file: 'lib/retention.ts',
    from: '  return sql`${r}.created_at < ${UTC_NOW} - make_interval(years => ${years})\n    AND NOT EXISTS (',
    to: '  return sql`${r}.created_at < ${UTC_NOW} - make_interval(years => ${years} - 6)\n    AND NOT EXISTS (',
  },
  {
    name: 'the cleanup ages api_usage by a literal month, not the retention constant',
    file: 'app/api/cron/cleanup/route.ts',
    from: '        deleteOldApiUsage(\n          db,\n          API_USAGE_RETENTION_MONTHS,',
    to: '        deleteOldApiUsage(\n          db,\n          1,',
  },
  {
    name: 'the cleanup purges the ledger after a literal year, not the retention constant',
    file: 'app/api/cron/cleanup/route.ts',
    from: '        deleteOldLedgerRows(\n          db,\n          PAYMENT_RECORD_RETENTION_YEARS,',
    to: '        deleteOldLedgerRows(\n          db,\n          1,',
  },
  {
    name: 'a short retention batch ends the drain, so a concurrent refresh stalls the backlog at one batch a day',
    file: 'lib/retention.ts',
    from: '    if (removed === 0 || Date.now() >= deadline) return total;',
    to: '    if (removed < 5000 || Date.now() >= deadline) return total;',
  },

  // --- sanctions screening (STA-41) ---------------------------------------
  {
    name: 'STA-41 the SDN parse keeps the case OFAC printed, so a lowercased payer misses a mixed-case listing',
    file: 'lib/sanctions.ts',
    from: '      const address = token[0].toLowerCase();',
    to: '      const address = token[0];',
  },
  {
    name: 'STA-41 the SDN parse stops checking its entry count against Record_Count',
    file: 'lib/sanctions.ts',
    from: '  if (entries !== Number(declared[1])) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 the SDN parse accepts a download cut short',
    file: 'lib/sanctions.ts',
    from: '  if (!/<\\/sdnList>\\s*$/.test(xml)) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 the SDN parse takes the first 40 hex of a transaction hash as an address',
    file: 'lib/sanctions.ts',
    from: 'const EVM_TOKEN = /(?<![0-9a-fA-F])0[xX][0-9a-fA-F]{40}(?![0-9a-fA-F])/g;',
    to: 'const EVM_TOKEN = /0[xX][0-9a-fA-F]{40}/g;',
  },
  {
    name: 'STA-41 the SDN parse reads currency ids alone, so a renamed id type shortens the list',
    file: 'lib/sanctions.ts',
    from: '    for (const token of body.matchAll(EVM_TOKEN)) {',
    to: '    for (const token of [...tickers.keys()].map((k) => [k])) {',
  },
  {
    name: 'STA-41 an empty parse replaces the list',
    file: 'lib/sanctions.ts',
    from: "  if (incoming.count <= 0) return 'empty';\n",
    to: '',
  },
  {
    name: 'STA-41 the drop guard never fires',
    file: 'lib/sanctions.ts',
    from: '    incoming.count < current.count * (1 - SANCTIONS_MAX_DROP) &&',
    to: '    incoming.count < 0 &&',
  },
  {
    name: 'STA-41 the drop guard is widened until it cannot bind',
    file: 'lib/sanctions.ts',
    from: 'export const SANCTIONS_MAX_DROP = 0.2;',
    to: 'export const SANCTIONS_MAX_DROP = 0.9;',
  },
  {
    name: 'STA-41 any override count accepts any drop',
    file: 'lib/sanctions.ts',
    from: '    acceptCount !== incoming.count',
    to: '    acceptCount === null',
  },
  {
    name: 'STA-41 an older publication replaces a newer one',
    file: 'lib/sanctions.ts',
    from: '  if (current.publishDate && incoming.publishDate < current.publishDate) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 a refused list is written anyway',
    file: 'lib/sanctions.ts',
    from: '    if (!refused) applied = await replaceSanctionsList(db, list, now);',
    to: '    applied = await replaceSanctionsList(db, list, now);',
  },
  {
    name: 'STA-41 a refresh stops re-checking past buyers',
    file: 'lib/sanctions.ts',
    from: '    freeze = await freezeListedBuyers(\n',
    to: '    if (false) freeze = await freezeListedBuyers(\n',
  },
  {
    name: 'STA-41 a listed buyer is frozen but keeps working keys',
    file: 'lib/sanctions.ts',
    from: '        SET is_active = false\n        FROM hits',
    to: '        SET is_active = k.is_active\n        FROM hits',
  },
  {
    name: 'STA-41 the freeze reads the nonce instead of the payer',
    file: 'lib/sanctions.ts',
    from: "      ON s.address = split_part(l.settlement_id, ':', 3)",
    to: "      ON s.address = split_part(l.settlement_id, ':', 4)",
  },
  {
    name: 'STA-41 the freeze never stamps the account',
    file: 'lib/sanctions.ts',
    from: '        SET frozen_at = now(),',
    to: '        SET frozen_at = frozen_at,',
  },
  {
    name: 'STA-41 a second run moves the freeze time',
    file: 'lib/sanctions.ts',
    from: '        WHERE u.id = hits.user_id AND u.frozen_at IS NULL',
    to: '        WHERE u.id = hits.user_id',
  },
  {
    name: 'STA-41 a frozen account’s keys still validate',
    file: 'lib/api-keys.ts',
    from: '  if (frozenAt) {\n    return null;\n  }',
    to: '',
  },
  {
    name: 'STA-41 a frozen account can still start a lookup',
    file: 'lib/credits.ts',
    from: '  if (await isAccountFrozen(userId)) {\n    return {\n      allowed: false,',
    to: '  if (false) {\n    return {\n      allowed: false,',
  },
  {
    name: 'STA-41 a frozen account can still unlock matches',
    file: 'lib/credits.ts',
    from: '  if (await isAccountFrozen(userId)) {\n    return { ok: false, reason: FROZEN_ACCOUNT_MESSAGE, frozen: true };',
    to: '  if (false) {\n    return { ok: false, reason: FROZEN_ACCOUNT_MESSAGE, frozen: true };',
  },
  {
    name: 'STA-41 the buy route never screens the payer',
    file: 'app/api/x402/buy/route.ts',
    // Re-anchored 2026-09-25: the screen's result is now kept, for the clear
    // record written after verify.
    from: '  const screen = await screenPayer(payer);\n  const screened = sanctionsRefusal(screen.verdict);\n  if (screened) return screened;\n',
    to: "  const screen = { verdict: 'clear' as const, publishDate: null };\n",
  },
  {
    name: 'STA-41 the buy route screens and ignores the verdict',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (screened) return screened;\n',
    to: '',
  },
  {
    name: 'STA-41 a listed payer is answered 200',
    file: 'lib/sanctions.ts',
    from: '      { status: 403 }',
    to: '      { status: 200 }',
  },
  {
    name: 'STA-41 only a listed verdict refuses, so a stale list sells',
    file: 'lib/sanctions.ts',
    from: "  if (verdict === 'clear') return null;",
    to: "  if (verdict !== 'listed') return null;",
  },
  {
    name: 'STA-41 a screen that cannot run lets the sale through',
    file: 'lib/sanctions.ts',
    from: "    console.error('[sanctions] screening could not run; refusing:', error);\n    return { verdict: 'error', publishDate: null };",
    to: "    console.error('[sanctions] screening could not run; refusing:', error);\n    return { verdict: 'clear', publishDate: null };",
  },
  {
    name: 'STA-41 an aged list is never stale',
    file: 'lib/sanctions.ts',
    from: "  if (!(age <= SANCTIONS_REFUSE_AFTER_DAYS * DAY_MS)) return 'stale';\n",
    to: '',
  },
  {
    name: 'STA-41 no list at all screens as clear',
    file: 'lib/sanctions.ts',
    from: "  if (!state) return 'missing';",
    to: "  if (!state) return 'clear';",
  },
  {
    name: 'STA-41 the stale window stretches to seventy days',
    file: 'lib/sanctions.ts',
    from: 'export const SANCTIONS_REFUSE_AFTER_DAYS = 7;',
    to: 'export const SANCTIONS_REFUSE_AFTER_DAYS = 70;',
  },
  {
    name: 'STA-41 a refusal is not recorded',
    file: 'lib/sanctions.ts',
    // Re-anchored 2026-09-25: the clear record has its own INSERT now, so the
    // anchor names the refusal's.
    from: "    if (verdict === 'clear') return { verdict, publishDate };\n    await db.execute(sql`",
    to: "    if (verdict === 'clear') return { verdict, publishDate };\n    void (sql`",
  },
  {
    name: 'STA-41 a payer is looked up in the case it arrived in',
    file: 'lib/sanctions.ts',
    from: '  const address = payer.trim().toLowerCase();',
    to: '  const address = payer.trim();',
  },
  {
    name: 'STA-41 Syria drops off the checkout geoblock',
    file: 'lib/geoblock.ts',
    from: "  countries: ['CU', 'IR', 'KP', 'SY'],",
    to: "  countries: ['CU', 'IR', 'KP'],",
  },
  {
    name: 'STA-41 the region code is compared without its country',
    file: 'lib/geoblock.ts',
    from: "  const code = r.includes('-') ? r : `${c}-${/^\\d$/.test(r) ? `0${r}` : r}`;",
    to: '  const code = r;',
  },
  {
    name: 'STA-41 the USDC buy is not geoblocked',
    file: 'app/api/x402/buy/route.ts',
    from: '  const geoblocked = checkoutGeoblock(request.headers);\n  if (geoblocked) return geoblocked;\n\n  const payTo',
    to: '  const payTo',
  },
  {
    name: 'STA-41 card checkout is not geoblocked',
    file: 'app/api/checkout/route.ts',
    from: '  const geoblocked = checkoutGeoblock(request.headers);\n  if (geoblocked) return geoblocked;\n',
    to: '',
  },
  {
    name: 'STA-41 screening records are kept one year',
    file: 'app/api/cron/cleanup/route.ts',
    from: 'export const SANCTIONS_SCREENING_RETENTION_YEARS = 5;',
    to: 'export const SANCTIONS_SCREENING_RETENTION_YEARS = 1;',
  },
  {
    name: 'STA-41 the purge deletes the young records',
    file: 'lib/retention.ts',
    from: '        WHERE screened_at < ${cutoff}',
    to: '        WHERE screened_at > ${cutoff}',
  },
  {
    name: 'STA-41 the purge stops re-checking the row it deletes',
    file: 'lib/retention.ts',
    from: '      WHERE s.id = due.id AND s.screened_at < ${cutoff}',
    to: '      WHERE s.id = due.id',
  },
  {
    name: 'STA-41 the daily cleanup never runs the purge',
    file: 'app/api/cron/cleanup/route.ts',
    from: '    sanctionsScreenings = await drainBatches(',
    to: '    sanctionsScreenings = 0 && await drainBatches(',
  },
  {
    name: 'STA-41 the refresh runs once a day',
    file: 'vercel.json',
    from: '"schedule": "7 */6 * * *"',
    to: '"schedule": "7 6 * * *"',
  },
  {
    // STA-77: a minute cron is a frequent caller on its own, and the
    // database never reaches its five idle minutes.
    name: 'STA-77 the job worker cron runs every minute again',
    file: 'vercel.json',
    from: '"path": "/api/jobs/worker",\n      "schedule": "7 * * * *"',
    to: '"path": "/api/jobs/worker",\n      "schedule": "* * * * *"',
  },
  {
    name: 'STA-77 the welcome-1 cron runs every five minutes again',
    file: 'vercel.json',
    from: '"path": "/api/cron/welcome-first",\n      "schedule": "7 * * * *"',
    to: '"path": "/api/cron/welcome-first",\n      "schedule": "*/5 * * * *"',
  },
  {
    name: 'STA-77 a removal no longer expires the cached hero, so a removed identity stays on the homepage',
    file: 'lib/removal-admin.ts',
    from: "  if ([...outcomes.values()].includes('created')) expireHeroCache();\n",
    to: '',
  },
  {
    name: 'STA-77 the hero cache is expired stale-while-revalidate, so the next load still shows a removed identity',
    file: 'lib/identity-hero/cache.ts',
    from: '    revalidateTag(HERO_CACHE_TAG, { expire: 0 });',
    to: "    revalidateTag(HERO_CACHE_TAG, 'max');",
  },
  {
    name: 'STA-77 the account MCP bucket is counted in memory too, so a caller spread across instances passes its bound',
    file: 'app/api/mcp/route.ts',
    from: "      decision.endpoint === '/api/mcp'\n        ? checkMemoryRateLimit",
    to: "      decision.endpoint !== ''\n        ? checkMemoryRateLimit",
  },
  {
    name: 'STA-77 the memory limiter never refuses, so the anonymous MCP bucket has no bound',
    file: 'lib/ip-rate-limiter.ts',
    from: '  const allowed = effective <= config.limit;\n  const retryAfterSeconds = allowed\n    ? undefined\n    : Math.max(\n        1,',
    to: '  const allowed = effective <= Infinity;\n  const retryAfterSeconds = allowed\n    ? undefined\n    : Math.max(\n        1,',
  },
  {
    name: 'STA-77 a worker run that made no progress still kicks its successor, so a stuck job spins a chain',
    file: 'app/api/jobs/worker/route.ts',
    from: '      leftBehind && progressed\n',
    to: '      leftBehind\n',
  },
  {
    name: 'STA-77 a worker run that read a full page stops there, so a sixth queued job waits for the hourly tick',
    file: 'app/api/jobs/worker/route.ts',
    from: '      deferred > 0 ||\n      pageWasFull ||\n',
    to: '      deferred > 0 ||\n',
  },
  {
    name: 'STA-77 the markdown mirror reads holder stats from the database on every request again',
    file: 'app/api/markdown/[[...path]]/route.ts',
    from: '      getHolderReportCached(second, third),\n',
    to: '      getHolderStats(second, third),\n',
  },
  {
    name: 'STA-77 the starter collections route skips the data cache',
    file: 'app/api/starter-collections/route.ts',
    from: 'await listStarterCollectionsCached(3)',
    to: 'await listStarterCollections(3)',
  },
  {
    name: 'STA-77 a holder data-cache key drops the environment, so a preview can fill production',
    file: 'lib/shared-cache.ts',
    from: '  return unstable_cache(callback, [name, CACHE_ENV], options);',
    to: '  return unstable_cache(callback, [name], options);',
  },
  {
    name: 'STA-77 the warm phase revalidates in the same request, so its fetches hit the old cache',
    file: 'app/api/cron/warm-holders/route.ts',
    from: '  const collections = await listHolderCollectionsCached();\n',
    to: "  revalidatePath('/holders/[chain]/[address]', 'page');\n  const collections = await listHolderCollectionsCached();\n",
  },
  {
    name: 'STA-77 the expire phase runs after the warm phase',
    file: 'vercel.json',
    from: '"path": "/api/cron/warm-holders?phase=expire",\n      "schedule": "28 7 * * *"',
    to: '"path": "/api/cron/warm-holders?phase=expire",\n      "schedule": "40 7 * * *"',
  },
  {
    name: 'STA-77 a checksummed address keys its own lookup, so it misses the snapshot',
    file: 'lib/holder-pages.ts',
    from: '  return `${chain}:${address.toLowerCase()}`;',
    to: '  return `${chain}:${address}`;',
  },
  {
    name: 'STA-77 a report accessor runs its own per-report query again',
    file: 'lib/holder-pages.ts',
    from: '  const reports = await reportsThisRender();\n  return ownEntry(reports, holderKey(chain, address))?.stats ?? null;',
    to: '  return getHolderStats(chain, address);',
  },
  {
    name: 'STA-77 an accessor indexes the snapshot directly, so a crafted URL reads Object.prototype',
    file: 'lib/holder-pages.ts',
    from: '  return ownEntry(overlaps, holderKey(chain, address)) ?? [];',
    to: '  return overlaps[holderKey(chain, address)] ?? [];',
  },
  {
    name: 'STA-77 the holder page reads a per-report query again',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '    getHolderStatsCached(chain, address),\n    getHolderOverlapCached(chain, address),\n  ]);',
    to: '    getHolderStats(chain, address),\n    getHolderOverlapCached(chain, address),\n  ]);',
  },
  {
    name: 'STA-77 the holder page keeps the default duration, so a cold snapshot fill is cut off',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: 'export const maxDuration = 300;',
    to: 'export const maxDuration = 60;',
  },
  {
    name: 'STA-77 the current-batch CTE is inlined again, so Postgres re-runs it per joined row',
    file: 'lib/holder-pages.ts',
    from: '  current_holders AS MATERIALIZED (',
    to: '  current_holders AS (',
  },
  {
    name: 'STA-77 the bulk overlap publishes pairs below the privacy floor',
    file: 'lib/holder-pages.ts',
    from: '      HAVING count(*) >= ${OVERLAP_MIN_SHARED}\n    ),\n    ranked AS (',
    to: '      HAVING count(*) >= 2\n    ),\n    ranked AS (',
  },
  {
    name: 'STA-77 the bulk overlap names placeholder-named collections',
    file: 'lib/holder-pages.ts',
    from: '       AND sc.holders_imported > 0 AND ${namedContract}\n    )\n    SELECT for_contract',
    to: '       AND sc.holders_imported > 0\n    )\n    SELECT for_contract',
  },
  {
    name: 'STA-77 the snapshot size warning waits until the item is already refused',
    file: 'lib/holder-pages.ts',
    from: 'export const HOLDER_SNAPSHOT_WARN_BYTES = 1_000_000;',
    to: 'export const HOLDER_SNAPSHOT_WARN_BYTES = 2_500_000;',
  },
  {
    name: 'STA-77 the warm phase fetches pages before it fills the snapshot',
    file: 'app/api/cron/warm-holders/route.ts',
    from: '  const snapshot = await warmHolderSnapshot();\n',
    to: '  const snapshot = { reports: 0 };\n',
  },
  {
    name: 'STA-77 the expire phase runs ten minutes before the warm, so visitors meet an expired snapshot',
    file: 'vercel.json',
    from: '"path": "/api/cron/warm-holders?phase=expire",\n      "schedule": "28 7 * * *"',
    to: '"path": "/api/cron/warm-holders?phase=expire",\n      "schedule": "20 7 * * *"',
  },
  {
    name: 'STA-77 the shared callback keeps its compiled source, so each layer keys its own snapshot copy',
    file: 'lib/shared-cache.ts',
    from: '  callback.toString = () => name;\n',
    to: '',
  },
  {
    name: 'STA-77 a holder entry is a bare unstable_cache again, keyed per compiled layer',
    file: 'lib/holder-pages.ts',
    from: "export const listHolderCollectionsCached = sharedCache(\n  'holder-list-v1',\n  listHolderCollections,\n  HOLDER_CACHE\n);",
    to: "export const listHolderCollectionsCached = Object.assign(\n  unstable_cache(listHolderCollections, ['holder-list-v1', CACHE_ENV], HOLDER_CACHE),\n  { direct: listHolderCollections }\n);",
  },
  {
    name: 'STA-77 an accessor reads past the render cache, so a cold page runs the bulk query twice',
    file: 'lib/holder-pages.ts',
    from: '  const reports = await reportsThisRender();\n  return ownEntry(reports, holderKey(chain, address))?.collection ?? null;',
    to: '  const reports = await readHolderReportsCached();\n  return ownEntry(reports, holderKey(chain, address))?.collection ?? null;',
  },
  {
    name: 'STA-77 the markdown route reads the reports entry twice in one request',
    file: 'app/api/markdown/[[...path]]/route.ts',
    from: '      getHolderReportCached(second, third),\n',
    to: '      getHolderReportCached(second, third),\n      getHolderStatsCached(second, third),\n',
  },
  {
    name: 'STA-77 the shared cache helper holds a value across requests, so a page can bake in a pre-expiry snapshot',
    file: 'lib/shared-cache.ts',
    from: 'export function sharedCache<T>(',
    to: 'let held: unknown = null;\nexport function sharedCache<T>(',
  },
  {
    name: 'STA-77 the cached starter cards re-run the whole-table aggregate',
    file: 'lib/starter-collections.ts',
    from: '  return selectStarterCollections(await listHolderCollectionsCached(), limit);',
    to: '  return selectStarterCollections(await listHolderCollections(), limit);',
  },
  {
    name: 'STA-77 the submit route never hands on to the worker, so a large job waits for the hourly tick',
    file: 'app/api/jobs/route.ts',
    from: '        await handOnToWorker();\n',
    to: '',
  },
  {
    name: 'STA-41 a failed refresh reports ok to the health panel',
    file: 'app/api/cron/sanctions-refresh/route.ts',
    from: '        ok: outcome.ok,',
    to: '        ok: true,',
  },
  {
    name: 'STA-41 a failed refresh answers 200',
    file: 'app/api/cron/sanctions-refresh/route.ts',
    from: '{ status: outcome.ok ? 200 : 502 }',
    to: '{ status: 200 }',
  },
  {
    name: 'STA-41 an override is honored with no cron secret',
    file: 'app/api/cron/sanctions-refresh/route.ts',
    from: '    cronSecret && acceptParam !== null',
    to: '    acceptParam !== null',
  },
  {
    name: 'STA-41 the refresh alert waits three days',
    file: 'lib/sanctions.ts',
    from: 'export const SANCTIONS_ALERT_AFTER_HOURS = 36;',
    to: 'export const SANCTIONS_ALERT_AFTER_HOURS = 72;',
  },
  {
    name: 'STA-41 the health panel stops watching the refresh',
    file: 'app/api/admin/health/dependencies/route.ts',
    from: '    maxAgeHours: SANCTIONS_ALERT_AFTER_HOURS,',
    to: '    maxAgeHours: 1000,',
  },
  {
    name: 'STA-41 a recent freeze no longer turns the panel red',
    file: 'components/admin/DependencyHealth.tsx',
    from: '    summary.databaseReachable === true &&\n    !summary.recentFreezes;',
    to: '    summary.databaseReachable === true;',
  },
  {
    name: 'STA-41 the screening record leaves the nightly dump',
    file: 'scripts/migrate-grant-readonly.ts',
    from: "  'sanctions_screenings',\n  // With it: the pairs",
    to: '  // With it: the pairs',
  },
  // --- STA-41 follow-up: email alerts, the refusal dedupe, recovery -------
  {
    name: 'STA-41 a freeze sends no email',
    file: 'lib/sanctions-alerts.ts',
    from: '  const freeze = await alertPendingFreezes(db, send);',
    to: '  const freeze = null;',
  },
  {
    name: 'STA-41 the alert claim has no repeat window, so every run emails',
    file: 'lib/ops-alerts.ts',
    from: '        <= now() - make_interval(hours => ${ALERT_REPEAT_HOURS}::int))',
    to: "        <= now() + interval '1 day')",
  },
  {
    name: 'STA-41 the alert repeat window shrinks to an hour',
    file: 'lib/ops-alerts.ts',
    from: 'export const ALERT_REPEAT_HOURS = 24;',
    to: 'export const ALERT_REPEAT_HOURS = 1;',
  },
  {
    name: 'STA-41 an alert is sent without winning its claim',
    file: 'lib/ops-alerts.ts',
    from: '    claimed = await claimAlerts(db, family, conditions, payloads);',
    to: '    await claimAlerts(db, family, conditions, payloads);\n    claimed = conditions;',
  },
  {
    name: 'STA-41 a claim that cannot be taken still sends',
    file: 'lib/ops-alerts.ts',
    from: '    if (!options.sendIfClaimFails) {',
    to: '    if (false) {',
  },
  {
    name: 'STA-41 a failed email throws into the refresh',
    file: 'lib/ops-alerts.ts',
    from: '  } catch (error) {\n    result = { success: false, error: messageOf(error) };',
    to: '  } catch (error) {\n    throw error;',
  },
  {
    name: 'STA-41 a failed email keeps its claim, so the next run cannot retry',
    file: 'lib/ops-alerts.ts',
    from: '    await releaseAlerts(db, family, claimed);',
    to: '    void claimed;',
  },
  {
    name: 'STA-41 the stale-list email waits for 72 hours',
    file: 'lib/sanctions-alerts.ts',
    from: '  if (ageHours !== null && ageHours <= SANCTIONS_ALERT_AFTER_HOURS) {',
    to: '  if (ageHours !== null && ageHours <= 72) {',
  },
  {
    name: 'STA-41 a missing list sends no email',
    file: 'lib/sanctions-alerts.ts',
    from: '  if (ageHours !== null && ageHours <= SANCTIONS_ALERT_AFTER_HOURS) {',
    to: '  if (ageHours === null || ageHours <= SANCTIONS_ALERT_AFTER_HOURS) {',
  },
  {
    name: 'STA-41 a refused refresh sends no email',
    file: 'lib/sanctions-alerts.ts',
    from: '  if (!outcome.refused) return null;',
    to: '  if (outcome) return null;',
  },
  {
    name: 'STA-41 the freeze email drops the SDN entry uid',
    file: 'lib/sanctions-alerts.ts',
    from: "            `SDN entry uid: ${p.sdnUid ?? 'unknown'}`,\n",
    to: '',
  },
  {
    name: 'STA-41 a freeze is keyed by account alone, so a later listed payer is swallowed',
    file: 'lib/sanctions-alerts.ts',
    from: '    pending.map((f) => [`freeze:${f.userId}:${f.payer}`, f])',
    to: '    pending.map((f) => [`freeze:${f.userId}`, f])',
  },
  {
    name: 'STA-41 alerts go to another inbox',
    file: 'lib/email.ts',
    from: "export const OPS_ALERT_TO = 'help@walletlink.social';",
    to: "export const OPS_ALERT_TO = 'alerts@example.com';",
  },
  {
    name: 'STA-41 the refresh route sends no alerts',
    file: 'app/api/cron/sanctions-refresh/route.ts',
    from: '    const alerts = await sendRefreshAlerts(db, outcome);',
    to: '    const alerts = null;',
  },
  {
    name: 'STA-41 a refresh that fails outright skips the stale check',
    file: 'app/api/cron/sanctions-refresh/route.ts',
    from: '    await sendRefreshAlerts(db, null);\n',
    to: '',
  },
  {
    name: 'STA-41 the daily watchdog on the list is gone',
    file: 'app/api/cron/cleanup/route.ts',
    from: '  const sanctionsListAlert = await alertIfListStale(db);',
    to: "  const sanctionsListAlert = 'fresh';",
  },
  {
    name: 'STA-41 a clear screen is recorded before verify',
    file: 'lib/sanctions.ts',
    from: "    if (verdict === 'clear') return { verdict, publishDate };\n",
    to: '',
  },
  {
    name: 'STA-41 refused posts add rows instead of counting',
    file: 'lib/sanctions.ts',
    from: '      ON CONFLICT (address, verdict, screened_hour) WHERE NOT verify_reached\n',
    to: '',
  },
  {
    name: 'STA-41 the refusal attempt counter never moves',
    file: 'lib/sanctions.ts',
    from: '      DO UPDATE SET attempts = sanctions_screenings.attempts + 1,',
    to: '      DO UPDATE SET attempts = sanctions_screenings.attempts,',
  },
  {
    name: 'STA-41 the refusal bucket is the millisecond, not the hour',
    file: 'lib/sanctions.ts',
    from: '  hour.setUTCMinutes(0, 0, 0);\n',
    to: '',
  },
  {
    name: 'STA-41 a refusal row claims verify was reached',
    file: 'lib/sanctions.ts',
    from: '        (${address}, ${publishDate}::date, ${verdict}, false, ${screeningHour(now)}::timestamptz)',
    to: '        (${address}, ${publishDate}::date, ${verdict}, true, ${screeningHour(now)}::timestamptz)',
  },
  {
    name: 'STA-41 the clear record says verify was never reached',
    file: 'lib/sanctions.ts',
    from: "'clear', true, ${screeningHour(now)}::timestamptz)",
    to: "'clear', false, ${screeningHour(now)}::timestamptz)",
  },
  {
    name: 'STA-41 a clear record that cannot be written lets the sale settle',
    file: 'lib/sanctions.ts',
    from: "    console.error('[sanctions] clear screening not recorded; refusing:', error);\n    return 'error';",
    to: "    console.error('[sanctions] clear screening not recorded; refusing:', error);\n    return 'clear';",
  },
  {
    name: 'STA-41 the buy route never records the clear screen',
    file: 'app/api/x402/buy/route.ts',
    from: '  const unrecorded = sanctionsRefusal(\n    await recordClearScreening(payer, screen.publishDate)\n  );\n  if (unrecorded) return unrecorded;\n',
    to: '',
  },
  {
    name: 'STA-41 the buy route settles when the clear record fails',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (unrecorded) return unrecorded;\n',
    to: '',
  },
  {
    name: 'STA-41 the refusal dedupe loses its unique index',
    file: 'scripts/migrate-sanctions-screening.ts',
    from: '      CREATE UNIQUE INDEX IF NOT EXISTS sanctions_screenings_refusal_hour_idx',
    to: '      CREATE INDEX IF NOT EXISTS sanctions_screenings_refusal_hour_idx',
  },
  {
    name: 'STA-41 a frozen account recovers a key',
    file: 'app/api/x402/recover/route.ts',
    from: "  if (await isAccountFrozen(userId)) {\n    return sanctionsRefusal('listed')!;\n  }\n",
    to: '',
  },
  {
    name: 'STA-41 the refresh response carries the frozen accounts',
    file: 'app/api/cron/sanctions-refresh/route.ts',
    from: '      { ...outcome, freeze, alerts },',
    to: '      { ...outcome, alerts },',
  },
  // --- STA-41 review fixes (2026-09-25) -----------------------------------
  {
    name: 'STA-41 a payload with extra fields reaches the screen',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (!EVM_ADDRESS.test(payer) || !isEip3009Only(payload)) {',
    to: '  if (!EVM_ADDRESS.test(payer)) {',
  },
  {
    name: 'STA-41 a payer that is not an EVM address reaches the screen',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (!EVM_ADDRESS.test(payer) || !isEip3009Only(payload)) {',
    to: '  if (!isEip3009Only(payload)) {',
  },
  {
    name: 'STA-41 the payload check lets any extra field through',
    file: 'lib/x402.ts',
    from: "    keys.every((k) => k === 'authorization' || k === 'signature')",
    to: '    keys.every(() => true)',
  },
  {
    name: 'STA-41 the payer check accepts any string',
    file: 'lib/x402.ts',
    from: 'export const EVM_ADDRESS = /^0x[0-9a-f]{40}$/;',
    to: 'export const EVM_ADDRESS = /0x/;',
  },
  {
    name: 'STA-41 settle proceeds when the verified payer is not the screened one',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (verification.payer?.toLowerCase() !== payer) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 a verify answer that names no payer is accepted',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (verification.payer?.toLowerCase() !== payer) {',
    to: '  if (verification.payer && verification.payer.toLowerCase() !== payer) {',
  },
  {
    name: 'STA-41 a settled payer that is not the screened one is not reported',
    file: 'app/api/x402/buy/route.ts',
    from: '      await alertSettledPayerMismatch({',
    to: '      void ({',
  },
  {
    name: 'STA-41 the settled-payer email holds up the grant again',
    file: 'app/api/x402/buy/route.ts',
    from: '    const { userId } = topUp ?? (await getOrCreateWalletAccount(payer));\n',
    to: '    if (settledElsewhere) await alertSettledPayerMismatch({ settlementId, screenedPayer: payer, settledPayer: settledElsewhere, transaction: settlement.transaction });\n    const { userId } = topUp ?? (await getOrCreateWalletAccount(payer));\n',
  },
  {
    name: 'STA-41 a USDC buy into a frozen account settles',
    file: 'app/api/x402/buy/route.ts',
    from: '  if (creditedAccount && (await isAccountFrozen(creditedAccount))) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 a signed-in frozen account gets a checkout session',
    file: 'app/api/checkout/route.ts',
    from: '  if (session.user && (await isAccountFrozen(session.user.id))) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 a card payment on a frozen account is not reported',
    file: 'lib/pack-fulfilment.ts',
    from: '    await alertFrozenAccountPayment({',
    to: '    void ({',
  },
  {
    name: 'STA-41 the frozen-payment email goes out for any account',
    file: 'lib/sanctions-alerts.ts',
    from: '    if (!row?.frozen_at) return null;\n',
    to: '',
  },
  {
    name: 'STA-41 a frozen account keeps its paid entitlement',
    file: 'lib/credits.ts',
    from: '  if (await isAccountFrozen(userId)) return false;\n',
    to: '',
  },
  {
    name: 'STA-41 the frozen verdict loses its mark, so the UI upsells',
    file: 'lib/credits.ts',
    from: '      balance: EMPTY_BALANCE,\n      frozen: true,\n',
    to: '      balance: EMPTY_BALANCE,\n',
  },
  {
    name: 'STA-41 a frozen account is offered a purchase on submit',
    file: 'app/api/jobs/route.ts',
    from: '            upgradeRequired: !verdict.frozen,',
    to: '            upgradeRequired: true,',
  },
  {
    name: 'STA-41 a frozen account is offered a purchase on unlock',
    file: 'app/api/jobs/[id]/unlock/route.ts',
    from: '        { error: verdict.reason, upgradeRequired: !verdict.frozen, locked },',
    to: '        { error: verdict.reason, upgradeRequired: true, locked },',
  },
  {
    name: 'STA-41 a job finishing after its freeze is billed',
    file: 'lib/credits.ts',
    from: '  if (await isAccountFrozen(userId)) {\n    return {\n      billed: 0,',
    to: '  if (false) {\n    return {\n      billed: 0,',
  },
  {
    name: 'STA-41 an API call finishing after its freeze draws held credits',
    file: 'lib/credits.ts',
    from: '  if (await isAccountFrozen(userId)) return 0;\n',
    to: '',
  },
  {
    name: 'STA-41 a job whose account froze still completes with its rows',
    file: 'lib/job-processor.ts',
    from: '      if (charge.frozen) frozenAccount = true;\n',
    to: '',
  },
  {
    name: 'STA-41 a failed frozen job keeps its results',
    file: 'lib/job-processor.ts',
    from: '      errorMessage: FROZEN_ACCOUNT_MESSAGE,\n      partialResults: null,\n',
    to: '      errorMessage: FROZEN_ACCOUNT_MESSAGE,\n',
  },
  {
    name: 'STA-41 the pending freeze query re-sends pairs already reported',
    file: 'lib/sanctions-alerts.ts',
    from: '        WHERE NOT EXISTS (',
    to: '        WHERE EXISTS (',
  },
  {
    name: 'STA-41 the pending freeze query reports accounts that are not frozen',
    file: 'lib/sanctions-alerts.ts',
    from: '        JOIN users u ON u.id = p.user_id AND u.frozen_at IS NOT NULL',
    to: '        JOIN users u ON u.id = p.user_id',
  },
  {
    name: 'STA-41 the freeze email loses the date of the list in force',
    file: 'lib/sanctions-alerts.ts',
    from: '    publishDate = rows[0]?.publishDate ?? null;',
    to: '    publishDate = null;',
  },
  {
    name: 'STA-41 the daily cleanup sends no pending freeze email',
    file: 'app/api/cron/cleanup/route.ts',
    from: '  const sanctionsFreezeAlert = await alertPendingFreezes(db);',
    to: '  const sanctionsFreezeAlert = null;',
  },
  {
    name: 'STA-41 the freeze reason names one payer of several',
    file: 'lib/sanctions.ts',
    from: "        SELECT user_id, string_agg(payer, ', ' ORDER BY payer) AS payers",
    to: '        SELECT user_id, min(payer) AS payers',
  },
  {
    name: 'STA-41 the migration seed freezes accounts',
    file: 'scripts/migrate-sanctions-screening.ts',
    from: '    freeze: false,\n  });',
    to: '    freeze: true,\n  });',
  },
  {
    name: 'STA-41 the no-freeze option is ignored',
    file: 'lib/sanctions.ts',
    from: '    if (runFreeze) {',
    to: '    if (true) {',
  },
  {
    name: 'STA-41 the screening table takes any string as an address',
    file: 'scripts/migrate-sanctions-screening.ts',
    from: "        address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),\n        list_publish_date date,",
    to: '        address text NOT NULL,\n        list_publish_date date,',
  },
  {
    name: 'STA-41 the agent pack page says every refusal comes before verify',
    file: 'docs-site/agent-pack.mdx',
    from: 'sanctions. These refusals all happen **before the payment is settled**, so',
    to: 'sanctions. These refusals happen **before anything is verified or settled**, so',
  },
  {
    name: 'STA-41 the agent pack page stops naming the list',
    file: 'docs-site/agent-pack.mdx',
    from: 'The paying wallet is screened against OFAC’s SDN list as soon as the paid',
    to: 'The paying wallet is screened against sanctions lists as soon as the paid',
  },
  {
    name: 'STA-41 the runbook says a parse failure is emailed at once',
    file: 'docs/OPERATIONS.md',
    from: 'A download\n    or parse failure is not emailed by itself',
    to: 'A download\n    or parse failure is emailed at once',
  },
  // --- STA-41 second review (2026-09-25) ----------------------------------
  {
    name: 'STA-41 a recorded alert is claimed without its payload, so a failed send is lost',
    file: 'lib/ops-alerts.ts',
    from: '    send,\n    { [condition]: payload },\n    { sendIfClaimFails',
    to: '    send,\n    {},\n    { sendIfClaimFails',
  },
  {
    name: 'STA-41 the record sweep resends records already sent',
    file: 'lib/ops-alerts.ts',
    from: "          AND value->'payload' IS NOT NULL\n          AND value->>'sentAt' IS NULL\n",
    to: "          AND value->'payload' IS NOT NULL\n",
  },
  {
    name: 'STA-41 the daily cleanup no longer resends alert records',
    file: 'app/api/cron/cleanup/route.ts',
    from: '  const sanctionsAlertRecords = await sendUnsentAlertRecords(db);',
    to: '  const sanctionsAlertRecords = null;',
  },
  {
    name: 'STA-41 the refresh no longer resends alert records',
    file: 'lib/sanctions-alerts.ts',
    from: '  const records = await sendUnsentAlertRecords(db, send);',
    to: '  const records = { sent: 0, failed: 0 };',
  },
  {
    name: 'STA-41 a claim from a run that died never expires',
    file: 'lib/ops-alerts.ts',
    from: '          <= now() - make_interval(mins => ${CLAIM_EXPIRY_MINUTES}::int)))\n  )`;',
    to: "          <= now() - interval '100 years'))\n  )`;",
  },
  {
    name: 'STA-41 the pending freeze query waits forever on a dead claim',
    file: 'lib/sanctions-alerts.ts',
    from: "            AND (a.value->>'sentAt' IS NOT NULL\n              OR (a.value->>'claimedAt')::timestamptz",
    to: "            AND (a.value->>'sentAt' IS NOT NULL\n              OR a.value->>'claimedAt' IS NOT NULL OR (a.value->>'claimedAt')::timestamptz",
  },
  {
    name: 'STA-41 a claim takes an hour to expire',
    file: 'lib/ops-alerts.ts',
    from: 'export const CLAIM_EXPIRY_MINUTES = 5;',
    to: 'export const CLAIM_EXPIRY_MINUTES = 60;',
  },
  {
    name: 'STA-41 an operator alert may take ten thousand seconds',
    file: 'lib/email.ts',
    from: 'export const OPS_ALERT_TIMEOUT_MS = 10_000;',
    to: 'export const OPS_ALERT_TIMEOUT_MS = 10_000_000;',
  },
  {
    name: 'STA-41 the timeout never gives the fallback',
    file: 'lib/email.ts',
    from: '        timer = setTimeout(() => resolve(onTimeout), ms);',
    to: '        timer = setTimeout(() => resolve(undefined as T), ms);',
  },
  {
    name: 'STA-41 a send inside the alerts is not bounded',
    file: 'lib/ops-alerts.ts',
    from: '    result = await withTimeout(send(subject, text), OPS_ALERT_TIMEOUT_MS, {',
    to: '    result = await withTimeout(send(subject, text), 2 ** 31 - 1, {',
  },
  {
    name: 'STA-41 a frozen account’s top-up key is told to fix the key',
    file: 'app/api/x402/buy/route.ts',
    from: '      if (await isFrozenAccountKey(bearer)) {',
    to: '      if (false) {',
  },
  {
    name: 'STA-41 the freeze is read only inside the charge’s catch-all',
    file: 'lib/job-processor.ts',
    from: '  if (options.meteredUserId && (await isAccountFrozen(options.meteredUserId))) {\n    frozenAccount = true;\n  }\n',
    to: '',
  },
  {
    name: 'STA-41 a job charged before its freeze is not reported',
    file: 'lib/job-processor.ts',
    from: '      await alertFrozenBilledJob({',
    to: '      void ({',
  },
  {
    name: 'STA-41 a job charged before its freeze is not even checked for',
    file: 'lib/job-processor.ts',
    from: '    const { billed } = await completionState(db, job.id);\n    if (billed) {',
    to: '    const { billed } = await completionState(db, job.id);\n    if (false && billed) {',
  },
  {
    name: 'STA-41 reverse offers a frozen account a purchase',
    file: 'app/api/reverse/route.ts',
    from: '  if (user && (await isAccountFrozen(user.id))) return frozenAccountResponse();\n',
    to: '',
  },
  {
    name: 'STA-41 Farcaster DMs offer a frozen account a purchase',
    file: 'app/api/farcaster-dm/route.ts',
    from: '    if (await isAccountFrozen(session.user.id)) return frozenAccountResponse();\n',
    to: '',
  },
  {
    name: 'STA-41 contract import offers a frozen account a purchase',
    file: 'app/api/contract-holders/route.ts',
    from: '    if (await isAccountFrozen(session.user.id)) return frozenAccountResponse();\n',
    to: '',
  },
  {
    name: 'STA-41 X lists offer a frozen account a purchase',
    file: 'app/api/x/lists/route.ts',
    from: '  if (await isAccountFrozen(session.user.id)) return frozenAccountResponse();\n',
    to: '',
  },
  {
    name: 'STA-41 a saved-lookup merge offers a frozen account a purchase',
    file: 'app/api/history/[id]/route.ts',
    from: '    if (await isAccountFrozen(validation.userId)) {\n      return frozenAccountResponse();\n    }\n',
    to: '',
  },
  {
    name: 'STA-41 the frozen refusal offers a purchase',
    file: 'lib/account-freeze.ts',
    from: "      code: 'ACCOUNT_SUSPENDED',\n    },\n    { status: 403 }",
    to: "      code: 'ACCOUNT_SUSPENDED',\n      upgradeRequired: true,\n    },\n    { status: 403 }",
  },
  {
    name: 'STA-41 a released pair is frozen again by the next refresh',
    file: 'lib/sanctions.ts',
    from: '    WHERE NOT EXISTS (\n      SELECT 1 FROM sanctions_freeze_releases r',
    to: '    WHERE true OR NOT EXISTS (\n      SELECT 1 FROM sanctions_freeze_releases r',
  },
  {
    name: 'STA-41 a lift leaves the account frozen',
    file: 'lib/sanctions.ts',
    from: '        SET frozen_at = NULL,',
    to: '        SET frozen_at = u.frozen_at,',
  },
  {
    name: 'STA-41 a lift records no release',
    file: 'lib/sanctions.ts',
    from: '        INSERT INTO sanctions_freeze_releases (user_id, payer, note)',
    to: '        INSERT INTO sanctions_freeze_releases_off (user_id, payer, note)',
  },
  {
    name: 'STA-41 a lift touches an account that is not frozen',
    file: 'lib/sanctions.ts',
    from: '        SELECT id FROM users WHERE id = ${userId}::uuid AND frozen_at IS NOT NULL',
    to: '        SELECT id FROM users WHERE id = ${userId}::uuid',
  },
  {
    name: 'STA-41 the lift script writes without --commit',
    file: 'scripts/sanctions-lift-freeze.ts',
    from: '  if (!commit) {',
    to: '  if (false) {',
  },
  {
    name: 'STA-41 the release record leaves the nightly dump',
    file: 'scripts/migrate-grant-readonly.ts',
    from: "  'sanctions_freeze_releases',\n];",
    to: '];',
  },
  {
    name: 'STA-41 runbook step 4 goes back to a hand edit',
    file: 'docs/OPERATIONS.md',
    from: '4. Leave the account frozen until the lawyer says otherwise. To lift it',
    to: '4. Leave the account frozen until the lawyer says otherwise. Edit frozen_at to lift it. To lift it',
  },
  // --- STA-50: the withdrawal email trail (2026-09-26) -------------------
  {
    name: 'STA-50 the withdrawal email goes out before the erase, so a failed erase still emails',
    file: 'app/api/claim/withdraw/route.ts',
    from: "  const erased = await eraseIdentifier(db, 'wallet', wallet);\n\n  /**\n   * The email trail (STA-50), only now that the withdrawal is committed: both\n   * statements above autocommit, and the erase throws on any failed step, so\n   * reaching this line means the whole withdrawal is in the database. It\n   * names the rows written to the suppression list and the claims this\n   * person withdrew, for the operator to re-apply after a restore. Awaited so\n   * the record is written before the function can be frozen; it never\n   * throws, and a send that fails is left for the daily cleanup.\n   */\n  await alertClaimWithdrawal(\n    {\n      suppressed,\n      claimIds: found.rows.map((r) => r.id),\n      withdrawnAt: new Date().toISOString(),\n    },\n    db\n  );\n",
    to: "  await alertClaimWithdrawal(\n    {\n      suppressed,\n      claimIds: found.rows.map((r) => r.id),\n      withdrawnAt: new Date().toISOString(),\n    },\n    db\n  );\n  const erased = await eraseIdentifier(db, 'wallet', wallet);\n\n  /**\n   * The email trail (STA-50), only now that the withdrawal is committed: both\n   * statements above autocommit, and the erase throws on any failed step, so\n   * reaching this line means the whole withdrawal is in the database. It\n   * names the rows written to the suppression list and the claims this\n   * person withdrew, for the operator to re-apply after a restore. Awaited so\n   * the record is written before the function can be frozen; it never\n   * throws, and a send that fails is left for the daily cleanup.\n   */\n",
  },
  {
    name: 'STA-50 the withdrawal sends no email',
    file: 'app/api/claim/withdraw/route.ts',
    from: '  await alertClaimWithdrawal(\n    {\n      suppressed,\n      claimIds: found.rows.map((r) => r.id),\n      withdrawnAt: new Date().toISOString(),\n    },\n    db\n  );\n',
    to: '',
  },
  {
    name: 'STA-50 the withdrawal email is fired and forgotten',
    file: 'app/api/claim/withdraw/route.ts',
    from: '  await alertClaimWithdrawal(\n',
    to: '  void alertClaimWithdrawal(\n',
  },
  {
    name: 'STA-50 the email names a list other than the one the route suppressed',
    file: 'app/api/claim/withdraw/route.ts',
    from: '      suppressed,\n      claimIds:',
    to: '      suppressed: [],\n      claimIds:',
  },
  {
    name: 'STA-50 the route gives the email no claim reference',
    file: 'app/api/claim/withdraw/route.ts',
    from: '      claimIds: found.rows.map((r) => r.id),',
    to: '      claimIds: [],',
  },
  {
    name: 'STA-50 the claim check counts claims from any account',
    file: 'app/api/claim/withdraw/route.ts',
    from: '    WHERE user_id = ${session.user.id}\n      AND wallet = ${wallet}',
    to: '    WHERE wallet = ${wallet}',
  },
  {
    name: 'STA-50 the email body drops the suppressed identifiers',
    file: 'lib/removal-alerts.ts',
    from: '      ...r.suppressed.map((t) => `Suppressed: ${t.kind} ${t.identifier}`),\n',
    to: '',
  },
  {
    name: 'STA-50 the email body drops the claim reference',
    file: 'lib/removal-alerts.ts',
    from: "      `Claim reference: ${r.claimIds.join(', ')}`,\n",
    to: '',
  },
  {
    name: 'STA-50 the email body drops the time',
    file: 'lib/removal-alerts.ts',
    from: '      `Withdrawn at: ${r.withdrawnAt}`,\n',
    to: '',
  },
  {
    name: 'STA-50 the subject names the wallet',
    file: 'lib/removal-alerts.ts',
    from: '    subject: WITHDRAWAL_SUBJECT,',
    to: '    subject: `${WITHDRAWAL_SUBJECT} ${r.suppressed[0]?.identifier}`,',
  },
  {
    name: 'STA-50 a sent withdrawal keeps the wallet in the database',
    file: 'lib/removal-alerts.ts',
    from: '  dropPayloadWhenSent: true,',
    to: '  dropPayloadWhenSent: false,',
  },
  {
    name: 'STA-50 a sent record keeps its payload whatever the family says',
    file: 'lib/ops-alerts.ts',
    from: "${family.dropPayloadWhenSent ? sql` - 'payload'` : sql``}",
    to: '',
  },
  {
    name: 'STA-50 a withdrawal email that fails throws into the withdrawal response',
    file: 'lib/removal-alerts.ts',
    from: "    console.error(\n      redact(format('[removal] withdrawal email not recorded:', error))\n    );\n    return 'failed';",
    to: '    throw error;',
  },
  {
    name: 'STA-50 the withdrawal log line skips redact',
    file: 'lib/removal-alerts.ts',
    from: "      redact(format('[removal] withdrawal email not recorded:', error))",
    to: "      format('[removal] withdrawal email not recorded:', error)",
  },
  {
    name: 'STA-50 the shared alert log line skips redact',
    file: 'lib/ops-alerts.ts',
    from: '    redact(\n      error === undefined',
    to: '    String(\n      error === undefined',
  },
  {
    name: 'STA-50 the daily cleanup never resends a failed withdrawal email',
    file: 'app/api/cron/cleanup/route.ts',
    from: '  const removalAlertRecords = await sendUnsentRemovalRecords(db);',
    to: '  const removalAlertRecords = null;',
  },
  {
    name: 'STA-50 the runbook names a subject the email does not carry',
    file: 'docs/OPERATIONS.md',
    from: '  `[walletlink] Removal: claim withdrawn on /claim`, which names nobody.',
    to: '  `[walletlink] Withdrawal on /claim`, which names nobody.',
  },
  {
    name: 'STA-50 the runbook re-applies a withdrawal on the wrong lane',
    file: 'docs/OPERATIONS.md',
    from: '  `"lane": "wallet_sig"` and',
    to: '  `"lane": "email"` and',
  },
  // --- STA-50 review (2026-09-26) -----------------------------------------
  {
    name: 'STA-50 a withdrawal record is keyed on the claim alone, so a second withdrawal of it is deduped',
    file: 'lib/removal-alerts.ts',
    from: "    const key = `${report.claimIds[0] ?? 'none'}:${report.withdrawnAt}`;",
    to: '    const key = report.claimIds[0] ?? report.withdrawnAt;',
  },
  {
    name: 'STA-50 a withdrawal whose record cannot be written is never sent',
    file: 'lib/removal-alerts.ts',
    from: '  sendIfRecordFails: true,',
    to: '  sendIfRecordFails: false,',
  },
  {
    name: 'STA-50 sendRecorded ignores the family choice to send without a record',
    file: 'lib/ops-alerts.ts',
    from: '    { sendIfClaimFails: family.sendIfRecordFails === true }\n',
    to: '    {}\n',
  },
  {
    name: 'STA-50 a claim that fails with the fallback on still sends nothing',
    file: 'lib/ops-alerts.ts',
    from: "    claimed = conditions;\n  }\n  if (claimed.length === 0) return 'deduped';",
    to: "    return 'failed';\n  }\n  if (claimed.length === 0) return 'deduped';",
  },
  {
    name: 'STA-50 a send with no record behind it is not logged as such',
    file: 'lib/ops-alerts.ts',
    from: "      `alert claim failed (${conditions.join(', ')}); sending once with no record, so nothing retries it`,",
    to: "      `alert claim failed (${conditions.join(', ')})`,",
  },
  {
    name: 'STA-50 the sweep sends a record whose claim failed, so it may be emailed twice',
    file: 'lib/ops-alerts.ts',
    from: "      send,\n      { [condition]: payload }\n    );\n    if (result === 'sent') sent++;",
    to: "      send,\n      { [condition]: payload },\n      { sendIfClaimFails: true }\n    );\n    if (result === 'sent') sent++;",
  },
  // --- STA-50 decision: help@ keeps removal emails 90 days (2026-09-26) ---
  {
    name: 'STA-50 the help@ script moves threads to Trash instead of deleting them',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: "    Gmail.Users.Threads.remove('me', id);",
    to: "    Gmail.Users.Threads.trash('me', id);",
  },
  {
    name: 'STA-50 the help@ script moves threads to Trash through GmailApp',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: "    Gmail.Users.Threads.remove('me', id);",
    to: '    GmailApp.getThreadById(id).moveToTrash();',
  },
  {
    name: 'STA-50 the help@ script keeps removal emails 30 days, not the backups’ 90',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: 'const RETENTION_DAYS = 90;',
    to: 'const RETENTION_DAYS = 30;',
  },
  {
    name: 'STA-50 the help@ script cutoff is fixed in days, whatever the threshold says',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: '  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;',
    to: '  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;',
  },
  {
    name: 'STA-50 the help@ script deletes on Gmail’s older_than alone, not by the last message',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: '      if (thread.getLastMessageDate().getTime() < cutoff) {\n        due.push(thread.getId());\n      }',
    to: '      due.push(thread.getId());',
  },
  {
    name: 'STA-50 the help@ script reads only the first page of results',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: '    if (threads.length < PAGE_SIZE) break;',
    to: '    break;',
  },
  {
    name: 'STA-50 the help@ script deletes every labeled thread, not only removal ones',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: "const LABEL = 'walletlink-removals';",
    to: "const LABEL = 'inbox';",
  },
  {
    name: 'STA-50 the help@ script logs the subject of each thread it deletes',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: '        due.push(thread.getId());\n',
    to: '        due.push(thread.getId());\n        console.log(thread.getFirstMessageSubject());\n',
  },
  {
    name: 'STA-50 the help@ filter step names a subject the withdrawal email does not carry',
    file: 'scripts/ops/help-inbox-removal-retention.gs',
    from: ' *    "[walletlink] Removal: claim withdrawn on /claim" (in quotes) and the',
    to: ' *    "[walletlink] Withdrawal on /claim" (in quotes) and the',
  },
  {
    name: 'STA-50 the backup constant drifts from the workflow',
    file: 'lib/backup-retention.ts',
    from: 'export const BACKUP_RETENTION_DAYS = 90;',
    to: 'export const BACKUP_RETENTION_DAYS = 30;',
  },
  {
    name: 'STA-50 the backups are kept longer than every text and the script say',
    file: '.github/workflows/db-backup.yml',
    from: '          retention-days: 90',
    to: '          retention-days: 120',
  },
  {
    name: 'STA-50 the runbook drops the manual label step for emailed requests',
    file: 'docs/OPERATIONS.md',
    from: '3. Label each emailed removal request by hand when its removal is done\n   (the reply policy above). No filter can find these, and a request\n   thread without the label is kept.\n',
    to: '',
  },
  {
    name: 'STA-50 the runbook goes back to deleting a request thread at once',
    file: 'docs/OPERATIONS.md',
    from: '**Then label the thread `walletlink-removals`.** After the reply confirming\nexecution, apply the Gmail label `walletlink-removals` to the request\nthread by hand.',
    to: '**Then delete the thread.** After the reply confirming\nexecution, delete the request thread.',
  },
  {
    name: 'STA-50 the reply script tells the requester a different period',
    file: 'docs/OPERATIONS.md',
    from: '> ones you name. We keep this email thread for 90 days after the removal is',
    to: '> ones you name. We keep this email thread for 30 days after the removal is',
  },
  {
    name: 'STA-50 the runbook states a retention the script does not use',
    file: 'docs/OPERATIONS.md',
    from: '**The help@ retention: removal emails are kept 90 days, then deleted**',
    to: '**The help@ retention: removal emails are kept 60 days, then deleted**',
  },
  {
    name: 'STA-50 the changelog states a retention the script does not use',
    file: 'CHANGELOG.md',
    from: '- **Removal emails in help@ are kept 90 days, then deleted** (decided',
    to: '- **Removal emails in help@ are kept 30 days, then deleted** (decided',
  },
  {
    name: 'STA-50 the overview says the deletion goes through Trash',
    file: 'PROJECT_OVERVIEW.md',
    from: 'through `Gmail.Users.Threads.remove`, not\nTrash.',
    to: 'through `GmailApp.moveThreadToTrash`, then\nTrash.',
  },
  // The terms, agreed where money changes hands (STA-47). Each is a way the
  // record the terms page promises could quietly stop being true.
  {
    name: 'terms: checkout opens Stripe without the box ticked',
    file: 'app/api/checkout/route.ts',
    from: '    if (body.acceptTerms !== true) {',
    to: '    if (false) {',
  },
  {
    name: 'terms: checkout takes any truthy value as an agreement',
    file: 'app/api/checkout/route.ts',
    from: '    if (body.acceptTerms !== true) {',
    to: '    if (!body.acceptTerms) {',
  },
  {
    name: 'terms: checkout records an agreement to terms the page no longer shows',
    file: 'app/api/checkout/route.ts',
    from: '    if (body.termsVersion !== TERMS_VERSION) {',
    to: '    if (false) {',
  },
  {
    name: 'terms: the session metadata drops the acceptance',
    file: 'lib/stripe.ts',
    from: '      email: normalizedEmail,\n      ...termsMetadata(terms),\n',
    to: '      email: normalizedEmail,\n',
  },
  {
    name: 'terms: the PaymentIntent mirror drops the acceptance',
    file: 'lib/stripe.ts',
    from: '        email: normalizedEmail,\n        ...termsMetadata(terms),\n',
    to: '        email: normalizedEmail,\n',
  },
  {
    name: 'terms: the checkout.session grant ignores the acceptance',
    file: 'app/api/webhook/route.ts',
    from: "      'checkout.session',\n      termsAcceptanceFrom(session.metadata)\n",
    to: "      'checkout.session',\n      null\n",
  },
  {
    name: 'terms: the payment_intent grant ignores the acceptance',
    file: 'app/api/webhook/route.ts',
    from: "      'payment_intent',\n      termsAcceptanceFrom(paymentIntent.metadata)\n",
    to: "      'payment_intent',\n      null\n",
  },
  {
    name: 'terms: the webhook reads the acceptance and never passes it on',
    file: 'app/api/webhook/route.ts',
    from: '    amountCents,\n    terms\n  );',
    to: '    amountCents,\n    null\n  );',
  },
  {
    name: 'terms: the success page grants first and records no acceptance',
    file: 'app/api/auth/checkout-status/route.ts',
    from: '        termsAcceptanceFrom(session.metadata)\n      );',
    to: '        null\n      );',
  },
  {
    name: 'terms: the fulfilment drops the acceptance before the grant',
    file: 'lib/pack-fulfilment.ts',
    from: '    amountCents || PACKS[pack].priceCents,\n    terms\n  );',
    to: '    amountCents || PACKS[pack].priceCents,\n    null\n  );',
  },
  {
    name: 'terms: a card grant inserts the lot without the acceptance',
    file: 'lib/credits.ts',
    from: '      stripePaymentId,\n      ...termsColumns(terms),\n',
    to: '      stripePaymentId,\n',
  },
  {
    name: 'terms: an onchain grant records no terms version',
    file: 'lib/credits.ts',
    from: '      ...termsColumns(acceptanceByPayment()),\n',
    to: '',
  },
  {
    // Month and day together: either comparison alone refuses a rollover
    // (2026-02-30 parses as 2 March), so dropping one is not a defect.
    name: 'terms: the version check accepts a date that does not exist',
    file: 'lib/terms.ts',
    from: '    d.getUTCMonth() + 1 === Number(m[2]) &&\n    d.getUTCDate() === Number(m[3])',
    to: '    true',
  },
  {
    name: 'terms: the metadata reader returns an unparseable acceptance time',
    file: 'lib/terms.ts',
    from: '  if (Number.isNaN(acceptedAt.getTime())) return null;\n',
    to: '',
  },
  {
    name: 'terms: the printed date is typed instead of derived from the version',
    file: 'lib/terms.ts',
    from: 'export const TERMS_UPDATED = updatedLabel(TERMS_VERSION);',
    to: "export const TERMS_UPDATED = '24 September 2026';",
  },
  {
    name: 'terms: the modal pre-ticks the box',
    file: 'components/UpgradeModal.tsx',
    from: '  const [agreed, setAgreed] = useState(false);',
    to: '  const [agreed, setAgreed] = useState(true);',
  },
  {
    name: 'terms: the modal keeps a tick from the last time it was open',
    file: 'components/UpgradeModal.tsx',
    from: '      setAgreed(false);\n',
    to: '',
  },
  {
    name: 'terms: the modal opens checkout with the box unticked',
    file: 'components/UpgradeModal.tsx',
    from: '    if (!agreed) {',
    to: '    if (false) {',
  },
  {
    name: 'terms: the modal tells the server the buyer agreed whatever they ticked',
    file: 'components/UpgradeModal.tsx',
    from: '          acceptTerms: agreed,',
    to: '          acceptTerms: true,',
  },
  {
    name: 'terms: the x402 challenge body loses the terms',
    file: 'app/api/x402/buy/route.ts',
    from: "        code: 'PAYMENT_REQUIRED',\n        terms: {\n          url: TERMS_URL,\n          version: TERMS_VERSION,\n          note: TERMS_DISCLOSURE,\n        },\n",
    to: "        code: 'PAYMENT_REQUIRED',\n",
  },
  {
    name: 'terms: the x402 challenge loses its terms-of-service Link',
    file: 'app/api/x402/buy/route.ts',
    from: '          Link: `<${TERMS_URL}>; rel="terms-of-service"`,\n',
    to: '',
  },
  {
    name: 'terms: PAYMENT-REQUIRED no longer discloses the terms to an auto-paying client',
    file: 'app/api/x402/buy/route.ts',
    from: ' ${TERMS_DISCLOSURE}`,',
    to: '`,',
  },
  {
    name: 'terms: the onchain buy starts requiring an agreement field and breaks paying agents',
    file: 'app/api/x402/buy/route.ts',
    from: '  const totalCents = PACK.priceCents * quantity;',
    to: "  if ((parsedBody as { acceptTerms?: unknown } | undefined)?.acceptTerms !== true) {\n    return NextResponse.json({ error: 'Agree to the terms.', code: 'TERMS_NOT_ACCEPTED' }, { status: 400 });\n  }\n  const totalCents = PACK.priceCents * quantity;",
  },
  {
    name: 'terms: the agent pack docs show an old terms version',
    file: 'docs-site/agent-pack.mdx',
    from: '      "version": "2026-09-26",',
    to: '      "version": "2026-09-25",',
  },
  {
    name: 'terms: the terms page types its own date again',
    file: 'app/terms/page.tsx',
    from: 'const UPDATED = TERMS_UPDATED;',
    to: "const UPDATED = '26 September 2026';",
  },
  {
    // Re-anchored 2026-10-01: the privacy page's own date moved when STA-56
    // added the crawler tag to what it says is recorded. The defect is the
    // second line, not the date.
    name: 'terms: the privacy page types the terms date outside its own last-updated line',
    file: 'app/privacy/page.tsx',
    from: "const UPDATED = '24 December 2026';\n",
    to: "const UPDATED = '24 December 2026';\nconst TERMS_SHOWN = '2026-09-26';\n",
  },
  {
    name: 'terms: a route keeps its own copy of the terms version',
    file: 'app/api/x402/buy/route.ts',
    from: "import { TERMS_URL, TERMS_VERSION } from '@/lib/terms';",
    to: "import { TERMS_URL } from '@/lib/terms';\nconst TERMS_VERSION = '2026-09-25';",
  },
  // The checkbox agrees to the terms and nothing else; the privacy policy is
  // a notice beside it, and every sign-in form shows one (2026-09-26).
  {
    name: 'terms: the privacy path stops pointing at the privacy page',
    file: 'lib/terms.ts',
    from: "export const PRIVACY_PATH = '/privacy';",
    to: "export const PRIVACY_PATH = '/privacy-policy';",
  },
  {
    name: 'terms: the checkbox label asks for agreement to the privacy policy too',
    file: 'components/UpgradeModal.tsx',
    from: '                      Terms of Service\n                    </a>\n                  </span>\n',
    to: "                      Terms of Service\n                    </a>{' '}\n                    and the <a href={PRIVACY_PATH}>Privacy Policy</a>\n                  </span>\n",
  },
  {
    name: 'terms: the privacy notice is folded inside the checkbox label',
    file: 'components/UpgradeModal.tsx',
    from: '                </label>\n                {/* The privacy policy is a notice, not something anybody\n                    agrees to, so it is a line of its own and not part of the\n                    label: ticking the box agrees to the terms and nothing\n                    else. Indented to the label\'s text, past the box and its\n                    gap. */}\n                <p className="pl-6 text-xs text-muted-foreground">\n                  Our{\' \'}\n                  <a\n                    href={PRIVACY_PATH}\n                    target="_blank"\n                    rel="noopener noreferrer"\n                    className="text-accent-brand underline underline-offset-4"\n                  >\n                    Privacy Policy\n                  </a>{\' \'}\n                  says how we use your data.\n                </p>\n',
    to: '                {/* The privacy policy is a notice, not something anybody\n                    agrees to, so it is a line of its own and not part of the\n                    label: ticking the box agrees to the terms and nothing\n                    else. Indented to the label\'s text, past the box and its\n                    gap. */}\n                <p className="pl-6 text-xs text-muted-foreground">\n                  Our{\' \'}\n                  <a\n                    href={PRIVACY_PATH}\n                    target="_blank"\n                    rel="noopener noreferrer"\n                    className="text-accent-brand underline underline-offset-4"\n                  >\n                    Privacy Policy\n                  </a>{\' \'}\n                  says how we use your data.\n                </p>\n                </label>\n',
  },
  {
    name: 'terms: the checkout privacy notice links to the terms instead',
    file: 'components/UpgradeModal.tsx',
    from: '                    href={PRIVACY_PATH}\n',
    to: '                    href={TERMS_PATH}\n',
  },
  {
    name: 'terms: the checkout drops the privacy notice',
    file: 'components/UpgradeModal.tsx',
    from: '                <p className="pl-6 text-xs text-muted-foreground">\n                  Our{\' \'}\n                  <a\n                    href={PRIVACY_PATH}\n                    target="_blank"\n                    rel="noopener noreferrer"\n                    className="text-accent-brand underline underline-offset-4"\n                  >\n                    Privacy Policy\n                  </a>{\' \'}\n                  says how we use your data.\n                </p>\n',
    to: '',
  },
  {
    name: 'terms: the sign-in notice loses its Terms link',
    file: 'components/SignInNotice.tsx',
    from: '      <a\n        href={TERMS_PATH}\n        target="_blank"\n        rel="noopener noreferrer"\n        className="text-accent-brand underline underline-offset-4"\n      >\n        Terms\n      </a>{\' \'}\n',
    to: "      Terms{' '}\n",
  },
  {
    name: 'terms: the sign-in notice loses its Privacy Policy link',
    file: 'components/SignInNotice.tsx',
    from: '      <a\n        href={PRIVACY_PATH}\n        target="_blank"\n        rel="noopener noreferrer"\n        className="text-accent-brand underline underline-offset-4"\n      >\n        Privacy Policy\n      </a>\n',
    to: '      Privacy Policy\n',
  },
  {
    name: 'terms: the sign-in notice asks for agreement to the privacy policy',
    file: 'components/SignInNotice.tsx',
    from: "      and acknowledge the{' '}\n",
    to: "      and the{' '}\n",
  },
  {
    name: 'terms: the sign-in modal drops the notice',
    file: 'components/AuthModal.tsx',
    from: '              <SignInNotice />\n',
    to: '',
  },
  {
    name: 'terms: the sign-in notice moves to after the link has gone',
    file: 'components/AuthModal.tsx',
    from: '              <SignInNotice />\n            </div>\n          </>\n        ) : (\n          <>\n',
    to: '            </div>\n          </>\n        ) : (\n          <>\n            <SignInNotice />\n',
  },
  {
    name: 'terms: the consent screen signs people in without the notice',
    file: 'app/oauth/authorize/ConsentScreen.tsx',
    from: '            <SignInNotice className="mt-3" />\n',
    to: '',
  },
  {
    name: 'terms: a new sign-in form ships without the notice',
    file: 'components/ClaimFlow.tsx',
    from: '      <AuthModal open={authOpen} onOpenChange={setAuthOpen} next="/claim" />\n',
    to: "      <form\n        onSubmit={(event) => {\n          event.preventDefault();\n          void fetch('/api/auth/send-magic-link', {\n            method: 'POST',\n            body: JSON.stringify({ next: '/claim' }),\n          });\n        }}\n      />\n      <AuthModal open={authOpen} onOpenChange={setAuthOpen} next=\"/claim\" />\n",
  },
  // A sign-in records data (a link, a session, an account), so the docs may
  // say it records no agreement and never that it records nothing.
  {
    name: 'terms: the API docs say signing in records nothing',
    file: 'docs-site/api-reference/introduction.mdx',
    from: 'Signing in to the website records no agreement to the terms. The sign-in form\n',
    to: 'Signing in to the website records nothing. The sign-in form\n',
  },
  {
    name: 'terms: the changelog says signing in records nothing',
    file: 'CHANGELOG.md',
    from: '  records no agreement. The agreement that is recorded is the one you make when\n',
    to: '  records nothing. The agreement that is recorded is the one you make when\n',
  },
  {
    name: 'terms: the overview says the sign-in notice records nothing',
    file: 'PROJECT_OVERVIEW.md',
    from: "OAuth consent screen's own form. The notice records no agreement; acceptance\n",
    to: "OAuth consent screen's own form. It records nothing; acceptance\n",
  },
  {
    name: 'the figures check reads a two-digit unclaimed share as its last digit again',
    file: 'scripts/check-published-figures.ts',
    from: '|\\b([0-9]{1,2}\\.[0-9])% (?:are )?(?:unclaimed',
    to: '|([0-9]\\.[0-9])% (?:are )?(?:unclaimed',
  },
  // --- STA-54: the free tool page is linked, and holder titles carry the search words ---
  {
    name: 'STA-54: the homepage drops its link to the free tool page',
    file: 'app/page.tsx',
    from: '            <p className="text-center text-sm text-muted-foreground">\n              One address rather than a list?{\' \'}\n              <Button asChild variant="link" size="inline">\n                <Link href="/find-twitter-account-from-wallet-address">\n                  Find the X (Twitter) account behind a wallet\n                </Link>\n              </Button>\n              , free and without an account.\n            </p>\n',
    to: '',
  },
  {
    name: 'STA-54: the homepage link to the free tool loses the query words',
    file: 'app/page.tsx',
    from: '                  Find the X (Twitter) account behind a wallet\n',
    to: '                  Try the free lookup\n',
  },
  {
    name: 'STA-54: the footer drops the free tool page',
    file: 'components/ui/site-footer.tsx',
    from: '            <FooterLink href="/find-twitter-account-from-wallet-address">\n              Wallet to X lookup\n            </FooterLink>\n',
    to: '',
  },
  {
    name: 'STA-54: /check drops its link to the free tool page',
    file: 'app/check/page.tsx',
    from: '              <Link href="/find-twitter-account-from-wallet-address">\n                find the X (Twitter) account behind a wallet\n              </Link>',
    to: '              <Link href="/">find the X (Twitter) account behind a wallet</Link>',
  },
  {
    name: 'STA-54: the guide drops its link to the free tool page',
    file: 'content/published/find-twitter-account-from-wallet.md',
    from: ' Or [find the X (Twitter) account behind a wallet](https://walletlink.social/find-twitter-account-from-wallet-address) with the free lookup, which needs no account.',
    to: '',
  },
  {
    name: 'STA-54: llms.txt drops the free tool page from its Product list',
    file: 'app/llms.txt/route.ts',
    from: '- [Find the X (Twitter) account behind a wallet](https://walletlink.social/find-twitter-account-from-wallet-address): free, no account.',
    to: '- Find the X (Twitter) account behind a wallet: free, no account.',
  },
  {
    name: 'STA-54: llms-full.txt drops the free tool page from its preamble',
    file: 'app/llms-full.txt/route.ts',
    from: 'To find the X (Twitter) account behind one wallet, the free lookup is at ${PRODUCTION_URL}/find-twitter-account-from-wallet-address: no account, one address at a time. ',
    to: '',
  },
  {
    name: 'STA-54: the footer drops the /vs comparison hub',
    file: 'components/ui/site-footer.tsx',
    from: '            <FooterLink href="/vs">All comparisons</FooterLink>\n',
    to: '',
  },
  {
    name: 'STA-54: the curated searchable name is ignored and the contract name titles the report',
    file: 'lib/holder-pages.ts',
    from: '    SEARCHABLE_NAMES.get(\n      `${collection.chain}:${collection.address.toLowerCase()}`\n    ) ?? collection.name.trim()',
    to: '    collection.name.trim()',
  },
  {
    name: 'STA-54: the curated name lookup depends on the address case',
    file: 'lib/holder-pages.ts',
    from: '      `${collection.chain}:${collection.address.toLowerCase()}`\n    ) ?? collection.name.trim()',
    to: '      `${collection.chain}:${collection.address}`\n    ) ?? collection.name.trim()',
  },
  {
    name: 'STA-54: a heuristic re-cases contract names outside the curated list',
    file: 'lib/holder-pages.ts',
    from: '    ) ?? collection.name.trim()',
    to: "    ) ?? collection.name.trim().replace(/([a-z])([A-Z])/g, '$1 $2')",
  },
  {
    name: 'STA-54: the holder title drops the chain, so one name on two chains collides',
    file: 'lib/holder-pages.ts',
    from: '  const lead = `${holderDisplayName(collection)} holders on ${chainLabel(collection.chain)}`;',
    to: '  const lead = `${holderDisplayName(collection)} holders`;',
  },
  {
    name: 'STA-54: the holder title drops the search words',
    file: 'lib/holder-pages.ts',
    from: '    [`${lead}: X (Twitter) and Farcaster`, `${lead}: X and Farcaster`].find(',
    to: '    [`${lead}: the reachable people`].find(',
  },
  {
    name: 'STA-54: the holder title ignores its length cap',
    file: 'lib/holder-pages.ts',
    from: '      (title) => title.length <= HOLDER_TITLE_MAX\n    ) ?? lead',
    to: '      () => true\n    ) ?? lead',
  },
  {
    name: 'STA-54: the holder description drops the chain',
    file: 'lib/holder-pages.ts',
    from: '  const chain = chainLabel(collection.chain);\n  const long = (n: string) =>',
    to: "  const chain = 'the chain';\n  const long = (n: string) =>",
  },
  {
    name: 'STA-54: the holder description ignores its length cap',
    file: 'lib/holder-pages.ts',
    from: '    (d) => d.length <= HOLDER_DESCRIPTION_MAX\n  );\n  if (fits) return fits;',
    to: '    () => true\n  );\n  if (fits) return fits;',
  },
  {
    name: 'STA-54: an overlong name is published whole and breaks the description cap',
    file: 'lib/holder-pages.ts',
    from: '  return short(`${cut.trimEnd()}…`);',
    to: '  return short(name);',
  },
  {
    name: 'STA-54: the holder report goes back to the reachable-people title',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '  const title = holderReportTitle(collection);',
    to: '  const title = `${collection.name} holders on ${chainLabel(collection.chain)}: the reachable people`;',
  },
  {
    name: 'STA-54: the holder report description goes back to omitting the chain',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '  const description = holderReportDescription(collection);',
    to: '  const description = `How many ${collection.name} holders resolve to an X or Farcaster account the owner published.`;',
  },
  {
    name: 'STA-54: the holder og card carries its own title',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '    openGraph: {\n      title,\n      description,',
    to: '    openGraph: {\n      title: collection.name,\n      description,',
  },
  {
    name: 'STA-54: the Article headline drifts from the page title',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '    headline: holderReportTitle(collection),',
    to: '    headline: `${collection.name} holders`,',
  },
  {
    name: 'STA-54: the holder h1 shows the contract name, not the searchable one',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '              {name} holders\n            </h1>',
    to: '              {collection.name} holders\n            </h1>',
  },
  {
    name: 'STA-54: the markdown twin keeps a title of its own',
    file: 'app/api/markdown/documents.ts',
    from: '    title,\n    description: holderReportDescription(collection),',
    to: '    title: `${name} holder reachability on ${chain}`,\n    description: holderReportDescription(collection),',
  },
  {
    name: 'STA-54: the holder hub links reports by contract name again',
    file: 'app/holders/page.tsx',
    from: "                    {holderDisplayName(c)}\n                  </Link>{' '}",
    to: "                    {c.name}\n                  </Link>{' '}",
  },
  {
    name: 'STA-54: the markdown holder hub links reports by contract name again',
    file: 'app/api/markdown/documents.ts',
    from: '    return `| [${holderDisplayName(collection)}](${url}) |',
    to: '    return `| [${collection.name}](${url}) |',
  },
  // --- STA-54: one attested share, current figures, and tagged listing links ---
  {
    name: 'STA-54: the FAQ types the attested share by hand again, as 99.9%',
    file: 'lib/faq.ts',
    from: 'Over ${ATTESTED_X_SHARE_PCT}% come from owner-attested routes',
    to: 'Over 99.9% come from owner-attested routes',
  },
  {
    name: 'STA-54: the figures check reads only "over N% of" again, and misses "come from"',
    file: 'scripts/check-published-figures.ts',
    from: '|over ([0-9]{2}\\.[0-9])%\\s+(?:of|comes?|are|were)\\b/i,',
    to: '|over ([0-9]{2}\\.[0-9])%\\s+of/i,',
  },
  {
    name: 'STA-54: the attested constant is read as a rounded figure, which passes at any value',
    file: 'scripts/check-published-figures.ts',
    from: "    kind: 'floor',\n",
    to: '',
  },
  {
    name: 'STA-54: the floor kind is ignored and only the word "over" makes a floor',
    file: 'scripts/check-published-figures.ts',
    from: "const isFloor = claim.kind === 'floor' || /over /i.test(hit[0]);",
    to: 'const isFloor = /over /i.test(hit[0]);',
  },
  {
    name: 'STA-54: the Apify README is dropped from the attested-share claim',
    file: 'scripts/check-published-figures.ts',
    from: "      // and nothing read it.\n      'integrations/apify-actor/README.md',\n",
    to: '      // and nothing read it.\n',
  },
  {
    name: 'STA-54: the Apify README over-claims the attested share again (live 2026-09-17 to 2026-09-29)',
    file: 'integrations/apify-actor/README.md',
    from: 'Over 99.6% of the wallets in the index with a linked X handle got that link by one of these four routes.',
    to: 'Over 99.9% of the wallets in the index with a linked X handle got that link by one of the first two routes.',
  },
  {
    name: 'STA-54: the Apify README keeps the old index size after a refresh',
    file: 'integrations/apify-actor/README.md',
    from: 'index of over 4.8 million wallet identities',
    to: 'index of over 4.7 million wallet identities',
  },
  {
    name: 'STA-54: the Apify README quotes a price no pack has',
    file: 'integrations/apify-actor/README.md',
    from: 'Credit packs start at $29 for 250 matches',
    to: 'Credit packs start at $19 for 250 matches',
  },
  {
    name: 'STA-54: the Apify README leaves the figures sweep',
    file: 'scripts/check-published-figures.ts',
    from: "  'integrations/apify-actor/README.md',\n  'docs/AI-SEARCH.md',",
    to: "  'docs/AI-SEARCH.md',",
  },
  {
    name: 'STA-54: the figures check stops reading the Apify README’s Ethereum rate',
    file: 'scripts/check-published-figures.ts',
    from: "      {\n        file: 'integrations/apify-actor/README.md',\n        pattern: /of holders linked, Ethereum ([0-9]+\\.[0-9])%/,\n        rate: 'ethereumEither',\n      },\n",
    to: '',
  },
  {
    name: 'STA-54: the agent-flag figure is checked against the agent catalog instead of the flag',
    file: 'scripts/check-published-figures.ts',
    from: 'one(sql`SELECT count(*)::int FROM social_graph WHERE is_agent IS TRUE`)',
    to: 'one(sql`SELECT count(*)::int FROM known_agents`)',
  },
  {
    name: 'STA-54: a link in the Apify README loses its dir-apify tag',
    file: 'integrations/apify-actor/README.md',
    from: '[walletlink.social](https://walletlink.social/?ref=dir-apify)',
    to: '[walletlink.social](https://walletlink.social)',
  },
  {
    name: 'STA-54: the Actor’s run messages link to the site untagged',
    file: 'integrations/apify-actor/src/main.js',
    from: "const SIGNUP = tagged('/');",
    to: 'const SIGNUP = SITE;',
  },
  {
    name: 'STA-54: the GitHub README’s App link loses its dir-github tag',
    file: 'README.md',
    from: '<a href="https://walletlink.social/?ref=dir-github">App</a>',
    to: '<a href="https://walletlink.social">App</a>',
  },
  {
    name: 'STA-54: the registry’s website link goes back to the docs host',
    file: 'server.json',
    from: '"websiteUrl": "https://walletlink.social/mcp?ref=dir-registry",',
    to: '"websiteUrl": "https://docs.walletlink.social/mcp-server",',
  },
  {
    name: 'STA-54: the README’s Connect block quotes a URL the server does not answer on',
    file: 'README.md',
    from: '```\nhttps://walletlink.social/api/mcp\n```\n\n- **Claude, or any client',
    to: '```\nhttps://walletlink.social/mcp\n```\n\n- **Claude, or any client',
  },
  {
    name: 'STA-54: a directory tag is promoted to a referral channel of its own',
    file: 'lib/first-touch.ts',
    from: "  const tag = partsOfKind(acquisition, 'ref')[0];\n  if (tag) return { channel: 'campaign', name: tag };",
    to: "  const tag = partsOfKind(acquisition, 'ref')[0];\n  if (tag?.startsWith('dir-')) return { channel: 'referral', name: tag };\n  if (tag) return { channel: 'campaign', name: tag };",
  },
  {
    name: 'STA-54: a campaign tag is read as evidence of where the browser came from',
    file: 'lib/first-touch.ts',
    from: "    if (part.slice(0, colon) === 'ref') continue;\n",
    to: '',
  },
  // --- STA-54 review: the attested share's routes and unit ---
  {
    name: 'STA-54: the welcome email credits the attested share to Farcaster and ENS alone again',
    file: 'lib/welcome-sequence.ts',
    from: 'links the owner supplied, such as a Farcaster verification or an ENS record',
    to: 'links the owner supplied through a Farcaster verification or an ENS record',
  },
  {
    name: 'STA-54: the welcome email counts the attested share per handle again',
    file: 'lib/welcome-sequence.ts',
    from: 'Over ${ATTESTED_X_SHARE_PCT}% of our X matches',
    to: 'Over ${ATTESTED_X_SHARE_PCT}% of our X handles',
  },
  {
    name: 'STA-54: /vs/airstack says the rest of the attested share is onchain ENS records again',
    file: 'app/vs/airstack/page.tsx',
    from: '              the rest through an onchain record such as ENS, an attested social\n              sign-in or a manually verified record.\n',
    to: '              the rest through onchain ENS records.\n',
  },
  {
    // "such as" after the routes does not make them examples: the rest is
    // still claimed for onchain records.
    name: 'STA-54: /vs/airstack credits the rest to onchain records, with ENS as the example',
    file: 'app/vs/airstack/page.tsx',
    from: '              the rest through an onchain record such as ENS, an attested social\n              sign-in or a manually verified record.\n',
    to: '              the rest through onchain records such as ENS.\n',
  },
  {
    name: 'STA-54: the Blaze post credits the attested share to Farcaster and ENS alone again',
    file: 'content/published/walletlink-vs-blaze.md',
    from: 'Farcaster verified addresses, onchain records such as ENS, attested social sign-ins and manually verified records, held in a persistent social graph.',
    to: 'Farcaster verified addresses and onchain ENS records, held in a persistent social graph.',
  },
  {
    name: 'STA-54: the Addressable post credits the attested share to Farcaster and ENS alone again',
    file: 'content/published/walletlink-vs-addressable.md',
    from: 'cryptographic proofs (Farcaster verified addresses), explicit user-set onchain records (such as ENS text records), attested social sign-ins and manually verified records.',
    to: 'cryptographic proofs (Farcaster verified addresses) and explicit user-set records (ENS text records).',
  },
  {
    name: 'STA-54: the marketing context credits the attested share to Farcaster and ENS alone again',
    file: '.agents/product-marketing.md',
    from: '(a Farcaster verification, an onchain record such as ENS, an attested social sign-in, or a manually verified record)',
    to: '(Farcaster verification or onchain ENS record)',
  },
  {
    name: 'STA-54: the Addressable comparison table calls matches attested through Farcaster and ENS alone again',
    file: 'app/vs/addressable/page.tsx',
    from: '                      Deterministic, user-attested (such as Farcaster\n                      verifications and onchain ENS records)\n',
    to: '                      Deterministic, user-attested (Farcaster verifications,\n                      onchain ENS records)\n',
  },
  {
    name: 'STA-54: the Addressable page calls matches attested through Farcaster and ENS alone again',
    file: 'app/vs/addressable/page.tsx',
    from: 'Matches are deterministic and user-attested (such as Farcaster\n              verified accounts and onchain ENS records)',
    to: 'Matches are deterministic and user-attested (Farcaster verified\n              accounts and onchain ENS records)',
  },
  {
    name: 'STA-54: the README counts the attested share per handle again',
    file: 'README.md',
    from: 'Over 99.6% of X matches are links the wallet owner published themselves:',
    to: 'Over 99.6% of handles were published by the wallet owner themselves:',
  },
  {
    name: 'STA-54: the Apify README counts the attested share per handle again',
    file: 'integrations/apify-actor/README.md',
    from: 'Over 99.6% of the wallets in the index with a linked X handle got that link by one of these four routes.',
    to: 'Over 99.6% of the X handles in the index arrive by one of these four routes.',
  },
  {
    name: 'STA-54: /vs/absolute-labs counts the attested share per handle again',
    file: 'app/vs/absolute-labs/page.tsx',
    from: '              {ATTESTED_X_SHARE_PCT}% of X matches are links the wallet owner\n',
    to: '              {ATTESTED_X_SHARE_PCT}% of the X handles were published by the wallet owner\n',
  },
  {
    name: 'STA-54: /vs/nansen counts the attested share per handle again',
    file: 'app/vs/nansen/page.tsx',
    from: '{ATTESTED_X_SHARE_PCT}% of the X matches we return are links the',
    to: '{ATTESTED_X_SHARE_PCT}% of the X handles we return are links the',
  },
  // --- STA-54 review: the index, catalog, names -----------------------------
  {
    name: 'STA-54: an OpenAPI operation at / resolves to a redirecting trailing-slash URL',
    file: 'docs-site/openapi.yaml',
    from: '  /wallet/{address}:\n',
    to: '  /:\n    get:\n      operationId: getApiIndex\n  /wallet/{address}:\n',
  },
  {
    name: 'STA-54: docs.json stops naming the OpenAPI spec',
    file: 'docs-site/docs.json',
    from: '  "api": {\n    "openapi": "openapi.yaml"\n  },\n',
    to: '',
  },
  {
    name: 'STA-54: the holder description cut splits an emoji again',
    file: 'lib/holder-pages.ts',
    from: "  let cut = '';\n  for (const ch of name) {\n    if (cut.length + ch.length > budget) break;\n    cut += ch;\n  }\n",
    to: '  let cut = name.slice(0, budget);\n',
  },
  {
    name: 'STA-54: the linked collection keeps its contract-style name in the run flow',
    file: 'lib/starter-collections.ts',
    from: '    name: holderDisplayName(c),\n',
    to: '    name: c.name,\n',
  },
  // --- STA-53: the guard runs in shards --------------------------------------
  {
    name: 'STA-53: the workflow drops a shard, so a slice of the mutations never runs',
    file: '.github/workflows/invariants.yml',
    from: '        shard: [0, 1, 2, 3, 4, 5, 6, 7]\n',
    to: '        shard: [0, 1, 2, 3, 4, 5, 6]\n',
  },
  {
    name: 'STA-53: the required guard check is skipped, which counts as passing, when a shard fails',
    file: '.github/workflows/invariants.yml',
    from: '    if: ${{ always() }}\n',
    to: '',
  },
  {
    name: 'STA-53: the required guard check passes when a shard was cancelled',
    file: '.github/workflows/invariants.yml',
    from: 'test "${{ needs.guard-shard.result }}" = "success"',
    to: 'test "${{ needs.guard-shard.result }}" != "failure"',
  },
  {
    name: 'STA-53: one failing shard cancels the others and hides what they would have found',
    file: '.github/workflows/invariants.yml',
    from: '      fail-fast: false\n',
    to: '      fail-fast: true\n',
  },
  {
    name: 'STA-53: a hung guard shard runs for six hours',
    file: '.github/workflows/invariants.yml',
    from: '    timeout-minutes: 40\n',
    to: '',
  },
  {
    name: 'STA-53: a shard index equal to the shard count is accepted and runs nothing',
    file: 'scripts/guard-shard.ts',
    from: '  if (total < 1 || index >= total) {',
    to: '  if (total < 1 || index > total) {',
  },
  {
    name: 'STA-53: shards overlap, so some mutations run twice and the split is wrong',
    file: 'scripts/guard-shard.ts',
    from: '  return position % shard.total === shard.index;',
    to: '  return position % shard.total <= shard.index;',
  },
  {
    name: 'STA-53: a malformed --shard is guessed as the whole list instead of refused',
    file: 'scripts/guard-shard.ts',
    from: '  if (!m) {\n',
    to: '  if (!m) {\n    return WHOLE;\n',
  },
  {
    name: 'STA-53: a repeated --shard is accepted and the first one silently wins',
    file: 'scripts/guard-shard.ts',
    from: "  if (flags.length > 1) throw new Error('--shard was given more than once');\n",
    to: '',
  },
  {
    name: 'STA-53: each shard checks only its own anchors, so a drifted anchor can pass in CI',
    file: 'scripts/check-invariants-guard.ts',
    from: '  for (const m of MUTATIONS) {\n    const occurrences =',
    to: '  for (const m of MUTATIONS.filter((_, position) => inShard(position, shard))) {\n    const occurrences =',
  },
  {
    name: 'STA-54: the OpenAPI description stops saying the base URL returns an index',
    file: 'docs-site/openapi.yaml',
    from: '    A `GET` on the base URL itself, `https://walletlink.social/api/v1` with no\n',
    to: '    The base URL, `https://walletlink.social/api/v1` with no\n',
  },
  {
    name: 'STA-56: the crawler test falls back to a bare /bot/, which refuses Cubot phones',
    file: 'lib/bots.ts',
    from: '  if (!userAgent) return null;\n  for (const { name, pattern } of SIGNATURE_PATTERNS) {',
    to: "  if (!userAgent) return null;\n  if (/bot/i.test(userAgent)) return 'Googlebot';\n  for (const { name, pattern } of SIGNATURE_PATTERNS) {",
  },
  {
    name: 'STA-56: a crawler token matches inside a longer word',
    file: 'lib/bots.ts',
    from: "  pattern: new RegExp(`(?:^|[^a-z0-9])${literal(name)}(?![a-z0-9])`, 'i'),",
    to: "  pattern: new RegExp(literal(name), 'i'),",
  },
  {
    name: 'STA-56: the crawler match becomes case-sensitive',
    file: 'lib/bots.ts',
    from: "  pattern: new RegExp(`(?:^|[^a-z0-9])${literal(name)}(?![a-z0-9])`, 'i'),",
    to: '  pattern: new RegExp(`(?:^|[^a-z0-9])${literal(name)}(?![a-z0-9])`),',
  },
  {
    name: 'STA-56: the crawler list gains a generic word',
    file: 'lib/bots.ts',
    from: "  // Search engines, and the renderers they fetch pages with.\n  'Googlebot',\n",
    to: "  // Search engines, and the renderers they fetch pages with.\n  'bot',\n  'Googlebot',\n",
  },
  {
    name: 'STA-56: Chrome-Lighthouse sorts below Lighthouse and can never be named',
    file: 'lib/bots.ts',
    from: "  'Chrome-Lighthouse',\n  'Lighthouse',\n",
    to: "  'Lighthouse',\n  'Chrome-Lighthouse',\n",
  },
  {
    name: 'STA-56: a client clears the crawler tag its User-Agent earned',
    file: 'lib/bots.ts',
    from: '  return crawler ? { ...rest, bot: true, crawler } : { ...rest, bot: false };',
    to: '  return crawler\n    ? { bot: true, crawler, ...(metadata as object) }\n    : { ...rest, bot: false };',
  },
  {
    name: 'STA-56: the ingest keeps the User-Agent on the event',
    file: 'lib/bots.ts',
    from: '  return crawler ? { ...rest, bot: true, crawler } : { ...rest, bot: false };',
    to: '  return crawler\n    ? { ...rest, bot: true, crawler, userAgent }\n    : { ...rest, bot: false, userAgent };',
  },
  {
    name: 'STA-56: a client names its own crawler and keeps it',
    file: 'lib/bots.ts',
    from: '  delete rest.bot;\n  delete rest.crawler;\n',
    to: '',
  },
  {
    name: 'STA-56: the webdriver hint is read and ignored',
    file: 'lib/bots.ts',
    from: '  const crawler = crawlerFrom(userAgent) ?? (automated ? WEBDRIVER : null);',
    to: '  const crawler = crawlerFrom(userAgent);',
  },
  {
    name: 'STA-56: the job route stops refusing crawlers',
    file: 'app/api/jobs/route.ts',
    from: "  const crawler = crawlerFrom(request.headers.get('user-agent'));\n  if (crawler) {",
    to: "  const crawler = crawlerFrom(request.headers.get('user-agent'));\n  if (crawler && process.env.REFUSE_CRAWLERS) {",
  },
  {
    name: 'STA-56: the job route reads the crawler from the wrong header',
    file: 'app/api/jobs/route.ts',
    from: "  const crawler = crawlerFrom(request.headers.get('user-agent'));\n",
    to: "  const crawler = crawlerFrom(request.headers.get('referer'));\n",
  },
  {
    name: 'STA-56: the job route refuses a crawler with an error status',
    file: 'app/api/jobs/route.ts',
    from: '    return NextResponse.json(CRAWLER_SKIP);\n',
    to: '    return NextResponse.json(CRAWLER_SKIP, { status: 403 });\n',
  },
  {
    name: 'STA-56: the crawler gate runs after the session read',
    file: 'app/api/jobs/route.ts',
    from: 'export async function POST(request: NextRequest) {\n',
    to: 'export async function POST(request: NextRequest) {\n  const earlyCookies = await cookies();\n  void earlyCookies;\n',
  },
  {
    name: 'STA-56: the refusal is not recorded, so the report cannot see the rule fire',
    file: 'app/api/jobs/route.ts',
    from: '    await trackEvent(CRAWLER_REFUSAL_EVENT, {\n      metadata: { bot: true, crawler },\n    });\n',
    to: '',
  },
  {
    name: 'STA-56: the public API applies the crawler rule to programs',
    file: 'app/api/v1/jobs/route.ts',
    from: "import { createJob, processJobChunk } from '@/lib/job-processor';\n",
    to: "import { createJob, processJobChunk } from '@/lib/job-processor';\nimport { crawlerFrom } from '@/lib/bots';\nvoid crawlerFrom;\n",
  },
  {
    name: 'STA-56: the homepage polls a job the server never started',
    file: 'app/page.tsx',
    from: "      if (typeof data.jobId !== 'string') return { ok: false };\n",
    to: '',
  },
  {
    name: 'STA-56: adding addresses polls a job the server never started',
    file: 'app/page.tsx',
    from: "        if (typeof newJobId !== 'string') {\n          setState('ready');\n          return;\n        }\n",
    to: '',
  },
  {
    name: 'STA-56: a collection arrival keeps its parameter, so a refresh replays the run',
    file: 'app/page.tsx',
    from: "    window.history.replaceState({}, '', window.location.pathname);\n\n    const link = parseStarterParam(",
    to: '    const link = parseStarterParam(',
  },
  {
    name: 'STA-56: the holder report run link loses nofollow',
    file: 'app/holders/[chain]/[address]/page.tsx',
    from: '                href={buildStarterHref(collection.chain, collection.address)}\n                rel="nofollow"\n',
    to: '                href={buildStarterHref(collection.chain, collection.address)}\n',
  },
  {
    name: 'STA-56: robots.txt stops disallowing the run links',
    file: 'app/robots.txt/route.ts',
    from: "const DISALLOW = ['/api/', '/_next/', ...RUN_LINK_PATTERNS];",
    to: "const DISALLOW = ['/api/', '/_next/'];",
  },
  {
    name: 'STA-56: robots.txt disallows the run parameter only in first position',
    file: 'app/robots.txt/route.ts',
    from: "const RUN_LINK_PATTERNS = ['?collection=', '&collection='].map(",
    to: "const RUN_LINK_PATTERNS = ['?collection='].map(",
  },
  {
    name: 'STA-56: robots.txt blocks every query string to catch the run links',
    file: 'app/robots.txt/route.ts',
    from: "const RUN_LINK_PATTERNS = ['?collection=', '&collection='].map(",
    to: "const RUN_LINK_PATTERNS = ['?'].map(",
  },
  {
    name: 'STA-56: the ingest stores events without the crawler tag',
    file: 'app/api/analytics/track/route.ts',
    from: "      metadata: withCrawlerTag(metadata, request.headers.get('user-agent')),\n",
    to: '      metadata,\n',
  },
  {
    name: 'STA-56: the browser never says it is automated',
    file: 'lib/client-analytics.ts',
    from: '      metadata: automated ? { ...metadata, webdriver: true } : metadata,\n',
    to: '      metadata,\n',
  },
  {
    name: 'STA-56: a crawler session is any classified session, not a tagged one',
    file: 'lib/growth.ts',
    from: '    WHERE crawled.session_id = e.session_id\n      AND crawled.bot\n',
    to: '    WHERE crawled.session_id = e.session_id\n      AND crawled.bot IS NOT NULL\n',
  },
  {
    name: 'STA-56: the weekly channel table counts crawler sessions as people',
    file: 'lib/growth.ts',
    from: "'YYYY-MM-DD') AS week,\n          coalesce(e.origin, '') AS origin\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n          AND ${humanSession(start)}\n",
    to: "'YYYY-MM-DD') AS week,\n          coalesce(e.origin, '') AS origin\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n",
  },
  {
    name: 'STA-56: the named-source table reads the crawler sessions instead of the people',
    file: 'lib/growth.ts',
    from: "        SELECT DISTINCT ON (e.session_id)\n          e.session_id,\n          coalesce(e.origin, '') AS origin\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n          AND ${humanSession(start)}\n",
    to: "        SELECT DISTINCT ON (e.session_id)\n          e.session_id,\n          coalesce(e.origin, '') AS origin\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n          AND ${crawlerSession(start)}\n",
  },
  {
    name: 'STA-56: content entries count crawler sessions as people',
    file: 'lib/growth.ts',
    from: "          coalesce(e.path, '(none)') AS path\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n          AND ${humanSession(start)}\n",
    to: "          coalesce(e.path, '(none)') AS path\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n",
  },
  {
    name: 'STA-56: content views count crawler page views',
    file: 'lib/growth.ts',
    from: "          count(*)::int AS views\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n          AND ${humanSession(start)}\n",
    to: "          count(*)::int AS views\n        FROM growth_page_events e\n        WHERE e.event_type = 'page_view'\n",
  },
  {
    name: 'STA-56: the headline sessions count crawlers as people',
    file: 'lib/growth.ts',
    from: "      WHERE e.event_type = 'page_view'\n        AND ${humanSession(a, b)}\n",
    to: "      WHERE e.event_type = 'page_view'\n",
  },
  {
    name: 'STA-56: crawler runs count every lookup, not those inside crawler sessions',
    file: 'lib/growth.ts',
    from: "        WHERE event_type = 'lookup_started'\n          AND session_id IN (SELECT session_id FROM crawler_seen)\n",
    to: "        WHERE event_type = 'lookup_started'\n",
  },
  {
    name: 'STA-56: crawler refusals are counted from an event nothing writes',
    file: 'lib/growth.ts',
    from: '        WHERE event_type = ${CRAWLER_REFUSAL_EVENT}\n',
    to: "        WHERE event_type = 'lookup_refused'\n",
  },
  {
    name: 'STA-56: the report stops printing crawler refusals',
    file: 'scripts/growth-report.ts',
    from: '        `${c.crawlerRuns} lookups started and ${c.crawlerRefused} refused; ` +\n',
    to: '        `${c.crawlerRuns} lookups started; ` +\n',
  },
  {
    name: 'STA-56: the report stops saying when crawler tagging began',
    file: 'scripts/growth-report.ts',
    from: '      `**Crawlers are counted apart only from ${sinceDay}.** Rows recorded ` +\n',
    to: '      `Rows recorded ` +\n',
  },
  {
    name: 'STA-56: the report reads figures without checking for the crawler column',
    file: 'scripts/growth-report.ts',
    from: '  const tagging = await crawlerTagging();\n',
    to: "  const tagging = { state: 'ok', since: null } as const;\n",
  },
  {
    name: 'STA-56: the view casts the crawler tag, so one stray value fails every read',
    file: 'scripts/migrate-growth-views.ts',
    from: "      CASE jsonb_typeof(metadata->'bot')\n        WHEN 'boolean' THEN (metadata->>'bot')::boolean\n      END AS bot\n",
    to: "      (metadata->>'bot')::boolean AS bot\n",
  },
  {
    name: 'STA-56: the growth view exposes the whole metadata',
    file: 'scripts/migrate-growth-views.ts',
    from: "      metadata->>'path' AS path,\n",
    to: "      metadata->>'path' AS path,\n      metadata,\n",
  },
  {
    name: 'STA-56: the growth view exposes the user id',
    file: 'scripts/migrate-growth-views.ts',
    from: '    SELECT\n      event_type,\n      session_id,\n',
    to: '    SELECT\n      event_type,\n      user_id,\n      session_id,\n',
  },
  // Review of STA-56 (2026-10-01). The burst came from Meta's network, and
  // two of the five crawlers Meta documents were missing from the list.
  {
    name: 'STA-56 review: Meta-WebIndexer, which crawls for Meta AI search, leaves the crawler list',
    file: 'lib/bots.ts',
    from: "  'meta-externalads',\n  'meta-webindexer',\n",
    to: "  'meta-externalads',\n",
  },
  {
    name: 'STA-56 review: Meta-ExternalAds leaves the crawler list',
    file: 'lib/bots.ts',
    from: "  'meta-externalfetcher',\n  'meta-externalads',\n",
    to: "  'meta-externalfetcher',\n",
  },
  {
    name: "STA-56 review: Meta's catalog fetcher leaves the crawler list",
    file: 'lib/bots.ts',
    from: "  'facebookexternalhit',\n  'facebookcatalog',\n",
    to: "  'facebookexternalhit',\n",
  },
  // The privacy page described the tag as coming from the browser string
  // alone, while the browser's automation flag also sets it and a yes stores
  // the crawler's name.
  {
    name: 'STA-56 review: the privacy page drops the automation flag as a source of the crawler tag',
    file: 'app/privacy/page.tsx',
    from: '            from the browser string, which is not kept, and from whether your\n            browser reports that software is controlling it. When the answer is\n',
    to: '            from the browser string, which is not kept. When the answer is\n',
  },
  {
    name: "STA-56 review: the privacy page stops saying a yes records the crawler's name",
    file: 'app/privacy/page.tsx',
    from: '            yes, the event also records which crawler it was, or that the\n            browser was automated. Also a record',
    to: '            yes, nothing else is recorded. Also a record',
  },
  // A window opens at the time of day the report runs, so whether it holds
  // untagged rows has to be decided from instants, not days.
  {
    name: 'STA-56 review: untagged history is decided by comparing days',
    file: 'lib/growth.ts',
    from: '  return Date.parse(taggedSince) > Date.parse(window.startsAt);\n',
    to: '  return taggedSince.slice(0, 10) > window.start;\n',
  },
  {
    name: 'STA-56 review: a growth window keeps only the day it opens',
    file: 'lib/growth.ts',
    from: '  startsAt: start.toISOString(),\n',
    to: '  startsAt: start.toISOString().slice(0, 10),\n',
  },
  {
    name: 'STA-56 review: the report reads only the day tagging began',
    file: 'scripts/growth-report.ts',
    from: 'SELECT to_char(min(created_at), \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS "at"',
    to: 'SELECT to_char(min(created_at), \'YYYY-MM-DD\') AS "at"',
  },
  {
    name: 'STA-56 review: the untagged-history caveat compares day strings again',
    file: 'scripts/growth-report.ts',
    from: '  } else if (holdsUntaggedRows(since, p)) {\n',
    to: '  } else if (since.slice(0, 10) > p.start) {\n',
  },
  // The crawler leaving the count lowers Sessions, so a fall against an
  // untagged previous window must not read as lost traffic.
  {
    name: 'STA-56 review: a fall in sessions against an untagged window prints unqualified',
    file: 'scripts/growth-report.ts',
    from: '    const unlike = since !== null && holdsUntaggedRows(since, p);\n',
    to: '    const unlike = false;\n',
  },
  {
    name: 'STA-56 review: the crawler line implies every crawler is taken out',
    file: 'scripts/growth-report.ts',
    from: '        `${p.crawlerRefused} refused in the previous one. A crawler that ` +\n        `sends an ordinary browser string and does not say it is automated ` +\n        `is not known, and counts as a person.`\n',
    to: '        `${p.crawlerRefused} refused in the previous one.`\n',
  },
  {
    name: 'STA-56 review: GROWTH.md stops expecting Sessions, Direct and holder entries to fall',
    file: 'docs/GROWTH.md',
    from: '- **Sessions, the Direct channel, and the holder reports’ entries and views\n  fall**',
    to: '- **Nothing else moves**',
  },
  {
    name: 'STA-56 review: GROWTH.md reads no crawler sessions as proof of people',
    file: 'docs/GROWTH.md',
    from: '  shows no crawler sessions and no refusals, that does not make them people:\n',
    to: '  shows no crawler sessions and no refusals, they were people:\n',
  },
  {
    name: 'STA-56 review: the incident record says all 28 run sessions recorded a page view',
    file: 'lib/bots.ts',
    from: ' * On 2026-09-30, between 17:27 and 17:40 UTC, 28 sessions with no referrer\n',
    to: ' * On 2026-09-30, between 17:27 and 17:40 UTC, 28 sessions each recorded a page view\n',
  },
];

function invariantsPass(): boolean {
  try {
    execFileSync('npx', ['tsx', 'scripts/check-invariants.ts'], {
      stdio: 'pipe',
    });
    return true;
  } catch {
    return false;
  }
}

function main() {
  let shard: Shard;
  try {
    shard = parseShard(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const part =
    shard.total === 1 ? '' : ` in shard ${shard.index}/${shard.total}`;

  if (!invariantsPass()) {
    console.error(
      'check-invariants.ts fails on an unmodified tree. Fix that first; this script can say nothing until it passes.'
    );
    process.exit(1);
  }

  const missed: string[] = [];

  /**
   * Every anchor, in every shard. Reading the files costs nothing, and a
   * drifted anchor has to fail the run whichever shard would have applied it,
   * not only the one that happens to hold it.
   */
  const anchored = new Set<Mutation>();
  for (const m of MUTATIONS) {
    const occurrences = readFileSync(m.file, 'utf8').split(m.from).length - 1;
    if (occurrences !== 1) {
      console.error(
        `  SETUP  ${m.name}\n         its anchor appears ${occurrences} times in ${m.file}; the mutation could not be applied.`
      );
      missed.push(`${m.name} (anchor drifted)`);
      continue;
    }
    anchored.add(m);
  }

  const mine = MUTATIONS.filter((_, position) => inShard(position, shard));
  for (const m of mine) {
    if (!anchored.has(m)) continue;
    const original = readFileSync(m.file, 'utf8');
    try {
      writeFileSync(m.file, original.replace(m.from, m.to));
      const stillPasses = invariantsPass();
      if (stillPasses) missed.push(m.name);
      console.log(`  ${stillPasses ? 'MISSED ' : 'caught '} ${m.name}`);
    } finally {
      // Always, including on a thrown error or a killed run. A mutation left
      // behind is a defect introduced by the thing checking for defects.
      writeFileSync(m.file, original);
    }
  }

  if (!missed.length) {
    console.log(
      `\ninvariants guard ok — all ${mine.length} reintroduced defects${part} were caught (${MUTATIONS.length} in all)`
    );
    process.exit(0);
  }
  console.error(
    `\n${missed.length} of ${mine.length} defects${part} went undetected by check-invariants.ts:`
  );
  for (const m of missed) console.error(`  ${m}`);
  console.error(
    '\nAn assertion that passes while the code it protects is deleted is not an assertion.'
  );
  process.exit(1);
}

main();
