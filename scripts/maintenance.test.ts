import test from 'node:test';
import assert from 'node:assert/strict';
import { neonConfig } from '@neondatabase/serverless';
import {
  REPAIRS,
  runGraphRepairs,
  findUnrepairable,
} from '../lib/graph-repair';
import {
  listingFromReports,
  holderKey,
  stageHolderSnapshot,
  type HolderReport,
} from '../lib/holder-pages';
import {
  publishHolderStage,
  stagedHolderPart,
  waitForHolderStage,
} from '../lib/holder-stage';
Object.assign(process.env, {
  DATABASE_URL: 'postgres://test:test@maintenance.invalid/test',
  USE_CONNECTION_POOLING: 'false',
});

function reply(record: Record<string, number>) {
  return Response.json({
    command: 'SELECT',
    rowCount: 1,
    fields: Object.keys(record).map((name) => ({ name, dataTypeID: 23 })),
    rows: [Object.values(record).map(String)],
  });
}
const zeroes = Object.fromEntries(REPAIRS.map((r) => [r.id, 0]));
test('clean graph uses one scan and missing counts cannot become zeros', async () => {
  let calls = 0;
  neonConfig.fetchFunction = async () => reply(calls++ === 0 ? zeroes : {});
  assert.equal((await runGraphRepairs(true)).totalFound, 0);
  assert.equal(calls, 1);
  await assert.rejects(runGraphRepairs(), /invalid count/);
});
test('a changed rule refreshes later counts, ceiling checks survive concurrent writes', async () => {
  const answers: Record<string, number>[] = [
    { ...zeroes, lowercase_twitter_handle: 1 },
    { matched: 1, changed: 1 },
    { ...zeroes, twitter_url_legacy_domain: 1 },
    { matched: 200001, changed: 0 },
  ];
  let writes = 0;
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body));
    if (query.includes('UPDATE social_graph')) {
      assert.match(query, /AND \(SELECT count\(\*\) FROM candidates\) <=/);
      writes++;
    }
    return reply(answers.shift()!);
  };
  const result = await runGraphRepairs(true);
  assert.equal(writes, 2);
  assert.equal(result.totalChanged, 1);
  assert.equal(result.refusals, 1);
  assert.ok(result.results[7].refused);
  assert.equal(answers.length, 0);
});
test('dry run never writes, diagnostics distinguish conflicting names from missing ids', async () => {
  const replies: Record<string, number>[] = [
    { ...zeroes, lowercase_ens_name: 2, twitter_url_legacy_domain: 200001 },
    { n: 1 },
    { conflicts: 2, missing: 3 },
  ];
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    assert.doesNotMatch(String(init.body), /UPDATE social_graph/);
    return reply(replies.shift()!);
  };
  const result = await runGraphRepairs();
  assert.equal(result.refusals, 1);
  assert.equal(result.totalChanged, 0);
  assert.deepEqual(
    (await findUnrepairable()).map((x) => x.count),
    [1, 2, 3]
  );
});
function report(
  n: number,
  reachableAny: number,
  name = 'Collection',
  holderCount = 400
): HolderReport {
  return {
    collection: {
      address: '0x' + String(n).padStart(40, '0'),
      name,
      chain: 'base',
      symbol: null,
      totalHolders: holderCount,
      holdersImported: holderCount,
      contractType: 'ERC721',
      lastSeenAt: '2026-12-24T00:00:00Z',
    },
    stats: {
      holderCount,
      reachableAny,
      withTwitter: 0,
      xLive: 0,
      xUnclaimed: 0,
      xSuspended: 0,
      checked: holderCount,
      twitterVerified: 0,
      withFarcaster: reachableAny,
      avgFcFollowers: null,
      medianFcFollowers: null,
    },
  };
}
const keyed = (...reports: HolderReport[]) =>
  Object.fromEntries(
    reports.map((r) => [holderKey(r.collection.chain, r.collection.address), r])
  );
test('staged directory keeps named, current, above-floor reports in reach order', () => {
  const listing = listingFromReports(
    keyed(
      report(1, 20),
      report(2, 19),
      report(3, 40),
      report(4, 30, 'Unknown Token'),
      report(5, 20, 'Below rate', 401),
      { ...report(6, 22), stats: null }
    )
  );
  assert.deepEqual(
    listing.map((c) => c.reachableAny),
    [40, 20]
  );
  assert.equal(listing[0].lastSeenAt, '2026-12-24T00:00:00Z');
  assert.throws(() => listingFromReports(keyed(report(7, 401))), /Invalid/);
});
test('failed or partial staging cannot replace the previous generation', async () => {
  const reports = keyed(report(1, 30), report(2, 60));
  const listing = listingFromReports(reports);
  let calls = 0;
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    calls++;
    const { query, params } = JSON.parse(String(init.body));
    assert.match(query, /INSERT INTO ingest_state/);
    assert.deepEqual(JSON.parse(params[1]).listing, listing);
    return Response.json({
      command: 'INSERT',
      rowCount: 1,
      fields: [],
      rows: [],
    });
  };
  process.env.VERCEL_ENV = 'preview';
  assert.equal(await stagedHolderPart('reports'), undefined);
  process.env.VERCEL_ENV = 'production';
  const overlaps = {
    [Object.keys(reports)[0]]: [{ ...listing[0], sharedHolders: 20 }],
  };
  await assert.rejects(publishHolderStage({ listing, reports, overlaps: {} }));
  await assert.rejects(publishHolderStage({ listing: [], reports, overlaps }));
  await assert.rejects(publishHolderStage({ listing, reports: {}, overlaps }));
  assert.equal(calls, 0);
  await publishHolderStage({ listing, reports, overlaps });
  assert.equal(calls, 1);
});

test('a concurrent seed cannot get into overlaps ahead of its report', async () => {
  process.env.VERCEL_ENV = 'production';
  const source = report(1, 30);
  const existing = report(2, 60);
  const incoming = report(3, 40);
  const reports = [source, existing].map(({ collection, stats }) => ({
    ...collection,
    stats,
  }));
  const edge = ({ collection }: HolderReport) => ({
    forChain: source.collection.chain,
    forAddress: source.collection.address,
    place: 1,
    chain: collection.chain,
    address: collection.address,
    name: collection.name,
    sharedHolders: 20,
  });
  let reads = 0;
  let snapshotQuery = '';
  const published: string[] = [];
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    const { query, params } = JSON.parse(String(init.body));
    if (query.includes('INSERT INTO ingest_state')) {
      published.push(params[1]);
      return Response.json({
        command: 'INSERT',
        rowCount: 1,
        fields: [],
        rows: [],
      });
    }
    // A new collection is committed immediately after the first snapshot.
    const overlaps = reads++
      ? [edge(incoming), edge(existing)]
      : [edge(existing)];
    const hasStats = query.includes('holderCount');
    const hasOverlaps = query.includes('shared_holders');
    if (hasStats && hasOverlaps) snapshotQuery = query;
    const rows =
      hasStats && hasOverlaps
        ? [{ reports, overlaps }]
        : hasStats
          ? reports
          : overlaps;
    const fields = Object.keys(rows[0]).map((name) => ({
      name,
      dataTypeID: 3802,
    }));
    return Response.json({
      command: 'SELECT',
      rowCount: rows.length,
      fields,
      rows: rows.map((r) => Object.values(r).map((v) => JSON.stringify(v))),
    });
  };
  await stageHolderSnapshot();
  assert.equal(reads, 1);
  // A sorted input alone does not guarantee the JSON array's order.
  assert.match(
    snapshotQuery,
    /json_agg\(o ORDER BY "forChain", "forAddress", place\)/
  );
  assert.equal(published.length, 1);
  const staged = JSON.parse(published[0]);
  assert.deepEqual(staged.reports, keyed(source, existing));
  assert.deepEqual(
    staged.overlaps[holderKey('base', source.collection.address)],
    [
      {
        address: existing.collection.address,
        chain: 'base',
        name: existing.collection.name,
        sharedHolders: 20,
      },
    ]
  );
  assert.ok(!published[0].includes(incoming.collection.address));
});

test('a delayed stage gates warming and a missing stage cannot start an expensive fallback', async (t) => {
  process.env.VERCEL_ENV = 'production';
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => {
    now += ms;
    fn();
    return 0;
  });
  let calls = 0;
  neonConfig.fetchFunction = async () => {
    if (++calls === 3) return reply({ ready: 1 });
    return Response.json({
      command: 'SELECT',
      fields: [],
      rows: [],
      rowCount: 0,
    });
  };
  await waitForHolderStage();
  assert.equal(calls, 3);
  const before = now;
  await assert.rejects(waitForHolderStage(), /No completed holder stage/);
  assert.equal(now - before, 180_000);
});
