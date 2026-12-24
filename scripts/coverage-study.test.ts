import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BENCHMARK_COLLECTIONS,
  SAMPLE_COLLECTIONS,
} from './benchmark-collections';
import {
  CHAIN_MATCH_RATES,
  CHAIN_MATCH_RATES_MEASURED_ON,
  CHAIN_MATCH_RATE_OVERALL_PCT,
} from '../lib/public-figures';

const date = '2026-12-21';
const root = `public/research/${date}/`;
const csv = (name: string) =>
  readFileSync(root + name, 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((row) => row.split(','));
const rows = csv('holder-matches.csv');
const full = rows.filter((row) => row[2] === 'full');

test('published study totals are additive only across the full chain rows', () => {
  assert.equal(rows.length, 5);
  assert.equal(full.length, 3);
  for (const row of rows) {
    assert.equal(row.length, 11);
    assert.equal(row[0], date);
    assert.equal(row[10], 'https://docs.walletlink.social/concepts/coverage');
  }
  const pooled = rows.find((row) => row[2] === 'pooled')!;
  for (const field of [3, 4]) {
    assert.equal(
      full.reduce((sum, row) => sum + Number(row[field]), 0),
      Number(pooled[field])
    );
  }
  assert.deepEqual(pooled.slice(3, 8), ['44', '195863', '', '', '25.4']);
  const sample = csv('collections.csv');
  assert.equal(sample.length, 44);
  for (const [, chain, , count] of full) {
    assert.equal(
      sample.filter((row) => row[1] === chain).length,
      Number(count)
    );
  }
  // Dated files remain valid when live stats move on to a new study.
  if (CHAIN_MATCH_RATES_MEASURED_ON !== date) return;
  assert.equal(Number(pooled[7]), CHAIN_MATCH_RATE_OVERALL_PCT);
  const names = {
    base: 'Base',
    ethereum: 'Ethereum',
    robinhood: 'Robinhood Chain',
  };
  for (const [chain, rate] of Object.entries(CHAIN_MATCH_RATES)) {
    const row = full.find(
      (row) => row[1] === names[chain as keyof typeof names]
    )!;
    assert.deepEqual(row.slice(3, 8).map(Number), Object.values(rate));
  }
  assert.deepEqual(
    sample,
    BENCHMARK_COLLECTIONS.map((c) => [
      date,
      names[c.chain as keyof typeof names],
      c.name,
      SAMPLE_COLLECTIONS.includes(c) ? 'august_panel' : 'december_addition',
    ])
  );
});

test('the two Base bars use the same scale, with missing data left blank', () => {
  const base = full.find((row) => row[1] === 'Base')!;
  const without = rows.find(
    (row) => row[2] === 'excluding_highest_farcaster_native'
  )!;
  assert.deepEqual(without.slice(1, 8), [
    'Base',
    'excluding_highest_farcaster_native',
    '7',
    '',
    '',
    '',
    '26.0',
  ]);
  const svg = readFileSync(root + 'holder-matches.svg', 'utf8');
  const widths = [
    ...svg.matchAll(/<rect x="28" y="\d+" width="([\d.]+)"/g),
  ].map((m) => Number(m[1]));
  assert.equal(widths.length, 4);
  assert.equal(widths[0], widths[2]);
  for (const [i, row] of [base, without].entries()) {
    assert.ok(svg.includes('>' + row[7] + '%</text>'));
    assert.equal(
      ((widths[i * 2 + 1] * 100) / widths[i * 2]).toFixed(1),
      row[7]
    );
  }
  assert.ok(
    svg.includes((Number(base[7]) - Number(without[7])).toFixed(1) + ' points')
  );
  assert.doesNotMatch(svg, /<script|href=|0x[a-f0-9]{40}/i);
});
