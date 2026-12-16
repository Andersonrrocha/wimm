import { randomUUID } from 'crypto'
import { mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import Database = require('better-sqlite3')
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { AiCategorizationMode, FeatureFlag } from '@wimm/shared'
import { AiKeyCrypto } from '../ai/ai-key-crypto'
import { AiKeyResolverService } from '../ai/ai-key-resolver.service'
import { AuthService } from '../auth/auth.service'
import { DefaultCategoriesService } from '../categories/default-categories.service'
import { LocalPrismaService } from '../prisma/local/local-prisma.service'
import { applySqliteMigrationChain } from '../prisma/local/sqlite-migration-chain'
import type { PrismaService } from '../prisma/prisma.service'
import { UsersService } from '../users/users.service'
import { generateInviteCode, hashInviteCode } from './access'

/**
 * Invite-only registration and the SERVER_AI flag on a real database built
 * by the committed migration chain, through the real services.
 */
const ROOT = '/tmp/wimm-invite-registration-spec'

describe('invite-only registration and feature flags (SQLite)', () => {
  let prisma: LocalPrismaService
  let auth: AuthService
  let users: UsersService
  let resolver: AiKeyResolverService

  const config = new ConfigService({
    JWT_ACCESS_SECRET: 'test-access-secret-test-access-secret',
    JWT_ACCESS_EXPIRES_SEC: '900',
    REFRESH_TOKEN_EXPIRES_DAYS: '30',
    AI_KEY_ENCRYPTION_SECRET: 'test-encryption-secret-test-encryption-secret',
    ANTHROPIC_API_KEY: 'server-key',
  })

  beforeAll(() => mkdirSync(ROOT, { recursive: true }))
  afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

  beforeEach(async () => {
    const file = join(ROOT, `${randomUUID()}.db`)
    const db = new Database(file)
    applySqliteMigrationChain(db)
    db.close()
    prisma = new LocalPrismaService(file)
    await prisma.onModuleInit()
    const asService = prisma as unknown as PrismaService
    const crypto = new AiKeyCrypto(config)
    auth = new AuthService(
      asService,
      new JwtService({ secret: 'test-access-secret-test-access-secret' }),
      config,
      new DefaultCategoriesService(asService),
      crypto,
    )
    users = new UsersService(asService, crypto)
    resolver = new AiKeyResolverService(asService, config, crypto)
  })

  afterEach(async () => {
    await prisma.onModuleDestroy()
  })

  async function createInvite(opts: { flags?: string; expiresInMs?: number } = {}) {
    const code = generateInviteCode()
    await prisma.invite.create({
      data: {
        codeHash: hashInviteCode(code),
        flags: opts.flags ?? '',
        expiresAt: new Date(Date.now() + (opts.expiresInMs ?? 86_400_000)),
      },
    })
    return code
  }

  const person = (n: number, inviteCode?: string) => ({
    username: `person ${n}`,
    email: `p${n}@example.test`,
    password: 'Secret-pass-1',
    inviteCode,
  })

  it('registers with a valid invite, spends it, and grants its flags', async () => {
    const code = await createInvite({ flags: 'SERVER_AI' })

    const res = await auth.register(person(1, code.toLowerCase()), { requireInvite: true })

    expect(res.user.featureFlags).toEqual([FeatureFlag.SERVER_AI])
    const invite = await prisma.invite.findFirstOrThrow()
    expect(invite.usedByUserId).toBe(res.user.id)
    expect(invite.usedAt).not.toBeNull()
    await expect(auth.register(person(2, code), { requireInvite: true })).rejects.toThrow('INVITE_INVALID')
    expect(await prisma.user.count()).toBe(1)
  })

  it('refuses an unknown or expired code and creates no user', async () => {
    const expired = await createInvite({ expiresInMs: -1_000 })
    await expect(auth.register(person(1, expired), { requireInvite: true })).rejects.toThrow('INVITE_INVALID')
    await expect(auth.register(person(1, 'AAAA-BBBB-CCCC-DDDD'), { requireInvite: true })).rejects.toThrow(
      'INVITE_INVALID',
    )
    expect(await prisma.user.count()).toBe(0)
  })

  it('spends the server key only for users granted SERVER_AI', async () => {
    const plain = await auth.register(person(1))
    await expect(
      users.updateMe(plain.user.id, { aiCategorizationMode: AiCategorizationMode.SERVER }),
    ).rejects.toThrow('FEATURE_NOT_ENABLED')
    // Even if the column were set some other way, no flag means no key.
    await prisma.user.update({ where: { id: plain.user.id }, data: { aiCategorizationMode: 'SERVER' } })
    expect(await resolver.resolveForUser(plain.user.id)).toBeNull()

    const granted = await auth.register(person(2, await createInvite({ flags: 'SERVER_AI' })), {
      requireInvite: true,
    })
    const me = await users.updateMe(granted.user.id, { aiCategorizationMode: AiCategorizationMode.SERVER })
    expect(me.featureFlags).toEqual([FeatureFlag.SERVER_AI])
    expect(await resolver.resolveForUser(granted.user.id)).toBe('server-key')
  })
})
