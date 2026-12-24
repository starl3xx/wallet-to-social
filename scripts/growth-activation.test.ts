import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { activationQuery, activationTable } from './growth-activation';

function report(args: string[], env: Record<string, string> = {}) {
  // No inherited credentials, .env file or network access needed.
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/growth-report.ts', ...args],
    {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, NODE_ENV: 'test', ...env },
    }
  );
}

test('the public path stays separate and private mode refuses CI before database access', () => {
  const regular = report([], { CI: 'true' });
  assert.match(regular.stdout, /# Growth report, .*\n\n\*\*No database/);
  assert.doesNotMatch(regular.stdout, /activation/i);
  for (const flag of ['CI', 'GITHUB_ACTIONS', 'GITHUB_STEP_SUMMARY']) {
    const blocked = report(['--private-activation'], { [flag]: '1' });
    assert.equal(blocked.status, 1);
    assert.equal(blocked.stdout, '');
    assert.match(blocked.stderr, /local only/);
  }
});

test('rejects invalid or future dates and never substitutes zero for missing data', () => {
  for (const args of [
    ['2026-02-30'],
    ['2100-01-01'],
    ['today'],
    ['2025-01-01', 'extra'],
  ]) {
    const invalid = report(['--private-activation', ...args]);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /valid UTC cutoff/);
  }
  assert.match(
    report(['--private-activation']).stderr,
    /requires a local DATABASE_URL/
  );
  assert.throws(() => activationTable([]), /Inconsistent/);
});

// An isolated Unix socket and synthetic columns only. Even a reference to
// email, API key material, wallet payloads or credits_used fails this query.
test('mature cohorts, overlapping routes, completions and returns in PostgreSQL', (t) => {
  const dir = mkdtempSync('/tmp/wl-activation-');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    LC_ALL: 'C',
    HOME: dir,
    PGDATA: join(dir, 'data'),
  };
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(
    'initdb',
    ['-U', 'fixture', '-A', 'trust', '--no-locale', '-E', 'UTF8'],
    { env }
  );
  execFileSync(
    'pg_ctl',
    [
      '-w',
      '-l',
      join(dir, 'postgres.log'),
      '-o',
      `-F -k ${dir} -c listen_addresses=''`,
      'start',
    ],
    { env }
  );
  const query = `
    PREPARE activation(date) AS SELECT jsonb_agg(r) FROM (${activationQuery}) r;
    BEGIN READ ONLY;
    EXECUTE activation('2027-01-29');
    COMMIT;
  `;
  let output;
  try {
    output = execFileSync(
      'psql',
      [
        '-XqAt',
        '-v',
        'ON_ERROR_STOP=1',
        '-h',
        dir,
        '-U',
        'fixture',
        'postgres',
      ],
      {
        env,
        encoding: 'utf8',
        input: `
        SET TIME ZONE 'America/Chicago';
        CREATE TEMP TABLE users AS
          SELECT n, gen_random_uuid() AS id, joined::timestamp AS created_at,
                 CASE WHEN n = 9 THEN 'x402' END AS origin
          FROM (VALUES
            (1,'2026-11-27'), (2,'2026-12-24 23:59:59'),
            (3,'2026-12-25'), (4,'2027-01-21 23:59:59.999'),
            (5,'2027-01-01'), (6,'2027-01-02'), (7,'2027-01-03'), (8,'2027-01-04'),
            (9,'2027-01-03'), (10,'2027-01-22'), (11,'2026-11-26 23:59:59')
          ) u(n,joined);
        CREATE TEMP TABLE lookup_jobs AS
          SELECT job, gen_random_uuid() AS id, u.id::text AS user_id,
                 jsonb_build_object('inputSource', source) AS options, processed_count,
                 status, u.created_at + submitted::interval AS created_at,
                 u.created_at + finished::interval AS completed_at
          FROM (VALUES
            (1,1,'file_upload',10,'completed','0h','1h'),
            (2,1,'text_input',9,'completed','26h','27h'),
            (3,1,'starter_collection',100,'completed','27h','28h'),
            (4,2,'api',50,'completed','167h','168h'),
            (5,3,'contract_import',10,'completed','0h','1h'),
            (6,3,'api',1,'completed','2h','3h'),
            (7,5,'starter_collection',500,'completed','0h','1h'),
            (8,5,'seed_cron',100,'completed','0h','1h'),
            (9,5,'file_upload',20,'completed','-1h','1h'),
            (10,5,'file_upload',20,'completed','2h','168h'),
            (11,5,'file_upload',20,'pending','2h',NULL),
            (12,6,'api',1,'completed','0h','1h'),
            (13,7,'text_input',10,'completed','0h','1h'),
            (14,7,'text_input',10,'completed','22h','24:59:59'),
            (15,7,'starter_collection',20,'completed','26h','27h'),
            (16,8,'api',20,'failed','0h','1h'),
            (17,5,NULL,10,'completed','0h','2h'),
            (18,NULL,'api',20,'completed','0h','1h')
          ) j(job,n,source,processed_count,status,submitted,finished)
          LEFT JOIN users u USING(n);
        CREATE TEMP TABLE api_keys AS
          SELECT n, i, gen_random_uuid() AS id, u.id AS user_id, u.created_at
          FROM users u CROSS JOIN generate_series(1,2) i;
        CREATE TEMP TABLE api_usage AS
          SELECT k.id AS api_key_id, method, endpoint, response_status, k.created_at + elapsed::interval AS created_at
          FROM (VALUES
            (2,1,'POST','/v1/estimate',200,'1h'),
            (2,1,'POST','/v1/jobs',202,'167h'),
            (2,1,'GET','/v1/jobs/{id}',200,'167:30:00'),
            (3,1,'POST','/v1/jobs',202,'2h'),
            -- One account across keys, even with multiple estimates and batches.
            (3,1,'POST','/v1/estimate',200,'4h'),
            (3,1,'POST','/v1/estimate',200,'26h'),
            (3,2,'POST','/v1/batch',200,'24h'),
            (3,2,'POST','/v1/batch',200,'25h'),
            (4,1,'GET','/v1/wallet/{address}',200,'167:59:59.999'),
            (4,1,'POST','/v1/estimate',200,'168h'),
            (5,1,'GET','/v1/wallet/{address}',404,'1h'),
            (5,1,'POST','/v1/estimate',200,'1h'),
            (5,1,'POST','/v1/batch',429,'2h'),
            (5,1,'GET','/v1/batch',200,'1h'),
            (5,1,'POST','/v1/batch',200,'-1s'),
            (5,1,'POST','/v1/batch',200,'168h'),
            (6,1,'POST','/v1/estimate',429,'1h'),
            -- An earlier batch and a tie do not establish a later batch.
            (7,1,'POST','/v1/batch',200,'2h'),
            (7,1,'POST','/v1/estimate',200,'3h'),
            (7,2,'POST','/v1/batch',200,'3h'),
            (8,1,'POST','/v1/jobs',202,'0h'),
            (8,1,'POST','/v1/estimate',200,'1h'),
            (9,1,'POST','/v1/batch',200,'1h'),
            (10,1,'POST','/v1/batch',200,'1h'),
            (11,1,'POST','/v1/batch',200,'1h')
          ) a(n,i,method,endpoint,response_status,elapsed)
          JOIN api_keys k USING(n,i);
        CREATE TEMP TABLE credit_ledger AS
          SELECT u.id AS user_id, j.id AS job_id, matches, paid_from, u.created_at + elapsed::interval AS created_at
          FROM (VALUES
            (1,1,2,'free','30min'), (1,1,3,'unlock','27h'), (1,3,8,'lots','28h'),
            (3,5,1,'free','30min'), (3,NULL,1,'lots','24:30:00'),
            (4,NULL,0,'free','1h'), (4,NULL,1,'free','168h'),
            (5,7,1,'lots','1h'), (6,12,1,'lots','30min'),
            (7,13,1,'legacy','1h'), (7,15,1,'free','27h')
          ) l(n,job,matches,paid_from,elapsed)
          JOIN users u USING(n) LEFT JOIN lookup_jobs j USING(job);
        ${query}
        DELETE FROM users;
        BEGIN READ ONLY;
        EXECUTE activation('2027-01-29');
        COMMIT;
      `,
      }
    );
  } finally {
    execFileSync('pg_ctl', ['-w', '-m', 'fast', 'stop'], { env });
  }
  const [cohorts, empty] = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(cohorts, [
    {
      start_day: '2026-12-25',
      end_day: '2027-01-21',
      signups: 6,
      activated: 4,
      own_list: 2,
      api: 4,
      both: 2,
      sync: 3,
      estimated: 4,
      batch: 2,
      estimate_then_batch: 1,
      submitted: 2,
      completed_job: 2,
      submission_only: 1,
      completion_only: 1,
      original: 4,
      demo: 2,
      repeated: 1,
      debited: 2,
      repeat_debit: 1,
    },
    {
      start_day: '2026-11-27',
      end_day: '2026-12-24',
      signups: 2,
      activated: 1,
      own_list: 1,
      api: 0,
      both: 0,
      sync: 0,
      estimated: 1,
      batch: 0,
      estimate_then_batch: 0,
      submitted: 1,
      completed_job: 0,
      submission_only: 1,
      completion_only: 0,
      original: 2,
      demo: 1,
      repeated: 0,
      debited: 1,
      repeat_debit: 0,
    },
  ]);
  assert.deepEqual(activationTable(cohorts).rows[1].slice(1), [
    '4 (66.7%)',
    '1 (50.0%)',
  ]);
  assert.deepEqual(activationTable(empty).rows[1].slice(1), [
    '0 (n/a)',
    '0 (n/a)',
  ]);
  assert.throws(
    () => activationTable([{ ...cohorts[0], both: 0 }, cohorts[1]]),
    /Inconsistent/
  );
  assert.throws(
    () => activationTable([cohorts[0], { ...cohorts[1], submission_only: 0 }]),
    /Inconsistent/
  );
  assert.throws(
    () => activationTable([{ ...cohorts[0], estimated: 0 }, cohorts[1]]),
    /Inconsistent/
  );
});
