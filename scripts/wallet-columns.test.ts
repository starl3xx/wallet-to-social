import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { prepareBatch, SAMPLE_WALLETS } from '../lib/batch-example';
import { parseCSV, parseWalletTable, type ParsedFile } from '../lib/csv-parser';
import { parseFile } from '../lib/file-parser';

function choose(file: ParsedFile) {
  assert('columns' in file);
  assert(!('rows' in file));
  return file;
}

test('Dune CSV exposes both choices before passing any addresses to the guide', async () => {
  const csv = readFileSync('public/examples/dune-holders.csv', 'utf8');
  const input = new File([csv], 'holders.CSV');
  const { columns, select } = choose(await parseFile(input));
  assert.deepEqual(
    columns.map(({ label, valid, distinct }) => [label, valid, distinct]),
    [
      ['token_address', 12, 1],
      ['holder_address', 12, 10],
    ]
  );
  assert.deepEqual(columns[1].examples, ['0x0000…00a1', '0x0000…00a2']);
  assert.equal(select(0).rows.length, 1);
  const { rows, headers } = select(1);
  assert.deepEqual(headers, ['token_address', 'balance']);
  assert.deepEqual(
    rows.slice(0, 2).map((row) => row.balance),
    ['11', '12']
  );
  assert.deepEqual(
    JSON.parse(prepareBatch(rows.map((row) => row.wallet))!.body),
    { wallets: SAMPLE_WALLETS }
  );
  assert.ok(select(2).error);
});

test('a sparse recipient column still gets a choice and skips invalid cells', () => {
  const [a, b, c] = SAMPLE_WALLETS;
  const { columns, select } = choose(
    parseCSV(`sender,recipient,note\n${a},,"a,b"\n${b},${a},ok\n${c},bad,skip`)
  );
  assert.deepEqual(
    columns.map((col) => col.valid),
    [3, 1]
  );
  assert.deepEqual(select(1).rows, [{ wallet: a, sender: b, note: 'ok' }]);
  assert.equal(select(0).rows[0].note, 'a,b');
});

test('a token address labeling a balance column is not an import candidate', () => {
  const [a, b, token] = SAMPLE_WALLETS;
  const table = [
    ['holder_address', token, 'tier'],
    [a, '25', 'silver'],
    [b, '75', 'gold'],
  ];
  for (const file of [
    parseCSV(table.map((row) => row.join(',')).join('\n')),
    parseWalletTable(table, 'spreadsheet'),
  ]) {
    assert('rows' in file);
    assert.deepEqual(file.headers, [token, 'tier']);
    assert.deepEqual(file.rows, [
      { wallet: a, [token]: '25', tier: 'silver' },
      { wallet: b, [token]: '75', tier: 'gold' },
    ]);
  }
  const pair = choose(
    parseCSV(`${token},sender,recipient\n8,${a},${b}\n9,${b},${a}`)
  );
  assert.deepEqual(
    pair.columns.map((col) => col.label),
    ['sender', 'recipient']
  );
  assert.equal(pair.select(2).rows[0][token], '8');
});

test('headerless lists keep addresses that occur only in the first row', () => {
  const [a, b] = SAMPLE_WALLETS;
  for (const text of [
    `${a},${b}`,
    `${a},\n,${b}`,
    `${a},N/A\n,${b}`,
    `${a},7\n,${b}`,
  ]) {
    const pair = choose(parseCSV(text));
    assert.deepEqual(
      pair.columns.map((col) => col.label),
      ['A', 'B']
    );
    assert.equal(pair.select(0).rows[0].wallet, a);
    assert.equal(pair.select(1).rows[0].wallet, b);
  }
  const one = parseCSV(a);
  assert('rows' in one);
  assert.deepEqual(one.rows, [{ wallet: a }]);
});

test('Excel cells and headerless CSV preserve row one and handle duplicate names safely', () => {
  const [a, b] = SAMPLE_WALLETS;
  const pair = choose(parseCSV(`${a},\n${b},${a}`));
  assert.equal(pair.select(0).rows[0].wallet, a);
  assert.equal(pair.columns[1].label, 'B');
  const sheet = choose(
    parseWalletTable(
      [
        ['wallet', 'wallet', 'balance', 'balance', '__proto__'],
        [a, b, 0, 200, null],
      ],
      'spreadsheet'
    )
  );
  const chosen = sheet.select(1);
  assert.deepEqual(chosen.rows, [
    { wallet: b, 'wallet (A)': a, balance: '0', 'balance (D)': '200' },
  ]);
  assert.equal(sheet.select(0).rows[0].wallet, a);
  assert(!chosen.headers.includes('__proto__'));
});

test('a single address column stays automatic, invalid and empty uploads stay errors', () => {
  const [a, b] = SAMPLE_WALLETS;
  const result = parseCSV(`wallet,wallet\n${a},bad\n${b},bad`);
  assert('rows' in result);
  assert.deepEqual(
    result.rows.map((row) => row.wallet),
    [a, b]
  );
  for (const input of ['', 'nothing,here', 'wallet\n0x123']) {
    const result = parseCSV(input);
    assert('error' in result && result.error);
  }
});
