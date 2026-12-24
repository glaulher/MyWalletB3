import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { IDatabaseAdapter } from '../../infrastructure/database/DatabaseAdapter.ts';
import { PersistentDarfPaymentRepository } from '../../infrastructure/repositories/PersistentDarfPaymentRepository.ts';

function createMockDbAdapter(): IDatabaseAdapter {
  const paidMonths = new Set<string>();
  const settings = new Map<string, string>();
  return {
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
    saveStockFundamentals: async () => {},
    getStockFundamentals: async () => [],
    saveValuationSetting: async (key, payload) => {
      settings.set(key, payload);
    },
    getValuationSetting: async (key) => settings.get(key) ?? null,
    getDarfPaidMonths: async () => Array.from(paidMonths).sort(),
    setDarfPaid: async (monthYear: string, paid: boolean) => {
      if (paid) paidMonths.add(monthYear);
      else paidMonths.delete(monthYear);
    },
    clear: async () => {
      paidMonths.clear();
      settings.clear();
    },
  };
}

describe('PersistentDarfPaymentRepository', () => {
  const originalLocalStorage = globalThis.localStorage;
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it('should persist and restore paid DARF months through database adapter', async () => {
    const db = createMockDbAdapter();
    const repo = new PersistentDarfPaymentRepository(db);

    await repo.setPaid('08/2026', true);
    await repo.setPaid('06/2026', true);

    // Fresh instance sharing the same database adapter verifies persistence
    const freshRepo = new PersistentDarfPaymentRepository(db);
    expect(Array.from(await freshRepo.getPaidMonths()).sort()).toEqual(['06/2026', '08/2026']);

    await freshRepo.setPaid('06/2026', false);
    expect(Array.from(await repo.getPaidMonths()).sort()).toEqual(['08/2026']);
  });

  it('should migrate legacy localStorage DARF payments to database on first read', async () => {
    store.set('mywalletb3.darf.payments', JSON.stringify(['03/2026', '04/2026']));
    const db = createMockDbAdapter();
    const repo = new PersistentDarfPaymentRepository(db);

    const paid = await repo.getPaidMonths();
    expect(Array.from(paid).sort()).toEqual(['03/2026', '04/2026']);
    expect(store.has('mywalletb3.darf.payments')).toBe(false);

    const freshRepo = new PersistentDarfPaymentRepository(db);
    expect(Array.from(await freshRepo.getPaidMonths()).sort()).toEqual(['03/2026', '04/2026']);
  });

  it('should persist overdue penalty toggle defaulting to false', async () => {
    const db = createMockDbAdapter();
    const repo = new PersistentDarfPaymentRepository(db);

    expect(await repo.isOverduePenaltyEnabled()).toBe(false);

    await repo.setOverduePenaltyEnabled(true);
    const freshRepo = new PersistentDarfPaymentRepository(db);
    expect(await freshRepo.isOverduePenaltyEnabled()).toBe(true);

    await freshRepo.setOverduePenaltyEnabled(false);
    expect(await repo.isOverduePenaltyEnabled()).toBe(false);
  });
});
