export type OperationType = 'buy' | 'sell';

/**
 * Batch prefixes used by the reconciliation tool for technical custody
 * adjustments. These are not market trades: they must not generate tax nor
 * count towards the monthly sales total.
 * Expiration (corr_exp_) is excluded on purpose: an option turning worthless
 * is a real, deductible loss.
 */
const NON_TAXABLE_BATCH_PREFIXES = ['corr_conv_', 'corr_split_', 'corr_adj_'];

export class Operation {
  constructor(
    public readonly id: string,
    public readonly date: Date,
    public readonly asset: string,
    public readonly type: OperationType,
    public readonly quantity: number,
    public readonly unitPrice: number,
    public readonly fees: number = 0,
    public readonly institution?: string,
    public readonly batchId?: string,
  ) {}

  get totalValue(): number {
    return this.quantity * this.unitPrice;
  }

  /** False for splits, conversions and custody fixes: events without tax consequence. */
  get isTaxableEvent(): boolean {
    const batchId = this.batchId ?? '';
    return !NON_TAXABLE_BATCH_PREFIXES.some((prefix) => batchId.startsWith(prefix));
  }
}
