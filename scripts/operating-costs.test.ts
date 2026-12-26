import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { neonConfig } from '@neondatabase/serverless';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/cron/x-reachability/route';
import { readResolverBalance, resolveByIds } from '../lib/x-accounts';
import { planSweep, RESERVE_CREDITS } from '../lib/x-sweep-budget';
import { batchFetchNeynar } from '../lib/neynar';
import { batchFetchWeb3Bio } from '../lib/web3bio';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://test:test@audit.invalid/test',
  USE_CONNECTION_POOLING: 'false',
  X_RESOLVER_API_BASE: 'https://resolver.invalid',
  X_RESOLVER_API_KEY: 'test-only',
  CRON_SECRET: 'test-only',
});

test('balance parsing and reserve never turn a failed response into permission to spend', async (t) => {
  for (const body of [
    {},
    null,
    { status: 'error', recharge_credits: 9999999 },
    { recharge_credits: -1 },
    { recharge_credits: '1e9' },
    { recharge_credits: 99999999, total_bonus_credits: null },
    { recharge_credits: false },
  ]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json(body));
    const result = await readResolverBalance('test-only');
    assert.equal(result.failure, 'invalid');
    assert.equal(planSweep(result.balance, new Date()).handleCap, 0);
  }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ recharge_credits: '500', total_bonus_credits: '25.5' })
  );
  assert.equal((await readResolverBalance('test-only')).balance, 525);
  assert.equal(planSweep(RESERVE_CREDITS, new Date()).handleCap, 0);
  assert.ok(planSweep(RESERVE_CREDITS + 100000, new Date()).handleCap > 0);
});

test('refusal waits for the one redacted event and makes no lookup', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('sensitive provider message', { status: 410 })
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inserts: string[] = [];
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    inserts.push(String(init.body));
    await gate;
    return Response.json({
      command: 'INSERT',
      rowCount: 1,
      fields: [],
      rows: [],
    });
  };
  let responded = false;
  const pending = GET(
    new NextRequest('https://example.test/', {
      headers: { authorization: 'Bearer test-only' },
    })
  ).then((r) => {
    responded = true;
    return r;
  });
  try {
    await setImmediate();
    assert.equal(responded, false);
    assert.equal(inserts.length, 1);
    assert.match(inserts[0], /analytics_events/);
    assert.match(inserts[0], /gone/);
    assert.doesNotMatch(inserts[0], /sensitive|test-only|resolver.invalid/);
  } finally {
    release();
  }
  const response = await pending;
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.balance, null);
  assert.equal(body.balanceStatus, 410);
  assert.equal(body.creditCap, 0);
  assert.equal(fetch.mock.callCount(), 1);
  const ids = await resolveByIds(
    Array.from({ length: 1000 }, (_, i) => String(i))
  );
  assert.equal(ids.answered.size, 0);
  assert.equal(fetch.mock.callCount(), 2);
});

test('the worker supplies its job to both existing metrics and standalone calls stay separate', async (t) => {
  const src = readFileSync('lib/job-processor.ts', 'utf8').replace(/\s+/g, '');
  assert.ok(
    src.includes(
      'batchFetchNeynar(uncachedWallets,neynarApiKey,undefined,job.id,'
    )
  );
  assert.ok(
    src.includes('batchFetchWeb3Bio(walletsNeedingWeb3Bio,undefined,job.id,')
  );
  const key = '12345678-1234-1234-1234-123456789012';
  const metrics: string[] = [];
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    if (String(init.body).includes('api_metrics'))
      metrics.push(String(init.body));
    return Response.json({
      command: 'INSERT',
      rowCount: 1,
      fields: [],
      rows: [],
    });
  };
  await batchFetchNeynar(['0x' + '1'.repeat(40)], 'fixture', undefined, key);
  await batchFetchWeb3Bio(['0x' + '2'.repeat(40)], undefined, key, {
    deadline: 1,
  });
  await batchFetchWeb3Bio([]);
  await setImmediate();
  assert.deepEqual(
    metrics.map((m) => m.includes(key)),
    [true, true, false]
  );
  assert.match(metrics[1], /deadline:/);
});

test('HTTP, network, timeout and malformed JSON are distinct redacted refusals', async (t) => {
  for (const [expected, fetch] of [
    ['http', async () => new Response('test-only', { status: 403 })],
    [
      'network',
      async () => {
        throw new Error('test-only');
      },
    ],
    [
      'timeout',
      async () => {
        throw new DOMException('test-only', 'TimeoutError');
      },
    ],
    ['invalid', async () => new Response('<html>test-only</html>')],
  ] as const) {
    t.mock.method(globalThis, 'fetch', fetch);
    const result = await readResolverBalance('test-only');
    assert.equal(result.failure, expected);
    assert.equal(result.balance, null);
    assert.doesNotMatch(JSON.stringify(result), /test-only/);
  }
});
