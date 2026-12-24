// Offline checks for the resolved mail. Never call either runner or a sender.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReverseLookup } from '@/components/ReverseLookup';
import { ESTIMATE_MIN_WALLETS } from '@/lib/api-plans';
import { DEFAULT_PLAN } from '@/lib/batch-example';
import { lookupView, scheduleStarterLink } from '@/lib/lookup-view';
import {
  CREDIT_LIFETIME_MONTHS,
  FREE_MATCHES_PER_WINDOW,
  FREE_WINDOW_DAYS,
  PACK_IDS,
  PACKS,
} from '@/lib/packs';
import { PRODUCTION_URL } from '@/lib/site-url';
import { contentFor, WELCOME_EMAILS } from '@/lib/welcome-sequence';

const messages = (holdsCredits: boolean) =>
  WELCOME_EMAILS.map((email) => contentFor(email, { holdsCredits }));
const free = messages(false);
const gifted = messages(true);

test('only the surviving mount consumes a starter link', async () => {
  const runs: string[] = [];
  const cleanup = scheduleStarterLink(() => runs.push('discarded'));
  cleanup();
  scheduleStarterLink(() => runs.push('active'));
  assert.deepEqual(runs, []);
  await Promise.resolve();
  assert.deepEqual(runs, ['active']);
});

test('same-tab welcome links cover a restored job until Back or a new lookup', () => {
  for (const screen of ['complete', 'processing', 'error'] as const) {
    const restored = { screen, form: '' };
    const bulk = new URL(free[0].button.url);
    const reverse = new URL(free[3].button.url);
    const list = lookupView(restored, bulk);
    assert.deepEqual(list, { screen, form: '#bulk-lookup' });
    const handle = lookupView(list, reverse);
    assert.deepEqual(handle, { screen, form: '#reverse-lookup' });
    assert.deepEqual(lookupView(handle, { hash: '' }), restored);
    assert.equal(lookupView(restored, { hash: '#pricing' }), restored);
    assert.deepEqual(lookupView(list, { replace: 'ready' }), {
      screen: 'ready',
      form: '',
    });
    assert.deepEqual(lookupView(handle, { replace: 'complete' }), {
      screen: 'complete',
      form: '',
    });
  }
});

test('a late refusal, failure or completed merge updates only the covered screen', () => {
  for (const hash of ['#bulk-lookup', '#reverse-lookup']) {
    const covered = lookupView({ screen: 'processing', form: '' }, { hash });
    for (const screen of ['ready', 'upload', 'error', 'complete'] as const) {
      const settled = lookupView(covered, screen);
      assert.deepEqual(settled, { screen, form: hash });
      assert.deepEqual(lookupView(settled, { hash: '' }), { screen, form: '' });
    }
  }
});

test('the day-nine link lands on the handle form for both access levels', () => {
  const { hash } = new URL(free[3].button.url);
  for (const locked of [true, false]) {
    const html = renderToStaticMarkup(
      createElement(ReverseLookup, { locked, onResults: () => {} })
    );
    assert.ok(html.includes(`id="${hash.slice(1)}"`));
    assert.match(html, /<input\b/);
    assert.match(html, /Find wallets/);
  }
  for (const file of ['docs-site/quickstart.mdx', 'app/llms.txt/route.ts']) {
    assert.ok(readFileSync(file, 'utf8').includes(free[3].button.url));
  }
});

test('each welcome step has one public destination and keeps its day and key', () => {
  const targets = [
    [0, '/#bulk-lookup'],
    [2, '/wallet-to-social-api#prepare'],
    [5, '/check'],
    [9, '/#reverse-lookup'],
    [14, '/pricing'],
  ] as const;
  assert.equal(WELCOME_EMAILS.length, targets.length);
  for (const [index, [day, path]] of targets.entries()) {
    assert.equal(WELCOME_EMAILS[index].key, `welcome-${index + 1}`);
    assert.equal(WELCOME_EMAILS[index].day, day);
    for (const message of [free[index], gifted[index]]) {
      assert.equal(message.button.url, PRODUCTION_URL + path);
      assert.ok(message.button.label.trim());
      assert.doesNotMatch(
        [message.subject, ...message.paragraphs, message.footnote].join(' '),
        /https?:|mailto:|reply to/i
      );
    }
  }
});

test('the first step teaches match counting without promising paid ranking or a remaining balance', () => {
  const body = free[0].paragraphs.join(' ');
  assert.ok(body.includes(`${FREE_MATCHES_PER_WINDOW} free matches`));
  assert.ok(body.includes(`rolling ${FREE_WINDOW_DAYS}-day window`));
  assert.doesNotMatch(body, /ranked|priority score|follower counts/i);
  assert.doesNotMatch(
    gifted[0].paragraphs.join(' '),
    /free matches|free allowance|credits left/i
  );
  for (const message of [free[0], gifted[0]]) {
    assert.match(message.paragraphs.join(' '), /counts once/);
  }
});

test('a free key can estimate a default batch without a match debit', () => {
  const body = free[1].paragraphs.join(' ');
  assert.match(body, /create an API key for free/i);
  assert.ok(
    body.includes(
      `${ESTIMATE_MIN_WALLETS} to ${DEFAULT_PLAN.maxBatchSize} distinct`
    )
  );
  assert.match(body, /would_bill_estimate\.low/);
  assert.match(body, /one rate unit per address and no match credits/);
});

test('reachability and the free reverse count are distinct from paid access', () => {
  assert.match(
    free[2].paragraphs.join(' '),
    /suspended handle still counts as a match/i
  );
  assert.match(
    free[3].paragraphs.join(' '),
    /count is free.*With credits, .*addresses/i
  );
});

test('the last step compares the first two packs and keeps key creation free', () => {
  const body = free[4].paragraphs.join(' ');
  assert.match(body, /create an API key for free/i);
  assert.match(body, /app and API share your free allowance/i);
  for (const id of PACK_IDS.slice(0, 2)) {
    const pack = PACKS[id];
    assert.ok(free[4].button.label.includes(pack.name));
    assert.ok(
      body.includes(
        `${pack.name} covers ${pack.matches.toLocaleString('en-US')} matches for $${pack.priceCents / 100}`
      )
    );
  }
  assert.ok(body.includes(`${CREDIT_LIFETIME_MONTHS} months`));
});
