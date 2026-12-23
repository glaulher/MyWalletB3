import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { LocalStorageDarfPaymentRepository } from '../../infrastructure/repositories/LocalStorageDarfPaymentRepository.ts';

describe('LocalStorageDarfPaymentRepository', () => {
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
        clear: () => {
          store.clear();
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

  it('should return an empty set when nothing is persisted', async () => {
    const repo = new LocalStorageDarfPaymentRepository();
    const paid = await repo.getPaidMonths();
    expect(paid.size).toBe(0);
  });

  it('should persist paid months and allow unmarking them', async () => {
    const repo = new LocalStorageDarfPaymentRepository();

    await repo.setPaid('08/2026', true);
    await repo.setPaid('06/2026', true);

    let paid = await repo.getPaidMonths();
    expect(Array.from(paid)).toEqual(['06/2026', '08/2026']);

    await repo.setPaid('06/2026', false);
    paid = await repo.getPaidMonths();
    expect(Array.from(paid)).toEqual(['08/2026']);
  });

  it('should handle corrupted localStorage payload gracefully', async () => {
    store.set('mywalletb3.darf.payments', '{invalid-json');
    const repo = new LocalStorageDarfPaymentRepository();

    const paid = await repo.getPaidMonths();
    expect(paid.size).toBe(0);
  });

  it('should return empty set when localStorage is unavailable', async () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: undefined,
    });

    const repo = new LocalStorageDarfPaymentRepository();
    await repo.setPaid('08/2026', true);
    const paid = await repo.getPaidMonths();
    expect(paid.size).toBe(0);
  });
});
