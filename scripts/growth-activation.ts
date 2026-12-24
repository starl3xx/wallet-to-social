import { neon } from '@neondatabase/serverless';

/**
 * Local mode of growth-report.ts. The public views intentionally have no
 * account identifiers. Join inside Postgres and return only two count rows.
 * Timestamps in these tables are UTC without a time zone. $1 is the first
 * unobserved UTC date, so the youngest signup has had a full 168 hours.
 */
export const activationQuery = `
  WITH windows(start_day) AS (VALUES ($1::date - 35), ($1::date - 63)),
  signups AS (
    SELECT w.start_day, u.id, u.created_at AS joined,
           u.created_at + interval '168 hours' AS until_at
    FROM windows w
    JOIN users u ON u.created_at >= w.start_day
                AND u.created_at < w.start_day + 28
    WHERE u.origin IS DISTINCT FROM 'x402'
  ),
  -- Only completed jobs have a result. The worker saves the final count,
  -- so even after payload cleanup we need neither wallets nor result JSON.
  jobs AS (
    SELECT s.id AS account, j.id AS job_id, j.completed_at AS at,
           CASE
             WHEN j.options->>'inputSource' = 'starter_collection' THEN 'demo'
             WHEN j.options->>'inputSource' = 'api' THEN 'async'
             WHEN j.options->>'inputSource' IN ('file_upload', 'text_input', 'contract_import')
                  AND j.processed_count >= 10 THEN 'list'
           END AS kind
    FROM lookup_jobs j
    JOIN signups s ON j.user_id = s.id::text
    WHERE j.created_at >= $1::date - 63 AND j.created_at < $1::date
      AND j.created_at >= s.joined AND j.created_at < s.until_at
      AND j.status = 'completed' AND j.completed_at >= j.created_at
      AND j.completed_at < s.until_at AND j.processed_count > 0
  ),
  events AS (
    SELECT account, at, kind FROM jobs WHERE kind IS NOT NULL
    UNION ALL
    -- The usage log has no job id. Never infer a result from a 202, a
    -- successful poll (even pending jobs return 200), or an estimate.
    SELECT s.id, a.created_at,
           CASE a.endpoint
             WHEN '/v1/jobs' THEN 'submitted'
             WHEN '/v1/estimate' THEN 'estimate'
             WHEN '/v1/batch' THEN 'batch'
             ELSE 'single'
           END
    FROM signups s
    JOIN api_keys k ON k.user_id = s.id
    JOIN api_usage a ON a.api_key_id = k.id
    WHERE a.created_at >= $1::date - 63 AND a.created_at < $1::date
      AND a.created_at >= s.joined AND a.created_at < s.until_at
      AND (a.method, a.endpoint, a.response_status) IN (
        ('GET', '/v1/wallet/{address}', 200),
        ('POST', '/v1/estimate', 200),
        ('POST', '/v1/batch', 200),
        ('POST', '/v1/jobs', 202)
      )
  ),
  activity AS (
    SELECT account,
           bool_or(kind = 'list') AS own_list,
           bool_or(kind = 'demo') AS demo,
           bool_or(kind = 'submitted') AS submitted,
           bool_or(kind = 'async') AS completed_job,
           min(at) FILTER (WHERE kind = 'estimate') AS first_estimate,
           max(at) FILTER (WHERE kind = 'batch') AS last_batch,
           bool_or(kind IN ('single', 'batch')) AS sync,
           min(at) FILTER (WHERE kind IN ('list', 'async', 'single', 'batch')) AS first_result,
           max(at) FILTER (WHERE kind IN ('list', 'async', 'single', 'batch')) AS last_result
    FROM events
    GROUP BY account
  )
  SELECT to_char(w.start_day, 'YYYY-MM-DD') AS start_day,
         to_char(w.start_day + 27, 'YYYY-MM-DD') AS end_day,
         count(s.id)::int AS signups,
         count(a.first_result)::int AS activated,
         count(*) FILTER (WHERE a.own_list)::int AS own_list,
         count(*) FILTER (WHERE a.sync OR a.completed_job)::int AS api,
         count(*) FILTER (WHERE a.own_list AND (a.sync OR a.completed_job))::int AS both,
         count(*) FILTER (WHERE a.sync)::int AS sync,
         count(a.first_estimate)::int AS estimated,
         count(a.last_batch)::int AS batch,
         count(*) FILTER (WHERE a.last_batch > a.first_estimate)::int AS estimate_then_batch,
         count(*) FILTER (WHERE a.submitted)::int AS submitted,
         count(*) FILTER (WHERE a.completed_job)::int AS completed_job,
         count(*) FILTER (WHERE a.submitted AND a.first_result IS NULL)::int AS submission_only,
         count(*) FILTER (WHERE a.completed_job AND NOT (a.own_list OR a.sync OR a.submitted))::int AS completion_only,
         count(*) FILTER (WHERE a.own_list OR a.sync OR a.submitted)::int AS original,
         count(*) FILTER (WHERE a.demo)::int AS demo,
         count(*) FILTER (WHERE a.last_result - a.first_result >= interval '24 hours')::int AS repeated,
         count(d.first_debit)::int AS debited,
         count(*) FILTER (WHERE d.last_debit - d.first_debit >= interval '24 hours')::int AS repeat_debit
  FROM windows w
  LEFT JOIN signups s ON s.start_day = w.start_day
  LEFT JOIN activity a ON a.account = s.id
  -- Use the ledger's (user_id, created_at) index for each activated
  -- account's seven days. A job debit can precede completion, so match
  -- by owner and job id. Direct API debits have no job id or endpoint.
  LEFT JOIN LATERAL (
    SELECT min(l.created_at) AS first_debit, max(l.created_at) AS last_debit
    FROM credit_ledger l
    WHERE a.first_result IS NOT NULL AND l.user_id = s.id
      AND l.created_at >= s.joined AND l.created_at < s.until_at
      AND l.matches > 0 AND l.paid_from IN ('free', 'lots')
      AND (l.job_id IS NULL OR (l.user_id, l.job_id) IN (
        SELECT account, job_id FROM jobs WHERE kind IN ('list', 'async')
      ))
  ) d ON true
  GROUP BY w.start_day
  ORDER BY w.start_day DESC
`;

const measures = {
  signups: 'New email accounts',
  activated: 'Activated (own list or API result)',
  own_list: 'Completed own list of 10+ wallets',
  api: 'API result available',
  both: 'Both list and API result',
  sync: 'Single or batch response',
  estimated: 'Successful estimate (excluded from activation)',
  batch: 'Batch response',
  estimate_then_batch: 'Successful estimate followed by a batch response',
  submitted: 'Recorded API job acceptance (202)',
  completed_job: 'API job completed',
  submission_only: 'Accepted with no qualifying result',
  completion_only: 'Completed API job only, no recorded 202',
  original: 'Earlier rule (list, single, batch or 202)',
  demo: 'Completed starter collection (excluded)',
  repeated: 'Repeated result at least 24 hours later',
  debited: 'Activated with a match debit',
  repeat_debit: 'Activated with debits at least 24 hours apart',
};

type Cohort = Record<keyof typeof measures, number> & {
  start_day: string;
  end_day: string;
};

export function activationTable(cohorts: Cohort[]) {
  const keys = Object.keys(measures) as (keyof typeof measures)[];
  if (
    cohorts.length !== 2 ||
    cohorts.some(
      (c) =>
        keys.some(
          (k) => !Number.isInteger(c[k]) || c[k] < 0 || c[k] > c.signups
        ) ||
        c.activated !== c.own_list + c.api - c.both ||
        c.activated !== c.original - c.submission_only + c.completion_only ||
        c.estimate_then_batch > Math.min(c.estimated, c.batch) ||
        c.batch > c.sync ||
        c.sync > c.api ||
        c.repeated > c.activated ||
        c.repeat_debit > c.debited ||
        c.debited > c.activated
    )
  ) {
    throw new Error('Inconsistent activation counts. No figures reported.');
  }

  const rate = (c: Cohort) =>
    c.signups ? `${((100 * c.activated) / c.signups).toFixed(1)}%` : 'n/a';
  return {
    headers: [
      'Signup dates (UTC)',
      ...cohorts.map((c) => `${c.start_day} to ${c.end_day}`),
    ],
    rows: keys.map((k) => [
      measures[k],
      ...cohorts.map((c) =>
        k === 'activated' ? `${c.activated} (${rate(c)})` : c[k]
      ),
    ]),
    note:
      'Each row counts distinct accounts in their first 168 hours. Rows overlap. ' +
      'An estimate and later batch can use different lists or keys. ' +
      'API results include recorded single or batch successes and completed jobs. ' +
      'Completion does not prove retrieval or a match. Replays can count as responses. ' +
      'Debits include free matches and can include other direct API calls.',
  };
}

export async function privateActivation(args: string[], today: string) {
  if (
    'CI' in process.env ||
    'GITHUB_ACTIONS' in process.env ||
    'GITHUB_STEP_SUMMARY' in process.env
  ) {
    throw new Error('Private activation is local only. Refusing to run in CI.');
  }
  const [cutoff = today] = args;
  if (
    args.length > 1 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(cutoff) ||
    !Number.isFinite(Date.parse(cutoff)) ||
    new Date(cutoff).toISOString().slice(0, 10) !== cutoff ||
    cutoff > today
  ) {
    throw new Error('Use one valid UTC cutoff (YYYY-MM-DD), today or earlier.');
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('Private activation requires a local DATABASE_URL.');
  }
  let cohorts: Cohort[];
  try {
    const sql = neon(url, {
      fetchOptions: { signal: AbortSignal.timeout(15000) },
    });
    const [, rows] = await sql.transaction(
      [
        sql`SET LOCAL statement_timeout = '7s'`,
        sql.query(activationQuery, [cutoff]),
      ],
      { readOnly: true }
    );
    cohorts = rows as Cohort[];
  } catch {
    // Never send a connection string or driver details to the report.
    throw new Error(
      'Private activation unavailable. Check the connection, read access and query timeout. No figures reported.'
    );
  }
  return { cutoff, ...activationTable(cohorts) };
}
