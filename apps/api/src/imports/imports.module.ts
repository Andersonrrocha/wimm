import { Module } from '@nestjs/common'
import { AiModule } from '../ai/ai.module'
import { CategoriesModule } from '../categories/categories.module'
import { CategorizationRulesModule } from '../categorization-rules/categorization-rules.module'
import { CsvSourceMappingService } from './csv-source-mapping.service'
import { ImportsController } from './imports.controller'
import { ImportsService } from './imports.service'
import type { FetchLike } from './pluggy/pluggy-client'
import { PluggySyncController } from './pluggy/pluggy-sync.controller'
import { PLUGGY_FETCH, PluggySyncService } from './pluggy/pluggy-sync.service'

@Module({
  imports: [CategorizationRulesModule, CategoriesModule, AiModule],
  controllers: [ImportsController, PluggySyncController],
  providers: [
    ImportsService,
    CsvSourceMappingService,
    PluggySyncService,
    {
      provide: PLUGGY_FETCH,
      // Looked up per call, so the global the process has at that moment is used.
      useValue: ((input, init) => fetch(input, init)) satisfies FetchLike,
    },
  ],
})
export class ImportsModule {}
