import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDb } from '@/db';
import { readHolderListing } from '@/lib/holder-build';
import {
  isNamed,
  LISTING_MIN_REACHABLE,
  listHolderCollections,
  type ListedHolderCollection,
} from '@/lib/holder-pages';

function validListing(value: unknown): value is ListedHolderCollection[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (row) =>
        typeof row?.address === 'string' &&
        /^0x[a-f0-9]{40}$/i.test(row.address) &&
        typeof row.chain === 'string' &&
        row.chain.length > 0 &&
        typeof row.name === 'string' &&
        isNamed(row.name) &&
        Number.isInteger(row.reachableAny) &&
        row.reachableAny >= LISTING_MIN_REACHABLE &&
        typeof row.lastSeenAt === 'string' &&
        Number.isFinite(Date.parse(row.lastSeenAt))
    )
  );
}

async function prepareListing() {
  const started = Date.now();
  try {
    const saved = await readHolderListing().catch(() => {
      console.warn(
        'Holder build could not read the morning listing. Computing it once.'
      );
      return null;
    });
    const warm = validListing(saved);
    // Match the JSON round trip of the runtime data cache, including Date
    // objects returned by the pooled driver.
    const rows = warm
      ? saved
      : JSON.parse(JSON.stringify(await listHolderCollections()));
    if (!validListing(rows)) {
      throw new Error(
        'Refusing to publish an empty or invalid holder directory'
      );
    }
    console.log(
      `Holder build: ${rows.length} collections from ${warm ? 'daily warm' : 'live query'} in ${Date.now() - started}ms`
    );
    return rows;
  } finally {
    await closeDb();
  }
}

/**
 * The directory and sitemap prerender in different workers. Both can miss
 * the data cache before either finishes filling it. Resolve the listing
 * once outside Next's page timer, and pass only this build a private path.
 */
export async function withHolderListing(
  build: (path: string) => number | Promise<number>
) {
  if (process.env.VERCEL_ENV !== 'production' || !process.env.DATABASE_URL) {
    return build('');
  }
  const rows = await prepareListing();
  const dir = await mkdtemp(join(tmpdir(), 'walletlink-holders-'));
  try {
    const path = join(dir, 'listing.json');
    await writeFile(path, JSON.stringify(rows), { mode: 0o600 });
    return await build(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
