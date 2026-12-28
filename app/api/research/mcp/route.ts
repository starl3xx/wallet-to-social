/**
 * Public study data and aggregate arithmetic only. This endpoint deliberately
 * does not dispatch to the account MCP server. No identity, session, user list,
 * tracking record, live data source or credit operation is needed.
 */
import {
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { NextRequest } from 'next/server';
import { CHAIN_LABELS } from '@/lib/chains';
import {
  CHAIN_MATCH_RATES,
  CHAIN_MATCH_RATES_MEASURED_ON,
} from '@/lib/public-figures';
import { DOCS_URL, PRODUCTION_URL } from '@/lib/site-url';
import { checkMemoryRateLimit, getClientIp } from '@/lib/ip-rate-limiter';
import { readBodyCapped } from '@/lib/api-auth';

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
  idempotentHint: true,
};
const _meta = { securitySchemes: [{ type: 'noauth' }] };
const chainKeys = ['base', 'ethereum', 'robinhood'] as const;
const count = z.number().int().nonnegative().max(1000000000);
const pct = z.number().min(0).max(100);
function answer(data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function createServer() {
  const server = new McpServer({
    name: 'walletlink-research',
    version: '1.0.0',
  });
  server.registerTool(
    'compare_wallet_coverage',
    {
      title: 'Compare wallet coverage by chain',
      description:
        'Compare shares of NFT holder records with X or Farcaster in the published Walletlink sample. Returns denominators, source links and limits. Use for historical research, never to identify a person or predict message delivery.',
      annotations,
      _meta,
      inputSchema: z.strictObject({
        chain: z
          .enum(chainKeys)
          .optional()
          .describe('Omit to compare all three sampled networks.'),
      }),
      outputSchema: z.object({
        measured_on: z.string(),
        sample: z.array(
          z.object({
            chain: z.string(),
            collections: count,
            holder_records: count,
            x_pct: pct,
            farcaster_pct: pct,
            either_pct: pct,
            added_by_farcaster_points: pct,
          })
        ),
        method: z.string(),
        limitations: z.string(),
        data_url: z.string(),
        method_url: z.string(),
      }),
    },
    async ({ chain }) => {
      const sample = (chain ? [chain] : chainKeys).map((id) => {
        const r = CHAIN_MATCH_RATES[id];
        return {
          chain: CHAIN_LABELS[id],
          collections: r.collections,
          holder_records: r.holders,
          x_pct: r.x_pct,
          farcaster_pct: r.farcaster_pct,
          either_pct: r.either_pct,
          added_by_farcaster_points: Number(
            (r.either_pct - r.x_pct).toFixed(1)
          ),
        };
      });
      return answer({
        measured_on: CHAIN_MATCH_RATES_MEASURED_ON,
        sample,
        method:
          'Walletlink checked the index once per wallet per collection. Added percentage points equal the displayed either rate minus the X rate.',
        limitations:
          'Selected NFT collections. Wallets may repeat across collections. One Farcaster community strongly affects Base. Results do not predict another list, distinct people, message access or consent.',
        data_url: `${PRODUCTION_URL}/research/${CHAIN_MATCH_RATES_MEASURED_ON}/holder-matches.csv`,
        method_url: `${DOCS_URL}/concepts/coverage`,
      });
    }
  );
  server.registerTool(
    'calculate_wallet_overlap',
    {
      title: 'Calculate overlap between two profile counts',
      description:
        'Compute X-only, Farcaster-only, both, neither and combined coverage from four aggregate counts for the same set of wallet records. Only use supplied counts. No addresses, handles or files.',
      annotations,
      _meta,
      inputSchema: z.strictObject({
        records: count.min(1).describe('Total records in one sample.'),
        x: count.describe('Records with X, including both.'),
        farcaster: count.describe('Records with Farcaster, including both.'),
        both: count.describe('Records with both links.'),
      }),
      outputSchema: z.object({
        records: count,
        x_only: count,
        farcaster_only: count,
        both: count,
        either: count,
        neither: count,
        either_pct: pct,
        added_by_farcaster_points: pct,
        method: z.string(),
      }),
    },
    async ({ records, x, farcaster, both }) => {
      const either = x + farcaster - both;
      if (both > Math.min(x, farcaster) || either > records)
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: 'Check the counts. Both must be at most the smaller platform total, and the union cannot exceed the sample.',
            },
          ],
        };
      const share = (n: number) => Number(((100 * n) / records).toFixed(2));
      return answer({
        records,
        x_only: x - both,
        farcaster_only: farcaster - both,
        both,
        either,
        neither: records - either,
        either_pct: share(either),
        added_by_farcaster_points: share(farcaster - both),
        method:
          'Calculated from the supplied counts. Either = X + Farcaster − both. These are records, not people or message permissions.',
      });
    }
  );
  return server;
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (
    origin &&
    ![
      request.nextUrl.origin,
      'https://chatgpt.com',
      'https://claude.ai',
    ].includes(origin)
  )
    return new Response(null, { status: 403 });
  const limit = checkMemoryRateLimit(getClientIp(request), '/api/research/mcp');
  if (!limit.allowed)
    return new Response(null, {
      status: 429,
      headers: { 'Retry-After': String(limit.retryAfter ?? 60) },
    });
  const raw = await readBodyCapped(request, 16384);
  if (raw === null) return new Response(null, { status: 413 });
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(raw);
  } catch {
    return Response.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      },
      { status: 400 }
    );
  }
  if (
    !parsedBody ||
    typeof parsedBody !== 'object' ||
    Array.isArray(parsedBody)
  )
    return Response.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'One request per call' },
      },
      { status: 400 }
    );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createServer();
  try {
    await server.connect(transport);
    return await transport.handleRequest(request, { parsedBody });
  } finally {
    await server.close();
  }
}
