import { Operation } from '../entities/Operation.ts';
import { ConsolidatedPosition } from '../entities/ConsolidatedPosition.ts';
import { AssetType } from '../entities/Asset.ts';
import { B3PositionItem } from './B3PositionParser.ts';

export type DiscrepancyType =
  | 'MATCH'
  | 'OPTION_WORTHLESS'
  | 'SPLIT_SUSPECTED'
  | 'REVERSE_SPLIT_SUSPECTED'
  | 'CONVERSION_SUSPECTED'
  | 'MISSING_IN_APP'
  | 'EXCESS_IN_APP'
  | 'DEFICIT_IN_APP';

export interface ReconciliationItem {
  ticker: string;
  assetType: AssetType;
  productName?: string;
  calculatedQty: number;
  b3Qty: number;
  diffQty: number; // b3Qty - calculatedQty
  closePrice: number;
  calculatedAvgPrice: number;
  type: DiscrepancyType;
  description: string;
  suggestedActionLabel: string;
  ratio?: number;
  purchaseDate?: Date;
  expirationDate?: Date;
  oldTicker?: string;
  newTicker?: string;
  googleSearchQuery?: string;
}

export interface CorrectionRecord {
  id: string;
  batchId?: string;
  operationIds: string[];
  ticker: string;
  type: 'conversion' | 'worthless' | 'split' | 'reverse_split' | 'adjustment' | 'batch_reconcile';
  title: string;
  description: string;
  date: Date;
  operationCount: number;
}

export const KNOWN_B3_CONVERSIONS: Record<string, { targetTicker: string; reason: string }> = {
  IRDM11: {
    targetTicker: 'IRIM11',
    reason: 'O fundo IRDM11 foi incorporado pelo IRIM11 (Iridium / BTG Pactual)',
  },
  BRPR3: {
    targetTicker: 'BRPR11',
    reason: 'BR Properties realizou grupamento/conversão de ações',
  },
  KROT3: {
    targetTicker: 'COGN3',
    reason: 'Kroton mudou de código e denominação social para Cogna Educação',
  },
  CCPR3: {
    targetTicker: 'SYNE3',
    reason: 'Cyrela Commercial Properties mudou denominação social para Syn Prop & Tech',
  },
  SUZB5: {
    targetTicker: 'SUZB3',
    reason: 'Suzano unificou suas ações preferenciais (PN) em ordinárias (ON)',
  },
  BTOW3: {
    targetTicker: 'AMER3',
    reason: 'B2W e Lojas Americanas foram combinadas na Americanas S.A.',
  },
  LCAM3: {
    targetTicker: 'RENT3',
    reason: 'Unidas (Locamerica) foi incorporada pela Localiza (RENT3)',
  },
  SMLS3: {
    targetTicker: 'GOLL4',
    reason: 'Smiles Fidelidade foi incorporada pela Gol Linhas Aéreas',
  },
  BIDI4: {
    targetTicker: 'INBR31',
    reason: 'Banco Inter migrou sua listagem para a Nasdaq, negociada via BDRs INBR31',
  },
  BIDI11: {
    targetTicker: 'INBR31',
    reason: 'Banco Inter migrou sua listagem para a Nasdaq, negociada via BDRs INBR31',
  },
  PCAR4: {
    targetTicker: 'PCAR3',
    reason: 'Pão de Açúcar converteu ações preferenciais em ordinárias',
  },
  VVAR3: {
    targetTicker: 'VIIA3',
    reason: 'Via Varejo mudou o código para VIIA3',
  },
  VIIA3: {
    targetTicker: 'BHIA3',
    reason: 'Grupo Casas Bahia mudou o código para BHIA3',
  },
};

export class ReconciliationService {
  /**
   * Compares calculated positions against official B3 custody items
   */
  reconcile(
    calculatedPositions: ConsolidatedPosition[],
    b3Items: B3PositionItem[],
    operations?: Operation[],
  ): ReconciliationItem[] {
    const calcMap = new Map<string, ConsolidatedPosition>();
    calculatedPositions.forEach((p) => calcMap.set(p.ticker.toUpperCase().trim(), p));

    const b3Map = new Map<string, B3PositionItem>();
    b3Items.forEach((b) => b3Map.set(b.ticker.toUpperCase().trim(), b));

    const processedTickers = new Set<string>();
    const results = this.detectSuspectedConversions(calcMap, b3Map, processedTickers);

    const allTickers = new Set([...calcMap.keys(), ...b3Map.keys()]);
    for (const ticker of allTickers) {
      if (processedTickers.has(ticker)) continue;
      const item = this.classifyTickerDiscrepancy(
        ticker,
        calcMap.get(ticker),
        b3Map.get(ticker),
        operations,
      );
      if (item) results.push(item);
    }

    // Sort: Discrepancies first, matches last; then by ticker
    return results.sort((a, b) => {
      if (a.type === 'MATCH' && b.type !== 'MATCH') return 1;
      if (a.type !== 'MATCH' && b.type === 'MATCH') return -1;
      return a.ticker.localeCompare(b.ticker);
    });
  }

  private detectSuspectedConversions(
    calcMap: Map<string, ConsolidatedPosition>,
    b3Map: Map<string, B3PositionItem>,
    processedTickers: Set<string>,
  ): ReconciliationItem[] {
    const conversions: ReconciliationItem[] = [];

    for (const [oldTicker, calc] of calcMap.entries()) {
      if (calc.quantity <= 0) continue;
      const b3Direct = b3Map.get(oldTicker);
      if (b3Direct && b3Direct.quantity > 0) continue;

      const target = this.findConversionTarget(oldTicker, calcMap, b3Map);
      if (!target) continue;

      const targetB3 = b3Map.get(target.ticker);
      if (!targetB3) continue;

      processedTickers.add(oldTicker);
      processedTickers.add(target.ticker);

      conversions.push({
        ticker: `${oldTicker} ➔ ${target.ticker}`,
        oldTicker,
        newTicker: target.ticker,
        assetType: targetB3.assetType || calc.type || 'fii',
        productName: targetB3.productName,
        calculatedQty: calc.quantity,
        b3Qty: targetB3.quantity,
        diffQty: targetB3.quantity - calc.quantity,
        closePrice: targetB3.closePrice,
        calculatedAvgPrice: calc.averagePrice,
        type: 'CONVERSION_SUSPECTED',
        description: `${target.reason}. Histórico do app possui ${calc.quantity} cotas de ${oldTicker}, e a B3 registra ${targetB3.quantity} cotas de ${target.ticker}.`,
        suggestedActionLabel: `Converter ${oldTicker} ➔ ${target.ticker} (${targetB3.quantity} un)`,
        googleSearchQuery: `${oldTicker} ${target.ticker} fato relevante conversao incorporacao b3`,
      });
    }

    return conversions;
  }

  private findConversionTarget(
    oldTicker: string,
    calcMap: Map<string, ConsolidatedPosition>,
    b3Map: Map<string, B3PositionItem>,
  ): { ticker: string; reason: string } | null {
    const known = KNOWN_B3_CONVERSIONS[oldTicker];
    if (known && b3Map.has(known.targetTicker)) {
      return { ticker: known.targetTicker, reason: known.reason };
    }

    const prefixOld = oldTicker.substring(0, 3);
    if (prefixOld.length < 2) return null;

    for (const [candTicker, candB3] of b3Map.entries()) {
      const calcCandQty = calcMap.get(candTicker)?.quantity ?? 0;
      if (candB3.quantity > 0 && calcCandQty === 0 && candTicker.substring(0, 3) === prefixOld) {
        return {
          ticker: candTicker,
          reason: `Provável incorporação ou mudança de código de ${oldTicker} para ${candTicker}`,
        };
      }
    }

    return null;
  }

  private classifyTickerDiscrepancy(
    ticker: string,
    calc: ConsolidatedPosition | undefined,
    b3: B3PositionItem | undefined,
    operations?: Operation[],
  ): ReconciliationItem | null {
    const calculatedQty = calc?.quantity || 0;
    const calculatedAvgPrice = calc?.averagePrice || 0;
    const b3Qty = b3?.quantity || 0;
    if (calculatedQty === 0 && b3Qty === 0) return null;

    const diffQty = b3Qty - calculatedQty;
    const closePrice = b3?.closePrice || 0;
    const assetType: AssetType = b3?.assetType || calc?.type || 'stock';
    const base = {
      ticker,
      assetType,
      productName: b3?.productName,
      calculatedQty,
      b3Qty,
      diffQty,
      closePrice,
      calculatedAvgPrice,
    };

    if (calculatedQty === b3Qty) {
      return {
        ...base,
        diffQty: 0,
        type: 'MATCH',
        description: 'Custódia 100% conciliada com a B3.',
        suggestedActionLabel: 'Nenhuma ação necessária',
      };
    }

    if (assetType === 'option' && calculatedQty > 0 && b3Qty === 0) {
      return this.buildWorthlessOptionItem(base, operations);
    }

    if (calculatedQty > 0 && b3Qty > calculatedQty && b3Qty % calculatedQty === 0) {
      const ratio = Math.round(b3Qty / calculatedQty);
      return {
        ...base,
        type: 'SPLIT_SUSPECTED',
        ratio,
        description: `Provável desdobramento de 1 para ${ratio} (B3 possui ${ratio}x a quantidade calculada).`,
        suggestedActionLabel: `Aplicar Desdobramento (Split 1:${ratio})`,
        googleSearchQuery: `${ticker} desdobramento split fato relevante b3`,
      };
    }

    if (calculatedQty > 0 && b3Qty > 0 && calculatedQty > b3Qty && calculatedQty % b3Qty === 0) {
      const ratio = Math.round(calculatedQty / b3Qty);
      return {
        ...base,
        type: 'REVERSE_SPLIT_SUSPECTED',
        ratio,
        description: `Provável grupamento de ${ratio} para 1 (B3 possui 1/${ratio} da quantidade calculada).`,
        suggestedActionLabel: `Aplicar Grupamento (${ratio}:1)`,
        googleSearchQuery: `${ticker} grupamento reverse split fato relevante b3`,
      };
    }

    if (calculatedQty === 0 && b3Qty > 0) {
      return {
        ...base,
        calculatedQty: 0,
        calculatedAvgPrice: 0,
        type: 'MISSING_IN_APP',
        description: `Ativo com ${b3Qty} cota(s) na B3 sem movimentações registradas no aplicativo.`,
        suggestedActionLabel: `Importar Posição B3 (${b3Qty} cotas a R$ ${closePrice.toFixed(2)})`,
        googleSearchQuery: `${ticker} incorporacao bonificacao subscricao fato relevante b3`,
      };
    }

    if (calculatedQty > b3Qty) {
      return {
        ...base,
        type: 'EXCESS_IN_APP',
        description: `Custódia no aplicativo (${calculatedQty}) é maior que a oficial da B3 (${b3Qty}). Venda ou evento corporativo pendente.`,
        suggestedActionLabel: `Ajustar Saída (${Math.abs(diffQty)} un a R$ ${closePrice.toFixed(2)})`,
        googleSearchQuery: `${ticker} incorporacao liquidacao amortizacao fato relevante b3`,
      };
    }

    return {
      ...base,
      type: 'DEFICIT_IN_APP',
      description: `Custódia no aplicativo (${calculatedQty}) é menor que a oficial da B3 (${b3Qty}). Compra, bonificação ou subscrição pendente.`,
      suggestedActionLabel: `Ajustar Entrada (${diffQty} un a R$ ${closePrice.toFixed(2)})`,
      googleSearchQuery: `${ticker} subscricao bonificacao split fato relevante b3`,
    };
  }

  private buildWorthlessOptionItem(
    base: Omit<ReconciliationItem, 'type' | 'description' | 'suggestedActionLabel'>,
    operations?: Operation[],
  ): ReconciliationItem {
    let purchaseDate: Date | undefined;
    let expirationDate: Date | undefined;
    let description = 'Opção expirou sem exercício (virou pó). Posição encerrada na B3.';

    const buyOps = (operations ?? [])
      .filter((o) => o.asset.toUpperCase().trim() === base.ticker && o.type === 'buy')
      .sort((a, b) => a.date.getTime() - b.date.getTime());

    if (buyOps.length > 0) {
      purchaseDate = buyOps[0].date;
      expirationDate = this.calculateOptionExpirationDate(base.ticker, purchaseDate);
      const formatBr = (d: Date) =>
        `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
      description = `Comprada em ${formatBr(purchaseDate)}. Vencimento B3 detectado: ${formatBr(expirationDate)} (3ª sexta-feira). Opção virou pó.`;
    }

    return {
      ...base,
      type: 'OPTION_WORTHLESS',
      description,
      suggestedActionLabel: 'Baixar por Expiração (Virou Pó) a R$ 0,00',
      purchaseDate,
      expirationDate,
      googleSearchQuery: `${base.ticker} vencimento opcao exercicio b3`,
    };
  }

  /**
   * Generates a sell operation for an option that expired worthless (price R$ 0,00).
   */
  createWorthlessOptionOperation(
    ticker: string,
    quantity: number,
    date: Date = new Date(),
    batchId?: string,
  ): Operation {
    const cleanTicker = ticker.toUpperCase().trim();
    const effectiveBatchId = batchId || `corr_exp_${cleanTicker}_${Date.now()}`;
    return new Operation(
      `exp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      date,
      cleanTicker,
      'sell',
      quantity,
      0,
      0,
      'Expiração (Virou Pó)',
      effectiveBatchId,
    );
  }

  /**
   * Generates a split (desdobramento) operation:
   * Adds additional shares at price R$ 0,00, which multiplies quantity and divides average price.
   */
  createSplitOperation(
    ticker: string,
    currentQty: number,
    splitMultiplier: number,
    date: Date = new Date(),
    batchId?: string,
  ): Operation {
    const cleanTicker = ticker.toUpperCase().trim();
    const additionalQty = currentQty * splitMultiplier - currentQty;
    const effectiveBatchId = batchId || `corr_split_${cleanTicker}_${Date.now()}`;
    return new Operation(
      `split_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      date,
      cleanTicker,
      'buy',
      additionalQty,
      0,
      0,
      `Desdobramento (Split 1:${splitMultiplier})`,
      effectiveBatchId,
    );
  }

  /**
   * Generates a subscription / bonus / custody adjustment operation
   */
  createAdjustmentOperation(
    ticker: string,
    type: 'buy' | 'sell',
    quantity: number,
    unitPrice: number = 0,
    institution: string = 'Ajuste / Subscrição',
    date: Date = new Date(),
    batchId?: string,
  ): Operation {
    const cleanTicker = ticker.toUpperCase().trim();
    const effectiveBatchId = batchId || `corr_adj_${cleanTicker}_${Date.now()}`;
    return new Operation(
      `adj_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      date,
      cleanTicker,
      type,
      quantity,
      unitPrice,
      0,
      institution,
      effectiveBatchId,
    );
  }

  /**
   * Generates paired operations for an asset conversion, incorporation, or ticker migration (e.g. IRDM11 -> IRIM11).
   * 1. Technical sell of all old asset units at exact average price (lucro 0 fiscal).
   * 2. Technical buy of new asset units transferring the historical cost.
   */
  createConversionOperations(
    oldTicker: string,
    oldQuantity: number,
    oldAveragePrice: number,
    newTicker: string,
    newQuantity: number,
    date: Date = new Date(),
    cashReceived = 0,
    batchId?: string,
  ): [Operation, Operation] {
    const cleanOld = oldTicker.toUpperCase().trim();
    const cleanNew = newTicker.toUpperCase().trim();
    const totalCost = oldQuantity * oldAveragePrice;
    const netCost = Math.max(0, totalCost - cashReceived);
    const newUnitPrice = newQuantity > 0 ? netCost / newQuantity : 0;
    const effectiveBatchId = batchId || `corr_conv_${cleanOld}_${cleanNew}_${Date.now()}`;

    const sellOp = new Operation(
      `conv-sell-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      date,
      cleanOld,
      'sell',
      oldQuantity,
      oldAveragePrice,
      0,
      `Incorporação / Conversão (${cleanNew})`,
      effectiveBatchId,
    );

    const buyOp = new Operation(
      `conv-buy-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      date,
      cleanNew,
      'buy',
      newQuantity,
      newUnitPrice,
      0,
      `Incorporação / Conversão (${cleanOld})`,
      effectiveBatchId,
    );

    return [sellOp, buyOp];
  }

  /**
   * Scans operations repository and identifies all applied corrections for rollback/undo.
   * Groups paired conversions, splits, worthlessness and adjustments from newest to oldest.
   */
  findCorrections(operations: Operation[]): CorrectionRecord[] {
    const processedOpIds = new Set<string>();
    const records: CorrectionRecord[] = [
      ...this.collectBatchCorrectionRecords(operations, processedOpIds),
      ...this.collectLegacyConversionRecords(operations, processedOpIds),
      ...this.collectLegacySingleOpRecords(operations, processedOpIds),
    ];

    return records.sort((a, b) => {
      const getTs = (rec: CorrectionRecord) => {
        const match = rec.id.match(/\d{10,}/);
        return match ? parseInt(match[0], 10) : rec.date.getTime();
      };
      return getTs(b) - getTs(a);
    });
  }

  private collectBatchCorrectionRecords(
    operations: Operation[],
    processedOpIds: Set<string>,
  ): CorrectionRecord[] {
    const corrBatchMap = new Map<string, Operation[]>();
    for (const op of operations) {
      if (!op.batchId?.startsWith('corr_')) continue;
      const list = corrBatchMap.get(op.batchId) || [];
      list.push(op);
      corrBatchMap.set(op.batchId, list);
      processedOpIds.add(op.id);
    }

    const records: CorrectionRecord[] = [];
    for (const [batchId, ops] of corrBatchMap.entries()) {
      if (ops.length === 0) continue;
      const firstOp = ops[0];

      if (batchId.startsWith('corr_conv_')) {
        const sell = ops.find((o) => o.type === 'sell') || firstOp;
        const buy = ops.find((o) => o.type === 'buy') || firstOp;
        records.push({
          id: batchId,
          batchId,
          operationIds: ops.map((o) => o.id),
          ticker: `${sell.asset} ➔ ${buy.asset}`,
          type: 'conversion',
          title: `Incorporação / Conversão: ${sell.asset} ➔ ${buy.asset}`,
          description: `Baixa de ${sell.quantity} cotas de ${sell.asset} e entrada de ${buy.quantity} cotas de ${buy.asset} (PM R$ ${buy.unitPrice.toFixed(2)})`,
          date: firstOp.date,
          operationCount: ops.length,
        });
        continue;
      }

      const category: 'worthless' | 'split' | 'adjustment' = batchId.startsWith('corr_exp_')
        ? 'worthless'
        : batchId.startsWith('corr_split_')
          ? 'split'
          : 'adjustment';
      records.push(
        this.buildSingleCorrectionRecord(
          batchId,
          category,
          firstOp,
          ops.map((o) => o.id),
          batchId,
        ),
      );
    }

    return records;
  }

  private collectLegacyConversionRecords(
    operations: Operation[],
    processedOpIds: Set<string>,
  ): CorrectionRecord[] {
    const records: CorrectionRecord[] = [];
    const legacyConvSells = operations.filter(
      (o) => !processedOpIds.has(o.id) && o.id.startsWith('conv-sell-'),
    );
    const legacyConvBuys = operations.filter(
      (o) => !processedOpIds.has(o.id) && o.id.startsWith('conv-buy-'),
    );

    for (const sell of legacyConvSells) {
      processedOpIds.add(sell.id);
      const sellTs = sell.id.split('-')[2];
      const buy =
        legacyConvBuys.find((b) => !processedOpIds.has(b.id) && sellTs && b.id.includes(sellTs)) ||
        legacyConvBuys.find((b) => !processedOpIds.has(b.id));

      if (buy) {
        processedOpIds.add(buy.id);
        records.push({
          id: sell.id,
          operationIds: [sell.id, buy.id],
          ticker: `${sell.asset} ➔ ${buy.asset}`,
          type: 'conversion',
          title: `Incorporação / Conversão: ${sell.asset} ➔ ${buy.asset}`,
          description: `Baixa de ${sell.quantity} cotas de ${sell.asset} e entrada de ${buy.quantity} cotas de ${buy.asset}`,
          date: sell.date,
          operationCount: 2,
        });
      } else {
        records.push({
          id: sell.id,
          operationIds: [sell.id],
          ticker: sell.asset,
          type: 'conversion',
          title: `Conversão (Venda): ${sell.asset}`,
          description: `Baixa de ${sell.quantity} cotas`,
          date: sell.date,
          operationCount: 1,
        });
      }
    }

    for (const buy of legacyConvBuys) {
      if (processedOpIds.has(buy.id)) continue;
      processedOpIds.add(buy.id);
      records.push({
        id: buy.id,
        operationIds: [buy.id],
        ticker: buy.asset,
        type: 'conversion',
        title: `Conversão (Entrada): ${buy.asset}`,
        description: `Entrada de ${buy.quantity} cotas`,
        date: buy.date,
        operationCount: 1,
      });
    }

    return records;
  }

  private collectLegacySingleOpRecords(
    operations: Operation[],
    processedOpIds: Set<string>,
  ): CorrectionRecord[] {
    const records: CorrectionRecord[] = [];
    for (const op of operations) {
      if (processedOpIds.has(op.id)) continue;
      const category = this.detectLegacyOpCategory(op);
      if (!category) continue;
      processedOpIds.add(op.id);
      records.push(this.buildSingleCorrectionRecord(op.id, category, op, [op.id]));
    }
    return records;
  }

  private detectLegacyOpCategory(op: Operation): 'worthless' | 'split' | 'adjustment' | null {
    if (op.id.startsWith('exp_') || op.institution?.includes('Virou Pó')) return 'worthless';
    if (op.id.startsWith('split_') || op.institution?.includes('Desdobramento')) return 'split';
    if (
      op.id.startsWith('adj_') ||
      op.institution?.includes('Conciliação') ||
      op.institution?.includes('Grupamento') ||
      op.institution?.includes('Subscrição') ||
      op.institution?.includes('Bonificação')
    ) {
      return 'adjustment';
    }
    return null;
  }

  private buildSingleCorrectionRecord(
    id: string,
    category: 'worthless' | 'split' | 'adjustment',
    op: Operation,
    operationIds: string[],
    batchId?: string,
  ): CorrectionRecord {
    const base = {
      id,
      ...(batchId ? { batchId } : {}),
      operationIds,
      ticker: op.asset,
      type: category,
      date: op.date,
      operationCount: operationIds.length,
    };

    if (category === 'worthless') {
      return {
        ...base,
        title: `Opção Virou Pó: ${op.asset}`,
        description: `Baixa por expiração de ${op.quantity} un a R$ 0,00`,
      };
    }
    if (category === 'split') {
      return {
        ...base,
        title: `Desdobramento (Split): ${op.asset}`,
        description: `Acréscimo de ${op.quantity} cotas a R$ 0,00`,
      };
    }
    return {
      ...base,
      title: `${op.institution || 'Ajuste B3'}: ${op.asset}`,
      description: `${op.type === 'buy' ? 'Entrada' : 'Saída'} de ${op.quantity} cotas (${op.institution || 'Ajuste'})`,
    };
  }

  /**
   * Decodes B3 option ticker 5th character to determine expiration month (0-11) and type (CALL/PUT).
   * Calls: A-L (Jan-Dec)
   * Puts: M-X (Jan-Dec)
   */
  getOptionExpirationMonth(
    ticker: string,
  ): { monthIndex: number; optionType: 'CALL' | 'PUT' } | null {
    const clean = ticker.toUpperCase().trim();
    if (clean.length >= 5) {
      const monthChar = clean[4];
      const callIdx = 'ABCDEFGHIJKL'.indexOf(monthChar);
      if (callIdx !== -1) {
        return { monthIndex: callIdx, optionType: 'CALL' };
      }
      const putIdx = 'MNOPQRSTUVWX'.indexOf(monthChar);
      if (putIdx !== -1) {
        return { monthIndex: putIdx, optionType: 'PUT' };
      }
    }
    return null;
  }

  /**
   * Calculates the 3rd Friday of a given year and month (official B3 expiration rule since May/2021).
   */
  getThirdFriday(year: number, monthIndex: number): Date {
    let fridaysCount = 0;
    for (let day = 1; day <= 31; day++) {
      const d = new Date(year, monthIndex, day);
      if (d.getMonth() !== monthIndex) break;
      if (d.getDay() === 5) {
        fridaysCount++;
        if (fridaysCount === 3) {
          return d;
        }
      }
    }
    return new Date(year, monthIndex, 15);
  }

  /**
   * Calculates the exact B3 option expiration date based on ticker code and purchase date.
   */
  calculateOptionExpirationDate(ticker: string, purchaseDate: Date): Date {
    const info = this.getOptionExpirationMonth(ticker);
    if (!info) {
      const fallback = new Date(purchaseDate);
      fallback.setDate(fallback.getDate() + 30);
      return fallback;
    }

    const { monthIndex } = info;
    let year = purchaseDate.getFullYear();

    // If expiration month is before purchase month in calendar, it belongs to next year
    if (monthIndex < purchaseDate.getMonth()) {
      year += 1;
    }

    let expiration = this.getThirdFriday(year, monthIndex);

    // If 3rd Friday of this month is before purchase date (e.g. bought later in the month), it's next year's cycle
    if (expiration.getTime() < purchaseDate.getTime()) {
      year += 1;
      expiration = this.getThirdFriday(year, monthIndex);
    }

    return expiration;
  }
}
