import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getPostBySlug } from '../lib/blog';
import { prepareBatch, SAMPLE_WALLETS } from '../lib/batch-example';
import { parseCSV } from '../lib/csv-parser';

const example = (ext: string) =>
  readFileSync('public/examples/nft-holders.' + ext, 'utf8');
const zero = '0x' + '0'.repeat(40);
const contract = '0x' + 'f'.repeat(40);

// Run the downloadable query itself. Only Dune's typed date, varbinary
// literals and template parameters need adaptation for SQLite.
function fixture(t: import('node:test').TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`ATTACH ':memory:' AS nft;
    CREATE TABLE nft.transfers (
      blockchain TEXT, contract_address TEXT, token_standard TEXT, block_month TEXT,
      block_number INTEGER, token_id INTEGER, "from" TEXT, "to" TEXT
    )`);
  const insert = db.prepare(
    'INSERT INTO nft.transfers VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const query = db.prepare(
    example('sql')
      .replace("DATE '{{first_month}}'", "'2026-12-01'")
      .replace('{{contract_address}}', "'" + contract + "'")
      .replace('{{snapshot_block}}', '?')
      .replace(zero, "'" + zero + "'")
  );
  return {
    transfer(
      block: number,
      token: number,
      from: string,
      to: string,
      options: {
        chain?: string;
        collection?: string;
        standard?: string;
        month?: string;
      } = {}
    ) {
      insert.run(
        options.chain ?? 'ethereum',
        options.collection ?? contract,
        options.standard ?? 'erc721',
        options.month ?? '2026-12-01',
        block,
        token,
        from,
        to
      );
    },
    holders(block: number) {
      return query
        .all(block)
        .map(
          ({ holder_address, nft_count }) =>
            [String(holder_address), Number(nft_count)] as const
        );
    },
  };
}

test('a fixed block excludes former holders, burns and out-of-scope events', (t) => {
  const { transfer, holders } = fixture(t);
  const former = '0x' + 'b'.repeat(40);
  const burned = '0x' + 'c'.repeat(40);
  const [first, second, third] = SAMPLE_WALLETS;
  [...SAMPLE_WALLETS, former, burned].forEach((wallet, i) =>
    transfer(i + 1, i + 1, zero, wallet)
  );
  transfer(13, 11, former, first);
  transfer(14, 12, burned, zero);
  transfer(15, 2, second, second);
  transfer(16, 3, third, former);
  transfer(8, 1, zero, former, { chain: 'base' });
  transfer(8, 1, zero, former, { collection: second });
  transfer(8, 1, zero, former, { standard: 'erc1155' });
  transfer(1, 1, zero, former, { month: '2026-11-01' });
  assert.deepEqual(holders(0), []);
  assert.equal(holders(12).length, 12);
  assert.equal(holders(13).length, 11);
  const rows = holders(15);
  assert.deepEqual(holders(14), rows);
  assert.equal(rows.length, 10);
  assert.equal(
    rows.reduce((n, [, count]) => n + count, 0),
    11
  );
  assert.equal(new Map(holders(16)).get(former), 1);
  assert.ok(!new Map(holders(16)).has(third));
  assert.equal(
    ['holder_address,nft_count', ...rows.map((row) => row.join(',')), ''].join(
      '\n'
    ),
    example('csv')
  );
});

test('the query agrees with per-token ownership across 200 seeded blocks', (t) => {
  const { transfer, holders } = fixture(t);
  const owners = new Map<number, string>();
  let seed = 421;
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  for (let block = 1; block <= 200; block++) {
    const token = pick(25);
    const from = owners.get(token) ?? zero;
    const to =
      SAMPLE_WALLETS[pick(SAMPLE_WALLETS.length + Number(from !== zero))] ??
      zero;
    transfer(block, token, from, to, {
      standard: block % 2 ? 'ERC-721' : 'erc721',
    });
    if (to === zero) owners.delete(token);
    else owners.set(token, to);
    const counts = new Map<string, number>();
    for (const owner of owners.values())
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
    assert.deepEqual(new Map(holders(block)), counts, 'block ' + block);
  }
});

test('the holder guide links to a sample that prepares the starter wallets', () => {
  const guide = getPostBySlug('nft-collection-wallet-identity-guide');
  assert.ok(guide);
  for (const path of [
    '/examples/nft-holders.sql',
    '/examples/nft-holders.csv',
    '/wallet-to-social-api#prepare',
    '/#bulk-lookup',
    '/blog/dune-to-dms',
  ]) {
    assert.ok(
      guide.html.includes('href="https://walletlink.social' + path + '"'),
      path
    );
  }
  const input = parseCSV(example('csv'));
  assert.ok('rows' in input);
  assert.deepEqual(input.headers, ['nft_count']);
  const batch = prepareBatch(input.rows.map((row) => row.wallet));
  assert.ok(batch);
  assert.deepEqual(JSON.parse(batch.body), { wallets: SAMPLE_WALLETS });
});
