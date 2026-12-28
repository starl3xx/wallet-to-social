import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, validateSession } from '@/lib/auth';
import { isAccountFrozen } from '@/lib/account-freeze';
import { getBalance, legacyTierIsUnmetered } from '@/lib/credits';
import { effectiveTierForUserId } from '@/lib/access';
import { readBodyCapped } from '@/lib/api-auth';
import { ESTIMATE_MIN_WALLETS } from '@/lib/api-plans';
import { DEFAULT_PLAN, prepareBatch } from '@/lib/batch-example';
import { countIndexedMatches } from '@/lib/estimate';
import { checkIpRateLimit } from '@/lib/ip-rate-limiter';

function reply(
  status: number,
  body: Record<string, number | null> = {},
  retryAfter?: number
) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
  });
}

/** An intentional same-origin click in a signed-in browser. Never creates an API key,
 * starts a lookup, fills misses from live sources or bills a match. */
export async function POST(request: NextRequest) {
  if (
    request.headers.get('origin') !== request.nextUrl.origin ||
    !request.headers
      .get('content-type')
      ?.toLowerCase()
      .startsWith('application/json')
  )
    return reply(403);
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return reply(401);
  try {
    const raw = await readBodyCapped(request, 8192);
    if (raw === null) return reply(413);
    let wallets: unknown;
    try {
      wallets = JSON.parse(raw)?.wallets;
    } catch {
      return reply(400);
    }
    if (!Array.isArray(wallets) || wallets.length > DEFAULT_PLAN.maxBatchSize)
      return reply(400);
    const batch = prepareBatch(wallets);
    if (!batch || batch.count < ESTIMATE_MIN_WALLETS) return reply(400);
    const { user } = await validateSession(token);
    if (!user) return reply(401);
    if (await isAccountFrozen(user.id)) return reply(403);
    const limit = await checkIpRateLimit(
      user.id,
      '/api/estimate',
      wallets.length
    );
    if (!limit.allowed) return reply(429, {}, limit.retryAfter);
    const uniqueWallets = batch.selected;
    const { billableNow, neverChecked } =
      await countIndexedMatches(uniqueWallets);
    // Same entitlement calculation as the balance shown in the account menu.
    const tier = await effectiveTierForUserId(user.id);
    const available = legacyTierIsUnmetered(tier)
      ? null
      : (await getBalance(user.id)).available;
    return reply(200, {
      available,
      remaining: limit.remaining,
      measuredAt: Date.now(),
      requested: uniqueWallets.length,
      matches: billableNow,
      unknown: neverChecked,
    });
  } catch {
    // A query error may include the input. Keep the body out of logs.
    return reply(503);
  }
}
