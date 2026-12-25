/**
 * A handle check has no wallet's prior account ID to compare with X.
 * Keep its possible answers narrower than wallet-specific reachability.
 */
const results = {
  live: {
    label: 'Active at last check',
    detail:
      'This handle pointed to an active X account. A username can change hands, so check the linked wallet before relying on it.',
  },
  suspended: {
    label: 'Unavailable at last check',
    detail:
      'X reported this account as unavailable when we checked. Its status may have changed since then.',
  },
  unclaimed: {
    label: 'Username missing at last check',
    detail:
      'We found no X account under this name. The account may have changed its username.',
  },
  unchecked: {
    label: 'Not checked yet',
    detail: 'We have a wallet link for this handle but no status from X yet.',
  },
  unknown: {
    label: 'No record available',
    detail:
      'We have no public result for this username. Its status on X is unknown.',
  },
};

export type HandleCheck = {
  handle: string;
  state: keyof typeof results;
  label: string;
  detail: string;
  wallets: number;
  checkedAt: string | null;
};

export function handleCheck(
  handle: string,
  row?: { wallets: number; status: string | null; checked_at: string | null }
): HandleCheck {
  const wallets = row?.wallets ?? 0;
  const state =
    row?.status === 'live'
      ? 'live'
      : row?.status === 'unavailable'
        ? 'suspended'
        : row?.status === 'not_found'
          ? 'unclaimed'
          : wallets > 0
            ? 'unchecked'
            : 'unknown';

  return {
    handle,
    state,
    ...results[state],
    wallets,
    checkedAt:
      state !== 'unchecked' && state !== 'unknown' && row?.checked_at
        ? new Date(row.checked_at).toISOString()
        : null,
  };
}
