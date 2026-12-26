import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { neonConfig } from '@neondatabase/serverless';
import { id } from 'ethers';
import { NextRequest } from 'next/server';
import { GET as runNames } from '../app/api/cron/basenames-harvest/route';
import { GET as runDeploys } from '../app/api/cron/clanker-sweep/route';
import { sweepClanker } from '../lib/clanker';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://test:test@base.invalid/test',
  USE_CONNECTION_POOLING: 'false',
  CRON_SECRET: 'test-only',
  X_RESOLVER_API_BASE: '',
  X_RESOLVER_API_KEY: '',
  ALCHEMY_KEY: '',
});

const day = 432_000;
const head = 80_000_000;
const request = () =>
  new NextRequest('https://example.test/', {
    headers: { authorization: 'Bearer test-only' },
  });

function fixture(
  t: TestContext,
  start: number | null,
  logs: (page: number, from: number) => unknown = () => []
) {
  const pages: [number, number][] = [];
  const saved: number[] = [];
  const events: string[] = [];
  const prior = neonConfig.fetchFunction;
  t.after(() => {
    neonConfig.fetchFunction = prior;
  });
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    const { query, params } = JSON.parse(String(init.body));
    const read = query.includes('last_block');
    if (query.includes('INSERT INTO ingest_state'))
      saved.push(Number(params[1]));
    else if (!read) {
      assert.match(query, /analytics_events/);
      events.push(params.join(' '));
    }
    return Response.json({
      command: read ? 'SELECT' : 'INSERT',
      rowCount: read && start === null ? 0 : 1,
      fields: read ? [{ name: 'last_block', dataTypeID: 25 }] : [],
      rows: read && start !== null ? [[String(start)]] : [],
    });
  };
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      if (method === 'eth_blockNumber')
        return Response.json({ result: '0x' + head.toString(16) });
      assert.equal(method, 'eth_getLogs');
      const from = Number(params[0].fromBlock);
      const to = Number(params[0].toBlock);
      pages.push([from, to]);
      return Response.json({ result: logs(pages.length, from) });
    }
  );
  return { pages, saved, events };
}

function covered(pages: [number, number][], start: number, last: number) {
  let next = start + 1;
  for (const [lo, hi] of pages) {
    assert.equal(lo, next);
    assert.ok(hi >= lo && hi - lo < 10_000);
    next = hi + 1;
  }
  assert.equal(next - 1, last);
}

test('the daily Basenames route gains a day on a backlog and stops at the ten-minute buffer', async (t) => {
  const start = head - 3 * day;
  const { pages, saved } = fixture(t, start);
  const result = await (await runNames(request())).json();
  assert.equal(result.budgetReached, true);
  assert.equal(result.blocksBehindTarget, day - 3_000);
  assert.equal(result.blocksScanned, 2 * day);
  assert.deepEqual(saved, [start + 2 * day]);
  covered(pages, start, saved[0]);
});

test('a current names scan leaves 3,000 Base blocks untouched', async (t) => {
  const start = head - day - 3_000;
  const { pages, saved } = fixture(t, start);
  const result = await (await runNames(request())).json();
  assert.equal(result.blocksBehindTarget, 0);
  assert.equal(result.budgetReached, false);
  assert.deepEqual(saved, [head - 3_000]);
  covered(pages, start, saved[0]);
});

test('a busy deploy sweep covers two days without increasing the old page budget', async (t) => {
  const start = head - 15 * day;
  const { saved, pages } = fixture(t, start);
  const stats = await sweepClanker();
  assert.equal(stats.blocksBehindHead, 13 * day);
  assert.equal(stats.logReadFailed, false);
  assert.deepEqual(saved, [start + 2 * day]);
  assert.ok(pages.length <= 101);
  covered(pages, start, saved[0]);
});

test('the first deploy scan retains the month lookback without scanning a month at once', async (t) => {
  const { saved, pages } = fixture(t, null);
  await sweepClanker();
  const start = head - 30 * day - 1;
  assert.deepEqual(saved, [start + 2 * day]);
  covered(pages, start, saved[0]);
});

test('an unreadable log page reports failure and saves only the complete prefix', async (t) => {
  const start = head - day;
  const { saved, pages } = fixture(t, start, (i) => (i === 2 ? null : []));
  const response = await runDeploys(request());
  const result = await response.json();
  assert.equal(response.status, 502);
  assert.equal(result.logReadFailed, true);
  assert.equal(result.checkpointHeld, false);
  assert.equal(result.toBlock, pages[1][0] - 1);
  assert.deepEqual(saved, [pages[0][1]]);
});

test('an unresolved account still takes priority over a later unreadable page', async (t) => {
  const start = head - day;
  const { saved } = fixture(t, start, (i, from) => {
    if (i !== 1) return null;
    const data = JSON.stringify({
      platform: 'twitter',
      messageId: 'synthetic',
      id: '1234567890',
    });
    return [
      {
        blockNumber: '0x' + (from + 5).toString(16),
        topics: ['0x', '0x', '0x' + 'a'.repeat(64)],
        data: '0x' + Buffer.from(data).toString('hex'),
      },
    ];
  });
  const stats = await sweepClanker();
  assert.equal(stats.checkpointHeld, true);
  assert.equal(stats.logReadFailed, true);
  assert.equal(stats.abandonedAccountIds, 0);
  assert.equal(stats.unresolvedAccountIds, 1);
  assert.deepEqual(saved, [start + 5]);
});

test('a page of measurement-only writes advances the names cursor without resolving a single name', async (t) => {
  t.mock.method(Date, 'now', () => Date.UTC(2026, 11, 28));
  const start = head - 3100;
  const { pages, saved, events } = fixture(t, start, () =>
    ['xyz.farcaster', 'com.x'].map((key) => ({
      topics: [id('event'), id('private-node'), id(key)],
      blockNumber: '0x' + (start + 1).toString(16),
      data: 'private-text',
    }))
  );
  const result = await (await runNames(request())).json();
  assert.equal(result.logsFound, 0);
  assert.equal(result.nodesSeen, 0);
  assert.equal(result.links, 0);
  assert.equal(pages.length, 1);
  assert.deepEqual(saved, [head - 3000]);
  assert.equal(events.length, 1);
  assert.match(events[0], /"farcasterNodes":1/);
  assert.match(events[0], /"xNodes":1/);
  assert.ok(!events[0].includes(id('private-node')));
  assert.ok(!events[0].includes('private-text'));
});
