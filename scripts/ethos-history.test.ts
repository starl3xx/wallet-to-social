import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { neonConfig } from '@neondatabase/serverless';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/cron/ethos-sweep/route';
import {
  advanceHistory,
  DEPLOY_BLOCK,
  type History,
} from '../lib/ethos-history';
import { sweepEthos } from '../lib/ethos';

test('interrupted history keeps its target, advances contiguously and never checkpoints a failed page', async () => {
  const end = DEPLOY_BLOCK + 10_000_000;
  const saves: History[] = [];
  const save = async (s: History) => {
    saves.push(s);
  };
  const scan = async (from: number, to: number) => ({
    through: to,
    discovered: new Map([
      ['1', from],
      [String(from), from],
    ]),
  });
  const first = await advanceHistory(undefined, end, scan, save, () => false);
  assert.equal(first.status, 'scanning');
  assert.equal(first.through, DEPLOY_BLOCK + 4_999_999);
  await assert.rejects(
    advanceHistory(
      first,
      end + 50,
      async () => {
        throw new Error('RPC');
      },
      save,
      () => true
    ),
    /RPC/
  );
  assert.equal(saves.length, 1);
  const ready = await advanceHistory(first, end + 50, scan, save, () => true);
  assert.equal(ready.through, end);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.ids, [
    '1',
    String(DEPLOY_BLOCK),
    String(first.through + 1),
    String(end),
  ]);
  assert.deepEqual(
    await advanceHistory(
      ready,
      end + 50,
      async () => assert.fail('rescanned'),
      save,
      () => true
    ),
    ready
  );
  const later = await advanceHistory(
    { ...ready, status: 'complete' },
    end + 50,
    scan,
    save,
    () => true
  );
  assert.equal(later.through, end + 50);
  assert.equal(later.ids.at(-1), String(end + 1));
  assert.equal(later.ids.length, 5);
});

test('weekly pass reconfirms a new wallet without new events, retries failed writes and keeps daily checkpoint separate', async (t) => {
  Object.assign(process.env, {
    DATABASE_URL: 'postgres://test:test@ethos.invalid/test',
    USE_CONNECTION_POOLING: 'false',
    ETHOS_RESOLVE_CREDITS: '0',
  });
  const abi = new ethers.Interface([
    'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] results)',
    'function attestationById(uint256) view returns (bool,uint256,uint256,uint256,string,string)',
    'function profileExistsAndArchivedForId(uint256) view returns (bool,bool)',
    'function addressesForProfile(uint256) view returns (address[])',
    'function isAddressCompromised(address) view returns (bool)',
    'event AttestationCreated(uint256 indexed profileId,string service,string account,string evidence,uint256 indexed attestationId)',
  ]);
  const event = abi.encodeEventLog(abi.getEvent('AttestationCreated')!, [
    7,
    'x.com',
    '42',
    '',
    1,
  ]);
  const wallet = '0x' + '1'.repeat(40);
  const added = '0x' + '2'.repeat(40);
  const unsafe = '0x' + '3'.repeat(40);
  let wallets = [wallet, unsafe],
    failedWrite = true,
    archived = false,
    unreadable = false,
    scans = 0,
    head = DEPLOY_BLOCK + 30;
  const requests: string[] = [];
  t.mock.method(
    ethers.JsonRpcProvider.prototype,
    'send',
    async (method: string, args: any[]) => {
      requests.push(method);
      if (method === 'eth_blockNumber') return ethers.toQuantity(head);
      if (method === 'eth_getLogs') {
        scans++;
        if (scans === 1)
          return [{ ...event, blockNumber: ethers.toQuantity(DEPLOY_BLOCK) }];
        return [];
      }
      assert.equal(method, 'eth_call');
      const [calls] = abi.decodeFunctionData('aggregate3', args[0].data);
      const results = calls.map(({ callData }: { callData: string }) => {
        const parsed = abi.parseTransaction({ data: callData })!;
        const answers: Record<string, unknown[]> = {
          attestationById: [archived, 1, 7, 0, '42', 'x.com'],
          profileExistsAndArchivedForId: [true, false],
          addressesForProfile: [wallets],
          isAddressCompromised: [parsed.args[0] === unsafe],
        };
        if (unreadable && parsed.name === 'addressesForProfile')
          return [false, '0x'];
        return [
          true,
          abi.encodeFunctionResult(parsed.name, answers[parsed.name]),
        ];
      });
      return abi.encodeFunctionResult('aggregate3', [results]);
    }
  );
  function reply(row?: Record<string, string>) {
    return Response.json({
      command: 'SELECT',
      rowCount: row ? 1 : 0,
      fields: Object.keys(row ?? {}).map((name) => ({
        name,
        dataTypeID: name === 'value' ? 3802 : 25,
      })),
      rows: row ? [Object.values(row)] : [],
    });
  }
  let saved: History | undefined;
  let daily = DEPLOY_BLOCK + 2;
  const writes: string[] = [];
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    const { query, params } = JSON.parse(String(init.body));
    if (query.includes("value->>'lastBlock'"))
      return reply({ b: String(daily) });
    if (query.includes('SELECT value FROM ingest_state'))
      return saved && (params[1] === 'true' || saved.status === 'ready')
        ? reply({ value: JSON.stringify(saved) })
        : reply();
    if (query.includes('INSERT INTO ingest_state')) {
      if (query.includes('lastBlock')) {
        daily = Number(params[1]);
        return reply();
      }
      saved = JSON.parse(params[1]);
      return reply({ name: 'fixture' });
    }
    if (query.includes('SELECT DISTINCT ON'))
      return reply({ twitter_user_id: '42', twitter_handle: 'example' });
    if (query.includes('AS new_wallets'))
      return reply({
        new_wallets: '1',
        would_fill: '0',
        agree: '0',
        disagree: '0',
      });
    if (query.includes('INSERT INTO handle_conflicts')) return reply();
    if (query.includes('insert into "social_graph"')) {
      if (failedWrite) throw new Error('write failed');
      writes.push(String(init.body));
      return reply();
    }
    throw new Error('Unexpected SQL ' + query.slice(0, 45));
  };
  await assert.rejects(sweepEthos(true), /Failed query|write failed/);
  assert.equal(saved?.status, 'ready');
  assert.equal(daily, DEPLOY_BLOCK + 2);
  failedWrite = false;
  const resumed = await sweepEthos(false);
  assert.equal(resumed.history?.status, 'complete');
  assert.equal(daily, head - 20);
  assert.equal(writes.length, 1);
  assert.ok(writes[0].includes(wallet) && !writes[0].includes(unsafe));
  head += 3;
  wallets = [wallet, added, unsafe];
  const next = await sweepEthos(true);
  assert.equal(next.history?.status, 'complete');
  assert.equal(next.blocksScanned, 3);
  assert.equal(next.compromisedDropped, 1);
  assert.equal(next.links, 2);
  assert.ok(writes[1].includes(added));
  assert.equal(daily, head - 23);
  unreadable = true;
  await assert.rejects(sweepEthos(true), /unreadable profiles/);
  assert.equal(saved?.status, 'ready');
  archived = true;
  assert.equal((await sweepEthos(true)).links, 0);
  assert.equal(writes.length, 2);
  assert.ok(requests.includes('eth_call'));
});

test('weekday history failures preserve daily progress and health, primary failures still fail', async (t) => {
  Object.assign(process.env, {
    DATABASE_URL: 'postgres://test:test@ethos.invalid/test',
    USE_CONNECTION_POOLING: 'false',
    ETHOS_RESOLVE_CREDITS: '0',
    CRON_SECRET: 'test-only',
  });
  let checkpoint = DEPLOY_BLOCK;
  let failure = 'read';
  const events: Record<string, unknown>[] = [];
  t.mock.method(
    ethers.JsonRpcProvider.prototype,
    'send',
    async (method: string) => {
      if (method === 'eth_blockNumber')
        return ethers.toQuantity(checkpoint + 25);
      assert.equal(method, 'eth_getLogs');
      return [];
    }
  );
  const row = (name: string, value: unknown) =>
    Response.json({
      command: 'SELECT',
      rowCount: 1,
      fields: [{ name, dataTypeID: 3802 }],
      rows: [[JSON.stringify(value)]],
    });
  neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
    const { query, params } = JSON.parse(String(init.body));
    if (query.includes('analytics_events')) {
      events.push(
        JSON.parse(params.find((s: string) => s?.includes('ethos_sweep')))
      );
      return row('ok', true);
    }
    if (query.includes("value->>'lastBlock'")) return row('b', checkpoint);
    if (query.includes('lastBlock') && failure !== 'daily') {
      checkpoint = Number(params[1]);
      return row('ok', true);
    }
    if (query.includes('SELECT value FROM ingest_state') && failure !== 'read')
      return row('value', {
        revision: 1,
        attempts: 0,
        ids: ['1'],
        through: DEPLOY_BLOCK,
        target: DEPLOY_BLOCK,
        status: 'ready',
      });
    // Fail the requested daily write, history read or history attempt claim.
    throw new Error('private database detail');
  };
  const run = (full = false) =>
    GET(
      new NextRequest('https://example.test/' + (full ? '?full=1' : ''), {
        headers: { authorization: 'Bearer test-only' },
      })
    );
  for (failure of ['read', 'claim']) {
    const before = checkpoint;
    const response = await run();
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.equal(body.message, 'partial');
    assert.equal(checkpoint, before + 5);
    assert.equal(body.checkpoint, checkpoint);
    assert.equal(body.blocksScanned, 5);
    assert.equal(body.continuationFailed, true);
    assert.equal(events.at(-1)?.ok, true);
    assert.equal(events.at(-1)?.checkpoint, checkpoint);
    assert.equal(events.at(-1)?.continuationFailed, true);
    assert.doesNotMatch(
      JSON.stringify([events, body]),
      /private database detail/
    );
  }
  assert.equal((await run(true)).status, 500);
  failure = 'daily';
  assert.equal((await run()).status, 500);
  assert.deepEqual(
    events.map((e) => e.ok),
    [true, true, false, false]
  );
});
