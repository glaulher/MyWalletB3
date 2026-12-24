import { describe, expect, it } from 'bun:test';
import { StockFundamentals } from '../../core/entities/FundamentalTypes.ts';
import { PersistentFundamentalRepository } from '../../infrastructure/repositories/PersistentFundamentalRepository.ts';
import { IDatabaseAdapter } from '../../infrastructure/database/DatabaseAdapter.ts';

describe('PersistentFundamentalRepository', () => {
  it('should persist and restore stocks snapshot cleanly through database adapter', async () => {
    let savedSnapshot: Array<{ ticker: string; payload: string; updatedAt: string }> = [];
    const settings = new Map<string, string>();

    const mockAdapter: IDatabaseAdapter = {
      init: async () => {},
      saveAssets: async () => {},
      getAssets: async () => [],
      findAssetByTicker: async () => null,
      saveOperations: async () => {},
      getOperations: async () => [],
      removeOperationsByBatchId: async () => {},
      removeOperation: async () => {},
      removeOperations: async () => {},
      saveMovements: async () => {},
      getMovements: async () => [],
      removeMovementsByBatchId: async () => {},
      removeMovement: async () => {},
      removeMovements: async () => {},
      saveBatch: async () => {},
      getBatches: async () => [],
      removeBatch: async () => {},
      saveStockFundamentals: async (rows) => {
        savedSnapshot = rows;
      },
      getStockFundamentals: async () => savedSnapshot,
      saveValuationSetting: async (key, payload) => {
        settings.set(key, payload);
      },
      getValuationSetting: async (key) => settings.get(key) ?? null,
      getDarfPaidMonths: async () => [],
      setDarfPaid: async () => {},
      clear: async () => {
        savedSnapshot = [];
        settings.clear();
      },
    };

    const repo = new PersistentFundamentalRepository(mockAdapter);
    const stock: StockFundamentals = {
      ticker: 'ITUB4',
      companyName: 'Itaú Unibanco',
      sector: 'Finance',
      subsector: 'Bancos Diversificados',
      price: 34,
      lpa: 4,
      vpa: 20,
      pe: 8.5,
      pb: 1.7,
      evEbitda: null,
      dividendYield: 7.2,
      dividendPerShare: 2.45,
      roe: 21,
      roic: null,
      netMargin: 22,
      netDebtToEquity: null,
      freeCashFlowPerShare: null,
      earningsGrowth5y: 10,
      dailyLiquidity: 500_000_000,
      updatedAt: '2026-12-10T00:00:00.000Z',
      source: 'fundamentus',
    };

    await repo.saveStocks([stock]);

    // Read using a fresh repo instance sharing the same database adapter (no memory cache)
    const freshRepo = new PersistentFundamentalRepository(mockAdapter);
    const loaded = await freshRepo.getStocks();

    expect(loaded.length).toBe(1);
    expect(loaded[0].ticker).toBe('ITUB4');
    expect(loaded[0].price).toBe(34);
  });
});
