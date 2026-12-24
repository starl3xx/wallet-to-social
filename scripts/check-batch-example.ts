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
