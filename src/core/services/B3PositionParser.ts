import * as XLSX from 'xlsx';
import { AssetType } from '../entities/Asset.ts';
import { B3Parser } from './B3Parser.ts';

export interface B3PositionItem {
  ticker: string;
  productName: string;
  assetType: AssetType;
  quantity: number;
  closePrice: number;
  updatedValue: number;
  institutions: string[];
}

type PositionSheetKind = 'etf' | 'bdr' | 'option' | 'fund' | 'equity';

interface PositionColumns {
  headerRowIdx: number;
  ticker: number;
  quantity: number;
  price: number;
  value: number;
  product: number;
  institution: number;
  tipo: number;
}

/** Variable income sheets of the B3 position file, normalized (no accents). */
const TARGET_SHEETS = ['acoes', 'bdr', 'etf', 'fundo', 'opcoes', 'derivativo'];

const HEADER_SEARCH_DEPTH = 5;

function normalizeLabel(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * The sheet a B3 position row came from is authoritative: GOLD11 lives in the
 * ETF sheet even though its ticker ends in 11 like a FII.
 */
function sheetKind(sheetName: string): PositionSheetKind {
  const name = normalizeLabel(sheetName);
  if (name.includes('etf')) return 'etf';
  if (name.includes('bdr')) return 'bdr';
  if (name.includes('opc') || name.includes('deriv')) return 'option';
  if (name.includes('fundo')) return 'fund';
  return 'equity';
}

function isTargetSheet(sheetName: string): boolean {
  const name = normalizeLabel(sheetName);
  return TARGET_SHEETS.some((target) => name.includes(target));
}

/**
 * The "Tipo" column distinguishes FII (Cotas) from FI-Infra (Fundo) and
 * units from ordinary shares. It is the source of truth when present.
 */
function classifyAsset(
  kind: PositionSheetKind,
  tipo: string,
  fallback: () => AssetType,
): AssetType {
  const label = normalizeLabel(tipo);
  if (!label) return fallback();

  switch (kind) {
    case 'etf':
      return 'etf';
    case 'bdr':
      return 'bdr';
    case 'option':
      return 'option';
    case 'fund':
      return label === 'fundo' ? 'fi-infra' : 'fii';
    case 'equity':
      return label.startsWith('un') ? 'unit' : 'stock';
  }
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  return parseFloat(String(value ?? '').replace(',', '.')) || 0;
}

/** Maps each header label to the column that holds it. -1 means "absent". */
function mapColumns(headerRow: unknown[]): Omit<PositionColumns, 'headerRowIdx'> {
  const columns = {
    ticker: -1,
    quantity: -1,
    price: -1,
    value: -1,
    product: -1,
    institution: -1,
    tipo: -1,
  };

  for (let c = 0; c < headerRow.length; c++) {
    const label = normalizeLabel(headerRow[c]);
    if (!label) continue;

    if (label.includes('codigo de negociacao')) columns.ticker = c;
    // "Quantidade" appears next to "Quantidade Indisponível": keep the first one.
    if (
      label === 'quantidade' ||
      (label.includes('quantidade') && !label.includes('indisponivel') && columns.quantity === -1)
    ) {
      columns.quantity = c;
    }
    if (label.includes('preco de fechamento')) columns.price = c;
    if (label.includes('valor atualizado')) columns.value = c;
    if (label.includes('produto')) columns.product = c;
    if (label.includes('instituicao')) columns.institution = c;
    if (label === 'tipo') columns.tipo = c;
  }

  return columns;
}

/** Locates the header row and its columns. Returns null when the sheet has no usable header. */
function readColumns(rows: unknown[][]): PositionColumns | null {
  for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_DEPTH); i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    const columns = mapColumns(row);
    if (columns.ticker !== -1 && columns.quantity !== -1) {
      return { ...columns, headerRowIdx: i };
    }
  }
  return null;
}

/** Builds an item from a data row. Returns null for totals and empty/zero rows. */
function readItem(
  row: unknown[],
  columns: PositionColumns,
  kind: PositionSheetKind,
  parser: B3Parser,
): B3PositionItem | null {
  const rawTicker = String(row[columns.ticker] ?? '')
    .trim()
    .toUpperCase();
  if (!rawTicker || rawTicker === 'TOTAL' || rawTicker === 'SUBTOTAL' || rawTicker === '-') {
    return null;
  }

  const quantity = toNumber(row[columns.quantity]);
  if (quantity <= 0) return null;

  const ticker = parser.normalizeTicker(rawTicker);
  const tipo = columns.tipo !== -1 ? String(row[columns.tipo] ?? '') : '';

  return {
    ticker,
    productName:
      columns.product !== -1 ? String(row[columns.product] || rawTicker).trim() : rawTicker,
    assetType: classifyAsset(kind, tipo, () => parser.detectAssetType(ticker)),
    quantity,
    closePrice: columns.price !== -1 ? toNumber(row[columns.price]) : 0,
    updatedValue: columns.value !== -1 ? toNumber(row[columns.value]) : 0,
    institutions: [],
  };
}

/** Accumulates items of the same ticker held in more than one institution. */
function mergeItem(items: Map<string, B3PositionItem>, item: B3PositionItem, institution: string) {
  const existing = items.get(item.ticker);
  if (!existing) {
    items.set(item.ticker, {
      ...item,
      institutions: institution ? [institution] : [],
    });
    return;
  }

  existing.quantity += item.quantity;
  existing.updatedValue += item.updatedValue;
  if (institution && !existing.institutions.includes(institution)) {
    existing.institutions.push(institution);
  }
}

export class B3PositionParser {
  private b3Parser = new B3Parser();

  /**
   * Parses B3 Position spreadsheet (posicao-*.xlsx)
   */
  parse(buffer: ArrayBuffer | Uint8Array): B3PositionItem[] {
    const workbook = XLSX.read(buffer, { type: 'array' });
    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
      throw new Error('Planilha de posição não contém abas.');
    }

    const items = new Map<string, B3PositionItem>();

    for (const sheetName of workbook.SheetNames) {
      if (!isTargetSheet(sheetName)) continue;

      const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
        header: 1,
        defval: '',
      });
      const columns = readColumns(rows);
      if (!columns) continue;

      const kind = sheetKind(sheetName);
      for (let r = columns.headerRowIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row) || row.length === 0) continue;

        const item = readItem(row, columns, kind, this.b3Parser);
        if (!item) continue;

        const institution =
          columns.institution !== -1 ? String(row[columns.institution] ?? '').trim() : '';
        mergeItem(items, item, institution);
      }
    }

    return Array.from(items.values()).sort((a, b) => a.ticker.localeCompare(b.ticker));
  }
}
