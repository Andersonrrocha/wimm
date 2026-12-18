import { ForbiddenException, Injectable } from '@nestjs/common'
import { FeatureFlag } from '@wimm/shared'
import { PrismaService } from '../../prisma/prisma.service'

/**
 * ChatGPT plan usage on the owner's server is an extra he grants per user
 * (`admin flags grant --flag=CHATGPT_PLAN`). Checked on every use, not only
 * at sign-in, so revoking the flag stops categorization at once.
 */
@Injectable()
export class ChatGptPlanAccess {
  constructor(private readonly prisma: PrismaService) {}

  async isEnabled(userId: string): Promise<boolean> {
    const granted = await this.prisma.userFeatureFlag.findUnique({
      where: { userId_flag: { userId, flag: FeatureFlag.CHATGPT_PLAN } },
      select: { id: true },
    })
    return granted !== null
  }

  async assertEnabled(userId: string): Promise<void> {
    if (!(await this.isEnabled(userId))) {
      throw new ForbiddenException('FEATURE_NOT_ENABLED')
    }
  }
}
