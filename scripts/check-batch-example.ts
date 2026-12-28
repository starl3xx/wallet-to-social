/** Offline checks for the bulk API guide and the homepage file handoff. */
import assert from 'node:assert/strict';
import { parseCSV } from '../lib/csv-parser';
import { ESTIMATE_MIN_WALLETS } from '../lib/api-plans';
import {
  DEFAULT_PLAN,
  prepareBatch,
  requestExample,
  SAMPLE_WALLETS,
} from '../lib/batch-example';
import { PRODUCTION_URL } from '../lib/site-url';

const sample = prepareBatch(SAMPLE_WALLETS);
assert(sample);
assert.equal(sample.count, ESTIMATE_MIN_WALLETS);
assert.equal(prepareBatch([]), null);
assert.equal(prepareBatch(['0x123']), null);
assert.equal(prepareBatch([SAMPLE_WALLETS[0], 'private column']), null);

const list = Array.from(
  { length: DEFAULT_PLAN.maxBatchSize + 2 },
  (_, i) => '0x' + (0xa1 + i).toString(16).padStart(40, '0')
);
const csv = [
  'wallet,notes',
  ...[list[0].toUpperCase().replace('0X', '0x'), ...list].map(
    (address) => address + ',private'
  ),
].join('\n');
const parsed = parseCSV(csv);
assert('rows' in parsed);
assert.equal(parsed.duplicates, 1);
const batch = prepareBatch(parsed.rows.map((row) => row.wallet));
assert(batch);
assert.equal(batch.total, list.length);
assert.equal(batch.count, DEFAULT_PLAN.maxBatchSize);
assert.deepEqual(JSON.parse(batch.body), {
  wallets: list.slice(0, DEFAULT_PLAN.maxBatchSize),
});

for (const language of ['Python', 'curl', 'TypeScript'] as const) {
  for (const operation of ['estimate', 'batch'] as const) {
    for (const isSample of [false, true]) {
      const { code, file } = requestExample(language, operation, isSample);
      assert.equal(file, isSample ? 'walletlink-sample.json' : 'wallets.json');
      assert(code.includes(file));
      assert(code.includes(new URL(PRODUCTION_URL).hostname));
      assert(code.includes('/api/v1/' + operation));
      if (operation === 'estimate') assert(!code.includes('/api/v1/batch'));
      assert(code.includes('WALLETLINK_API_KEY'));
      assert.doesNotMatch(code, /wts_live_|0x[0-9a-f]{40}/i);
    }
  }
}

// Exercise both paths without a live account, provider or database.
async function checkCoverage() {
  const { countVisibleLinks } = await import('../lib/estimate');
  const { NextRequest } = await import('next/server');
  const { POST: preview } = await import('../app/api/estimate/route');
  const { POST: research } = await import('../app/api/research/mcp/route');
  const row = {
    wallet: list[0],
    twitterHandle: null,
    farcaster: null,
    ensName: null,
    lens: null,
    github: null,
    lastCheckedAt: new Date(),
  };
  const visible = countVisibleLinks(
    [
      { ...row, twitterHandle: 'first', farcaster: 'first' },
      { ...row, wallet: list[1], ensName: 'sample.eth' },
      { ...row, wallet: list[2], twitterHandle: 'hidden' },
      { ...row, wallet: list[3], farcaster: 'withheld' },
      { ...row, wallet: list[4], lastCheckedAt: null },
      { ...row, wallet: list[5], farcaster: 'second' },
    ],
    10,
    new Map([
      ['wallet', new Set([list[3]])],
      ['twitter', new Set(['hidden'])],
    ])
  );
  assert.deepEqual(visible, {
    inIndex: 3,
    billableNow: 2,
    previouslyCheckedEmpty: 1,
    neverChecked: 6,
  });

  const make = (path: string, body: unknown, origin = PRODUCTION_URL) =>
    new NextRequest(PRODUCTION_URL + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        origin,
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await preview(make('/api/estimate', { wallets: list.slice(0, 10) })))
      .status,
    401
  );
  assert.equal((await preview(make('/api/estimate', {}, 'null'))).status, 403);
  const send = async (method: string, params: object) => {
    const response = await research(
      make('/api/research/mcp', { jsonrpc: '2.0', id: 1, method, params })
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  const {
    result: { tools },
  } = await send('tools/list', {});
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name).sort(), [
    'calculate_wallet_overlap',
    'compare_wallet_coverage',
  ]);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.openWorldHint, false);
    assert.equal(tool.annotations.destructiveHint, false);
  }
  const invoke = (name: string, args: object) =>
    send('tools/call', { name, arguments: args });
  const study = await invoke('compare_wallet_coverage', {});
  assert.deepEqual(
    study.result.structuredContent.sample.map(
      (r: { added_by_farcaster_points: number }) => r.added_by_farcaster_points
    ),
    [10.4, 2.8, 2.8]
  );
  const totals = await invoke('calculate_wallet_overlap', {
    records: 200,
    x: 80,
    farcaster: 50,
    both: 20,
  });
  assert.equal(totals.result.structuredContent.either, 110);
  assert.equal(totals.result.structuredContent.farcaster_only, 30);
  for (const invalid of [
    await invoke('compare_wallet_coverage', { wallets: list }),
    await invoke('calculate_wallet_overlap', {
      records: 1,
      x: 1,
      farcaster: 1,
      both: 0,
    }),
    await invoke('calculate_wallet_overlap', {
      records: 1,
      x: 1,
      farcaster: 0,
      both: 1,
    }),
  ]) {
    assert(invalid.error || invalid.result?.isError);
  }
}
void checkCoverage().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
