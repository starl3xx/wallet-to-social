import { getDb } from '@/db';
import { sql } from 'drizzle-orm';

// Only discovery is reusable. Reconfirm every ID against current chain state,
// even when it emitted no new event. Never persist a wallet or a handle here.
const KEY = 'ethos_full_history_v1';
/** Attestation proxy creation block. */
export const DEPLOY_BLOCK = 25_131_727;
export type History = {
  revision: number;
  // Bound costly retries if an RPC or database problem persists all week.
  attempts: number;
  through: number;
  target: number;
  ids: string[];
  status: 'scanning' | 'ready' | 'partial' | 'complete';
};
export type HistoryProgress = Pick<History, 'through' | 'target' | 'status'>;

export async function readHistory(
  start: boolean
): Promise<History | undefined> {
  const db = getDb();
  if (!db) throw new Error('Database not configured');
  // On weekdays return nothing unless a Sunday pass actually needs more work.
  const result = await db.execute(sql`
    SELECT value FROM ingest_state WHERE name=${KEY}
    AND (${start}::boolean OR value->>'status' = 'scanning'
         OR (value->>'status' = 'ready' AND (value->>'attempts')::int < 2))
  `);
  if (!result.rows.length) return;
  const row = result.rows[0].value as History;
  if (
    !Number.isSafeInteger(row?.revision) ||
    row.revision < 1 ||
    !Number.isSafeInteger(row.attempts) ||
    row.attempts < 0 ||
    !Number.isSafeInteger(row.through) ||
    row.through < DEPLOY_BLOCK - 1 ||
    !Number.isSafeInteger(row.target) ||
    row.target < row.through ||
    !['scanning', 'ready', 'partial', 'complete'].includes(row.status) ||
    (row.status !== 'scanning' && row.through !== row.target) ||
    !Array.isArray(row.ids) ||
    row.ids.some((id) => typeof id !== 'string' || !/^\d+$/.test(id))
  )
    throw new Error('Invalid full history checkpoint');
  return row;
}

export async function saveHistory(next: History) {
  const db = getDb();
  if (!db) throw new Error('Database not configured');
  const saved = await db.execute(sql`
    INSERT INTO ingest_state (name,value,updated_at)
    VALUES (${KEY},${JSON.stringify(next)}::jsonb,now())
    ON CONFLICT (name) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at
      WHERE (ingest_state.value->>'revision')::bigint=${next.revision - 1}
    RETURNING name
  `);
  if (!saved.rows.length) throw new Error('Full history changed during sweep');
}

// Fixed target, contiguous ranges only. A failed RPC never advances the cursor.
// A crash after discovery leaves "ready", so the next pass re-reads current
// attestations and profiles before trying the idempotent ingest again.
export async function advanceHistory(
  previous: History | undefined,
  head: number,
  scan: (
    from: number,
    to: number
  ) => Promise<{ through: number; discovered: Map<string, number> }>,
  save: (next: History) => Promise<void>,
  hasTime: () => boolean
): Promise<History> {
  const resume =
    previous?.status === 'scanning' || previous?.status === 'ready';
  const target = resume ? previous.target : head;
  if (head < target || target < (previous?.through ?? DEPLOY_BLOCK))
    throw new Error('Chain behind full history');
  if (previous?.status === 'ready') return previous;
  let state: History = {
    attempts: 0,
    revision: previous?.revision ?? 0,
    through: previous?.through ?? DEPLOY_BLOCK - 1,
    target,
    ids: previous?.ids ?? [],
    status: 'scanning',
  };
  const ids = new Set(state.ids);
  do {
    let through = state.through;
    if (through < target) {
      const upper = Math.min(through + 5_000_000, target);
      const page = await scan(through + 1, upper);
      if (
        !Number.isSafeInteger(page.through) ||
        page.through <= through ||
        page.through > upper
      )
        throw new Error('Invalid history range');
      for (const id of page.discovered.keys()) ids.add(id);
      through = page.through;
    }
    state = {
      attempts: 0,
      revision: state.revision + 1,
      through,
      target,
      ids: [...ids],
      status: through === target ? 'ready' : 'scanning',
    };
    await save(state);
  } while (state.through < target && hasTime());
  return state;
}
