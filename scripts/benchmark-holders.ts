import type { SupportedChain } from '../lib/chains';
import type { BenchmarkCollection } from './benchmark-collections';

/** The NFT owner index, for the chains on the benchmark list. */
const OWNER_INDEX: Partial<Record<SupportedChain, string>> = {
  ethereum: 'https://eth-mainnet.g.alchemy.com/nft/v3',
  base: 'https://base-mainnet.g.alchemy.com/nft/v3',
  robinhood: 'https://robinhood-mainnet.g.alchemy.com/nft/v3',
};

/** Far above any collection on the list; reaching it means a paging loop. */
const MAX_PAGES = 50;

/**
 * Every holder of a benchmark collection, or an error.
 *
 * The scripts used to call `getContractHolders`, which is the customer import
 * and stops at 10,000. Three collections on the list are larger, and The
 * Warplets alone has more than 20,000 holders, so the published Base rate was
 * read off part of its largest collection. A short list is not reported here as
 * a complete one: a failed page throws.
 */
export async function getAllHolders(c: BenchmarkCollection): Promise<string[]> {
  const key = process.env.ALCHEMY_KEY;
  const base = OWNER_INDEX[c.chain];
  if (!key || !base) throw new Error(`no NFT owner source for ${c.chain}`);

  const holders = new Set<string>();
  let pageKey: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({
      contractAddress: c.address,
      withTokenBalances: 'false',
    });
    if (pageKey) params.set('pageKey', pageKey);
    const res = await fetch(`${base}/${key}/getOwnersForContract?${params}`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`owner page ${page + 1}: HTTP ${res.status}`);
    const data = (await res.json()) as { owners?: string[]; pageKey?: string };
    if (!Array.isArray(data.owners)) {
      throw new Error(`owner page ${page + 1}: no owner list`);
    }
    for (const owner of data.owners) holders.add(owner.toLowerCase());
    if (!data.pageKey) {
      if (holders.size === 0) throw new Error('no holders returned');
      return [...holders];
    }
    pageKey = data.pageKey;
  }
  throw new Error(`more than ${MAX_PAGES} owner pages`);
}
