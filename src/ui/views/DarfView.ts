import { DarfCalculator } from '../../core/services/DarfCalculator.ts';
import { Darf } from '../../core/entities/Darf.ts';
import { IOperationRepository } from '../../core/repositories/IOperationRepository.ts';
import { IAssetRepository } from '../../core/repositories/IAssetRepository.ts';
import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';
import { PersistentOperationRepository } from '../../infrastructure/repositories/PersistentOperationRepository.ts';
import { PersistentAssetRepository } from '../../infrastructure/repositories/PersistentAssetRepository.ts';
import { PersistentDarfPaymentRepository } from '../../infrastructure/repositories/PersistentDarfPaymentRepository.ts';
import { AssetType } from '../../core/entities/Asset.ts';
import { Badge } from '../components/Badge.ts';
import { Banner } from '../components/Banner.ts';
import { KpiCard } from '../components/KpiCard.ts';
import { Icons } from '../components/Icons.ts';

const money = (value: number): string =>
  `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export class DarfView {
  private container: HTMLElement;
  private operationRepo: IOperationRepository;
  private assetRepo: IAssetRepository;
  private paymentRepo: IDarfPaymentRepository;
  private darfCalculator = new DarfCalculator();

  constructor(
    container: HTMLElement,
    operationRepo: IOperationRepository = new PersistentOperationRepository(),
    assetRepo: IAssetRepository = new PersistentAssetRepository(),
    paymentRepo: IDarfPaymentRepository = new PersistentDarfPaymentRepository(),
  ) {
    this.container = container;
    this.operationRepo = operationRepo;
    this.assetRepo = assetRepo;
    this.paymentRepo = paymentRepo;
  }

  async render(): Promise<void> {
    const operations = await this.operationRepo.getAll();
    const assets = await this.assetRepo.getAll();
    const assetTypes = new Map<string, AssetType>(
      assets.map((asset) => [asset.ticker.toUpperCase(), asset.type]),
    );

    const darfs = this.darfCalculator.calculate(operations, assetTypes);
    const paidMonths = await this.paymentRepo.getPaidMonths();

    const totalTaxDue = darfs.reduce(
      (acc, d) => acc + (paidMonths.has(d.monthYear) ? 0 : d.taxDue),
      0,
    );
    const paidTaxTotal = darfs.reduce(
      (acc, d) => acc + (paidMonths.has(d.monthYear) ? d.taxDue : 0),
      0,
    );
    const monthsWithTax = darfs.filter((d) => d.taxDue > 0 && !paidMonths.has(d.monthYear)).length;
    const taxDueSubtext =
      paidTaxTotal > 0
        ? `${monthsWithTax} meses a pagar · ${money(paidTaxTotal)} já pago`
        : `${monthsWithTax} meses com imposto a pagar`;
    const latestDarf = darfs.length > 0 ? darfs[0] : null;
    const accumulatedLoss = latestDarf ? latestDarf.totalLossesCarriedOver : 0;
    const accumulatedDarf = darfs.length > 0 ? darfs[0].taxAccumulated : 0;
    const monthsWithWarnings = darfs.filter((d) => d.warnings.length > 0).length;

    this.container.innerHTML = `
      <div class="view-content">
        <div class="view-header">
          <div>
            <h2 class="view-title">${Icons.calculator(22)} Calculadora e Apuração de DARF</h2>
            <p class="view-subtitle">Ações e Units Swing 15% (isenção até R$ 20 mil nas vendas), Day Trade 20%, Opções 15%, BDRs 15%, ETFs 15%, FIIs 20% e FI-Infra isento para pessoa física. Prejuízos compensam apenas dentro do mesmo grupo: swing (ações, units, BDRs, ETFs e opções), day trade e FII. DARF abaixo de R$ 10,00 acumula para o mês seguinte.</p>
          </div>
        </div>

        <!-- KPI Cards -->
        <div class="kpi-grid">
          ${KpiCard.generateHtml({
            title: 'Total de Imposto Devido',
            icon: Icons.dollarSign(18),
            value: money(totalTaxDue),
            subtext: taxDueSubtext,
          })}
          ${KpiCard.generateHtml({
            title: 'Meses com Venda',
            icon: Icons.calendar(18),
            value: String(darfs.length),
            subtext: 'Competências apuradas',
          })}
          ${KpiCard.generateHtml({
            title: 'Prejuízo a Compensar',
            icon: Icons.trendingDown(18, 'text-danger'),
            value: money(accumulatedLoss),
            subtext: 'Saldo acumulado para meses futuros',
          })}
          ${KpiCard.generateHtml({
            title: 'Acumulado p/ DARF',
            icon: Icons.calendar(18),
            value: money(accumulatedDarf),
            subtext: 'Abaixo de R$ 10,00, soma no mês seguinte',
          })}
        </div>

        ${
          monthsWithWarnings > 0
            ? `<div style="margin-top: 16px;">
                ${Banner.generateHtml({
                  type: 'error',
                  message: `${monthsWithWarnings} ${monthsWithWarnings === 1 ? 'competência tem' : 'competências têm'} venda maior que a custódia registrada. O imposto pode estar subestimado — importe o histórico de compras anterior.`,
                })}
              </div>`
            : ''
        }

        <!-- Tabela Mensal -->
        <div class="card table-card" style="margin-top: 24px;">
          <div class="card-header-flex">
            <div>
              <h3 class="card-title">Apuração Mensal por Competência</h3>
              <p class="card-subtitle">Cálculo individualizado aplicando compensação de prejuízos e alíquotas oficiais.</p>
            </div>
            <span class="badge badge-info">${darfs.length} meses apurados</span>
          </div>

          ${
            darfs.length === 0
              ? `<div class="chart-empty" style="padding: 32px;">Nenhuma operação de venda registrada para apuração de imposto.</div>`
              : `
            <div class="table-responsive">
              <table class="data-table darf-table">
                <thead>
                  <tr>
                    <th>Mês/Ano</th>
                    <th class="text-right">Vendas Ações</th>
                    <th>Isenção Ações</th>
                    <th class="text-right">Lucro Ações (15%)</th>
                    <th class="text-right">Day Trade (20%)</th>
                    <th class="text-right">Opções (15%)</th>
                    <th class="text-right">Units (15%)</th>
                    <th class="text-right">BDRs (15%)</th>
                    <th class="text-right">ETFs (15%)</th>
                    <th class="text-right">FIIs (20%)</th>
                    <th class="text-right">FI-Infra (isento)</th>
                    <th class="text-right">Prejuízo a Transp.</th>
                    <th class="text-right">DARF Devido</th>
                    <th>Vencimento</th>
                    <th>Pagamento</th>
                  </tr>
                </thead>
                <tbody>
                  ${darfs.map((d) => this.renderRow(d, paidMonths.has(d.monthYear))).join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>
      </div>
    `;

    this.bindPaymentButtons();
  }

  private renderRow(darf: Darf, isPaid: boolean): string {
    const isExemptBadge = darf.isStockExempt
      ? Badge.generateHtml({ label: 'Isento (< 20k)', variant: 'info' })
      : Badge.generateHtml({ label: 'Tributável (> 20k)', variant: 'warning' });

    // Non-zero DARF is the number the user has to pay: red while pending,
    // green once marked as paid.
    const taxAmount =
      darf.taxDue > 0
        ? Badge.generateHtml({
            label: money(darf.taxDue),
            variant: isPaid ? 'success' : 'danger',
            className: 'font-mono',
          })
        : `<span class="text-muted font-mono">${money(darf.taxDue)}</span>`;

    const paymentCell = `<button type="button" class="btn btn-small ${isPaid ? 'btn-selected' : 'btn-danger'} btn-darf-pay"
      data-month="${darf.monthYear}" data-paid="${isPaid}"
      title="${isPaid ? 'Desmarcar este DARF como pago' : 'Marcar este DARF como pago'}">
      ${isPaid ? 'Pago' : 'Pagar'}
    </button>`;
    const dueDateStr = darf.dueDate
      ? `${String(darf.dueDate.getDate()).padStart(2, '0')}/${String(darf.dueDate.getMonth() + 1).padStart(2, '0')}/${darf.dueDate.getFullYear()}`
      : '-';

    const accumulationBadge =
      darf.taxAccumulated > 0
        ? `<div class="text-muted" style="font-size: 11px; margin-top: 4px;">+ ${money(darf.taxAccumulated)} acumulado</div>`
        : '';

    const warningBadge =
      darf.warnings.length > 0
        ? `<div style="margin-top: 4px;" title="${darf.warnings.join(' | ')}">
            ${Badge.generateHtml({ label: '⚠ custódia', variant: 'danger' })}
          </div>`
        : '';

    const profitCell = (value: number): string =>
      `<td class="text-right font-mono ${value > 0 ? 'text-success' : value < 0 ? 'text-danger' : ''}">${money(value)}</td>`;

    const lossBreakdown = [
      `Swing: ${money(darf.lossesCarriedOver.swing)}`,
      `Day Trade: ${money(darf.lossesCarriedOver.dayTrade)}`,
      `FII: ${money(darf.lossesCarriedOver.fii)}`,
    ].join(' | ');

    return `
      <tr>
        <td class="font-bold font-mono">${darf.monthYear}${warningBadge}</td>
        <td class="text-right font-mono">${money(darf.stockSales)}</td>
        <td>${isExemptBadge}</td>
        ${profitCell(darf.stockProfit)}
        ${profitCell(darf.dayTradeProfit)}
        ${profitCell(darf.optionProfit)}
        ${profitCell(darf.unitProfit)}
        ${profitCell(darf.bdrProfit)}
        ${profitCell(darf.etfProfit)}
        ${profitCell(darf.fiiProfit)}
        ${profitCell(darf.fiInfraProfit)}
        <td class="text-right font-mono text-muted" title="${lossBreakdown}">${money(darf.totalLossesCarriedOver)}</td>
        <td class="text-right">${taxAmount}${accumulationBadge}</td>
        <td>${dueDateStr}</td>
        <td>${paymentCell}</td>
      </tr>
    `;
  }

  private bindPaymentButtons(): void {
    const buttons = this.container.querySelectorAll<HTMLButtonElement>('.btn-darf-pay');

    buttons.forEach((button) => {
      button.addEventListener('click', async () => {
        const monthYear = button.dataset.month;
        if (!monthYear) return;

        button.disabled = true;
        await this.paymentRepo.setPaid(monthYear, button.dataset.paid !== 'true');
        await this.render();
      });
    });
  }
}
