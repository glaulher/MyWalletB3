import { DashboardController } from '../../core/controllers/DashboardController.ts';
import { ConsolidatedPosition } from '../../core/entities/ConsolidatedPosition.ts';
import {
  BesstPillar,
  DEFAULT_SCREENER_FILTERS,
  DEFAULT_VALUATION_ASSUMPTIONS,
  InvestmentProfile,
  RankedStockAnalysis,
  ScreenerFilterOptions,
  StockFundamentals,
  TickerValuationOverride,
  ValuationAssumptions,
  ValuationExclusionReason,
} from '../../core/entities/FundamentalTypes.ts';
import { IFundamentalRepository } from '../../core/repositories/IFundamentalRepository.ts';
import { FundamentalDataService } from '../../core/services/FundamentalDataService.ts';
import { SectorClassifier } from '../../core/services/SectorClassifier.ts';
import { StockScreenerService } from '../../core/services/StockScreenerService.ts';
import { PersistentFundamentalRepository } from '../../infrastructure/repositories/PersistentFundamentalRepository.ts';
import { Badge } from '../components/Badge.ts';
import { Banner } from '../components/Banner.ts';
import { Button } from '../components/Button.ts';
import { Icons } from '../components/Icons.ts';
import { KpiCard } from '../components/KpiCard.ts';
import { escapeHtml } from '../utils/sanitize.ts';

const PAGE_BATCH_SIZE = 80;

const BESST_LABELS: Record<BesstPillar, string> = {
  banks: 'BESST: Bancos',
  energy: 'BESST: Energia',
  sanitation: 'BESST: Saneamento',
  insurance: 'BESST: Seguros',
  telecom: 'BESST: Telecom',
};

const EXCLUSION_LABELS: Record<ValuationExclusionReason, string> = {
  invalid_price: 'Cotação inválida',
  negative_or_zero_lpa: 'LPA ≤ 0 (prejuízo ou sem dado)',
  negative_or_zero_vpa: 'VPA ≤ 0 (PL negativo ou sem dado)',
  no_positive_dividends: 'Sem dividendo positivo no período',
  invalid_target_yield: 'DY alvo inválido',
  discount_rate_not_above_growth: 'Taxa de desconto (WACC/k) precisa ser maior que g',
  missing_or_negative_fcf:
    'FCL por ação não informado ou negativo (ajuste nos detalhes ou habilite proxy LPA)',
  missing_or_zero_pe: 'P/L ≤ 0 ou indisponível',
  non_positive_growth: 'Crescimento (G) ≤ 0 ou indisponível',
  insufficient_sector_peers: 'Menos de 2 empresas comparáveis no setor',
};

const METRIC_LABELS: Record<'pe' | 'pb' | 'evEbitda' | 'dividendYield', string> = {
  pe: 'P/L',
  pb: 'P/VP',
  evEbitda: 'EV/EBITDA',
  dividendYield: 'Dividend Yield',
};

function money(value: number): string {
  return `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function pct(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function num(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function parseOptionalInputNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

export class FundamentalsView {
  private container: HTMLElement;
  private controller: DashboardController;
  private fundamentalRepo: IFundamentalRepository;
  private dataService: FundamentalDataService;
  private screener = new StockScreenerService();

  private stocks: StockFundamentals[] = [];
  private positions: ConsolidatedPosition[] = [];
  private assumptions: ValuationAssumptions = { ...DEFAULT_VALUATION_ASSUMPTIONS };
  private overrides: TickerValuationOverride[] = [];
  private filters: ScreenerFilterOptions = { ...DEFAULT_SCREENER_FILTERS };

  private visibleCount = PAGE_BATCH_SIZE;
  private showAssumptionsPanel = false;
  private isSyncing = false;
  private statusBanner: { type: 'info' | 'success' | 'error'; message: string } | null = null;
  private selectedTicker: string | null = null;
  private lastRanked: RankedStockAnalysis[] = [];

  constructor(
    container: HTMLElement,
    controller: DashboardController,
    fundamentalRepo: IFundamentalRepository = new PersistentFundamentalRepository(),
    dataService?: FundamentalDataService,
  ) {
    this.container = container;
    this.controller = controller;
    this.fundamentalRepo = fundamentalRepo;
    this.dataService = dataService ?? new FundamentalDataService(this.fundamentalRepo);
  }

  async render(): Promise<void> {
    const summary = await this.controller.load();
    const stocks = await this.fundamentalRepo.getStocks();
    const assumptions = await this.fundamentalRepo.getGlobalAssumptions();
    const overrides = await this.fundamentalRepo.getTickerOverrides();

    this.positions = summary.positions;
    this.stocks = stocks;
    this.assumptions = assumptions;
    this.overrides = overrides;

    this.renderCurrentState();
  }

  private renderCurrentState(): void {
    const rankedAll = this.screener.analyzeAndRank(
      this.stocks,
      this.positions,
      this.assumptions,
      this.overrides,
      this.filters,
    );
    this.lastRanked = rankedAll;

    const allUnfiltered = this.screener.analyzeAndRank(
      this.stocks,
      this.positions,
      this.assumptions,
      this.overrides,
      { ...DEFAULT_SCREENER_FILTERS, pinPortfolioTop: false },
    );

    const portfolioCount = allUnfiltered.filter((r) => r.portfolio.inPortfolio).length;
    const portfolioOpportunities = allUnfiltered.filter(
      (r) => r.portfolio.inPortfolio && r.attractiveModelsCount >= 1,
    ).length;
    const besstAttractiveCount = allUnfiltered.filter(
      (r) => r.isBesst && r.attractiveModelsCount >= 2,
    ).length;

    const availableSectors = Array.from(
      new Set(this.stocks.map((s) => SectorClassifier.normalizeSectorLabel(s.sector, s.subsector))),
    ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

    const lastUpdated =
      this.stocks.length > 0
        ? new Date(this.stocks[0].updatedAt).toLocaleString('pt-BR')
        : 'Ainda não sincronizado';

    const slice = rankedAll.slice(0, this.visibleCount);
    const hasMore = rankedAll.length > slice.length;

    this.container.innerHTML = `
      <div class="view-content">
        <div class="view-header">
          <div>
            <h2 class="view-title">${Icons.compass(22)} Análise Fundamentalista & Melhores Ações</h2>
            <p class="view-subtitle">
              Avaliação pelos 6 modelos (Graham, Barsi/BESST, DCF, Gordon, Múltiplos Relativos e Peter Lynch PEG) sobre toda a B3, com destaque automático para sua carteira. Atualizado em: <strong>${escapeHtml(lastUpdated)}</strong>.
            </p>
          </div>
          <div class="header-actions">
            <input type="file" id="fund-import-input" accept=".csv,.json,.txt" class="hidden-input" />
            ${Button.generateHtml({
              id: 'btn-fund-sync',
              label: this.isSyncing ? 'Sincronizando...' : 'Sincronizar B3',
              icon: Icons.refresh(16, this.isSyncing ? 'spin-animation' : ''),
              variant: 'primary',
              disabled: this.isSyncing,
            })}
            ${Button.generateHtml({
              id: 'btn-fund-import',
              label: 'Importar CSV/JSON',
              icon: Icons.upload(16),
              variant: 'secondary',
            })}
            ${Button.generateHtml({
              id: 'btn-fund-assumptions',
              label: 'Premissas',
              icon: Icons.edit(16),
              variant: this.showAssumptionsPanel ? 'primary' : 'secondary',
            })}
          </div>
        </div>

        ${
          this.statusBanner
            ? `<div style="margin-bottom: 16px;">${Banner.generateHtml(this.statusBanner)}</div>`
            : ''
        }

        <div class="kpi-grid">
          ${KpiCard.generateHtml({
            title: 'Ações B3 Analisadas',
            icon: Icons.barChart(18),
            value: String(this.stocks.length),
            subtext: `${rankedAll.length} correspondem aos filtros`,
          })}
          ${KpiCard.generateHtml({
            title: 'Na Minha Carteira',
            icon: Icons.wallet(18),
            value: String(portfolioCount),
            subtext: 'Ações da sua custódia identificadas',
          })}
          ${KpiCard.generateHtml({
            title: 'Oportunidades na Carteira',
            icon: Icons.trendingUp(18, 'text-success'),
            value: String(portfolioOpportunities),
            subtext: 'Descontadas em ≥ 1 modelo',
          })}
          ${KpiCard.generateHtml({
            title: 'BESST Atrativas',
            icon: Icons.shieldCheck(18),
            value: String(besstAttractiveCount),
            subtext: 'Bancos, Energia, Saneamento, Seguros, Telecom',
          })}
        </div>

        ${this.showAssumptionsPanel ? this.renderAssumptionsPanel() : ''}

        <div class="card fund-controls-card" style="margin-top: 20px;">
          <div class="fund-search-row">
            <div class="fund-search-box">
              <span class="fund-search-icon">${Icons.search(16)}</span>
              <input
                type="text"
                id="fund-search-input"
                class="fund-search-input"
                placeholder="Buscar ação por ticker, empresa ou setor (ex: ITUB4, Taesa, Energia)..."
                value="${escapeHtml(this.filters.searchQuery)}"
              />
              ${
                this.filters.searchQuery
                  ? `<button type="button" id="btn-fund-clear-search" class="fund-clear-btn" title="Limpar busca">×</button>`
                  : ''
              }
            </div>

            <div class="fund-profile-tabs" role="tablist">
              ${this.renderProfileButton('all', 'Consenso Geral')}
              ${this.renderProfileButton('dividends', 'Dividendos (Barsi/Gordon)')}
              ${this.renderProfileButton('value', 'Value (Graham/Múltiplos)')}
              ${this.renderProfileButton('growth', 'Crescimento (Lynch/DCF)')}
            </div>
          </div>

          <div class="fund-filters-row">
            <label class="fund-toggle">
              <input type="checkbox" id="chk-pin-portfolio" ${this.filters.pinPortfolioTop ? 'checked' : ''} />
              <span>Fixar minha carteira no topo</span>
            </label>
            <label class="fund-toggle">
              <input type="checkbox" id="chk-only-portfolio" ${this.filters.onlyPortfolio ? 'checked' : ''} />
              <span>Somente minha carteira</span>
            </label>
            <label class="fund-toggle">
              <input type="checkbox" id="chk-only-besst" ${this.filters.onlyBesst ? 'checked' : ''} />
              <span>Somente BESST</span>
            </label>

            <div class="fund-select-group">
              <label for="sel-fund-sector">Setor:</label>
              <select id="sel-fund-sector" class="fund-select">
                <option value="all" ${this.filters.sector === 'all' ? 'selected' : ''}>Todos os setores</option>
                ${availableSectors
                  .map(
                    (sec) =>
                      `<option value="${escapeHtml(sec)}" ${this.filters.sector === sec ? 'selected' : ''}>${escapeHtml(sec)}</option>`,
                  )
                  .join('')}
              </select>
            </div>

            <div class="fund-select-group">
              <label for="sel-fund-liquidity">Liquidez diária mín.:</label>
              <select id="sel-fund-liquidity" class="fund-select">
                <option value="0" ${this.filters.minDailyLiquidity === 0 ? 'selected' : ''}>Sem mínimo</option>
                <option value="500000" ${this.filters.minDailyLiquidity === 500000 ? 'selected' : ''}>R$ 500 mil</option>
                <option value="1000000" ${this.filters.minDailyLiquidity === 1000000 ? 'selected' : ''}>R$ 1 milhão</option>
                <option value="5000000" ${this.filters.minDailyLiquidity === 5000000 ? 'selected' : ''}>R$ 5 milhões</option>
              </select>
            </div>
          </div>
        </div>

        <div class="card table-card" style="margin-top: 20px;">
          <div class="card-header-flex">
            <div>
              <h3 class="card-title">Ranking de Ações — ${escapeHtml(this.getProfileLabel(this.filters.profile))}</h3>
              <p class="card-subtitle">Clique em qualquer linha para abrir os 6 métodos detalhados, comparação setorial e ajustar premissas do ativo.</p>
            </div>
            <span class="badge badge-info">${rankedAll.length} ações exibidas</span>
          </div>

          ${
            this.stocks.length === 0
              ? `
                <div class="empty-state" style="padding: 40px 20px;">
                  <div class="empty-state-icon">${Icons.compass(32)}</div>
                  <h3>Nenhum dado fundamentalista carregado</h3>
                  <p>Clique em <strong>"Sincronizar B3"</strong> acima para buscar todas as ações da B3 ou importe um arquivo CSV/JSON.</p>
                </div>
              `
              : slice.length === 0
                ? `<div class="chart-empty" style="padding: 32px;">Nenhuma ação encontrada para os filtros atuais.</div>`
                : `
                <div class="table-responsive">
                  <table class="data-table fund-table">
                    <thead>
                      <tr>
                        <th>Ação / Setor</th>
                        <th class="text-right">Cotação</th>
                        <th class="text-center">Consenso</th>
                        <th class="text-right">Barsi (Teto)</th>
                        <th class="text-right">Graham (VI)</th>
                        <th class="text-right">DCF / Gordon</th>
                        <th class="text-right">Lynch (PEG)</th>
                        <th class="text-center">Múltiplos vs Setor</th>
                        <th class="text-center">Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${slice.map((item) => this.renderRow(item)).join('')}
                    </tbody>
                  </table>
                </div>
                ${
                  hasMore
                    ? `<div style="text-align: center; padding: 16px;">
                        <button type="button" id="btn-fund-load-more" class="btn btn-secondary">
                          Carregar mais (${rankedAll.length - slice.length} restantes)
                        </button>
                      </div>`
                    : ''
                }
              `
          }
        </div>
      </div>

      ${this.selectedTicker ? this.renderDetailModal() : ''}
    `;

    this.bindEvents();
  }

  private renderProfileButton(profile: InvestmentProfile, label: string): string {
    const active = this.filters.profile === profile;
    return `<button type="button" class="btn ${active ? 'btn-primary' : 'btn-secondary'} fund-profile-btn" data-profile="${profile}">${label}</button>`;
  }

  private getProfileLabel(profile: InvestmentProfile): string {
    switch (profile) {
      case 'dividends':
        return 'Foco em Dividendos (Barsi & Gordon)';
      case 'value':
        return 'Foco em Value (Graham & Múltiplos)';
      case 'growth':
        return 'Foco em Crescimento (Peter Lynch & DCF)';
      case 'all':
      default:
        return 'Consenso Geral (6 Modelos)';
    }
  }

  private renderAssumptionsPanel(): string {
    const a = this.assumptions;
    return `
      <div class="card fund-assumptions-card" style="margin-top: 16px;">
        <div class="card-header-flex">
          <div>
            <h3 class="card-title">Premissas Globais dos Modelos</h3>
            <p class="card-subtitle">Aplicadas a todas as ações que não possuem personalização individual.</p>
          </div>
        </div>
        <div class="fund-assumptions-grid">
          <label class="fund-field">
            <span>DY Alvo Barsi (%)</span>
            <input type="number" step="0.5" min="1" max="30" id="inp-barsi-dy" value="${(a.barsiTargetYield * 100).toFixed(1)}" />
          </label>
          <label class="fund-field">
            <span>WACC DCF (%)</span>
            <input type="number" step="0.5" min="2" max="40" id="inp-dcf-wacc" value="${(a.dcfWacc * 100).toFixed(1)}" />
          </label>
          <label class="fund-field">
            <span>Crescimento Perpétuo DCF g (%)</span>
            <input type="number" step="0.5" min="0" max="15" id="inp-dcf-g" value="${(a.dcfPerpetualGrowth * 100).toFixed(1)}" />
          </label>
          <label class="fund-field">
            <span>Horizonte DCF</span>
            <select id="inp-dcf-years" class="fund-select">
              <option value="5" ${a.dcfProjectionYears === 5 ? 'selected' : ''}>5 anos</option>
              <option value="10" ${a.dcfProjectionYears === 10 ? 'selected' : ''}>10 anos</option>
            </select>
          </label>
          <label class="fund-field">
            <span>Retorno Exigido Gordon k (%)</span>
            <input type="number" step="0.5" min="2" max="40" id="inp-gordon-k" value="${(a.gordonRequiredReturn * 100).toFixed(1)}" />
          </label>
          <label class="fund-field">
            <span>Crescimento Dividendos Gordon g (%)</span>
            <input type="number" step="0.5" min="0" max="15" id="inp-gordon-g" value="${(a.gordonDividendGrowth * 100).toFixed(1)}" />
          </label>
        </div>
        <div class="fund-assumptions-footer">
          <label class="fund-toggle">
            <input type="checkbox" id="chk-dcf-lpa-proxy" ${a.dcfUseLpaFallback ? 'checked' : ''} />
            <span>Usar LPA como proxy de FCL no DCF quando o FCL por ação não estiver informado</span>
          </label>
          <div style="display: flex; gap: 8px;">
            <button type="button" id="btn-reset-assumptions" class="btn btn-secondary">Restaurar Padrão</button>
            <button type="button" id="btn-save-assumptions" class="btn btn-primary">Salvar Premissas</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderRow(item: RankedStockAnalysis): string {
    const { stock, portfolio } = item;
    const sectorLabel = SectorClassifier.normalizeSectorLabel(stock.sector, stock.subsector);
    const rowClass = portfolio.inPortfolio ? 'fundamental-row-in-portfolio' : '';

    const barsiCell =
      item.barsi.status === 'computed'
        ? `<div class="${item.barsi.data.isAttractive ? 'text-success' : 'text-muted'}">${money(item.barsi.data.ceilingPrice)}</div>
           <div class="fund-sub">${pct(item.barsi.data.upsidePercent)}</div>`
        : `<span class="text-muted">—</span>`;

    const grahamCell =
      item.graham.status === 'computed'
        ? `<div class="${item.graham.data.isAttractive ? 'text-success' : 'text-muted'}">${money(item.graham.data.intrinsicValue)}</div>
           <div class="fund-sub">${pct(item.graham.data.upsidePercent)}</div>`
        : `<span class="text-muted">—</span>`;

    const dcfStr =
      item.dcf.status === 'computed'
        ? `<span class="${item.dcf.data.isAttractive ? 'text-success' : 'text-muted'}">DCF: ${money(item.dcf.data.fairPrice)}</span>`
        : `<span class="text-muted">DCF: —</span>`;
    const gordonStr =
      item.gordon.status === 'computed'
        ? `<span class="${item.gordon.data.isAttractive ? 'text-success' : 'text-muted'}">Gor: ${money(item.gordon.data.fairPrice)}</span>`
        : `<span class="text-muted">Gor: —</span>`;

    const pegCell =
      item.peterLynch.status === 'computed'
        ? `<span class="${item.peterLynch.data.isAttractive ? 'text-success' : 'text-muted'}">${num(item.peterLynch.data.pegRatio)}</span>
           <div class="fund-sub">G: ${num(item.peterLynch.data.growthRate, 1)}%</div>`
        : `<span class="text-muted">—</span>`;

    const multCell =
      item.relativeMultiples.status === 'computed'
        ? `${Badge.generateHtml({
            label: `${item.relativeMultiples.data.favorableCount}/${item.relativeMultiples.data.comparableCount} melhores`,
            variant: item.relativeMultiples.data.isAttractive ? 'success' : 'secondary',
          })}`
        : `<span class="text-muted">—</span>`;

    const consensusVariant =
      item.attractiveModelsCount >= 4
        ? 'success'
        : item.attractiveModelsCount >= 2
          ? 'info'
          : 'secondary';

    return `
      <tr class="fund-row ${rowClass}" data-ticker="${escapeHtml(stock.ticker)}">
        <td>
          <div class="fund-ticker-line">
            <strong>${escapeHtml(stock.ticker)}</strong>
            ${
              portfolio.inPortfolio
                ? Badge.generateHtml({
                    label: 'Na Carteira',
                    variant: 'info',
                    className: 'fund-badge-wallet',
                  })
                : ''
            }
            ${
              item.besstPillar
                ? Badge.generateHtml({
                    label: BESST_LABELS[item.besstPillar],
                    variant: 'success',
                    className: 'fund-badge-besst',
                  })
                : ''
            }
          </div>
          <div class="fund-sub">${escapeHtml(stock.companyName)} • ${escapeHtml(sectorLabel)}</div>
          ${
            portfolio.inPortfolio
              ? `<div class="fund-portfolio-meta">Custódia: ${portfolio.quantity.toLocaleString('pt-BR')} un. • PM: ${money(portfolio.averagePrice)}</div>`
              : ''
          }
        </td>
        <td class="text-right">
          <div><strong>${money(stock.price)}</strong></div>
          <div class="fund-sub">DY ${num(stock.dividendYield, 1)}% • P/L ${num(stock.pe, 1)}</div>
        </td>
        <td class="text-center">
          ${Badge.generateHtml({
            label: `${item.attractiveModelsCount}/${item.applicableModelsCount} modelos`,
            variant: consensusVariant,
          })}
          ${
            item.averageUpsidePercent !== null
              ? `<div class="fund-sub">Média: ${pct(item.averageUpsidePercent)}</div>`
              : ''
          }
        </td>
        <td class="text-right">${barsiCell}</td>
        <td class="text-right">${grahamCell}</td>
        <td class="text-right">
          <div class="fund-sub">${dcfStr}</div>
          <div class="fund-sub">${gordonStr}</div>
        </td>
        <td class="text-right">${pegCell}</td>
        <td class="text-center">${multCell}</td>
        <td class="text-center">
          <button type="button" class="btn btn-secondary fund-btn-detail" data-ticker="${escapeHtml(stock.ticker)}">
            Detalhes
          </button>
        </td>
      </tr>
    `;
  }

  private renderDetailModal(): string {
    const item = this.lastRanked.find((r) => r.stock.ticker === this.selectedTicker);
    if (!item) return '';

    const { stock, effectiveAssumptions, effectiveOverrides, portfolio } = item;
    const sectorLabel = SectorClassifier.normalizeSectorLabel(stock.sector, stock.subsector);

    return `
      <div class="fund-modal-backdrop" id="fund-detail-backdrop">
        <div class="fund-modal" role="dialog" aria-modal="true">
          <div class="fund-modal-header">
            <div>
              <div class="fund-ticker-line">
                <h3>${escapeHtml(stock.ticker)} — ${escapeHtml(stock.companyName)}</h3>
                ${portfolio.inPortfolio ? Badge.generateHtml({ label: 'Na Carteira', variant: 'info' }) : ''}
                ${item.besstPillar ? Badge.generateHtml({ label: BESST_LABELS[item.besstPillar], variant: 'success' }) : ''}
              </div>
              <p class="view-subtitle">${escapeHtml(sectorLabel)} • Cotação: <strong>${money(stock.price)}</strong> • Liquidez 2m: ${stock.dailyLiquidity ? money(stock.dailyLiquidity) : '—'}</p>
            </div>
            <button type="button" id="btn-fund-close-modal" class="btn btn-secondary">Fechar</button>
          </div>

          <div class="fund-modal-grid">
            ${this.renderModelCard(
              '1. Fórmula de Benjamin Graham',
              '√(22,5 × LPA × VPA)',
              item.graham.status === 'computed'
                ? `Valor Intrínseco: <strong>${money(item.graham.data.intrinsicValue)}</strong> (${pct(item.graham.data.upsidePercent)})<br><small>LPA ${num(item.graham.data.lpa)} • VPA ${num(item.graham.data.vpa)}</small>`
                : EXCLUSION_LABELS[item.graham.reason],
              item.graham.status === 'computed' ? item.graham.data.isAttractive : null,
            )}
            ${this.renderModelCard(
              '2. Método Barsi (BESST & Preço Teto)',
              `DPA / ${(effectiveAssumptions.barsiTargetYield * 100).toFixed(1)}%`,
              item.barsi.status === 'computed'
                ? `Preço Teto: <strong>${money(item.barsi.data.ceilingPrice)}</strong> (${pct(item.barsi.data.upsidePercent)})<br><small>DPA ${money(item.barsi.data.dividendPerShare)} • ${item.besstPillar ? BESST_LABELS[item.besstPillar] : 'Fora do BESST'}</small>`
                : EXCLUSION_LABELS[item.barsi.reason],
              item.barsi.status === 'computed' ? item.barsi.data.isAttractive : null,
            )}
            ${this.renderModelCard(
              '3. Fluxo de Caixa Descontado (DCF)',
              `${effectiveAssumptions.dcfProjectionYears} anos + perpetuidade (WACC ${(effectiveAssumptions.dcfWacc * 100).toFixed(1)}%)`,
              item.dcf.status === 'computed'
                ? `Preço Justo: <strong>${money(item.dcf.data.fairPrice)}</strong> (${pct(item.dcf.data.upsidePercent)})<br><small>Cresc. ${(item.dcf.data.usedGrowthRate * 100).toFixed(1)}% • g ${(item.dcf.data.usedPerpetualGrowth * 100).toFixed(1)}%${item.dcf.data.usedLpaProxy ? ' • Proxy LPA' : ''}</small>`
                : EXCLUSION_LABELS[item.dcf.reason],
              item.dcf.status === 'computed' ? item.dcf.data.isAttractive : null,
            )}
            ${this.renderModelCard(
              '4. Modelo de Gordon',
              'D₁ / (k - g)',
              item.gordon.status === 'computed'
                ? `Preço Justo: <strong>${money(item.gordon.data.fairPrice)}</strong> (${pct(item.gordon.data.upsidePercent)})<br><small>D₁ ${money(item.gordon.data.nextDividend)} • k ${(item.gordon.data.requiredReturn * 100).toFixed(1)}% • g ${(item.gordon.data.dividendGrowth * 100).toFixed(1)}%</small>`
                : EXCLUSION_LABELS[item.gordon.reason],
              item.gordon.status === 'computed' ? item.gordon.data.isAttractive : null,
            )}
            ${this.renderModelCard(
              '5. Múltiplos Relativos',
              'Comparação com mediana do setor',
              item.relativeMultiples.status === 'computed'
                ? `${item.relativeMultiples.data.favorableCount} de ${item.relativeMultiples.data.comparableCount} múltiplos melhores que o setor (${item.relativeMultiples.data.peerCount} pares)<br><small>Vantagem média: ${pct(item.relativeMultiples.data.averageDiscountPercent)}</small>`
                : EXCLUSION_LABELS[item.relativeMultiples.reason],
              item.relativeMultiples.status === 'computed'
                ? item.relativeMultiples.data.isAttractive
                : null,
            )}
            ${this.renderModelCard(
              '6. Método Peter Lynch (PEG Ratio)',
              'P/L ÷ Crescimento Anual (G)',
              item.peterLynch.status === 'computed'
                ? `PEG Ratio: <strong>${num(item.peterLynch.data.pegRatio)}</strong> (${item.peterLynch.data.classification === 'undervalued' ? 'Descontada (< 1,0)' : item.peterLynch.data.classification === 'fair' ? 'Justo (1,0–1,5)' : 'Caro (> 1,5)'})<br><small>P/L ${num(item.peterLynch.data.pe)} • G ${num(item.peterLynch.data.growthRate, 1)}%</small>`
                : EXCLUSION_LABELS[item.peterLynch.reason],
              item.peterLynch.status === 'computed' ? item.peterLynch.data.isAttractive : null,
            )}
          </div>

          ${
            item.relativeMultiples.status === 'computed'
              ? `
                <div style="margin-top: 16px;">
                  <h4 class="card-title" style="margin-bottom: 8px;">Comparativo Setorial (${escapeHtml(item.relativeMultiples.data.sector)})</h4>
                  <div class="table-responsive">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Indicador</th>
                          <th class="text-right">${escapeHtml(stock.ticker)}</th>
                          <th class="text-right">Mediana Setor</th>
                          <th class="text-right">Diferença</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${item.relativeMultiples.data.comparisons
                          .map(
                            (c) => `
                            <tr>
                              <td>${METRIC_LABELS[c.metric]}</td>
                              <td class="text-right">${num(c.stockValue)}${c.metric === 'dividendYield' && c.stockValue !== null ? '%' : ''}</td>
                              <td class="text-right">${num(c.sectorMedian)}${c.metric === 'dividendYield' && c.sectorMedian !== null ? '%' : ''}</td>
                              <td class="text-right ${c.isBetterThanSector === true ? 'text-success' : c.isBetterThanSector === false ? 'text-danger' : ''}">
                                ${c.discountPercent !== null ? pct(c.discountPercent) : '—'}
                              </td>
                            </tr>
                          `,
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>
                </div>
              `
              : ''
          }

          <div class="fund-override-box">
            <h4 class="card-title" style="margin-bottom: 8px;">Personalizar Premissas para ${escapeHtml(stock.ticker)}</h4>
            <p class="card-subtitle" style="margin-bottom: 12px;">Ideal para informar Fluxo de Caixa Livre por ação (FCL), Dividendo projetado ou ajustar WACC/Crescimento específico desta empresa.</p>
            <div class="fund-assumptions-grid">
              <label class="fund-field">
                <span>FCL por ação (R$)</span>
                <input type="number" step="0.01" id="ov-fcf" placeholder="Ex: 2.50" value="${effectiveOverrides?.freeCashFlowPerShare ?? stock.freeCashFlowPerShare ?? ''}" />
              </label>
              <label class="fund-field">
                <span>DPA projetado (R$)</span>
                <input type="number" step="0.01" id="ov-dpa" placeholder="Ex: 1.80" value="${effectiveOverrides?.projectedDpa ?? ''}" />
              </label>
              <label class="fund-field">
                <span>Crescimento Lucro G (%)</span>
                <input type="number" step="0.5" id="ov-growth" placeholder="Ex: 12" value="${effectiveOverrides?.earningsGrowth5y ?? stock.earningsGrowth5y ?? ''}" />
              </label>
              <label class="fund-field">
                <span>WACC DCF (%)</span>
                <input type="number" step="0.5" id="ov-wacc" placeholder="Padrão ${(this.assumptions.dcfWacc * 100).toFixed(1)}" value="${effectiveOverrides?.dcfWacc != null ? (effectiveOverrides.dcfWacc * 100).toFixed(1) : ''}" />
              </label>
              <label class="fund-field">
                <span>Gordon k (%)</span>
                <input type="number" step="0.5" id="ov-k" placeholder="Padrão ${(this.assumptions.gordonRequiredReturn * 100).toFixed(1)}" value="${effectiveOverrides?.gordonRequiredReturn != null ? (effectiveOverrides.gordonRequiredReturn * 100).toFixed(1) : ''}" />
              </label>
              <label class="fund-field">
                <span>Gordon g (%)</span>
                <input type="number" step="0.5" id="ov-g" placeholder="Padrão ${(this.assumptions.gordonDividendGrowth * 100).toFixed(1)}" value="${effectiveOverrides?.gordonDividendGrowth != null ? (effectiveOverrides.gordonDividendGrowth * 100).toFixed(1) : ''}" />
              </label>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px;">
              <button type="button" id="btn-clear-override" class="btn btn-secondary">Limpar Personalização</button>
              <button type="button" id="btn-save-override" class="btn btn-primary">Salvar e Recalcular</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderModelCard(
    title: string,
    formula: string,
    bodyHtml: string,
    isAttractive: boolean | null,
  ): string {
    const badge =
      isAttractive === true
        ? Badge.generateHtml({ label: 'Atrativa', variant: 'success' })
        : isAttractive === false
          ? Badge.generateHtml({ label: 'Cara / Neutro', variant: 'secondary' })
          : Badge.generateHtml({ label: 'N/A', variant: 'warning' });

    return `
      <div class="fund-model-card">
        <div class="fund-model-header">
          <strong>${escapeHtml(title)}</strong>
          ${badge}
        </div>
        <div class="fund-model-formula">${escapeHtml(formula)}</div>
        <div class="fund-model-body">${bodyHtml}</div>
      </div>
    `;
  }

  private bindEvents(): void {
    const syncBtn = this.container.querySelector('#btn-fund-sync');
    syncBtn?.addEventListener('click', async () => {
      await this.handleSync();
    });

    const importBtn = this.container.querySelector('#btn-fund-import');
    const importInput = this.container.querySelector(
      '#fund-import-input',
    ) as HTMLInputElement | null;
    importBtn?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) {
        await this.handleImportFile(file);
      }
    });

    const assumptionsBtn = this.container.querySelector('#btn-fund-assumptions');
    assumptionsBtn?.addEventListener('click', () => {
      this.showAssumptionsPanel = !this.showAssumptionsPanel;
      this.renderCurrentState();
    });

    const searchInput = this.container.querySelector(
      '#fund-search-input',
    ) as HTMLInputElement | null;
    searchInput?.addEventListener('input', (e) => {
      const val = (e.target as HTMLInputElement).value;
      const cursor = (e.target as HTMLInputElement).selectionStart ?? val.length;
      this.filters.searchQuery = val;
      this.visibleCount = PAGE_BATCH_SIZE;
      this.renderCurrentState();
      const refreshedInput = this.container.querySelector(
        '#fund-search-input',
      ) as HTMLInputElement | null;
      if (refreshedInput) {
        refreshedInput.focus();
        refreshedInput.setSelectionRange(cursor, cursor);
      }
    });

    this.container.querySelector('#btn-fund-clear-search')?.addEventListener('click', () => {
      this.filters.searchQuery = '';
      this.visibleCount = PAGE_BATCH_SIZE;
      this.renderCurrentState();
    });

    this.container.querySelectorAll('.fund-profile-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prof = (btn as HTMLElement).dataset.profile as InvestmentProfile;
        if (prof) {
          this.filters.profile = prof;
          this.visibleCount = PAGE_BATCH_SIZE;
          this.renderCurrentState();
        }
      });
    });

    this.container.querySelector('#chk-pin-portfolio')?.addEventListener('change', (e) => {
      this.filters.pinPortfolioTop = (e.target as HTMLInputElement).checked;
      this.renderCurrentState();
    });

    this.container.querySelector('#chk-only-portfolio')?.addEventListener('change', (e) => {
      this.filters.onlyPortfolio = (e.target as HTMLInputElement).checked;
      this.visibleCount = PAGE_BATCH_SIZE;
      this.renderCurrentState();
    });

    this.container.querySelector('#chk-only-besst')?.addEventListener('change', (e) => {
      this.filters.onlyBesst = (e.target as HTMLInputElement).checked;
      this.visibleCount = PAGE_BATCH_SIZE;
      this.renderCurrentState();
    });

    this.container.querySelector('#sel-fund-sector')?.addEventListener('change', (e) => {
      this.filters.sector = (e.target as HTMLSelectElement).value;
      this.visibleCount = PAGE_BATCH_SIZE;
      this.renderCurrentState();
    });

    this.container.querySelector('#sel-fund-liquidity')?.addEventListener('change', (e) => {
      this.filters.minDailyLiquidity = Number((e.target as HTMLSelectElement).value) || 0;
      this.visibleCount = PAGE_BATCH_SIZE;
      this.renderCurrentState();
    });

    this.container.querySelector('#btn-fund-load-more')?.addEventListener('click', () => {
      this.visibleCount += PAGE_BATCH_SIZE;
      this.renderCurrentState();
    });

    this.container.querySelectorAll('.fund-row').forEach((row) => {
      row.addEventListener('click', () => {
        const ticker = (row as HTMLElement).dataset.ticker;
        if (ticker) {
          this.selectedTicker = ticker;
          this.renderCurrentState();
        }
      });
    });

    this.bindAssumptionsEvents();
    this.bindModalEvents();
  }

  private bindAssumptionsEvents(): void {
    this.container.querySelector('#btn-save-assumptions')?.addEventListener('click', async () => {
      const dy = parseOptionalInputNumber(
        (this.container.querySelector('#inp-barsi-dy') as HTMLInputElement)?.value ?? '',
      );
      const wacc = parseOptionalInputNumber(
        (this.container.querySelector('#inp-dcf-wacc') as HTMLInputElement)?.value ?? '',
      );
      const dcfG = parseOptionalInputNumber(
        (this.container.querySelector('#inp-dcf-g') as HTMLInputElement)?.value ?? '',
      );
      const years = Number(
        (this.container.querySelector('#inp-dcf-years') as HTMLSelectElement)?.value ?? '5',
      );
      const gordonK = parseOptionalInputNumber(
        (this.container.querySelector('#inp-gordon-k') as HTMLInputElement)?.value ?? '',
      );
      const gordonG = parseOptionalInputNumber(
        (this.container.querySelector('#inp-gordon-g') as HTMLInputElement)?.value ?? '',
      );
      const useLpaProxy =
        (this.container.querySelector('#chk-dcf-lpa-proxy') as HTMLInputElement)?.checked ?? false;

      this.assumptions = {
        barsiTargetYield:
          dy !== null && dy > 0 ? dy / 100 : DEFAULT_VALUATION_ASSUMPTIONS.barsiTargetYield,
        dcfWacc: wacc !== null && wacc > 0 ? wacc / 100 : DEFAULT_VALUATION_ASSUMPTIONS.dcfWacc,
        dcfPerpetualGrowth:
          dcfG !== null && dcfG >= 0
            ? dcfG / 100
            : DEFAULT_VALUATION_ASSUMPTIONS.dcfPerpetualGrowth,
        dcfProjectionYears: years === 10 ? 10 : 5,
        dcfUseLpaFallback: useLpaProxy,
        gordonRequiredReturn:
          gordonK !== null && gordonK > 0
            ? gordonK / 100
            : DEFAULT_VALUATION_ASSUMPTIONS.gordonRequiredReturn,
        gordonDividendGrowth:
          gordonG !== null && gordonG >= 0
            ? gordonG / 100
            : DEFAULT_VALUATION_ASSUMPTIONS.gordonDividendGrowth,
      };

      await this.fundamentalRepo.saveGlobalAssumptions(this.assumptions);
      this.statusBanner = {
        type: 'success',
        message: 'Premissas globais salvas e aplicadas ao ranking.',
      };
      this.renderCurrentState();
    });

    this.container.querySelector('#btn-reset-assumptions')?.addEventListener('click', async () => {
      this.assumptions = { ...DEFAULT_VALUATION_ASSUMPTIONS };
      await this.fundamentalRepo.saveGlobalAssumptions(this.assumptions);
      this.statusBanner = { type: 'info', message: 'Premissas restauradas para o padrão.' };
      this.renderCurrentState();
    });
  }

  private bindModalEvents(): void {
    const close = () => {
      this.selectedTicker = null;
      this.renderCurrentState();
    };

    this.container.querySelector('#btn-fund-close-modal')?.addEventListener('click', close);
    this.container.querySelector('#fund-detail-backdrop')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).id === 'fund-detail-backdrop') {
        close();
      }
    });

    this.container.querySelector('#btn-save-override')?.addEventListener('click', async () => {
      if (!this.selectedTicker) return;
      const ticker = this.selectedTicker;

      const fcf = parseOptionalInputNumber(
        (this.container.querySelector('#ov-fcf') as HTMLInputElement)?.value ?? '',
      );
      const dpa = parseOptionalInputNumber(
        (this.container.querySelector('#ov-dpa') as HTMLInputElement)?.value ?? '',
      );
      const growth = parseOptionalInputNumber(
        (this.container.querySelector('#ov-growth') as HTMLInputElement)?.value ?? '',
      );
      const waccPct = parseOptionalInputNumber(
        (this.container.querySelector('#ov-wacc') as HTMLInputElement)?.value ?? '',
      );
      const kPct = parseOptionalInputNumber(
        (this.container.querySelector('#ov-k') as HTMLInputElement)?.value ?? '',
      );
      const gPct = parseOptionalInputNumber(
        (this.container.querySelector('#ov-g') as HTMLInputElement)?.value ?? '',
      );

      const override: TickerValuationOverride = {
        ticker,
        ...(fcf !== null ? { freeCashFlowPerShare: fcf } : {}),
        ...(dpa !== null ? { projectedDpa: dpa } : {}),
        ...(growth !== null ? { earningsGrowth5y: growth } : {}),
        ...(waccPct !== null ? { dcfWacc: waccPct / 100 } : {}),
        ...(kPct !== null ? { gordonRequiredReturn: kPct / 100 } : {}),
        ...(gPct !== null ? { gordonDividendGrowth: gPct / 100 } : {}),
      };

      await this.fundamentalRepo.saveTickerOverride(override);
      this.overrides = await this.fundamentalRepo.getTickerOverrides();
      this.statusBanner = {
        type: 'success',
        message: `Premissas personalizadas de ${ticker} salvas com sucesso.`,
      };
      this.renderCurrentState();
    });

    this.container.querySelector('#btn-clear-override')?.addEventListener('click', async () => {
      if (!this.selectedTicker) return;
      const ticker = this.selectedTicker;
      await this.fundamentalRepo.removeTickerOverride(ticker);
      this.overrides = await this.fundamentalRepo.getTickerOverrides();
      this.statusBanner = {
        type: 'info',
        message: `Personalização de ${ticker} removida.`,
      };
      this.renderCurrentState();
    });
  }

  private async handleSync(): Promise<void> {
    this.isSyncing = true;
    this.statusBanner = { type: 'info', message: 'Buscando fundamentos das ações da B3...' };
    this.renderCurrentState();

    const result = await this.dataService.syncMarketFundamentals();
    this.isSyncing = false;
    this.stocks = result.stocks;

    if (result.syncedFromNetwork) {
      this.statusBanner = result.error
        ? {
            type: 'error',
            message: `${result.stocks.length} ações sincronizadas, mas com aviso no cache: ${result.error}`,
          }
        : {
            type: 'success',
            message: `Sincronização concluída! ${result.stocks.length} ações carregadas e salvas no cache local.`,
          };
    } else {
      this.statusBanner = {
        type: 'error',
        message: `Falha ao sincronizar online (${result.error ?? 'erro desconhecido'}). Exibindo ${result.stocks.length} ações em cache.`,
      };
    }

    this.renderCurrentState();
  }

  private async handleImportFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const imported = await this.dataService.importFundamentalsText(text);
      if (imported.length === 0) {
        this.statusBanner = {
          type: 'error',
          message: 'Nenhuma ação válida encontrada no arquivo importado.',
        };
      } else {
        this.stocks = await this.fundamentalRepo.getStocks();
        this.statusBanner = {
          type: 'success',
          message: `${imported.length} ações importadas de "${file.name}" e mescladas à base.`,
        };
      }
    } catch (err) {
      this.statusBanner = {
        type: 'error',
        message: `Erro ao ler arquivo: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    this.renderCurrentState();
  }
}
