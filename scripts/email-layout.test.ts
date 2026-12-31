// Pure rendering checks. Never call a sender or use customer tokens.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLifecycleEmailHtml, getMagicLinkEmailHtml } from '../lib/email';
import { contentFor, WELCOME_EMAILS } from '../lib/welcome-sequence';

import { MAILING_ADDRESS } from '../lib/site-url';

function inspect(html: string) {
  assert.ok(html.includes(MAILING_ADDRESS));
  assert.equal(html.match(/<h1\b/g)?.length, 1);
  assert.match(html, /alt="" width="32"/);
  const withoutImages = html.replace(/<img .*?>/g, '').replace(/<[^>]*>/g, '');
  assert.match(withoutImages, /walletlink\.social/);
  assert.doesNotMatch(html, /<script|@font-face|<form|<svg/);
  return Array.from(html.matchAll(/<a href="([^"]+)"/g), (m) =>
    m[1].replaceAll('&amp;', '&')
  );
}

test('every welcome branch keeps the intended CTA and signed unsubscribe URL', () => {
  const unsub = 'https://example.test/unsubscribe?e=example&t=signature';
  for (const holdsCredits of [false, true]) {
    for (const step of WELCOME_EMAILS) {
      const message = contentFor(step, { holdsCredits });
      const html = getLifecycleEmailHtml(message, unsub);
      assert.deepEqual(inspect(html), [message.button.url, unsub]);
      assert.ok(html.includes(message.subject + '</h1>'));
      assert.ok(html.includes(message.button.label + '</a>'));
      assert.ok(html.includes(message.footnote));
      assert.match(html, /Unsubscribe from emails like this/);
      assert.doesNotMatch(html, /\*\*/);
    }
  }
});

test('transactional link and copyable fallback retain the same token and destination', () => {
  const url =
    'https://example.test/api/auth/verify?token=test&next=%2Fdashboard';
  const login = getMagicLinkEmailHtml(url);
  assert.deepEqual(inspect(login), [url, url]);
  assert.match(login, /15 minutes/);
  assert.ok(login.includes('>' + url.replace('&', '&amp;') + '</a>'));
  assert.doesNotMatch(login, /unsubscribe/i);
  const receipt = getMagicLinkEmailHtml(url, {
    subject: 'Your <example> & test pack',
    intro: 'Use your 100 matches.',
    button: 'Sign in to use your credits',
    footnote: 'Write to help@example.test.',
  });
  assert.deepEqual(inspect(receipt), [url, url]);
  assert.match(receipt, /&lt;example&gt; &amp; test pack/);
  assert.match(receipt, /Sign in to use your credits/);
  assert.doesNotMatch(receipt, /<example>|unsubscribe/i);
});
