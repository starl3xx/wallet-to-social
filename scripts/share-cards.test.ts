import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cards, shareImage, type ShareCard } from '../lib/share-cards';
import { GET, generateStaticParams } from '../app/share/[card]/route';

test('each card has a static route and alternative text for its own facts', async () => {
  const params = generateStaticParams();
  assert.equal(params.length, 6);
  assert.equal(new Set(params.map((p) => p.card)).size, params.length);
  for (const key of Object.keys(cards) as ShareCard[]) {
    const { url, alt } = shareImage(key);
    if (key !== 'home')
      assert.ok(params.some((p) => '/share/' + p.card === url));
    for (const [n, label] of cards[key].facts)
      assert.ok(alt.includes(n + ' ' + label));
    assert.doesNotMatch(alt, /never inferred|14%|𝕏/i);
  }
  const bad = await GET(new Request('http://localhost/share/bad.png'), {
    params: Promise.resolve({ card: 'bad.png' }),
  });
  assert.equal(bad.status, 404);
});

test('share examples agree with their dated CSV and synthetic holder list', () => {
  const lines = (name: string) =>
    readFileSync('public/' + name, 'utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split(','));
  const holders = lines('examples/dune-holders.csv');
  assert.equal(holders.length, cards.api.facts[0][0]);
  assert.equal(
    new Set(holders.map((row) => row[1].toLowerCase())).size,
    cards.api.facts[1][0]
  );
  const [all, without] = lines('research/2026-12-21/holder-matches.csv').filter(
    (row) => row[1] === 'Base'
  );
  const key = 'base-2026-12-21';
  assert.deepEqual(
    cards[key].facts.map((f) => f[0]),
    [Number(all[4]).toLocaleString('en-US'), all[7] + '%', without[7] + '%']
  );
  assert.ok(
    readFileSync('docs-site/concepts/coverage.mdx', 'utf8').includes(
      shareImage(key).url
    )
  );
  // Mintlify drops custom tags declared only in page frontmatter.
  const config = JSON.parse(readFileSync('docs-site/docs.json', 'utf8'));
  const study = config.seo.paths.find(
    (entry: { path: string }) => entry.path === 'concepts/coverage'
  );
  for (const tag of ['og:image:alt', 'twitter:image:alt']) {
    const alt = study.metatags[tag];
    for (const [value] of cards[key].facts) assert.ok(alt.includes(value));
    assert.equal(config.seo.metatags?.[tag], undefined);
  }
});
