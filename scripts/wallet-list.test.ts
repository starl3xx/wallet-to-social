// Offline contract checks for the downloadable files and the guide.
// npx tsx --test scripts/wallet-list.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { unzipSync } from 'fflate';
import {
  GET as getKit,
  dynamic,
} from '../app/wallet-to-social-api/starter-kit.zip/route';
import { ESTIMATE_MIN_WALLETS } from '../lib/api-plans';
import {
  DEFAULT_PLAN,
  SAMPLE_WALLETS,
  prepareBatch,
  requestExample,
} from '../lib/batch-example';
import { parseCSV } from '../lib/csv-parser';
import { PRODUCTION_URL } from '../lib/site-url';
import collection from '../examples/wallet-list/walletlink.postman_collection.json';

const [estimate, batch] = collection.item;
const kit = 'examples/wallet-list';
const body = collection.variable[0].value;

test('the static download contains only the five public files, byte for byte', async () => {
  assert.equal(dynamic, 'force-static');
  const zip = getKit();
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  assert.equal(
    zip.headers.get('content-disposition'),
    'attachment; filename="walletlink-starter-kit.zip"'
  );
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  const names = [
    'README.md',
    'estimate.py',
    'sample.csv',
    'test_estimate.py',
    'walletlink.postman_collection.json',
  ];
  assert.deepEqual(
    Object.keys(files).sort(),
    names.map((name) => 'wallet-list/' + name)
  );
  for (const name of names) {
    assert.deepEqual(
      Buffer.from(files['wallet-list/' + name]),
      readFileSync(kit + '/' + name)
    );
  }
});

test('the quickstart and estimate reference point to the guide and use valid input', () => {
  const quickstart = readFileSync('docs-site/quickstart.mdx', 'utf8');
  const reference = readFileSync(
    'docs-site/api-reference/estimate.mdx',
    'utf8'
  );
  const guide = PRODUCTION_URL + '/wallet-to-social-api';
  assert.ok(quickstart.includes(guide + '/starter-kit.zip'));
  assert.ok(reference.includes(guide + '#starter-kit'));
  const payload = reference.match(/-d '([^']+)'/);
  assert.ok(payload);
  assert.deepEqual(JSON.parse(payload[1]), JSON.parse(body));
  const estimatePath = quickstart.indexOf(estimate.request.url);
  const batchPath = quickstart.indexOf(batch.request.url);
  assert.ok(estimatePath > 0 && batchPath > estimatePath);
  assert.ok(
    quickstart
      .slice(batchPath)
      .includes('Idempotency-Key: ${WALLETLINK_BATCH_ID:?')
  );
});

test('CSV, guide and Postman agree on ten distinct wallets and the default limits', () => {
  const csv = readFileSync(`${kit}/sample.csv`, 'utf8');
  assert.equal(csv.trim().split('\n').length - 1, 12);
  const parsed = parseCSV(csv);
  assert('rows' in parsed);
  const { rows, error } = parsed;
  assert.equal(error, undefined);
  assert.equal(rows.length, 10);
  assert.equal(prepareBatch(rows.map((row) => row.wallet))?.body, body);
  assert.deepEqual(JSON.parse(body), { wallets: SAMPLE_WALLETS });
  assert.equal(SAMPLE_WALLETS.length, ESTIMATE_MIN_WALLETS);
  assert.equal(ESTIMATE_MIN_WALLETS, 10);
  assert.equal(DEFAULT_PLAN.maxBatchSize, 50);
  assert.equal(DEFAULT_PLAN.requestsPerMinute, 60);
  assert.ok(SAMPLE_WALLETS.length * 2 <= DEFAULT_PLAN.requestsPerMinute);
});

test('both collection requests and the guide target the existing POST routes', () => {
  assert.equal(
    collection.info.schema,
    'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
  );
  assert.equal(collection.item.length, 2);
  assert.equal(collection.variable.length, 1);
  assert.equal(collection.variable[0].key, 'WALLETLINK_BODY');
  const spec = readFileSync('docs-site/openapi.yaml', 'utf8');
  assert.ok(spec.includes(`- url: ${PRODUCTION_URL}/api/v1`));
  for (const [item, op] of [
    [estimate, 'estimate'],
    [batch, 'batch'],
  ] as const) {
    const { request } = item;
    const path = '/api/v1/' + op;
    assert.ok(spec.includes(`  /${op}:\n    post:`));
    assert.match(
      readFileSync(`app${path}/route.ts`, 'utf8'),
      /export async function POST\(/
    );
    assert.equal(request.url, PRODUCTION_URL + path);
    assert.equal(request.method, 'POST');
    assert.deepEqual(request.auth, { type: 'noauth' });
    assert.deepEqual(request.header, [
      { key: 'Content-Type', value: 'application/json' },
    ]);
    assert.equal(request.body.mode, 'raw');
    assert.equal(request.body.raw, '{{WALLETLINK_BODY}}');
    for (const language of ['Python', 'curl', 'TypeScript'] as const) {
      assert.ok(requestExample(language, op, true).code.includes(path));
    }
  }
});

// Run the shipped scripts with placeholder values. No HTTP implementation
// or real environment is exposed to the collection.
function prepare(item: typeof batch, env: Record<string, string>) {
  const headers: Record<string, string> = {};
  let skipped = false;
  let stopped = false;
  const pm = {
    environment: {
      get: (k: string) => env[k],
      set: (k: string, v: string) => {
        env[k] = v;
      },
    },
    request: {
      headers: {
        upsert: ({ key, value }: { key: string; value: string }) => {
          headers[key] = value;
        },
      },
    },
    execution: {
      skipRequest: () => {
        skipped = true;
      },
      setNextRequest: (next: unknown) => {
        stopped = next === null;
      },
    },
  };
  assert.equal(item.event.length, 1);
  const [event] = item.event;
  assert.equal(event.listen, 'prerequest');
  runInNewContext(event.script.exec.join('\n'), { pm }, { timeout: 1000 });
  return { headers, skipped, stopped };
}

test('the runner stops after the estimate and only an explicit batch gets credentials', () => {
  const auth = { WALLETLINK_API_KEY: 'offline-placeholder' };
  const id = '0912689e-ae52-46c3-a257-383a56ad16d6';
  assert.equal(prepare(estimate, {}).skipped, true);
  assert.deepEqual(prepare(estimate, auth), {
    headers: { Authorization: 'Bearer offline-placeholder' },
    skipped: false,
    stopped: true,
  });
  for (const env of [
    auth,
    { ...auth, WALLETLINK_BATCH_ID: 'yes' },
    { WALLETLINK_BATCH_ID: id },
  ]) {
    const blocked = prepare(batch, env);
    assert.equal(blocked.skipped, true);
    assert.deepEqual(blocked.headers, {});
  }
  const approved = { ...auth, WALLETLINK_BATCH_ID: id };
  const manual = prepare(batch, approved);
  assert.equal(manual.skipped, false);
  assert.deepEqual(manual.headers, {
    Authorization: 'Bearer offline-placeholder',
    'Idempotency-Key': id,
  });
  assert.equal(prepare(batch, approved).skipped, true);
});

test('the estimate request panel and schema match the local starter', () => {
  const mdx = readFileSync('docs-site/api-reference/estimate.mdx', 'utf8');
  const panel = mdx.split('<RequestExample>')[1].split('</RequestExample>')[0];
  const snippets = Array.from(
    panel.matchAll(/^\x60{3}(\w+) [^\n]+\n([\s\S]*?)^\x60{3}$/gm)
  );
  assert.deepEqual(
    snippets.map((m) => m[1]),
    ['bash', 'python', 'javascript', 'php', 'go', 'java', 'ruby']
  );
  for (const [, , code] of snippets) {
    assert.ok(code.includes(estimate.request.url));
    assert.ok(code.includes('WALLETLINK_API_KEY'));
    assert.match(code, /Authorization/);
    assert.match(code, /Bearer /);
    assert.doesNotMatch(code, /\/batch|<string>/);
  }
  assert.ok(snippets[0][2].includes('WALLETLINK_API_KEY:?'));
  const schema = readFileSync('docs-site/openapi.yaml', 'utf8')
    .split('#/components/schemas/EstimateRequest')[1]
    .split('responses:')[0];
  assert.deepEqual(schema.match(/0x[a-f0-9]{40}/g), SAMPLE_WALLETS);
});

test('the standalone Postman download is the exact same uncredentialed file', async () => {
  const { GET, dynamic } =
    await import('../app/wallet-to-social-api/walletlink.postman_collection.json/route');
  assert.equal(dynamic, 'force-static');
  const reply = GET();
  assert.equal(
    reply.headers.get('Content-Type'),
    'application/json; charset=utf-8'
  );
  assert.equal(
    reply.headers.get('Content-Disposition'),
    'attachment; filename="walletlink.postman_collection.json"'
  );
  assert.equal(
    await reply.text(),
    readFileSync(kit + '/walletlink.postman_collection.json', 'utf8')
  );
});
