import { describe, expect, it } from 'bun:test';
import { ISelicRateStore, SelicService } from '../../core/services/SelicService.ts';

function createMockStore(initialCache: string | null = null): ISelicRateStore {
  let cache = initialCache;
  return {
    getCache: async () => cache,
    saveCache: async (payload: string) => {
      cache = payload;
    },
  };
}

describe('SelicService', () => {
  it('should parse BCB SGS 4390 JSON rows into YYYY-MM decimal rates', () => {
    const parsed = SelicService.parseBcbSeries([
      { data: '01/03/2026', valor: '1.21' },
      { data: '01/04/2026', valor: '1.09' },
      { data: 'invalid', valor: '1.00' },
      { data: '01/05/2026', valor: 'abc' },
    ]);

    expect(parsed.size).toBe(2);
    expect(parsed.get('2026-03')).toBeCloseTo(0.0121, 6);
    expect(parsed.get('2026-04')).toBeCloseTo(0.0109, 6);
  });

  it('should fetch BCB Selic series, persist cache in store, and avoid refetch when cache is fresh', async () => {
    const store = createMockStore();
    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount++;
      return new Response(
        JSON.stringify([
          { data: '01/03/2026', valor: '1.21' },
          { data: '01/04/2026', valor: '1.09' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const service = new SelicService(store, mockFetch);
    const start = new Date(2026, 2, 1);
    const end = new Date(2026, 4, 15);

    const first = await service.getMonthlyRates(start, end, true);
    expect(first.source).toBe('bcb');
    expect(first.rates.get('2026-03')).toBeCloseTo(0.0121, 6);
    expect(first.rates.get('2026-04')).toBeCloseTo(0.0109, 6);
    expect(fetchCount).toBe(1);

    // Fresh instance sharing same store hits cache without refetching
    const freshService = new SelicService(store, mockFetch);
    const second = await freshService.getMonthlyRates(start, end, true);
    expect(second.source).toBe('cache');
    expect(second.rates.get('2026-04')).toBeCloseTo(0.0109, 6);
    expect(fetchCount).toBe(1);
  });

  it('should fall back to stale cache when network fails', async () => {
    const staleCache = JSON.stringify({
      updatedDate: '2026-04-01',
      rates: { '2026-03': 0.0121 },
    });
    const store = createMockStore(staleCache);
    const failingFetch = (async () => {
      throw new Error('Network down');
    }) as unknown as typeof fetch;

    const service = new SelicService(store, failingFetch);
    const res = await service.getMonthlyRates(new Date(2026, 2, 1), new Date(2026, 5, 10), true);

    expect(res.source).toBe('cache');
    expect(res.rates.get('2026-03')).toBeCloseTo(0.0121, 6);
  });
});
