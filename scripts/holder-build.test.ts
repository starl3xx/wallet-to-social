import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { neonConfig } from '@neondatabase/serverless';
import { saveHolderListing } from '@/lib/holder-build';
import HoldersHubPage from '@/app/holders/page';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  listHolderCollectionsCached,
  getHolderOverlapCached,
  holderKey,
  readHolderOverlaps,
  getHolderOverlap,
  type ListedHolderCollection,
} from '@/lib/holder-pages';
import sitemap from '@/app/sitemap';
import { withHolderListing } from './holder-build';

// Exercise the actual DB driver with synthetic results. No credentials or network.
process.env.DATABASE_URL = 'postgres://test:test@holders.invalid/test';
process.env.USE_CONNECTION_POOLING = 'false';
const rows: ListedHolderCollection[] = [100, 99].map((reachableAny, index) => ({
  chain: 'base',
  address: '0x' + String(index + 1).repeat(40),
  name: 'Example ' + index,
  symbol: null,
  contractType: 'erc721',
  holdersImported: 500,
  totalHolders: 500,
  lastSeenAt: '2026-12-20T00:00:00.000Z',
  reachableAny,
}));

let saved: unknown;
let live = rows;
const calls: string[] = [];
neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
  const { query, params } = JSON.parse(String(init.body));
  let result: unknown[][] = [];
  let fields: { name: string; dataTypeID: number }[] = [];
  if (query.includes('INSERT INTO ingest_state')) {
    calls.push('save');
    saved = JSON.parse(params[1]);
  } else if (query.includes('FROM ingest_state')) {
    calls.push('read');
    if (saved === 'unavailable') throw new Error('read failed');
    fields = [{ name: 'value', dataTypeID: 3802 }];
    if (saved) result = [[JSON.stringify(saved)]];
  } else if (query.includes('FROM wallet_holdings')) {
    calls.push('scan');
    fields = Object.keys(rows[0]).map((name) => ({
      name,
      dataTypeID:
        typeof rows[0][name as keyof ListedHolderCollection] === 'number'
          ? 23
          : 25,
    }));
    result = live.map((row) =>
      Object.values(row).map((v) => (v === null ? null : String(v)))
    );
  } else {
    throw new Error('Unexpected query');
  }
  return Response.json({
    command: 'SELECT',
    rowCount: result.length,
    fields,
    rows: result,
  });
};

test('a preview cannot write, read or inherit the production listing', async () => {
  calls.length = 0;
  process.env.VERCEL_ENV = 'preview';
  await saveHolderListing(rows);
  const status = await withHolderListing((path) => {
    assert.equal(path, '');
    return 7;
  });
  assert.equal(status, 7);
  assert.deepEqual(calls, []);
});

test('the daily listing feeds both pages without a holdings scan', async () => {
  calls.length = 0;
  process.env.VERCEL_ENV = 'production';
  await saveHolderListing(rows);
  await saveHolderListing([]);
  let file = '';
  const status = await withHolderListing(async (path) => {
    file = path;
    process.env.WALLETLINK_HOLDER_BUILD_FILE = path;
    try {
      const [hub, map] = await Promise.all([HoldersHubPage(), sitemap()]);
      // Just the body. The surrounding navigation needs session providers.
      const html = renderToStaticMarkup(hub.props.children);
      for (const row of rows) {
        assert.ok(html.includes(`href="/holders/base/${row.address}"`));
      }
      const reports = map.filter((entry) => entry.url.includes('/holders/'));
      assert.deepEqual(
        reports.map((r) => r.url),
        [`https://walletlink.social/holders/base/${rows[0].address}`]
      );
      assert.deepEqual(reports[0].lastModified, new Date(rows[0].lastSeenAt));
      return 0;
    } finally {
      delete process.env.WALLETLINK_HOLDER_BUILD_FILE;
    }
  });
  assert.equal(status, 0);
  assert.deepEqual(calls, ['save', 'read']);
  assert.ok(file && !existsSync(file));
});

test('a miss or broken snapshot does one scan, even when the build fails', async () => {
  process.env.VERCEL_ENV = 'production';
  for (const bad of [
    null,
    [],
    'unavailable',
    [{ ...rows[0], lastSeenAt: 'bad' }],
    [{ ...rows[0], name: '' }],
  ]) {
    saved = bad;
    calls.length = 0;
    let file = '';
    await assert.rejects(
      withHolderListing((path) => {
        file = path;
        assert.ok(existsSync(path));
        throw new Error('simulated build failure');
      }),
      /simulated build failure/
    );
    assert.deepEqual(calls, ['read', 'scan']);
    assert.ok(file && !existsSync(file));
  }
});

test('a mixed listing omits blank labels and retains every named report', async () => {
  process.env.VERCEL_ENV = 'production';
  calls.length = 0;
  saved = null;
  live = [
    ...rows,
    ...['', '  ', '\t', '\u00a0', ' Unknown Token'].map((name, i) => ({
      ...rows[0],
      name,
      address: '0x' + String(i + 3).repeat(40),
    })),
  ];
  try {
    await withHolderListing(async (file) => {
      process.env.WALLETLINK_HOLDER_BUILD_FILE = file;
      const html = renderToStaticMarkup(
        (await HoldersHubPage()).props.children
      );
      for (const row of rows) assert.ok(html.includes(row.address));
      for (const row of live.slice(rows.length))
        assert.ok(!html.includes(row.address));
      const reports = (await sitemap()).filter((e) =>
        e.url.includes('/holders/')
      );
      assert.deepEqual(
        reports.map((e) => e.url),
        [`https://walletlink.social/holders/base/${rows[0].address}`]
      );
      return 0;
    });
    assert.deepEqual(calls, ['read', 'scan']);
  } finally {
    delete process.env.WALLETLINK_HOLDER_BUILD_FILE;
    live = rows;
  }
});

test('empty live data never replaces a working directory or sitemap', async () => {
  process.env.VERCEL_ENV = 'production';
  saved = null;
  live = [];
  await assert.rejects(
    withHolderListing(() => assert.fail('called Next')),
    /empty or invalid/
  );
});

test('a cache hit from a previous deployment filters blank links without running either aggregate', async () => {
  const key = holderKey(rows[0].chain, rows[0].address);
  const old = [
    ...rows,
    { ...rows[0], name: '' },
    { ...rows[0], name: '\u00a0' },
    { ...rows[0], name: ' Unknown Token' },
  ];
  const seen: string[] = [];
  const prior = Object.getOwnPropertyDescriptor(
    globalThis,
    '__incrementalCache'
  );
  Object.defineProperty(globalThis, '__incrementalCache', {
    configurable: true,
    value: {
      generateSimpleCacheKey: async (k: string) => k,
      get: async (k: string) => {
        seen.push(k);
        const value = k.includes('holder-list-') ? old : { [key]: old };
        return {
          isStale: false,
          value: { kind: 'FETCH', data: { body: JSON.stringify(value) } },
        };
      },
    },
  });
  calls.length = 0;
  try {
    assert.deepEqual(await listHolderCollectionsCached(), rows);
    assert.deepEqual(
      await getHolderOverlapCached(rows[0].chain, rows[0].address),
      rows
    );
    assert.equal(seen.length, 2);
    assert.deepEqual(calls, []);
  } finally {
    if (prior) Object.defineProperty(globalThis, '__incrementalCache', prior);
    else Reflect.deleteProperty(globalThis, '__incrementalCache');
  }
});

test('both overlap queries omit names only JavaScript trims', async () => {
  const prior = neonConfig.fetchFunction;
  const source = rows[0];
  const destination = rows[1];
  const fields = [
    'address',
    'chain',
    'name',
    'sharedHolders',
    'forChain',
    'forAddress',
  ];
  neonConfig.fetchFunction = async () =>
    Response.json({
      command: 'SELECT',
      rowCount: 2,
      fields: fields.map((name) => ({
        name,
        dataTypeID: name === 'sharedHolders' ? 23 : 25,
      })),
      rows: ['\u00a0', destination.name].map((name) => [
        destination.address,
        destination.chain,
        name,
        '23',
        source.chain,
        source.address,
      ]),
    });
  try {
    const direct = await getHolderOverlap(source.chain, source.address);
    const bulk = await readHolderOverlaps();
    assert.deepEqual(
      direct.map((r) => r.name),
      [destination.name]
    );
    assert.deepEqual(
      bulk[holderKey(source.chain, source.address)].map((r) => r.name),
      [destination.name]
    );
  } finally {
    neonConfig.fetchFunction = prior;
  }
});

test('both overlap rankings trim the same characters as the display before filling slots', async () => {
  const prior = neonConfig.fetchFunction;
  const whitespace = Array.from({ length: 0x10000 }, (_, i) =>
    String.fromCharCode(i)
  )
    .filter((c) => c.trim() === '')
    .join('');
  const queries: { query: string; params: string[] }[] = [];
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    queries.push(JSON.parse(String(init.body)));
    return Response.json({
      command: 'SELECT',
      rowCount: 0,
      fields: [],
      rows: [],
    });
  };
  try {
    await getHolderOverlap('base', rows[0].address, 2);
    await readHolderOverlaps();
  } finally {
    neonConfig.fetchFunction = prior;
  }
  assert.equal(queries.length, 2);
  for (const [index, { query, params }] of queries.entries()) {
    const slot = params.indexOf(whitespace) + 1;
    assert.ok(slot > 0, 'missing ECMAScript whitespace set');
    const predicate = query.indexOf(
      `btrim(sc.name, $${slot}) COLLATE "C" !~* '^($|unknown([^a-z0-9_]|$))'`
    );
    const cutoff = query.indexOf(index === 0 ? 'LIMIT ' : 'WHERE place <=');
    assert.ok(
      predicate > query.indexOf('JOIN seeded_contracts sc') &&
        predicate < cutoff
    );
  }
});
