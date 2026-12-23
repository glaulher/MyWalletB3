import { describe, expect, it } from 'bun:test';
import { FundamentalDataParser } from '../../core/services/FundamentalDataParser.ts';

describe('FundamentalDataParser', () => {
  it('should parse Brazilian numeric strings and percentages safely', () => {
    expect(FundamentalDataParser.parseBrazilianNumber('1.234,56')).toBeCloseTo(1234.56, 4);
    expect(FundamentalDataParser.parseBrazilianNumber('-12,34%')).toBeCloseTo(-12.34, 4);
    expect(FundamentalDataParser.parseBrazilianNumber('0,00')).toBe(0);
    expect(FundamentalDataParser.parseBrazilianNumber('-')).toBeNull();
    expect(FundamentalDataParser.parseBrazilianNumber('N/A')).toBeNull();
    expect(FundamentalDataParser.parseBrazilianNumber(NaN)).toBeNull();
  });

  it('should parse Fundamentus rows, derive LPA/VPA/DPA, and merge Brapi sector metadata', () => {
    const rawRows = [
      {
        ticker: 'itub4',
        price: '30,00',
        pe: '7,50',
        pb: '1,50',
        evEbitda: '0,00',
        dividendYield: '8,00%',
        netMargin: '21,50%',
        roic: '0,00%',
        roe: '20,00%',
        dailyLiquidity: '500.000.000,00',
        netDebtToEquity: '0,00',
        revenueGrowth5y: '11,20%',
      },
      {
        ticker: 'BAD0',
        price: '0,00',
        pe: '0,00',
        pb: '0,00',
        evEbitda: '0,00',
        dividendYield: '0,00%',
        netMargin: '0,00%',
        roic: '0,00%',
        roe: '0,00%',
        dailyLiquidity: '0,00',
        netDebtToEquity: '0,00',
        revenueGrowth5y: '0,00%',
      },
    ];

    const brapiMeta = {
      stocks: [
        {
          stock: 'ITUB4',
          name: 'ITAU UNIBANCO',
          sector: 'Finance',
          subsector: 'Bancos Diversificados',
          close: 31.0,
          volume: 42000000,
        },
      ],
    };

    const parsed = FundamentalDataParser.parseFundamentusAndBrapi(rawRows, brapiMeta);

    // Invalid zero-price ticker should be filtered out at the boundary
    expect(parsed.length).toBe(1);
    const itub = parsed[0];
    expect(itub.ticker).toBe('ITUB4');
    expect(itub.companyName).toBe('ITAU UNIBANCO');
    expect(itub.sector).toBe('Finance');
    expect(itub.subsector).toBe('Bancos Diversificados');
    expect(itub.lpa).toBeCloseTo(4.0, 4); // 30 / 7.5
    expect(itub.vpa).toBeCloseTo(20.0, 4); // 30 / 1.5
    expect(itub.dividendPerShare).toBeCloseTo(2.4, 4); // 30 * 0.08
    expect(itub.earningsGrowth5y).toBeCloseTo(11.2, 4);
  });

  it('should parse CSV/JSON manual imports accurately', () => {
    const csv = [
      'ticker;companyName;sector;price;lpa;vpa;pe;pb;evEbitda;dividendYield;dividendPerShare;freeCashFlowPerShare;earningsGrowth5y;dailyLiquidity',
      'WEGE3;WEG S.A.;Bens Industriais;45,00;1,50;5,00;30,00;9,00;22,00;1,50%;0,68;1,40;24,00%;250000000',
    ].join('\n');

    const fromCsv = FundamentalDataParser.parseImportedText(csv);
    expect(fromCsv.length).toBe(1);
    expect(fromCsv[0].ticker).toBe('WEGE3');
    expect(fromCsv[0].freeCashFlowPerShare).toBeCloseTo(1.4, 4);
    expect(fromCsv[0].earningsGrowth5y).toBeCloseTo(24, 4);
    expect(fromCsv[0].source).toBe('csv');

    const json = JSON.stringify([
      {
        ticker: 'PETR4',
        companyName: 'Petrobras',
        sector: 'Petróleo',
        price: 38.5,
        lpa: 8.2,
        vpa: 30.1,
        pe: 4.7,
        pb: 1.28,
        dividendYield: 14.5,
        freeCashFlowPerShare: 9.1,
      },
    ]);
    const fromJson = FundamentalDataParser.parseImportedText(json);
    expect(fromJson.length).toBe(1);
    expect(fromJson[0].ticker).toBe('PETR4');
    expect(fromJson[0].freeCashFlowPerShare).toBeCloseTo(9.1, 4);
  });
});
