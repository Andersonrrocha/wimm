/**
 * Operator CLI for a hosted (invite-only) server: invites and per-user
 * feature flags. Runs where the API runs, against its DATABASE_URL -- on the
 * VPS, inside the API container:
 *
 *   docker exec -it <api-container> pnpm run admin invite create --flags=SERVER_AI --note="Mom"
 *
 * Commands:
 *   invite create [--flags=SERVER_AI,CHATGPT_PLAN] [--days=14] [--note=text]
 *   invite list
 *   invite revoke --id=<id or prefix>        (unused invites only)
 *   flags list [--email=<email>]
 *   flags grant --email=<email> --flag=<FLAG>
 *   flags revoke --email=<email> --flag=<FLAG>
 *
 * The invite code is printed once and never stored (only its sha256).
 */
import 'dotenv/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../src/generated/prisma/client'
import { generateInviteCode, hashInviteCode, parseFeatureFlagList } from '../src/access/access'

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit?.slice(name.length + 3)
}

function required(name: string): string {
  const v = arg(name)
  if (!v) fail(`--${name}=… is required`)
  return v
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const USAGE = `usage:
  admin invite create [--flags=SERVER_AI,CHATGPT_PLAN] [--days=14] [--note=text]
  admin invite list
  admin invite revoke --id=<id or prefix>
  admin flags list [--email=<email>]
  admin flags grant --email=<email> --flag=<FLAG>
  admin flags revoke --email=<email> --flag=<FLAG>`

async function userByEmail(prisma: PrismaClient, email: string) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true, email: true } })
  if (!user) fail(`No user with email ${email}`)
  return user
}

function oneFlag(raw: string) {
  const flags = parseFeatureFlagList(raw)
  if (flags.length !== 1) fail('--flag takes exactly one flag')
  return flags[0]!
}

async function run(prisma: PrismaClient, [group, command]: string[]): Promise<void> {
  if (group === 'invite' && command === 'create') {
    const flags = parseFeatureFlagList(arg('flags') ?? '')
    const days = Number.parseInt(arg('days') ?? '14', 10)
    if (!Number.isInteger(days) || days < 1 || days > 365) fail('--days must be 1..365')
    const code = generateInviteCode()
    const invite = await prisma.invite.create({
      data: {
        codeHash: hashInviteCode(code),
        flags: flags.join(' '),
        note: arg('note') ?? null,
        expiresAt: new Date(Date.now() + days * 86_400_000),
      },
    })
    console.log(`Invite code: ${code}`)
    console.log(`  id ${invite.id.slice(0, 8)} · flags: ${flags.join(' ') || '(none)'} · expires ${invite.expiresAt.toISOString().slice(0, 10)}`)
    console.log('  Shown once; only its hash is stored.')
    return
  }

  if (group === 'invite' && command === 'list') {
    const invites = await prisma.invite.findMany({
      orderBy: { createdAt: 'desc' },
      include: { usedBy: { select: { email: true } } },
    })
    if (invites.length === 0) return void console.log('No invites.')
    const now = new Date()
    for (const i of invites) {
      const state = i.usedAt
        ? `used ${i.usedAt.toISOString().slice(0, 10)} by ${i.usedBy?.email ?? '(deleted user)'}`
        : i.expiresAt <= now
          ? 'expired'
          : `open until ${i.expiresAt.toISOString().slice(0, 10)}`
      console.log(`${i.id.slice(0, 8)}  ${state}  flags: ${i.flags || '-'}  ${i.note ?? ''}`)
    }
    return
  }

  if (group === 'invite' && command === 'revoke') {
    const prefix = required('id')
    const matches = await prisma.invite.findMany({ where: { id: { startsWith: prefix } } })
    if (matches.length !== 1) fail(`--id=${prefix} matches ${matches.length} invites; give more characters`)
    const invite = matches[0]!
    if (invite.usedAt) fail('That invite was already used; revoke the user\'s flags instead.')
    await prisma.invite.delete({ where: { id: invite.id } })
    console.log(`Revoked invite ${invite.id.slice(0, 8)}.`)
    return
  }

  if (group === 'flags' && command === 'list') {
    const email = arg('email')
    const rows = await prisma.userFeatureFlag.findMany({
      where: email ? { user: { email: email.toLowerCase() } } : {},
      include: { user: { select: { email: true } } },
      orderBy: [{ user: { email: 'asc' } }, { flag: 'asc' }],
    })
    if (rows.length === 0) return void console.log('No flags granted.')
    for (const r of rows) console.log(`${r.user.email}  ${r.flag}  since ${r.createdAt.toISOString().slice(0, 10)}`)
    return
  }

  if (group === 'flags' && (command === 'grant' || command === 'revoke')) {
    const user = await userByEmail(prisma, required('email'))
    const flag = oneFlag(required('flag'))
    if (command === 'grant') {
      await prisma.userFeatureFlag.upsert({
        where: { userId_flag: { userId: user.id, flag } },
        create: { userId: user.id, flag },
        update: {},
      })
      console.log(`${user.email} now has ${flag}.`)
    } else {
      const { count } = await prisma.userFeatureFlag.deleteMany({ where: { userId: user.id, flag } })
      console.log(count ? `Removed ${flag} from ${user.email}.` : `${user.email} did not have ${flag}.`)
    }
    return
  }

  fail(USAGE)
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) fail('DATABASE_URL is not set')
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
  try {
    await run(prisma, process.argv.slice(2).filter((a) => !a.startsWith('--')))
  } catch (err) {
    fail((err as Error).message)
  } finally {
    await prisma.$disconnect()
  }
}

void main()
