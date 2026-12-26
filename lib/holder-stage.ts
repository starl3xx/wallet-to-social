import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import type {
  HolderOverlap,
  HolderReport,
  ListedHolderCollection,
} from './holder-pages';

// One atomic, short-lived handoff. Only aggregate data, no holder addresses.
// Bump with any change in the aggregate rules or representation.
const KEY = 'holder_refresh_v1';
type Stage = {
  reports: Record<string, HolderReport>;
  overlaps: Record<string, HolderOverlap[]>;
  listing: ListedHolderCollection[];
};

export async function publishHolderStage(stage: Stage) {
  const db = getDb();
  if (process.env.VERCEL_ENV !== 'production' || !db)
    throw new Error('Holder staging requires production');
  // The data cache stores each part separately and silently drops oversized entries.
  for (const part of Object.values(stage)) {
    if (
      !Object.keys(part).length ||
      Buffer.byteLength(JSON.stringify(part)) >= 1_900_000
    )
      throw new Error('Empty or oversized holder aggregate');
  }
  await db.execute(sql`
    INSERT INTO ingest_state (name,value,updated_at)
    VALUES (${KEY}, ${JSON.stringify(stage)}::jsonb, now())
    ON CONFLICT (name) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at
  `);
}

// Only a cold cache fill reads this. Outside the refresh window an independent
// invalidation must still get live data. Preview and local caches stay isolated.
export async function stagedHolderPart<K extends keyof Stage>(
  part: K
): Promise<Stage[K] | undefined> {
  if (process.env.VERCEL_ENV !== 'production') return;
  const db = getDb();
  if (!db) return;
  const { rows } = await db.execute(sql`
    SELECT value->${part}::text AS part FROM ingest_state WHERE name=${KEY}
      AND updated_at BETWEEN now()-interval '15 minutes' AND now()
  `);
  return rows[0]?.part as Stage[K] | undefined;
}

// The 07:28 aggregate may still be running when the 07:30 request arrives.
// Wait only inside the existing cron window. Leave time to fetch the pages.
// A short grace after commit lets Next apply the tag expiry on handler return.
export async function waitForHolderStage() {
  const db = getDb();
  if (!db || process.env.VERCEL_ENV !== 'production')
    throw new Error('Holder warm requires production');
  const deadline = Date.now() + 180_000;
  for (;;) {
    const { rows } = await db.execute(sql`
      SELECT 1 FROM ingest_state WHERE name=${KEY}
        AND updated_at BETWEEN now()-interval '10 minutes' AND now()-interval '5 seconds'
    `);
    if (rows.length) return;
    if (Date.now() + 15000 > deadline)
      throw new Error('No completed holder stage for this warm');
    await new Promise((resolve) => setTimeout(resolve, 15000));
  }
}
