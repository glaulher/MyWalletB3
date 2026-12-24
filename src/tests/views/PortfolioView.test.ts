import { describe, it, expect } from 'bun:test';
import { PortfolioView } from '../../ui/views/PortfolioView.ts';
import { MarketQuoteService, QuoteStorage } from '../../core/services/MarketQuoteService.ts';
import { ConsolidatedPosition } from '../../core/entities/ConsolidatedPosition.ts';
import { DashboardSummary } from '../../core/controllers/DashboardController.ts';

interface MockElement {
  innerHTML: string;
  querySelector: (selector: string) => MockElement | null;
  querySelectorAll: (selector: string) => MockElement[];
  addEventListener: (event: string, handler: (e: unknown) => void) => void;
  click: () => Promise<void>;
  dataset: Record<string, string>;
  classList: { add: () => void; remove: () => void };
  setAttribute: () => void;
  closest: () => MockElement | null;
  appendChild: () => void;
}

function createSummary(): DashboardSummary {
  const pos = new ConsolidatedPosition('PETR4', 100, 35.0, 3500.0, 'stock');
  return {
    positions: [pos],
    operations: [],
    totalInvested: 3500.0,
    totalAssets: 1,
    totalOperations: 1,
    allocationByType: [{ type: 'stock', label: 'Ações', totalCost: 3500.0, percentage: 100 }],
    allocationByAsset: [{ ticker: 'PETR4', totalCost: 3500.0, percentage: 100 }],
  };
}

function createMockContainer(): MockElement {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  let html = '';

  const btnRefresh: MockElement = {
    innerHTML: '',
    dataset: {},
    classList: { add: () => {}, remove: () => {} },
    setAttribute: () => {},
    closest: () => null,
    appendChild: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (event, handler) => {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    },
    click: async () => {
      const handlers = listeners.get('click') ?? [];
      for (const h of handlers) {
        await h({});
      }
    },
  };

  const container: MockElement = {
    get innerHTML() {
      return html;
    },
    set innerHTML(val: string) {
      html = val;
      listeners.clear();
    },
    dataset: {},
    classList: { add: () => {}, remove: () => {} },
    setAttribute: () => {},
    closest: () => null,
    appendChild: () => {},
    querySelector: (selector: string) => {
      if (selector === '#btn-refresh-quotes') return btnRefresh;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    click: async () => {},
  };

  return container;
}

function createMemoryStorage(): QuoteStorage {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

describe('PortfolioView real-time quotes', () => {
  it('should update portfolio quotes and show error feedback when Yahoo fetch fails', async () => {
    const container = createMockContainer();
    let shouldFail = true;

    const invoker = async (symbol: string) => {
      if (shouldFail) throw new Error('Network error');
      return {
        chart: {
          result: [
            {
              meta: {
                symbol,
                regularMarketPrice: 41.04,
                regularMarketChangePercent: 0.59,
                chartPreviousClose: 40.8,
              },
            },
          ],
        },
      };
    };

    const quoteService = new MarketQuoteService(invoker, true, createMemoryStorage());
    const view = new PortfolioView(container as unknown as HTMLElement, quoteService);
    view.render(createSummary());

    await container.querySelector('#btn-refresh-quotes')!.click();
    expect(container.innerHTML).toContain('Falha ao atualizar cotações');

    shouldFail = false;
    await container.querySelector('#btn-refresh-quotes')!.click();
    expect(container.innerHTML).toContain('Cotações ativas (1 ativos)');
    expect(container.innerHTML).toContain('4.104,00');
  });
});
