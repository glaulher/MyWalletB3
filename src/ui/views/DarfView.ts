import { DarfCalculator } from '../../core/services/DarfCalculator.ts';
import {
  calculateDarfOverdue,
  DarfOverdueBreakdown,
} from '../../core/services/DarfPenaltyCalculator.ts';
import { SelicService } from '../../core/services/SelicService.ts';
import { Darf } from '../../core/entities/Darf.ts';
import { IOperationRepository } from '../../core/repositories/IOperationRepository.ts';
import { IAssetRepository } from '../../core/repositories/IAssetRepository.ts';
import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';
import { PersistentOperationRepository } from '../../infrastructure/repositories/PersistentOperationRepository.ts';
import { PersistentAssetRepository } from '../../infrastructure/repositories/PersistentAssetRepository.ts';
import { PersistentDarfPaymentRepository } from '../../infrastructure/repositories/PersistentDarfPaymentRepository.ts';
import { PersistentSelicStore } from '../../infrastructure/repositories/PersistentSelicStore.ts';
import { AssetType } from '../../core/entities/Asset.ts';
import { Badge } from '../components/Badge.ts';
import { Banner } from '../components/Banner.ts';
import { KpiCard } from '../components/KpiCard.ts';
import { Icons } from '../components/Icons.ts';

const money = (value: number): string =>
  `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function buildTaxDueSubtext(
  monthsWithTax: number,
  totalPenalty: number,
  paidTaxTotal: number,
): string {
  if (paidTaxTotal <= 0 && totalPenalty <= 0) {
    return `${monthsWithTax} meses com imposto a pagar`;
  }
  const parts = [`${monthsWithTax} meses a pagar`];
  if (totalPenalty > 0) {
    parts.push(`incl. ${money(totalPenalty)} multa/juros`);
  }
  if (paidTaxTotal > 0) {
    parts.push(`${money(paidTaxTotal)} já pago`);
  }
  return parts.join(' · ');
}

function buildTaxAmountCell(darf: Darf, isPaid: boolean, breakdown: DarfOverdueBreakdown): string {
  if (darf.taxDue <= 0) {
    return `<span class="text-muted font-mono">${money(darf.taxDue)}</span>`;
  }

  const displayedAmount = breakdown.isOverdue ? breakdown.totalUpdated : darf.taxDue;
  const badgeHtml = Badge.generateHtml({
    label: money(displayedAmount),
    variant: isPaid ? 'success' : 'danger',
    className: 'font-mono',
  });

  if (!breakdown.isOverdue) {
    return badgeHtml;
  }

  const partialSelic =
    breakdown.missingSelicMonths.length > 0
      ? '<div class="text-muted" style="font-size: 11px;">Selic BCB parcial/offline</div>'
      : '';

  return `${badgeHtml}
    <div class="text-danger" style="font-size: 11px; margin-top: 4px;" title="Principal ${money(breakdown.principal)} + Multa ${money(breakdown.fineAmount)} + Juros Selic ${money(breakdown.interestAmount)}">
      ${breakdown.daysOverdue}d atraso · Principal ${money(breakdown.principal)} + Multa ${money(breakdown.fineAmount)} + Juros ${money(breakdown.interestAmount)}
    </div>${partialSelic}`;
}

function isPastDueUnpaid(darf: Darf, paidMonths: Set<string>, today: Date): boolean {
  if (darf.taxDue < 10 || paidMonths.has(darf.monthYear) || !darf.dueDate) {
    return false;
  }
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const dueDay = Date.UTC(
    darf.dueDate.getFullYear(),
    darf.dueDate.getMonth(),
    darf.dueDate.getDate(),
  );
  return todayDay > dueDay;
}

function noPenaltyBreakdown(darf: Darf): DarfOverdueBreakdown {
  return {
    principal: darf.taxDue,
    daysOverdue: 0,
    isOverdue: false,
    fineRate: 0,
    fineAmount: 0,
    interestRate: 0,
    interestAmount: 0,
    totalUpdated: darf.taxDue,
    missingSelicMonths: [],
  };
}

function grossProfitOf(darf: Darf): number {
  return (
    darf.stockProfit +
    darf.dayTradeProfit +
    darf.optionProfit +
    darf.unitProfit +
    darf.bdrProfit +
    darf.etfProfit +
    darf.fiiProfit +
    darf.fiInfraProfit
  );
}

function summarizeDarfView(
  darfs: Darf[],
  breakdowns: DarfOverdueBreakdown[],
  paidMonths: Set<string>,
) {
  let totalTaxDue = 0;
  let totalPenalty = 0;
  let paidTaxTotal = 0;
  let paidMonthsCount = 0;
  let totalGrossProfit = 0;
  let monthsWithTax = 0;
  let monthsWithWarnings = 0;

  for (let i = 0; i < darfs.length; i++) {
    const darf = darfs[i];
    const isPaid = paidMonths.has(darf.monthYear);
    totalGrossProfit += grossProfitOf(darf);
    if (darf.warnings.length > 0) monthsWithWarnings++;

    if (isPaid) {
      paidTaxTotal += darf.taxDue;
      paidMonthsCount++;
    } else {
      totalTaxDue += breakdowns[i].totalUpdated;
      totalPenalty += breakdowns[i].fineAmount + breakdowns[i].interestAmount;
      if (darf.taxDue > 0) monthsWithTax++;
    }
  }

  const totalTaxDeducted = paidTaxTotal + totalTaxDue;
  const netProfitAfterTax = totalGrossProfit - totalTaxDeducted;
  const latestDarf = darfs[0] ?? null;
  return {
    totalTaxDue,
    taxDueSubtext: buildTaxDueSubtext(monthsWithTax, totalPenalty, paidTaxTotal),
    paidTaxTotal,
    paidTaxSubtext: `${paidMonthsCount} ${paidMonthsCount === 1 ? 'competência paga' : 'competências pagas'}`,
    netProfitAfterTax,
    netProfitSubtext: `Bruto ${money(totalGrossProfit)} − Imposto ${money(totalTaxDeducted)}`,
    accumulatedLoss: latestDarf?.totalLossesCarriedOver ?? 0,
    accumulatedDarf: latestDarf?.taxAccumulated ?? 0,
    monthsWithWarnings,
  };
}

export class DarfView {
  private container: HTMLElement;
  private operationRepo: IOperationRepository;
  private assetRepo: IAssetRepository;
  private paymentRepo: IDarfPaymentRepository;
  private selicService: SelicService;
  private todayProvider: () => Date;
  private darfCalculator = new DarfCalculator();

  constructor(
    container: HTMLElement,
    operationRepo: IOperationRepository = new PersistentOperationRepository(),
    assetRepo: IAssetRepository = new PersistentAssetRepository(),
    paymentRepo: IDarfPaymentRepository = new PersistentDarfPaymentRepository(),
    selicService: SelicService = new SelicService(new PersistentSelicStore()),
    todayProvider: () => Date = () => new Date(),
  ) {
    this.container = container;
    this.operationRepo = operationRepo;
    this.assetRepo = assetRepo;
    this.paymentRepo = paymentRepo;
    this.selicService = selicService;
    this.todayProvider = todayProvider;
  }

  async render(): Promise<void> {
    const operations = await this.operationRepo.getAll();
    const assets = await this.assetRepo.getAll();
    const assetTypes = new Map<string, AssetType>(
      assets.map((asset) => [asset.ticker.toUpperCase(), asset.type]),
    );

    const darfs = this.darfCalculator.calculate(operations, assetTypes);
    const paidMonths = await this.paymentRepo.getPaidMonths();
    const penaltiesEnabled = (await this.paymentRepo.isOverduePenaltyEnabled?.()) ?? false;
    const today = this.todayProvider();

    const overdueUnpaidDarfs = darfs.filter((d) => isPastDueUnpaid(d, paidMonths, today));
    const selicRates =
      penaltiesEnabled && overdueUnpaidDarfs.length > 0
        ? await this.fetchSelicForOverdue(overdueUnpaidDarfs, today)
        : new Map<string, number>();

    const breakdowns = darfs.map((d) =>
      penaltiesEnabled
        ? calculateDarfOverdue(d, paidMonths.has(d.monthYear), today, selicRates)
        : noPenaltyBreakdown(d),
    );

    const {
      totalTaxDue,
      taxDueSubtext,
      paidTaxTotal,
      paidTaxSubtext,
      netProfitAfterTax,
      netProfitSubtext,
      accumulatedLoss,
      accumulatedDarf,
      monthsWithWarnings,
    } = summarizeDarfView(darfs, breakdowns, paidMonths);

    const overdueNoticeBanner =
      overdueUnpaidDarfs.length > 0 && !penaltiesEnabled
        ? `<div style="margin-top: 16px;">
            ${Banner.generateHtml({
              type: 'info',
              message: `Há ${overdueUnpaidDarfs.length} ${overdueUnpaidDarfs.length === 1 ? 'competência vencida em aberto' : 'competências vencidas em aberto'}. Marque o que já pagou (ou clique em "Marcar vencidos como pagos") e ative "Calcular multa e Selic de atraso" quando quiser atualizar valores em mora.`,
            })}
          </div>`
        : '';

    this.container.innerHTML = `
      <div class="view-content">
        <div class="view-header">
          <div>
            <h2 class="view-title">${Icons.calculator(22)} Calculadora e Apuração de DARF</h2>
            <p class="view-subtitle">Ações e Units Swing 15% (isenção até R$ 20 mil nas vendas), Day Trade 20%, Opções 15%, BDRs 15%, ETFs 15%, FIIs 20% e FI-Infra isento para pessoa física. Prejuízos compensam apenas dentro do mesmo grupo: swing (ações, units, BDRs, ETFs e opções), day trade e FII. DARF abaixo de R$ 10,00 acumula para o mês seguinte; em atraso pode incluir multa (0,33%/dia, teto 20%) e juros Selic (BCB).</p>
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
            title: 'Total de Imposto Pago',
            icon: Icons.check(18, 'text-success'),
            value: money(paidTaxTotal),
            subtext: paidTaxSubtext,
          })}
          ${KpiCard.generateHtml({
            title: 'Lucro Líquido (Pós-IR)',
            icon:
              netProfitAfterTax >= 0
                ? Icons.trendingUp(18, 'text-success')
                : Icons.trendingDown(18, 'text-danger'),
            value: money(netProfitAfterTax),
            subtext: netProfitSubtext,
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

        ${overdueNoticeBanner}

        <!-- Tabela Mensal -->
        <div class="card table-card" style="margin-top: 24px;">
          <div class="card-header-flex">
            <div>
              <h3 class="card-title">Apuração Mensal por Competência</h3>
              <p class="card-subtitle">Cálculo individualizado aplicando compensação de prejuízos, alíquotas oficiais e controle de pagamento.</p>
            </div>
            <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
              <label class="fund-toggle" title="Quando ativado, calcula multa (0,33%/dia até 20%) e juros Selic (BCB) sobre DARFs vencidos e não pagos">
                <input type="checkbox" id="chk-darf-penalties" ${penaltiesEnabled ? 'checked' : ''} />
                <span>Calcular multa e Selic de atraso</span>
              </label>
              ${
                overdueUnpaidDarfs.length > 0
                  ? `<button type="button" id="btn-darf-mark-overdue-paid" class="btn btn-small btn-secondary" title="Marca como pagos todos os DARFs já vencidos até hoje">
                      Marcar vencidos como pagos (${overdueUnpaidDarfs.length})
                    </button>`
                  : ''
              }
              <span class="badge badge-info">${darfs.length} meses apurados</span>
            </div>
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
                  ${darfs
                    .map((d, idx) =>
                      this.renderRow(d, paidMonths.has(d.monthYear), breakdowns[idx]),
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>
      </div>
    `;

    this.bindPaymentButtons();
    this.bindOverdueControls(overdueUnpaidDarfs);
  }

  private async fetchSelicForOverdue(
    overdueDarfs: Darf[],
    today: Date,
  ): Promise<Map<string, number>> {
    const earliest = overdueDarfs
      .map((d) => d.dueDate!)
      .reduce((min, d) => (d < min ? d : min), overdueDarfs[0].dueDate!);
    const start = new Date(earliest.getFullYear(), earliest.getMonth(), 1);
    const result = await this.selicService.getMonthlyRates(start, today);
    return result.rates;
  }

  private renderRow(darf: Darf, isPaid: boolean, breakdown: DarfOverdueBreakdown): string {
    const isExemptBadge = darf.isStockExempt
      ? Badge.generateHtml({ label: 'Isento (< 20k)', variant: 'info' })
      : Badge.generateHtml({ label: 'Tributável (> 20k)', variant: 'warning' });

    const taxAmount = buildTaxAmountCell(darf, isPaid, breakdown);

    const paymentCell =
      darf.taxDue >= 10
        ? `<button type="button" class="btn btn-small ${isPaid ? 'btn-selected' : 'btn-danger'} btn-darf-pay"
      data-month="${darf.monthYear}" data-paid="${isPaid}"
      title="${isPaid ? 'Desmarcar este DARF como pago' : 'Marcar este DARF como pago'}">
      ${isPaid ? 'Pago' : 'Pagar'}
    </button>`
        : '<span class="text-muted">—</span>';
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

  private bindOverdueControls(overdueUnpaidDarfs: Darf[]): void {
    const penaltyCheckbox = this.container.querySelector('#chk-darf-penalties') as HTMLInputElement;
    if (penaltyCheckbox) {
      penaltyCheckbox.addEventListener('change', async () => {
        penaltyCheckbox.disabled = true;
        await this.paymentRepo.setOverduePenaltyEnabled?.(penaltyCheckbox.checked);
        await this.render();
      });
    }

    const markOverdueBtn = this.container.querySelector(
      '#btn-darf-mark-overdue-paid',
    ) as HTMLButtonElement;
    if (markOverdueBtn) {
      markOverdueBtn.addEventListener('click', async () => {
        markOverdueBtn.disabled = true;
        for (const darf of overdueUnpaidDarfs) {
          await this.paymentRepo.setPaid(darf.monthYear, true);
        }
        await this.render();
      });
    }
  }
}
