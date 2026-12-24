import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The direct import and the ZIP use the same public file. Never read a
// Postman workspace or environment while serving a download.
export const dynamic = 'force-static';

export function GET() {
  const name = 'walletlink.postman_collection.json';
  const collection = readFileSync(
    join(process.cwd(), 'examples/wallet-list', name),
    'utf8'
  );
  return new Response(collection, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + name + '"',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
