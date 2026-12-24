import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { ForecastSimulationResponse } from '@wimm/shared'
import { apiClient } from './api-client'
import { toIsoDate } from './dates'

export interface PurchaseToTry {
  amount: number
  installments: number
  sourceId: string
}

/** What the forecast becomes with a purchase. Nothing is recorded. */
export function useSimulation(
  purchase: PurchaseToTry | null,
): UseQueryResult<ForecastSimulationResponse> {
  const today = toIsoDate(new Date())
  return useQuery({
    queryKey: ['reports', 'forecast', 'simulation', today, purchase],
    queryFn: async () => {
      const { data } = await apiClient.get<ForecastSimulationResponse>('/forecast/simulation', {
        params: { today, ...purchase },
      })
      return data
    },
    enabled: purchase !== null,
    // The last answer stays up while the next one comes, so the page does not blink.
    placeholderData: purchase ? keepPreviousData : undefined,
  })
}
