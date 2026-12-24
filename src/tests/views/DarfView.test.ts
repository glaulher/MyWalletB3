import { describe, expect, it } from 'bun:test';
import { Asset } from '../../core/entities/Asset.ts';
import { Operation } from '../../core/entities/Operation.ts';
import { InMemoryAssetRepository } from '../../infrastructure/repositories/InMemoryAssetRepository.ts';
import { InMemoryDarfPaymentRepository } from '../../infrastructure/repositories/InMemoryDarfPaymentRepository.ts';
import { InMemoryOperationRepository } from '../../infrastructure/repositories/InMemoryOperationRepository.ts';
import { DarfView } from '../../ui/views/DarfView.ts';

function createMockContainer() {
  type Listener = () => Promise<void> | void;
  let html = '';
  let clickListeners: Map<string, Listener[]> = new Map();

  const parseButtons = () => {
    const matches = Array.from(
      html.matchAll(
        /<button[^>]*class="([^"]*btn-darf-pay[^"]*)"[^>]*data-month="([^"]*)"[^>]*data-paid="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g,
      ),
    );
    return matches.map((m) => ({
      className: m[1],
      dataset: { month: m[2], paid: m[3] },
      text: m[4].trim(),
      disabled: false,
      addEventListener: (ev: string, fn: Listener) => {
        if (ev === 'click') {
          const key = m[2];
          clickListeners.set(key, [...(clickListeners.get(key) ?? []), fn]);
        }
      },
    }));
  };

  let buttonsCache = parseButtons();

  const container = {
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      clickListeners = new Map();
      buttonsCache = parseButtons();
    },
    querySelectorAll: (selector: string) => {
      if (selector === '.btn-darf-pay') return buttonsCache;
      return [];
    },
  } as unknown as HTMLElement;

  return {
    container,
    getButtons: () => buttonsCache,
    clickMonth: async (monthYear: string) => {
      const listeners = clickListeners.get(monthYear) ?? [];
      for (const fn of listeners) {
        await fn();
      }
    },
  };
}

describe('DarfView payment buttons', () => {
  it('should render a light-red Pagar button on every row (including zero-tax rows) and toggle to green Pago on click', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const paymentRepo = new InMemoryDarfPaymentRepository();

    await assetRepo.save(new Asset('PETR4', 'stock', 'Petróleo'));
    await assetRepo.save(new Asset('HGLG11', 'fii', 'Logística'));

    // Month 01/2026: exempt stock sale (taxDue === 0)
    await opRepo.add(new Operation('op1', new Date(2026, 0, 5), 'PETR4', 'buy', 100, 30, 0));
    await opRepo.add(new Operation('op2', new Date(2026, 0, 10), 'PETR4', 'sell', 100, 35, 0));

    // Month 02/2026: taxable FII profit (taxDue > 0)
    await opRepo.add(new Operation('op3', new Date(2026, 1, 5), 'HGLG11', 'buy', 10, 150, 0));
    await opRepo.add(new Operation('op4', new Date(2026, 1, 10), 'HGLG11', 'sell', 10, 170, 0));

    const mock = createMockContainer();
    const view = new DarfView(mock.container, opRepo, assetRepo, paymentRepo);
    await view.render();

    // Initially 02/2026 has R$ 40,00 due (20% of 200 FII profit)
    expect(mock.container.innerHTML).toContain('R$ 40,00');
    expect(mock.container.innerHTML).toContain('1 meses com imposto a pagar');

    // Both months must have a button (not '—' for exempt month)
    const initialButtons = mock.getButtons();
    expect(initialButtons.length).toBe(2);

    for (const btn of initialButtons) {
      expect(btn.className).toContain('btn-danger');
      expect(btn.className).not.toContain('btn-selected');
      expect(btn.text).toBe('Pagar');
      expect(btn.dataset.paid).toBe('false');
    }

    // Click 01/2026 (zero tax row) -> turns green 'Pago', total due stays R$ 40,00
    await mock.clickMonth('01/2026');
    const afterFirstClick = mock.getButtons();
    const janBtn = afterFirstClick.find((b) => b.dataset.month === '01/2026');
    const febBtn = afterFirstClick.find((b) => b.dataset.month === '02/2026');

    expect(janBtn?.className).toContain('btn-selected');
    expect(janBtn?.className).not.toContain('btn-danger');
    expect(janBtn?.text).toBe('Pago');
    expect(janBtn?.dataset.paid).toBe('true');

    expect(febBtn?.className).toContain('btn-danger');
    expect(febBtn?.text).toBe('Pagar');

    // Click 02/2026 (R$ 40,00 due) -> final tax due drops to R$ 0,00
    await mock.clickMonth('02/2026');
    expect(mock.container.innerHTML).toContain('0 meses a pagar');
    expect(mock.container.innerHTML).toContain('R$ 40,00 já pago');
    // KPI Total de Imposto Devido card value is now R$ 0,00
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*0,00<\/div>/,
    );

    // Click 01/2026 and 02/2026 again -> toggles back to light-red 'Pagar' and R$ 40,00 due
    await mock.clickMonth('01/2026');
    await mock.clickMonth('02/2026');
    const afterRevert = mock.getButtons();
    const janReverted = afterRevert.find((b) => b.dataset.month === '01/2026');
    expect(janReverted?.className).toContain('btn-danger');
    expect(janReverted?.text).toBe('Pagar');
    expect(janReverted?.dataset.paid).toBe('false');
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*40,00<\/div>/,
    );
  });
});
