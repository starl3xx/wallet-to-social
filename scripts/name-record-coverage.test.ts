import assert from 'node:assert/strict';
import test from 'node:test';
import { id } from 'ethers';
import { dailyCoverage } from '../lib/name-record-coverage';

const date = Date.UTC(2026, 11, 27);
const [twitter, x, fc, github] = [
  'com.twitter',
  'com.x',
  'xyz.farcaster',
  'com.github',
].map(id);
const log = (name: string, key: string) => ({
  topics: [id('test event'), id(name), key],
  blockNumber: '0x1',
  data: 'do not retain this record',
});

test('the Base count deduplicates across windows and never emits a survey record', async () => {
  const survey = dailyCoverage('base', date)!;
  let calls = 0;
  const result = await survey.read([twitter], async (keys) => {
    calls++;
    assert.deepEqual(keys, [twitter, x, fc]);
    return [log('a', x), log('a', fc), log('b', twitter), log('c', fc)];
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, [log('b', twitter)]);
  assert.deepEqual(
    await survey.read([twitter], async () => [
      log('a', x),
      log('d', x),
      log('c', fc),
      log('a', twitter),
    ]),
    [log('a', twitter)]
  );
  assert.deepEqual(survey.summary(), {
    twitterNodes: 2,
    xNodes: 2,
    xWithoutTwitter: 1,
    farcasterNodes: 2,
    farcasterWithoutX: 1,
  });
});

test('ENS keeps GitHub, does not request Farcaster and never treats a GitHub write as an X write', async () => {
  const survey = dailyCoverage('ens', date)!;
  const result = await survey.read([twitter, github], async (keys) => {
    assert.deepEqual(keys, [twitter, github, x]);
    return [log('one', github), log('one', x), log('two', twitter)];
  });
  assert.deepEqual(result, [log('one', github), log('two', twitter)]);
  assert.deepEqual(survey.summary(), {
    twitterNodes: 1,
    xNodes: 1,
    xWithoutTwitter: 1,
  });
});

test('a refusal discards partial metrics and falls back once, keeping primary failures visible', async () => {
  const survey = dailyCoverage('base', date)!;
  await survey.read([twitter], async () => [log('partial', x)]);
  const calls: string[][] = [];
  const result = await survey.read([twitter], async (keys) => {
    calls.push(keys);
    if (keys.length > 1) throw new Error('range refused');
    return [log('ok', twitter)];
  });
  assert.deepEqual(calls, [[twitter, x, fc], [twitter]]);
  assert.deepEqual(result, [log('ok', twitter)]);
  assert.deepEqual(survey.summary(), { skipped: 'unavailable' });
  await assert.rejects(
    survey.read([twitter], async (keys) => {
      assert.deepEqual(keys, [twitter]);
      throw new Error('ordinary failure');
    }),
    /ordinary failure/
  );
});

test('a busy response is re-read without extra topics and is never reported as zero', async () => {
  const survey = dailyCoverage('base', date)!;
  const result = await survey.read([twitter], async (keys) =>
    keys.length > 1
      ? Array(5000).fill(log('busy', fc))
      : [log('original', twitter)]
  );
  assert.deepEqual(result, [log('original', twitter)]);
  assert.deepEqual(survey.summary(), { skipped: 'busy' });
});

test('the extra topics turn off automatically, even on a delayed deployment', () => {
  const cutoff = Date.UTC(2027, 0, 24);
  assert.ok(dailyCoverage('base', cutoff - 1));
  assert.equal(dailyCoverage('base', cutoff), undefined);
  assert.equal(dailyCoverage('ens', cutoff + 1), undefined);
});
