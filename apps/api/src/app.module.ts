import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_GUARD } from '@nestjs/core'
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'
import { AiModule } from './ai/ai.module'
import { HostedChatGptModule } from './ai/hosted-chatgpt/hosted-chatgpt.module'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import { AuthModule } from './auth/auth.module'
import { JwtAuthGuard } from './auth/jwt-auth.guard'
import { CategoriesModule } from './categories/categories.module'
import { CategorizationRulesModule } from './categorization-rules/categorization-rules.module'
import { ForecastModule } from './forecast/forecast.module'
import { ImportsModule } from './imports/imports.module'
import { PrismaModule } from './prisma/prisma.module'
import { RecurrencesModule } from './recurrences/recurrences.module'
import { ReportsModule } from './reports/reports.module'
import { SourcesModule } from './sources/sources.module'
import { TransactionsModule } from './transactions/transactions.module'
import { TransfersModule } from './transfers/transfers.module'
import { UsersModule } from './users/users.module'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // Default rate limit: 200 req/min per IP. Auth routes get tighter overrides.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 200 }]),
    PrismaModule,
    AuthModule,
    UsersModule,
    SourcesModule,
    CategoriesModule,
    CategorizationRulesModule,
    TransactionsModule,
    TransfersModule,
    ImportsModule,
    RecurrencesModule,
    ReportsModule,
    ForecastModule,
    AiModule,
    // ChatGPT plan usage for users granted CHATGPT_PLAN; the desktop signs in
    // and relays (see the module). Never reaches ai/local-only/.
    HostedChatGptModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
