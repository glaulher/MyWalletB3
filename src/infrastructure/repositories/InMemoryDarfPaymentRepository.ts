import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';

export class InMemoryDarfPaymentRepository implements IDarfPaymentRepository {
  private paidMonths = new Set<string>();

  async getPaidMonths(): Promise<Set<string>> {
    return new Set(this.paidMonths);
  }

  async setPaid(monthYear: string, paid: boolean): Promise<void> {
    if (paid) {
      this.paidMonths.add(monthYear);
    } else {
      this.paidMonths.delete(monthYear);
    }
  }
}
