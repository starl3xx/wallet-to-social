import { readSheet } from 'read-excel-file/browser';
import { parseWalletTable, type ParsedFile } from './csv-parser';

export async function parseXLSX(buffer: ArrayBuffer): Promise<ParsedFile> {
  try {
    // readSheet returns just the first worksheet.
    return parseWalletTable(await readSheet(buffer), 'spreadsheet');
  } catch (err) {
    console.error('XLSX parsing error:', err);
    return {
      rows: [],
      headers: [],
      error:
        err instanceof Error
          ? `Failed to parse Excel file: ${err.message}`
          : 'Failed to parse Excel file',
    };
  }
}
