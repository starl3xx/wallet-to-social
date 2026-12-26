import { NextRequest, NextResponse } from 'next/server';
import { sweepEthos } from '@/lib/ethos';
import { trackEvent } from '@/lib/analytics';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * The identity-platform sweep, onchain since 2026-09-20.
 *
 * Daily runs are incremental: attestation events since the checkpoint, with
 * the frontier held for anything unresolved. `?full=1` (the weekly cron
 * entry) extends the event index and re-reads every active
 * profile's addresses, because connecting a wallet to an existing profile
 * emits no attestation event, so only a full pass sees it: the onchain
 * equivalent of the REST era's daily re-enumeration.
 *
 * It fills X handles where we hold none, attaches the numeric X account id
 * wherever the handle it belongs to is the one we already store, and records
 * disagreements without settling them.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { error: 'Database not configured' },
      { status: 500 }
    );
  }

  const full = request.nextUrl.searchParams.get('full') === '1';
  try {
    const stats = await sweepEthos(full);
    const partial =
      stats.continuationFailed ||
      (stats.history !== undefined && stats.history.status !== 'complete');
    const message = partial ? 'partial' : 'ok';
    console.log('Attestation sweep finished', { full, message, ...stats });
    await trackEvent('lookup_completed', {
      // Health tracks the scheduled pass. A weekday continuation can be
      // unfinished even when the incremental sweep succeeded.
      metadata: {
        eventSubtype: 'ethos_sweep',
        ok: !full || !partial,
        full,
        ...stats,
      },
    });
    return NextResponse.json(
      { message, ...stats },
      { status: partial ? 202 : 200 }
    );
  } catch {
    console.error('Attestation sweep failed', { full });
    await trackEvent('lookup_completed', {
      metadata: { eventSubtype: 'ethos_sweep', ok: false, full },
    });
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 });
  }
}
