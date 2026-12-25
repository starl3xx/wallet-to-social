import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { readFile } from 'node:fs/promises';
import {
  listHolderCollectionsCached,
  type ListedHolderCollection,
} from '@/lib/holder-pages';

// Public directory rows only. Bump this key when the listing rules or shape
// change, so the next build computes the new listing until the next warm.
const KEY = 'holder_build_listing_v1';

/** Reuse the listing the morning warm already paid for. No write per build. */
export async function saveHolderListing(rows: ListedHolderCollection[]) {
  if (process.env.VERCEL_ENV !== 'production' || !rows.length) return;
  const db = getDb();
  if (!db) return;
  await db.execute(sql`
    INSERT INTO ingest_state (name, value, updated_at)
    VALUES (${KEY}, ${JSON.stringify(rows)}::jsonb, now())
    ON CONFLICT (name) DO UPDATE
    SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
  `);
}

/** A missed daily warm gets two hours of grace before the live fallback. */
export async function readHolderListing() {
  const db = getDb();
  if (!db) return null;
  const result = await db.execute(sql`
    SELECT value FROM ingest_state WHERE name = ${KEY}
      AND updated_at BETWEEN now() - interval '26 hours' AND now()
  `);
  return result.rows[0]?.value;
}

/** Only the Next build child gets this file. ISR keeps the tagged cache. */
export async function holderPageListing(): Promise<ListedHolderCollection[]> {
  const file = process.env.WALLETLINK_HOLDER_BUILD_FILE;
  if (process.env.VERCEL_ENV === 'production' && file) {
    return JSON.parse(await readFile(file, 'utf8'));
  }
  return listHolderCollectionsCached();
}
