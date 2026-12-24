import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';

// Prerender once. Never include a developer's own CSV, settings or API key.
export const dynamic = 'force-static';

const files = [
  'README.md',
  'sample.csv',
  'estimate.py',
  'test_estimate.py',
  'walletlink.postman_collection.json',
];

export function GET() {
  const entries = Object.fromEntries(
    files.map((name) => [
      `wallet-list/${name}`,
      readFileSync(join(process.cwd(), 'examples/wallet-list', name)),
    ])
  );
  // Use a fixed local ZIP timestamp so identical sources produce identical bytes.
  const archive = zipSync(entries, { mtime: new Date(2000, 0, 1) });
  return new Response(new Uint8Array(archive), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition':
        'attachment; filename="walletlink-starter-kit.zip"',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
