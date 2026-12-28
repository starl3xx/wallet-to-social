import { API_PLANS, CREDIT_API_PLAN, ESTIMATE_MIN_WALLETS } from './api-plans';
import { PRODUCTION_URL } from './site-url';

export const DEFAULT_PLAN = API_PLANS[CREDIT_API_PLAN];
export const SAMPLE_WALLETS = Array.from(
  { length: ESTIMATE_MIN_WALLETS },
  (_, i) => '0x' + (0xa1 + i).toString(16).padStart(40, '0')
);

export function prepareBatch(wallets: readonly string[]) {
  const unique = new Set<string>();
  for (const address of wallets) {
    // Only validated addresses can leave the parser. A spreadsheet can have
    // arbitrary other columns, including another column named "wallet".
    if (typeof address !== 'string' || !/^0x[0-9a-f]{40}$/i.test(address))
      return null;
    unique.add(address.toLowerCase());
  }
  if (!unique.size) return null;
  const selected = Array.from(unique).slice(0, DEFAULT_PLAN.maxBatchSize);
  return {
    selected,
    total: unique.size,
    count: selected.length,
    body: JSON.stringify({ wallets: selected }, null, 2),
  };
}

export type Language = 'Python' | 'curl' | 'TypeScript';
export type Operation = 'estimate' | 'batch';

// Snippets read the downloaded file. Neither the key nor the person's
// addresses are interpolated into a shell command or copied to the clipboard.
export function requestExample(
  language: Language,
  operation: Operation,
  sample: boolean
) {
  const file = sample ? 'walletlink-sample.json' : 'wallets.json';
  const path = '/api/v1/' + operation;
  const url = PRODUCTION_URL + path;
  const host = new URL(PRODUCTION_URL).hostname;
  const code = {
    Python: `import http.client, os
from pathlib import Path

key = os.environ["WALLETLINK_API_KEY"]
body = Path("${file}").read_bytes()
conn = http.client.HTTPSConnection("${host}", timeout=30)
conn.request("POST", "${path}", body, {
    "Authorization": f"Bearer {key}",
    "Content-Type": "application/json",
})
response = conn.getresponse()
print(response.status, response.read().decode())
conn.close()`,
    curl: `curl --fail-with-body --silent --show-error ${url} \\
  -H "Authorization: Bearer \${WALLETLINK_API_KEY:?Set WALLETLINK_API_KEY}" \\
  -H "Content-Type: application/json" \\
  --data-binary @${file}`,
    TypeScript: `import { readFile } from "node:fs/promises";

const key = process.env.WALLETLINK_API_KEY;
if (!key) throw new Error("Set WALLETLINK_API_KEY");
const response = await fetch("${url}", {
  method: "POST",
  redirect: "error",
  headers: {
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
  },
  body: await readFile("${file}", "utf8"),
});
console.log(response.status, await response.json());`,
  };
  return { file, code: code[language] };
}
