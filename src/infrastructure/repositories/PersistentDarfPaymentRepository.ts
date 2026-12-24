import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';
import { AppDatabase, IDatabaseAdapter } from '../database/DatabaseAdapter.ts';

const LEGACY_STORAGE_KEY = 'mywalletb3.darf.payments';
const PENALTY_ENABLED_KEY = 'darf_apply_overdue_penalties';

export class PersistentDarfPaymentRepository implements IDarfPaymentRepository {
  private db: IDatabaseAdapter;
  private initialized = false;
  private legacyMigrated = false;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || new AppDatabase();
  }

  private async ensureInit(): Promise<void> {
    if (!this.initialized) {
      await this.db.init();
      this.initialized = true;
    }
    if (!this.legacyMigrated) {
      this.legacyMigrated = true;
      await this.migrateLegacyLocalStorage();
    }
  }

  private async migrateLegacyLocalStorage(): Promise<void> {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) {
            await this.db.setDarfPaid(item, true);
          }
        }
      }
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // Ignore malformed legacy localStorage data
    }
  }

  async getPaidMonths(): Promise<Set<string>> {
    await this.ensureInit();
    const months = await this.db.getDarfPaidMonths();
    return new Set(months);
  }

  async setPaid(monthYear: string, paid: boolean): Promise<void> {
    await this.ensureInit();
    await this.db.setDarfPaid(monthYear, paid);
  }

  async isOverduePenaltyEnabled(): Promise<boolean> {
    await this.ensureInit();
    const raw = await this.db.getValuationSetting(PENALTY_ENABLED_KEY);
    return raw === 'true';
  }

  async setOverduePenaltyEnabled(enabled: boolean): Promise<void> {
    await this.ensureInit();
    await this.db.saveValuationSetting(PENALTY_ENABLED_KEY, enabled ? 'true' : 'false');
  }
}
