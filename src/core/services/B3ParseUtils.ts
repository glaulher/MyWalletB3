/**
 * Shared parsing helpers for B3 spreadsheets and CSV exports (Brazilian locale).
 */
export function splitCsvRows(content: string): string[][] {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const delimiter = lines[0].includes(';') ? ';' : ',';
  return lines.map((line) =>
    line.split(delimiter).map((cell) => cell.trim().replace(/^["']|["']$/g, '')),
  );
}

export function parseBrazilianDate(val: unknown, errorMessagePrefix: string): Date {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val;
  }

  if (typeof val === 'number') {
    // Excel serial date (base date 1899-12-30)
    const utcDays = Math.floor(val - 25569);
    const dateInfo = new Date(utcDays * 86400 * 1000);
    return new Date(dateInfo.getFullYear(), dateInfo.getMonth(), dateInfo.getDate() + 1);
  }

  const str = String(val).trim();
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) {
      const day = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      let year = parseInt(parts[2], 10);
      if (year < 100) year += 2000;
      return new Date(year, month, day);
    }
  }

  if (str.includes('-')) {
    const parts = str.split('-');
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
      return new Date(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
    }
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) return parsed;

  throw new Error(`${errorMessagePrefix}: "${val}"`);
}

export function parseBrazilianNumber(val: unknown): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  let str = String(val || '').trim();
  if (!str || str === '-') return 0;

  const isNegative = str.includes('-') || str.startsWith('(');
  str = str.replace(/[R$\s()]/gi, '').replace('-', '');

  if (str.includes(',') && str.includes('.')) {
    str = str.replace(/\./g, '').replace(',', '.');
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }

  const num = parseFloat(str);
  if (isNaN(num)) return 0;
  return isNegative ? -num : num;
}
