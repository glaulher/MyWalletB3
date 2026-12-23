import { describe, expect, it } from 'bun:test';
import { InMemoryFundamentalRepository } from '../../infrastructure/repositories/InMemoryFundamentalRepository.ts';
import { FundamentalDataService } from '../../core/services/FundamentalDataService.ts';

describe('FundamentalDataService', () => {
  it('should sync via injected Tauri invoker, merge Brapi sectors, and persist to repository', async () => {
    const repo = new InMemoryFundamentalRepository();
    const mockInvoke = async () => [
      {
        ticker: 'BBAS3',
        price: '25,00',
        pe: '4,50',
        pb: '0,80',
        evEbitda: '0,00',
        dividendYield: '9,50%',
        netMargin: '22,00%',
        roic: '0,00%',
        roe: '21,00%',
        dailyLiquidity: '450.000.000,00',
        netDebtToEquity: '0,00',
        revenueGrowth5y: '14,00%',
      },
    ];

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          stocks: [
            {
              stock: 'BBAS3',
              name: 'BCO BRASIL S.A.',
              sector: 'Finance',
              subsector: 'Bancos Diversificados',
            },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const service = new FundamentalDataService(repo, mockFetch, mockInvoke);
    const result = await service.syncMarketFundamentals(true);

    expect(result.syncedFromNetwork).toBe(true);
    expect(result.stocks.length).toBe(1);
    expect(result.stocks[0].sector).toBe('Finance');
    expect(result.stocks[0].subsector).toBe('Bancos Diversificados');

    const stored = await repo.getStocks();
    expect(stored.length).toBe(1);
    expect(stored[0].ticker).toBe('BBAS3');
  });

  it('should fall back to cached stocks when network sync fails', async () => {
    const repo = new InMemoryFundamentalRepository();
    await repo.saveStocks([
      {
        ticker: 'TAEE11',
        companyName: 'Taesa',
        sector: 'Utilities',
        subsector: 'Energia Elétrica',
        price: 34,
        lpa: 3.5,
        vpa: 20,
        pe: 9.7,
        pb: 1.7,
        evEbitda: 8,
        dividendYield: 8,
        dividendPerShare: 2.72,
        roe: 18,
        roic: 12,
        netMargin: 45,
        netDebtToEquity: 1.4,
        freeCashFlowPerShare: null,
        earningsGrowth5y: 7,
        dailyLiquidity: 30_000_000,
        updatedAt: '2026-12-09T00:00:00.000Z',
        source: 'fundamentus',
      },
    ]);

    const failingFetch = (async () => {
      throw new Error('Network offline');
    }) as unknown as typeof fetch;

    const service = new FundamentalDataService(repo, failingFetch);
    const result = await service.syncMarketFundamentals(false);

    expect(result.syncedFromNetwork).toBe(false);
    expect(result.stocks.length).toBe(1);
    expect(result.stocks[0].ticker).toBe('TAEE11');
  });

  it('should still return fetched stocks when cache persistence fails', async () => {
    const repo = new InMemoryFundamentalRepository();
    repo.saveStocks = async () => {
      throw new Error('database is locked');
    };

    const mockInvoke = async () => [
      {
        ticker: 'PETR4',
        price: '38,00',
        pe: '4,50',
        pb: '1,20',
        evEbitda: '3,10',
        dividendYield: '15,00%',
        netMargin: '20,00%',
        roic: '18,00%',
        roe: '25,00%',
        dailyLiquidity: '1.000.000.000,00',
        netDebtToEquity: '0,60',
        revenueGrowth5y: '10,00%',
      },
    ];

    const service = new FundamentalDataService(
      repo,
      (async () =>
        new Response(JSON.stringify({ stocks: [] }), { status: 200 })) as unknown as typeof fetch,
      mockInvoke,
    );
    const result = await service.syncMarketFundamentals(true);

    expect(result.syncedFromNetwork).toBe(true);
    expect(result.stocks.length).toBe(1);
    expect(result.error).toContain('database is locked');
  });

  it('should import CSV/JSON text and merge/overwrite matching tickers in repository', async () => {
    const repo = new InMemoryFundamentalRepository();
    const service = new FundamentalDataService(repo);

    const imported = await service.importFundamentalsText(
      'ticker;companyName;sector;price;lpa;vpa;pe;pb;dividendYield;freeCashFlowPerShare;earningsGrowth5y\nWEGE3;WEG S.A.;Bens Industriais;45,00;1,50;5,00;30,00;9,00;1,50%;1,40;22,00%',
    );

    expect(imported.length).toBe(1);
    const stored = await repo.getStocks();
    expect(stored.length).toBe(1);
    expect(stored[0].freeCashFlowPerShare).toBeCloseTo(1.4, 4);
  });
});
