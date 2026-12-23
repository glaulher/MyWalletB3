import { describe, it, expect } from 'bun:test';
import { BackupService } from '../../core/services/BackupService.ts';
import { InMemoryOperationRepository } from '../../infrastructure/repositories/InMemoryOperationRepository.ts';
import { InMemoryAssetRepository } from '../../infrastructure/repositories/InMemoryAssetRepository.ts';
import { InMemoryMovementRepository } from '../../infrastructure/repositories/InMemoryMovementRepository.ts';
import { InMemoryFundamentalRepository } from '../../infrastructure/repositories/InMemoryFundamentalRepository.ts';
import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';
import { Operation } from '../../core/entities/Operation.ts';
import { Movement } from '../../core/entities/Movement.ts';
import { Asset, AssetType } from '../../core/entities/Asset.ts';
import { ImportBatch } from '../../core/entities/ImportBatch.ts';
import { DEFAULT_VALUATION_ASSUMPTIONS } from '../../core/entities/FundamentalTypes.ts';

class InMemoryDarfPaymentRepository implements IDarfPaymentRepository {
  private paid = new Set<string>();
  async getPaidMonths(): Promise<Set<string>> {
    return new Set(this.paid);
  }
  async setPaid(monthYear: string, paid: boolean): Promise<void> {
    if (paid) this.paid.add(monthYear);
    else this.paid.delete(monthYear);
  }
}

describe('BackupService', () => {
  it('should export database to valid JSON string and restore cleanly', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const backupService = new BackupService(opRepo, assetRepo);

    // Seed data
    await assetRepo.save(new Asset('PETR4', 'stock', 'Petróleo'));
    await opRepo.saveBatch(new ImportBatch('b1', 'planilha1.xlsx', new Date(2026, 7, 10), 1));
    await opRepo.add(
      new Operation('op1', new Date(2026, 7, 10), 'PETR4', 'buy', 100, 30, 5, 'ITAU', 'b1'),
    );

    // Export
    const jsonString = await backupService.exportBackup();
    expect(jsonString).toContain('MyWalletB3');
    expect(jsonString).toContain('PETR4');
    expect(jsonString).toContain('planilha1.xlsx');

    // Create a new clean repo and restore
    const cleanOpRepo = new InMemoryOperationRepository();
    const cleanAssetRepo = new InMemoryAssetRepository();
    const cleanBackupService = new BackupService(cleanOpRepo, cleanAssetRepo);

    const result = await cleanBackupService.importBackup(jsonString);
    expect(result.assetsRestored).toBe(1);
    expect(result.operationsRestored).toBe(1);
    expect(result.batchesRestored).toBe(1);

    const restoredOps = await cleanOpRepo.getAll();
    expect(restoredOps.length).toBe(1);
    expect(restoredOps[0].asset).toBe('PETR4');
    expect(restoredOps[0].quantity).toBe(100);
    expect(restoredOps[0].unitPrice).toBe(30);
    expect(restoredOps[0].fees).toBe(5);
    expect(restoredOps[0].batchId).toBe('b1');

    const restoredAssets = await cleanAssetRepo.getAll();
    expect(restoredAssets.length).toBe(1);
    expect(restoredAssets[0].ticker).toBe('PETR4');
  });

  it('should throw error on invalid JSON string', async () => {
    const backupService = new BackupService(
      new InMemoryOperationRepository(),
      new InMemoryAssetRepository(),
    );

    expect(backupService.importBackup('invalid-json')).rejects.toThrow();
  });

  it('should preserve existing data and not clear if validation fails (atomic restore)', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const backupService = new BackupService(opRepo, assetRepo);

    await assetRepo.save(new Asset('VALE3', 'stock', 'Mineração'));
    await opRepo.add(
      new Operation('op_exist', new Date(2026, 5, 1), 'VALE3', 'buy', 50, 60, 0, 'BTG'),
    );

    const corruptBackup = JSON.stringify({
      appName: 'MyWalletB3',
      version: '1.0.0',
      data: {
        assets: [{ ticker: 'B3SA3', type: 'stock' }],
        operations: [{ id: 'op_bad', date: 'invalid-date', asset: 'B3SA3', type: 'buy' }],
      },
    });

    await expect(backupService.importBackup(corruptBackup)).rejects.toThrow(
      'Arquivo de backup corrompido: data de operação inválida.',
    );

    // Verify existing data was NOT wiped out
    const existingOps = await opRepo.getAll();
    expect(existingOps.length).toBe(1);
    expect(existingOps[0].asset).toBe('VALE3');
  });

  it('should preserve all B3 asset types and reject invalid asset or operation types', async () => {
    const allTypes: Array<{ ticker: string; type: AssetType }> = [
      { ticker: 'PETR4', type: 'stock' },
      { ticker: 'HGLG11', type: 'fii' },
      { ticker: 'CPTI11', type: 'fi-infra' },
      { ticker: 'AAPL34', type: 'bdr' },
      { ticker: 'TAEE11', type: 'unit' },
      { ticker: 'PETRA40', type: 'option' },
      { ticker: 'BOVA11', type: 'etf' },
    ];

    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    for (const item of allTypes) {
      await assetRepo.save(new Asset(item.ticker, item.type, ''));
    }

    const service = new BackupService(opRepo, assetRepo);
    const json = await service.exportBackup();

    const targetAssetRepo = new InMemoryAssetRepository();
    const targetService = new BackupService(new InMemoryOperationRepository(), targetAssetRepo);
    await targetService.importBackup(json);

    const restored = await targetAssetRepo.getAll();
    for (const item of allTypes) {
      expect(restored.find((a) => a.ticker === item.ticker)?.type).toBe(item.type);
    }

    const invalidAssetBackup = JSON.stringify({
      appName: 'MyWalletB3',
      version: '1.0.0',
      data: { assets: [{ ticker: 'XYZ3', type: 'crypto' }], operations: [] },
    });
    await expect(targetService.importBackup(invalidAssetBackup)).rejects.toThrow(
      'tipo de ativo inválido',
    );

    const invalidOpBackup = JSON.stringify({
      appName: 'MyWalletB3',
      version: '1.0.0',
      data: {
        assets: [{ ticker: 'PETR4', type: 'stock' }],
        operations: [{ id: '1', date: '2026-01-01T00:00:00.000Z', asset: 'PETR4', type: 'short' }],
      },
    });
    await expect(targetService.importBackup(invalidOpBackup)).rejects.toThrow(
      'tipo de operação inválido',
    );
  });

  it('should export and restore DARF payments and valuation settings when optional repos are provided', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const movRepo = new InMemoryMovementRepository();
    const fundRepo = new InMemoryFundamentalRepository();
    const darfRepo = new InMemoryDarfPaymentRepository();

    await darfRepo.setPaid('08/2026', true);
    await fundRepo.saveGlobalAssumptions({
      ...DEFAULT_VALUATION_ASSUMPTIONS,
      barsiTargetYield: 0.08,
    });
    await fundRepo.saveTickerOverride({ ticker: 'TAEE11', barsiTargetYield: 0.09 });

    const service = new BackupService(opRepo, assetRepo, movRepo, fundRepo, darfRepo);
    const json = await service.exportBackup();

    const targetFundRepo = new InMemoryFundamentalRepository();
    const targetDarfRepo = new InMemoryDarfPaymentRepository();
    await targetDarfRepo.setPaid('01/2025', true);

    const targetService = new BackupService(
      new InMemoryOperationRepository(),
      new InMemoryAssetRepository(),
      new InMemoryMovementRepository(),
      targetFundRepo,
      targetDarfRepo,
    );
    await targetService.importBackup(json, 'overwrite');

    expect(Array.from(await targetDarfRepo.getPaidMonths())).toEqual(['08/2026']);
    expect((await targetFundRepo.getGlobalAssumptions()).barsiTargetYield).toBe(0.08);
    const overrides = await targetFundRepo.getTickerOverrides();
    expect(overrides.find((o) => o.ticker === 'TAEE11')?.barsiTargetYield).toBe(0.09);
  });

  it('should export, restore, and validate movements atomically', async () => {
    const opRepo = new InMemoryOperationRepository();
    const assetRepo = new InMemoryAssetRepository();
    const movRepo = new InMemoryMovementRepository();

    await movRepo.save(
      new Movement(
        'mov-1',
        new Date(2026, 7, 15),
        'Dividendo',
        'dividend',
        'credit',
        'PETR4',
        'PETR4 - PETROBRAS',
        100,
        1.2,
        120,
        'ITAU',
        'b1',
      ),
    );

    const exporter = new BackupService(opRepo, assetRepo, movRepo);
    const json = await exporter.exportBackup();

    const targetMovRepo = new InMemoryMovementRepository();
    const importer = new BackupService(
      new InMemoryOperationRepository(),
      new InMemoryAssetRepository(),
      targetMovRepo,
    );
    const result = await importer.importBackup(json, 'overwrite');
    expect(result.movementsRestored).toBe(1);

    const restoredMovs = await targetMovRepo.getAll();
    expect(restoredMovs[0].asset).toBe('PETR4');
    expect(restoredMovs[0].totalValue).toBe(120);

    const badMovBackup = JSON.stringify({
      appName: 'MyWalletB3',
      version: '1.1.0',
      data: {
        assets: [],
        operations: [],
        movements: [{ id: 'm1', date: 'bad-date', movementType: 'Dividendo', asset: 'PETR4' }],
      },
    });
    await expect(importer.importBackup(badMovBackup)).rejects.toThrow('data de provento inválida');
  });
});
