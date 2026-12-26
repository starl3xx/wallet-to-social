/**
 * Base mainnet has produced five canonical blocks per second since Denim
 * (2026-11-05). Keep one day of catch-up capacity in each daily scan.
 * The cap always starts at the saved frontier, never at head minus a window.
 * https://docs.base.org/upgrades/denim/migrate-from-flashblocks
 */
const BASE_BLOCKS_PER_SECOND = 5;
export const BASE_BLOCKS_PER_DAY = BASE_BLOCKS_PER_SECOND * 86_400;
export const BASE_DAILY_SCAN_LIMIT = 2 * BASE_BLOCKS_PER_DAY;
export const BASE_TEN_MINUTE_BUFFER = 600 * BASE_BLOCKS_PER_SECOND;
