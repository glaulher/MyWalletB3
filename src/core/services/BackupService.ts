import { Asset, isAssetType } from '../entities/Asset.ts';
import { Operation, OperationType } from '../entities/Operation.ts';
import { ImportBatch } from '../entities/ImportBatch.ts';
import { Movement, MovementCategory, MovementDirection } from '../entities/Movement.ts';
import {
  StockFundamentals,
  TickerValuationOverride,
  ValuationAssumptions,
} from '../entities/FundamentalTypes.ts';
import { IOperationRepository } from '../repositories/IOperationRepository.ts';
import { IAssetRepository } from '../repositories/IAssetRepository.ts';
import { IMovementRepository } from '../repositories/IMovementRepository.ts';
import { IFundamentalRepository } from '../repositories/IFundamentalRepository.ts';
import { IDarfPaymentRepository } from '../repositories/IDarfPaymentRepository.ts';

export interface BackupPayload {
  appName: string;
  version: string;
  exportedAt: string;
  stats: {
    assetCount: number;
    operationCount: number;
    batchCount: number;
    movementCount?: number;
  };
  data: {
    assets: { ticker: string; type: string; sector?: string }[];
    batches: { id: string; fileName: string; importedAt: string; operationCount: number }[];
    operations: {
      id: string;
      date: string;
      asset: string;
      type: string;
      quantity: number;
      unitPrice: number;
      fees: number;
      institution?: string;
      batchId?: string;
    }[];
    movements?: {
      id: string;
      date: string;
      movementType: string;
      category: string;
      direction: string;
      asset: string;
      rawProduct: string;
      quantity: number;
      unitPrice: number;
      totalValue: number;
      institution?: string;
      batchId?: string;
    }[];
    darfPaidMonths?: string[];
    fundamentals?: {
      stocks?: StockFundamentals[];
      assumptions?: ValuationAssumptions;
      overrides?: TickerValuationOverride[];
    };
  };
}

interface ValidatedBackupEntities {
  assets: Asset[];
  batches: ImportBatch[];
  operations: Operation[];
  movements: Movement[];
  darfPaidMonths: string[];
  fundamentals?: {
    stocks?: StockFundamentals[];
    assumptions?: ValuationAssumptions;
    overrides?: TickerValuationOverride[];
  };
}

function parseValidDate(raw: string, errorMessage: string): Date {
  const date = new Date(raw);
  if (isNaN(date.getTime())) {
    throw new Error(errorMessage);
  }
  return date;
}

function parseBackupJson(jsonString: string): BackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Arquivo de backup inválido: formato JSON corrompido.');
  }

  const payload = parsed as Partial<BackupPayload>;
  if (
    !payload ||
    payload.appName !== 'MyWalletB3' ||
    !payload.data ||
    !Array.isArray(payload.data.operations) ||
    !Array.isArray(payload.data.assets)
  ) {
    throw new Error('Estrutura de dados de backup incompatível ou não pertence ao MyWalletB3.');
  }

  return payload as BackupPayload;
}

function validateAssets(rawAssets: BackupPayload['data']['assets']): Asset[] {
  return rawAssets.map((a) => {
    if (!a || !a.ticker || typeof a.ticker !== 'string') {
      throw new Error('Arquivo de backup corrompido: ativo sem ticker válido.');
    }
    if (!isAssetType(a.type)) {
      throw new Error(`Arquivo de backup corrompido: tipo de ativo inválido (${String(a.type)}).`);
    }
    return new Asset(a.ticker, a.type, a.sector || '');
  });
}

function validateBatches(rawBatches: BackupPayload['data']['batches'] = []): ImportBatch[] {
  return rawBatches.map((b) => {
    if (!b || !b.id || !b.fileName) {
      throw new Error('Arquivo de backup corrompido: lote de importação inválido.');
    }
    const importedAt = parseValidDate(
      b.importedAt,
      'Arquivo de backup corrompido: data de lote inválida.',
    );
    return new ImportBatch(b.id, b.fileName, importedAt, b.operationCount || 0);
  });
}

function isOperationType(value: unknown): value is OperationType {
  return value === 'buy' || value === 'sell';
}

function validateOperations(rawOperations: BackupPayload['data']['operations']): Operation[] {
  return rawOperations.map((op) => {
    if (!op || !op.id || !op.asset || !op.type) {
      throw new Error('Arquivo de backup corrompido: operação com campos obrigatórios ausentes.');
    }
    if (!isOperationType(op.type)) {
      throw new Error(
        `Arquivo de backup corrompido: tipo de operação inválido (${String(op.type)}).`,
      );
    }
    const opDate = parseValidDate(
      op.date,
      'Arquivo de backup corrompido: data de operação inválida.',
    );
    return new Operation(
      op.id,
      opDate,
      op.asset,
      op.type,
      Number(op.quantity) || 0,
      Number(op.unitPrice) || 0,
      Number(op.fees) || 0,
      op.institution,
      op.batchId,
    );
  });
}

function validateMovements(rawMovements?: BackupPayload['data']['movements']): Movement[] {
  if (!Array.isArray(rawMovements)) return [];
  return rawMovements.map((m) => {
    if (!m || !m.id || !m.movementType || !m.asset) {
      throw new Error('Arquivo de backup corrompido: provento com campos obrigatórios ausentes.');
    }
    const movDate = parseValidDate(
      m.date,
      'Arquivo de backup corrompido: data de provento inválida.',
    );
    return new Movement(
      m.id,
      movDate,
      m.movementType,
      m.category as MovementCategory,
      m.direction as MovementDirection,
      m.asset,
      m.rawProduct || '',
      Number(m.quantity) || 0,
      Number(m.unitPrice) || 0,
      Number(m.totalValue) || 0,
      m.institution,
      m.batchId,
    );
  });
}

function validateBackupEntities(payload: BackupPayload): ValidatedBackupEntities {
  const darfPaidMonths = Array.isArray(payload.data.darfPaidMonths)
    ? payload.data.darfPaidMonths.filter((m): m is string => typeof m === 'string')
    : [];

  return {
    assets: validateAssets(payload.data.assets),
    batches: validateBatches(payload.data.batches || []),
    operations: validateOperations(payload.data.operations),
    movements: validateMovements(payload.data.movements),
    darfPaidMonths,
    fundamentals: payload.data.fundamentals,
  };
}

export class BackupService {
  constructor(
    private operationRepo: IOperationRepository,
    private assetRepo: IAssetRepository,
    private movementRepo?: IMovementRepository,
    private fundamentalRepo?: IFundamentalRepository,
    private darfPaymentRepo?: IDarfPaymentRepository,
  ) {}

  /**
   * Generates a formatted JSON string representing a complete database snapshot.
   */
  async exportBackup(): Promise<string> {
    const assets = await this.assetRepo.getAll();
    const operations = await this.operationRepo.getAll();
    const batches = await this.operationRepo.getBatches();
    const movements = this.movementRepo ? await this.movementRepo.getAll() : [];
    const darfPaidMonths = this.darfPaymentRepo
      ? Array.from(await this.darfPaymentRepo.getPaidMonths()).sort()
      : undefined;
    const fundamentals = this.fundamentalRepo ? await this.exportFundamentals() : undefined;

    const payload: BackupPayload = {
      appName: 'MyWalletB3',
      version: '1.1.0',
      exportedAt: new Date().toISOString(),
      stats: {
        assetCount: assets.length,
        operationCount: operations.length,
        batchCount: batches.length,
        movementCount: movements.length,
      },
      data: {
        assets: assets.map((a) => ({
          ticker: a.ticker,
          type: a.type,
          sector: a.sector,
        })),
        batches: batches.map((b) => ({
          id: b.id,
          fileName: b.fileName,
          importedAt: b.importedAt.toISOString(),
          operationCount: b.operationCount,
        })),
        operations: operations.map((op) => ({
          id: op.id,
          date: op.date.toISOString(),
          asset: op.asset,
          type: op.type,
          quantity: op.quantity,
          unitPrice: op.unitPrice,
          fees: op.fees,
          institution: op.institution,
          batchId: op.batchId,
        })),
        movements: movements.map((mov) => ({
          id: mov.id,
          date: mov.date.toISOString(),
          movementType: mov.movementType,
          category: mov.category,
          direction: mov.direction,
          asset: mov.asset,
          rawProduct: mov.rawProduct,
          quantity: mov.quantity,
          unitPrice: mov.unitPrice,
          totalValue: mov.totalValue,
          institution: mov.institution,
          batchId: mov.batchId,
        })),
        ...(darfPaidMonths ? { darfPaidMonths } : {}),
        ...(fundamentals ? { fundamentals } : {}),
      },
    };

    return JSON.stringify(payload, null, 2);
  }

  /**
   * Restores a database snapshot from a JSON backup string.
   * Validates the entire payload in memory before altering database state.
   */
  async importBackup(
    jsonString: string,
    mode: 'overwrite' | 'merge' = 'overwrite',
  ): Promise<{
    assetsRestored: number;
    operationsRestored: number;
    batchesRestored: number;
    movementsRestored: number;
  }> {
    const payload = parseBackupJson(jsonString);
    const validated = validateBackupEntities(payload);

    if (mode === 'overwrite') {
      await this.clearExistingData();
    }

    await this.persistValidatedEntities(validated);

    return {
      assetsRestored: validated.assets.length,
      operationsRestored: validated.operations.length,
      batchesRestored: validated.batches.length,
      movementsRestored: validated.movements.length,
    };
  }

  /**
   * Helper to trigger a browser file download of the backup JSON file.
   */
  downloadBackupFile(jsonString: string, filename?: string): void {
    const defaultName = `mywalletb3-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || defaultName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  private async exportFundamentals(): Promise<BackupPayload['data']['fundamentals']> {
    if (!this.fundamentalRepo) return undefined;
    const [stocks, assumptions, overrides] = await Promise.all([
      this.fundamentalRepo.getStocks(),
      this.fundamentalRepo.getGlobalAssumptions(),
      this.fundamentalRepo.getTickerOverrides(),
    ]);
    return { stocks, assumptions, overrides };
  }

  private async clearExistingData(): Promise<void> {
    await this.operationRepo.clear();
    if (this.movementRepo) {
      await this.movementRepo.removeAll();
    }
    if (this.fundamentalRepo) {
      await this.fundamentalRepo.clearAll();
    }
    if (this.darfPaymentRepo) {
      const existingPaid = await this.darfPaymentRepo.getPaidMonths();
      for (const month of existingPaid) {
        await this.darfPaymentRepo.setPaid(month, false);
      }
    }
  }

  private async persistValidatedEntities(validated: ValidatedBackupEntities): Promise<void> {
    await this.assetRepo.saveAll(validated.assets);
    for (const batch of validated.batches) {
      await this.operationRepo.saveBatch(batch);
    }
    await this.operationRepo.addAll(validated.operations);
    if (this.movementRepo && validated.movements.length > 0) {
      await this.movementRepo.addAll(validated.movements);
    }
    await this.restoreFundamentals(validated.fundamentals);
    await this.restoreDarfPayments(validated.darfPaidMonths);
  }

  private async restoreFundamentals(
    fundamentals?: ValidatedBackupEntities['fundamentals'],
  ): Promise<void> {
    if (!this.fundamentalRepo || !fundamentals) return;
    if (Array.isArray(fundamentals.stocks) && fundamentals.stocks.length > 0) {
      await this.fundamentalRepo.saveStocks(fundamentals.stocks);
    }
    if (fundamentals.assumptions) {
      await this.fundamentalRepo.saveGlobalAssumptions(fundamentals.assumptions);
    }
    if (Array.isArray(fundamentals.overrides)) {
      for (const override of fundamentals.overrides) {
        if (override?.ticker) {
          await this.fundamentalRepo.saveTickerOverride(override);
        }
      }
    }
  }

  private async restoreDarfPayments(paidMonths: string[]): Promise<void> {
    if (!this.darfPaymentRepo || paidMonths.length === 0) return;
    for (const month of paidMonths) {
      await this.darfPaymentRepo.setPaid(month, true);
    }
  }
}
