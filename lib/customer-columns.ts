import type { WalletSocialResult } from '@/lib/types';

/** The fields we own on a result row, without the index signature. */
type ResultField = keyof {
  [
    K in keyof WalletSocialResult as string extends K ? never : K
  ]: WalletSocialResult[K];
};

/** A Record, so a field added to the type and not here fails the typecheck. */
const RESULT_FIELDS: Record<ResultField, true> = {
  wallet: true,
  ens_name: true,
  twitter_handle: true,
  twitter_url: true,
  twitter_verified: true,
  twitter_reachability: true,
  twitter_renamed_from: true,
  twitter_also: true,
  x_followers: true,
  farcaster: true,
  farcaster_url: true,
  farcaster_verified: true,
  fc_followers: true,
  fc_fid: true,
  fc_bio: true,
  lens: true,
  github: true,
  holdings: true,
  priority_score: true,
  source: true,
  locked: true,
  is_agent: true,
  agent_name: true,
  agent_framework: true,
  agent_type: true,
  agent_token_symbol: true,
  agent_verified: true,
  agent_detection_source: true,
};

/**
 * The customer's own columns on a set of saved rows, in the order they appear.
 *
 * A finished job keeps every uploaded column on the row, but the list of their
 * names only ever lived in the page that uploaded the file. A lookup reopened
 * later had the values and no names, so the table and the CSV left the
 * customer's columns out (STA-83).
 *
 * `Bag` is ours: the contract import writes it, and it is already the holdings
 * column.
 */
export function customerColumns(rows: WalletSocialResult[]): string[] {
  const columns = new Set<string>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (!key || key === 'Bag' || Object.hasOwn(RESULT_FIELDS, key)) continue;
      if (value === undefined || value === null || value === '') continue;
      columns.add(key);
    }
  }
  return [...columns];
}
