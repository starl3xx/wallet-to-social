import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCheck } from '../lib/handle-check';
import { shareImage } from '../lib/share-cards';

const when = '2026-12-01T12:00:00.000Z';

test('a stored username status never claims wallet-specific evidence', () => {
  for (const [status, state] of [
    ['live', 'live'],
    ['unavailable', 'suspended'],
    ['not_found', 'unclaimed'],
  ]) {
    // A check can outlive the last wallet carrying the handle.
    for (const wallets of [0, 3]) {
      const answer = handleCheck('example', {
        wallets,
        status,
        checked_at: when,
      });
      assert.equal(answer.state, state);
      assert.equal(answer.checkedAt, when);
      assert.equal(answer.wallets, wallets);
      assert.doesNotMatch(
        answer.label + answer.detail,
        /same account|owner attested|reassigned/i
      );
      if (state === 'suspended') assert.match(answer.label, /unavailable/i);
    }
  }
  assert.doesNotMatch(shareImage('check').alt, /reassigned/i);
});

test('a suppressed answer is indistinguishable from an absent record', () => {
  const unknown = handleCheck('example');
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.wallets, 0);
  assert.equal(unknown.checkedAt, null);
  assert.deepEqual(
    handleCheck('example', { wallets: 0, status: null, checked_at: null }),
    unknown
  );
  const unchecked = handleCheck('example', {
    wallets: 2,
    status: null,
    checked_at: null,
  });
  assert.equal(unchecked.state, 'unchecked');
  assert.equal(unchecked.checkedAt, null);
  assert.equal(unchecked.wallets, 2);
});
