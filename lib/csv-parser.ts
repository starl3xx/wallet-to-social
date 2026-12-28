export interface WalletRow {
  wallet: string;
  [key: string]: string;
}

export interface ParseResult {
  rows: WalletRow[];
  headers: string[];
  error?: string;
  duplicates?: number;
}

export interface WalletColumn {
  index: number;
  label: string;
  valid: number;
  distinct: number;
  examples: string[];
}

export interface ColumnChoice {
  columns: WalletColumn[];
  select: (index: number) => ParseResult;
}

// An ambiguous file has no usable rows until the reader picks a column.
export type ParsedFile = ParseResult | ColumnChoice;

export function parseCSV(content: string): ParsedFile {
  const text = content.trim();
  return parseWalletTable(
    text ? text.split(/\r?\n/).map(parseCSVLine) : [],
    'CSV'
  );
}

function columnLetter(index: number) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function address(cell: unknown) {
  const value = typeof cell === 'string' ? cell.trim() : '';
  return isValidEthAddress(value) ? value.toLowerCase() : '';
}

// In an ambiguous first row, a balance or a placeholder like "N/A" isn't
// enough evidence to discard an address. Require a wallet column label.
function isWalletLabel(value: unknown) {
  if (typeof value !== 'string') return false;
  const words = value.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^a-z]+/i);
  return words.some((word) =>
    /^(wallets?|address|addresses|holders?|owners?|accounts?|sender|recipient|from|to)$/i.test(
      word
    )
  );
}

// Shared by CSV and the first worksheet. Keep the local cells only while a
// decision is pending. Build the full row objects only for the chosen column.
export function parseWalletTable(
  cells: unknown[][],
  kind: 'CSV' | 'spreadsheet'
): ParsedFile {
  const error = (message: string): ParseResult => ({
    rows: [],
    headers: [],
    error: message,
  });
  if (!cells.length)
    return error(kind === 'CSV' ? 'Empty CSV file' : 'Empty spreadsheet');
  let width = 0;
  const candidates = new Map<number, { valid: number; wallets: Set<string> }>();
  for (const row of cells) {
    width = Math.max(width, row.length);
    row.forEach((value, index) => {
      const wallet = address(value);
      if (!wallet) return;
      let candidate = candidates.get(index);
      if (!candidate) {
        candidate = { valid: 0, wallets: new Set() };
        candidates.set(index, candidate);
      }
      candidate.valid++;
      candidate.wallets.add(wallet);
    });
  }
  if (!candidates.size)
    return error(`No valid wallet addresses found in ${kind}`);

  // A token address can label a balance column. Never discard a first-row
  // address if that same column also contains addresses below it.
  const first = cells[0];
  const firstOnly: number[] = [];
  let labeled = false;
  let startsWithData = false;
  for (const [index, { valid }] of candidates) {
    const cell = first[index];
    if (address(cell)) {
      if (valid > 1) startsWithData = true;
      else firstOnly.push(index);
    } else if (isWalletLabel(cell)) {
      labeled = true;
    }
  }
  const hasHeader = !startsWithData && (!firstOnly.length || labeled);
  if (hasHeader) {
    for (const index of firstOnly) candidates.delete(index);
  }

  const header = (i: number) =>
    hasHeader ? String(first[i] ?? '').trim() : '';
  const columns = Array.from(candidates, ([index, { valid, wallets }]) => {
    const examples: string[] = [];
    for (const wallet of wallets) {
      examples.push(wallet.slice(0, 6) + '…' + wallet.slice(-4));
      if (examples.length === 2) break;
    }
    return {
      index,
      label: header(index) || columnLetter(index),
      valid,
      distinct: wallets.size,
      examples,
    };
  }).sort((a, b) => a.index - b.index);

  function select(index: number): ParseResult {
    if (!columns.some((column) => column.index === index))
      return error('Choose a wallet column.');
    // A second header called "wallet" must never replace the selected value.
    const used = new Set(['wallet', '__proto__', 'constructor', 'prototype']);
    const extra: { name: string; column: number }[] = [];
    for (let column = 0; column < width; column++) {
      if (column === index) continue;
      const base = header(column) || columnLetter(column);
      let name = base;
      if (used.has(name.toLowerCase())) {
        name = `${base} (${columnLetter(column)})`;
        while (used.has(name.toLowerCase())) name += '_';
      }
      used.add(name.toLowerCase());
      extra.push({ name, column });
    }
    const rows = new Map<string, WalletRow>();
    let duplicates = 0;
    for (const values of cells) {
      const wallet = address(values[index]);
      if (!wallet) continue;
      const row: WalletRow = { wallet };
      for (const { column, name } of extra) {
        if (column >= values.length) break;
        if (values[column] != null) row[name] = String(values[column]);
      }
      // Retain the last row for duplicates, as in the original file reader.
      if (rows.has(wallet)) duplicates++;
      rows.set(wallet, row);
    }
    return {
      rows: Array.from(rows.values()),
      ...(duplicates ? { duplicates } : {}),
      headers: extra.map((item) => item.name),
    };
  }

  return columns.length === 1 ? select(columns[0].index) : { columns, select };
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  result.push(current.trim());
  return result;
}

function isValidEthAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

// Column names that indicate holdings/value data
const HOLDINGS_COLUMN_PATTERNS = [
  'peak index dtf value',
  'dtf value',
  'value',
  'balance',
  'holdings',
  // Contract imports label the column "Bag", and a customer CSV may too.
  'bag',
  'amount',
  'usd',
  'usd_value',
  'usd value',
  'total',
  'total_value',
  'portfolio',
];

export function findHoldingsColumn(headers: string[]): string | null {
  const lowerHeaders = headers.map((h) => h.toLowerCase().trim());

  for (const pattern of HOLDINGS_COLUMN_PATTERNS) {
    const index = lowerHeaders.findIndex(
      (h) => h === pattern || h.includes(pattern)
    );
    if (index !== -1) {
      return headers[index];
    }
  }

  return null;
}

export function parseHoldingsValue(value: string | undefined): number | null {
  if (!value) return null;

  // Remove currency symbols, commas, and whitespace
  const cleaned = value.replace(/[$,\s]/g, '').trim();

  // Try to parse as number
  const num = parseFloat(cleaned);

  if (isNaN(num)) return null;

  return num;
}

/**
 * What the priority score means, in one sentence, for anywhere a reader can
 * ask.
 *
 * Kept beside the function rather than typed into the component, because the
 * sentence is a claim about this arithmetic and the two have to move together.
 * The column header carried "Based on holdings × follower reach", which names
 * the inputs and hides the part worth knowing: the follower term is
 * logarithmic, so ten times the audience is not ten times the score, and a
 * reader comparing two rows cannot work out why the bigger account did not win
 * without being told. It also never said which followers. Both are said here.
 */
export const PRIORITY_EXPLANATION =
  'Holdings multiplied by the base-10 logarithm of combined Farcaster and X ' +
  'followers plus one. The logarithm is deliberate: it keeps a very large ' +
  'audience from swamping the size of the position. A row missing an input ' +
  'counts it as zero, and a row with no audience at all counts as one.';

/**
 * Holdings against reach, with reach summed across both platforms.
 *
 * X followers were absent from this for one reason and it was not a decision:
 * the score was computed mid-pipeline and `x_followers` does not exist until
 * `stampReachability` runs in the finalize step, so the input was unavailable
 * at the only moment anybody looked. A product sold on X reach ranked on
 * Farcaster reach alone, and 1,048,530 wallets carry an X handle against
 * 4.7M carrying a Farcaster id, so the two are not interchangeable.
 *
 * SUMMED rather than maximised. The audiences overlap, certainly, but a
 * person reachable on both platforms is more reachable than the same person
 * on one, and the logarithm compresses the double-count to almost nothing:
 * ten thousand on each scores 4.30 against 4.00 for ten thousand on one.
 * Taking the maximum would have thrown the second platform away entirely.
 *
 * The floor moved from one follower to zero, and only the all-zero case keeps
 * a floor. `fcFollowers || 1` treated a wallet with no Farcaster account as
 * though it had one follower, which was harmless while that was the only
 * term and is wrong now: it would have added a phantom follower to every X
 * account's reach. A row with neither still scores `h * log10(2)`, exactly as
 * before, so nothing that had no audience moves.
 */
export function calculatePriorityScore(
  holdings: number | undefined,
  fcFollowers: number | undefined,
  xFollowers?: number | undefined
): number {
  const h = holdings || 1;
  const reach = (fcFollowers || 0) + (xFollowers || 0);
  return h * Math.log10(Math.max(reach, 1) + 1);
}

export function exportToCSV(
  data: Record<string, unknown>[],
  headers: string[]
): string {
  const csvRows: string[] = [];

  // Add header row
  csvRows.push(headers.map(escapeCSVField).join(','));

  // Add data rows
  for (const row of data) {
    const values = headers.map((header) => {
      const value = row[header];
      if (value === null || value === undefined) return '';
      return escapeCSVField(String(value));
    });
    csvRows.push(values.join(','));
  }

  return csvRows.join('\n');
}

function escapeCSVField(field: string): string {
  if (field.includes(',') || field.includes('"') || field.includes('\n')) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}
