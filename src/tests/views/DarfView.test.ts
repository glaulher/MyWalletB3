import { describe, expect, it } from 'bun:test';
import { Asset } from '../../core/entities/Asset.ts';
import { Operation } from '../../core/entities/Operation.ts';
import { InMemoryAssetRepository } from '../../infrastructure/repositories/InMemoryAssetRepository.ts';
import { InMemoryDarfPaymentRepository } from '../../infrastructure/repositories/InMemoryDarfPaymentRepository.ts';
import { InMemoryOperationRepository } from '../../infrastructure/repositories/InMemoryOperationRepository.ts';
import { SelicService } from '../../core/services/SelicService.ts';
import { DarfView } from '../../ui/views/DarfView.ts';

function createMockContainer() {
  type Listener = () => Promise<void> | void;
  let html = '';
  let clickListeners: Map<string, Listener[]> = new Map();
  let penaltyChangeListeners: Listener[] = [];
  let markOverdueListeners: Listener[] = [];
  let penaltyCheckbox = {
    checked: false,
    disabled: false,
    addEventListener: (ev: string, fn: Listener) => {
      if (ev === 'change') penaltyChangeListeners.push(fn);
    },
  };
  let markOverdueBtn = {
    disabled: false,
    addEventListener: (ev: string, fn: Listener) => {
      if (ev === 'click') markOverdueListeners.push(fn);
    },
  };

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
      penaltyChangeListeners = [];
      markOverdueListeners = [];
      penaltyCheckbox = {
        checked: /id="chk-darf-penalties"[^>]*checked/.test(value),
        disabled: false,
        addEventListener: (ev: string, fn: Listener) => {
          if (ev === 'change') penaltyChangeListeners.push(fn);
        },
      };
      markOverdueBtn = {
        disabled: false,
        addEventListener: (ev: string, fn: Listener) => {
          if (ev === 'click') markOverdueListeners.push(fn);
        },
      };
      buttonsCache = parseButtons();
    },
    querySelector: (selector: string) => {
      if (selector === '#chk-darf-penalties') {
        return html.includes('id="chk-darf-penalties"') ? penaltyCheckbox : null;
      }
      if (selector === '#btn-darf-mark-overdue-paid') {
        return html.includes('id="btn-darf-mark-overdue-paid"') ? markOverdueBtn : null;
      }
      return null;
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
    togglePenaltyCalculation: async (checked: boolean) => {
      penaltyCheckbox.checked = checked;
      for (const fn of penaltyChangeListeners) {
        await fn();
      }
    },
    clickMarkOverduePaid: async () => {
      for (const fn of markOverdueListeners) {
        await fn();
      }
    },
  };
}

describe('DarfView payment buttons', () => {
  it('should render light-red Pagar button only for rows with DARF >= R$ 10,00 and toggle to green Pago on click', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const paymentRepo = new InMemoryDarfPaymentRepository();

    await assetRepo.save(new Asset('PETR4', 'stock', 'Petróleo'));
    await assetRepo.save(new Asset('HGLG11', 'fii', 'Logística'));
    await assetRepo.save(new Asset('XPML11', 'fii', 'Shoppings'));

    // Month 01/2026: exempt stock sale (taxDue === 0 < 10) -> no button
    await opRepo.add(new Operation('op1', new Date(2026, 0, 5), 'PETR4', 'buy', 100, 30, 0));
    await opRepo.add(new Operation('op2', new Date(2026, 0, 10), 'PETR4', 'sell', 100, 35, 0));

    // Month 02/2026: FII profit R$ 35 -> tax R$ 7,00 (< 10, accumulated) -> taxDue === 0 -> no button
    await opRepo.add(new Operation('op3', new Date(2026, 1, 5), 'XPML11', 'buy', 10, 100, 0));
    await opRepo.add(new Operation('op4', new Date(2026, 1, 10), 'XPML11', 'sell', 10, 103.5, 0));

    // Month 03/2026: FII profit R$ 200 -> tax R$ 40,00 + 7,00 = R$ 47,00 (>= 10) -> button shown
    await opRepo.add(new Operation('op5', new Date(2026, 2, 5), 'HGLG11', 'buy', 10, 150, 0));
    await opRepo.add(new Operation('op6', new Date(2026, 2, 10), 'HGLG11', 'sell', 10, 170, 0));

    const mock = createMockContainer();
    const view = new DarfView(
      mock.container,
      opRepo,
      assetRepo,
      paymentRepo,
      new SelicService(undefined, async () => new Response('[]', { status: 200 })),
      () => new Date(2026, 3, 20), // Before 30/04/2026 dueDate
    );
    await view.render();

    // Initially 03/2026 has R$ 47,00 due (40 + 7 accumulated from 02/2026), gross profit 500 + 35 + 200 = 735
    expect(mock.container.innerHTML).toContain('R$ 47,00');
    expect(mock.container.innerHTML).toContain('1 meses com imposto a pagar');
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Pago[\s\S]*?<div class="kpi-value">R\$\s*0,00<\/div>/,
    );
    expect(mock.container.innerHTML).toMatch(
      /Lucro Líquido \(Pós-IR\)[\s\S]*?<div class="kpi-value">R\$\s*688,00<\/div>/,
    );
    expect(mock.container.innerHTML).toContain('Bruto R$ 735,00 − Imposto R$ 47,00');

    // Only 03/2026 (>= R$ 10,00) has a button; 01/2026 and 02/2026 (< R$ 10,00) do not
    const initialButtons = mock.getButtons();
    expect(initialButtons.length).toBe(1);
    expect(initialButtons[0].dataset.month).toBe('03/2026');
    expect(initialButtons[0].className).toContain('btn-danger');
    expect(initialButtons[0].className).not.toContain('btn-selected');
    expect(initialButtons[0].text).toBe('Pagar');
    expect(initialButtons[0].dataset.paid).toBe('false');

    // Click 03/2026 (R$ 47,00 due) -> turns green 'Pago' and final tax due drops to R$ 0,00 while paid rises to R$ 47,00
    await mock.clickMonth('03/2026');
    const afterPaid = mock.getButtons();
    expect(afterPaid[0].className).toContain('btn-selected');
    expect(afterPaid[0].className).not.toContain('btn-danger');
    expect(afterPaid[0].text).toBe('Pago');
    expect(afterPaid[0].dataset.paid).toBe('true');
    expect(mock.container.innerHTML).toContain('0 meses a pagar');
    expect(mock.container.innerHTML).toContain('R$ 47,00 já pago');
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*0,00<\/div>/,
    );
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Pago[\s\S]*?<div class="kpi-value">R\$\s*47,00<\/div>/,
    );
    expect(mock.container.innerHTML).toContain('1 competência paga');
    expect(mock.container.innerHTML).toMatch(
      /Lucro Líquido \(Pós-IR\)[\s\S]*?<div class="kpi-value">R\$\s*688,00<\/div>/,
    );

    // Click 03/2026 again -> toggles back to light-red 'Pagar', paid returns to R$ 0,00, due returns to R$ 47,00
    await mock.clickMonth('03/2026');
    const afterRevert = mock.getButtons();
    expect(afterRevert[0].className).toContain('btn-danger');
    expect(afterRevert[0].text).toBe('Pagar');
    expect(afterRevert[0].dataset.paid).toBe('false');
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*47,00<\/div>/,
    );
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Pago[\s\S]*?<div class="kpi-value">R\$\s*0,00<\/div>/,
    );
  });

  it('should default overdue penalty calculation to OFF on first load, allow enabling via toggle, and support bulk-marking overdue months paid', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const paymentRepo = new InMemoryDarfPaymentRepository();

    await assetRepo.save(new Asset('HGLG11', 'fii', 'Logística'));
    await opRepo.add(new Operation('op1', new Date(2026, 1, 5), 'HGLG11', 'buy', 10, 150, 0));
    await opRepo.add(new Operation('op2', new Date(2026, 1, 10), 'HGLG11', 'sell', 10, 170, 0));

    const mockSelicFetch = (async () =>
      new Response(
        JSON.stringify([
          { data: '01/04/2026', valor: '1.09' },
          { data: '01/05/2026', valor: '1.07' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    const mock = createMockContainer();
    const view = new DarfView(
      mock.container,
      opRepo,
      assetRepo,
      paymentRepo,
      new SelicService(undefined, mockSelicFetch),
      () => new Date(2026, 5, 15), // 15/06/2026 (76 days after 31/03/2026)
    );
    await view.render();

    // First load: penalty toggle defaults to OFF so no interest/fine is applied yet
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*40,00<\/div>/,
    );
    expect(mock.container.innerHTML).not.toContain('76d atraso');
    expect(mock.container.innerHTML).toContain('id="chk-darf-penalties"');
    expect(mock.container.innerHTML).toContain('id="btn-darf-mark-overdue-paid"');

    // Enable overdue fine + Selic calculation -> computes R$ 49,26
    await mock.togglePenaltyCalculation(true);
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*49,26<\/div>/,
    );
    expect(mock.container.innerHTML).toContain('76d atraso');
    expect(mock.container.innerHTML).toContain('Multa R$ 8,00');
    expect(mock.container.innerHTML).toContain('Juros R$ 1,26');

    // Mark as paid -> KPI drops to R$ 0,00 and overdue detail clears
    await mock.clickMonth('02/2026');
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*0,00<\/div>/,
    );
    expect(mock.container.innerHTML).not.toContain('76d atraso');

    // Unmark and test bulk "Marcar vencidos como pagos"
    await mock.clickMonth('02/2026');
    expect(mock.container.innerHTML).toContain('id="btn-darf-mark-overdue-paid"');
    await mock.clickMarkOverduePaid();
    expect(mock.container.innerHTML).toMatch(
      /Total de Imposto Devido[\s\S]*?<div class="kpi-value">R\$\s*0,00<\/div>/,
    );
    expect(Array.from(await paymentRepo.getPaidMonths())).toEqual(['02/2026']);
  });
});
