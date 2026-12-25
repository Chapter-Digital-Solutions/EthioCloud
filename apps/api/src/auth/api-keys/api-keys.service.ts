import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ActivityService } from '../../activity/activity.service';

export const ALLOWED_API_SCOPES = [
  'projects:read',
  'projects:deploy',
  'databases:read',
  'databases:write',
  'storage:read',
  'storage:write',
] as const;

export type ApiKeyScope = (typeof ALLOWED_API_SCOPES)[number];

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  static hashKey(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  async createKey(
    organizationId: string,
    userId: string,
    name: string,
    scopes: string[],
    expiresInDays?: number | null,
  ) {
    const cleanName = name.trim();
    if (!cleanName) {
      throw new BadRequestException('API key name is required.');
    }

    const validScopes = Array.from(
      new Set(
        (scopes || []).filter((s) =>
          (ALLOWED_API_SCOPES as readonly string[]).includes(s),
        ),
      ),
    );
    if (validScopes.length === 0) {
      throw new BadRequestException(
        `At least one valid scope is required (${ALLOWED_API_SCOPES.join(', ')}).`,
      );
    }

    const randomHex = crypto.randomBytes(16).toString('hex'); // 32 hex chars
    const rawKey = `smy_live_${randomHex}`;
    const keyPrefix = rawKey.slice(0, 14);
    const keyHash = ApiKeysService.hashKey(rawKey);

    const expiresAt =
      expiresInDays && expiresInDays > 0
        ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
        : null;

    const record = await this.prisma.apiKey.create({
      data: {
        organizationId,
        createdByUserId: userId,
        name: cleanName,
        keyPrefix,
        keyHash,
        scopes: validScopes,
        expiresAt,
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        expiresAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
    });

    void this.activity?.recordAudit({
      organizationId,
      actorUserId: userId,
      category: 'api_key',
      action: 'API_KEY_CREATED',
      title: 'API key created',
      subtitle: `${cleanName} (${keyPrefix}...) · scopes: ${validScopes.join(', ')}`,
    });

    return {
      ...record,
      rawKey,
    };
  }

  async listKeys(organizationId: string) {
    return this.prisma.apiKey.findMany({
      where: {
        organizationId,
        revokedAt: null,
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        expiresAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeKey(organizationId: string, keyId: string) {
    const existing = await this.prisma.apiKey.findFirst({
      where: {
        id: keyId,
        organizationId,
        revokedAt: null,
      },
    });
    if (!existing) {
      throw new NotFoundException('API key not found.');
    }

    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { revokedAt: new Date() },
    });

    void this.activity?.recordAudit({
      organizationId,
      category: 'api_key',
      action: 'API_KEY_REVOKED',
      title: 'API key revoked',
      subtitle: `${existing.name} (${existing.keyPrefix}...)`,
    });

    return { revoked: true, id: keyId };
  }
}
