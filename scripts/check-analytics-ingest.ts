/** Run with npx tsx scripts/check-analytics-ingest.ts. No database required. */
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { neonConfig } from '@neondatabase/serverless';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/analytics/track/route';

// Exercise the entire route with the HTTP driver's response held open.
// A serverless invocation can end as soon as its response is returned.
process.env.DATABASE_URL = 'postgres://test:test@analytics.invalid/test';
process.env.USE_CONNECTION_POOLING = 'false';
let release!: () => void;
const pending = new Promise<void>((resolve) => {
  release = resolve;
});
let inserts = 0;
neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
  const { query } = JSON.parse(String(init.body));
  if (/insert into "analytics_events"/i.test(query)) inserts++;
  await pending;
  return Response.json({
    command: 'INSERT',
    rowCount: 1,
    fields: [],
    rows: [],
  });
};

function post(body: object) {
  return POST(
    new NextRequest('https://example.test/api/analytics/track', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

assert.equal((await post({})).status, 400);
assert.equal(inserts, 0);
let responded = false;
const response = post({
  eventType: 'page_view',
  sessionId: 'test-session',
  metadata: { path: '/', origin: 'utm:chatgpt.com' },
}).then((result) => {
  responded = true;
  return result;
});
try {
  await setImmediate();
  assert.equal(inserts, 1, 'the page view must reach the database driver');
  assert.equal(responded, false, 'handler responded during the insert');
} finally {
  release();
}
assert.deepEqual(await (await response).json(), { success: true });
assert.equal(inserts, 1);
