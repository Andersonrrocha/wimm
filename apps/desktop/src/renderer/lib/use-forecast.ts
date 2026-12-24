import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { ForecastResponse } from '@wimm/shared'
import { apiClient } from './api-client'
import { toIsoDate } from './dates'

/** Always about today, whatever range the reports are showing. */
export function useForecast(): UseQueryResult<ForecastResponse> {
  const today = toIsoDate(new Date())
  return useQuery({
    // Under `reports` so whatever refreshes the reports refreshes this too.
    queryKey: ['reports', 'forecast', today],
    queryFn: async () => {
      const { data } = await apiClient.get<ForecastResponse>('/forecast', { params: { today } })
      return data
    },
  })
}
