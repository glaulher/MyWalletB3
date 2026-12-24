import { ISelicRateStore } from '../../core/services/SelicService.ts';
import { AppDatabase, IDatabaseAdapter } from '../database/DatabaseAdapter.ts';

const SELIC_CACHE_KEY = 'bcb_selic_monthly_cache';

export class PersistentSelicStore implements ISelicRateStore {
  private db: IDatabaseAdapter;
  private initialized = false;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || new AppDatabase();
  }

  private async ensureInit(): Promise<void> {
    if (!this.initialized) {
      await this.db.init();
      this.initialized = true;
    }
  }

  async getCache(): Promise<string | null> {
    await this.ensureInit();
    return this.db.getValuationSetting(SELIC_CACHE_KEY);
  }

  async saveCache(payload: string): Promise<void> {
    await this.ensureInit();
    await this.db.saveValuationSetting(SELIC_CACHE_KEY, payload);
  }
}
