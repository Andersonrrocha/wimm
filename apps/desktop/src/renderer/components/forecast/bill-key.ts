import type { ForecastBill } from '@wimm/shared'

export function billKey(bill: Pick<ForecastBill, 'sourceId' | 'dueDate'>): string {
  return `${bill.sourceId}:${bill.dueDate}`
}
