import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ClaimPage, { metadata } from '@/app/claim/page';
import { AuthProvider } from '@/components/AuthProvider';
import { shareImage } from '@/lib/share-cards';

const html = renderToStaticMarkup(
  createElement(AuthProvider, null, ClaimPage().props.children)
);
const url = 'https://walletlink.social/claim';

test('commercial use and withdrawal are visible before signing, outside disclosures', () => {
  const control = html.indexOf('Start a claim');
  assert.ok(control > 0);
  const before = html.slice(0, control);
  assert.doesNotMatch(before, /<details/);
  for (const fact of [
    'an index we sell',
    'paid API',
    'CSV',
    'no access to your X account',
    'withdraw here',
    'same Walletlink account and wallet',
  ]) {
    assert.ok(before.includes(fact), fact);
  }
  assert.match(html, /record the disagreement/);
  assert.match(html, /Withdraw instead/);
  assert.doesNotMatch(html, /correct the record|you can correct it/i);
});

test('the public invitation is optional and contains only the clean claim link', () => {
  const section = html.indexOf('id="community"');
  assert.ok(section > html.indexOf('Start a claim'));
  const message = html
    .slice(section)
    .match(/<blockquote[^>]*>(.*?)<\/blockquote>/)?.[1];
  assert.ok(message);
  assert.deepEqual(message.match(/https?:\/\/\S+/g), [url]);
  assert.doesNotMatch(message, /0x[a-f0-9]{40}|@|utm_|credits|matches/i);
  assert.match(message, /optional.*paid API.*CSV.*withdraw/);
  assert.match(html.slice(section), /Copy invitation/);
});

test('claim links unfurl with the claim card, including on X', () => {
  assert.equal(metadata.alternates?.canonical, url);
  assert.equal(metadata.openGraph?.url, url);
  for (const preview of [metadata.openGraph, metadata.twitter]) {
    assert.deepEqual(preview?.images, [shareImage('claim')]);
    assert.match(String(preview?.description), /commercial index/);
  }
});
