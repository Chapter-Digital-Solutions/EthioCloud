import type { PrismaService } from '../prisma/prisma.service';

const migratedUsers = new Set<string>();

/**
 * Returns a Prisma `where` filter scoped to `organizationId` when present,
 * falling back to `ownerId: userId` only when no organization context is passed.
 */
export function workspaceWhere(
  userId: string,
  organizationId?: string,
): { organizationId: string } | { ownerId: string } {
  return organizationId ? { organizationId } : { ownerId: userId };
}

/**
 * One-time per-process backfill that attaches any legacy `organizationId: null`
 * resources owned by `userId` to their earliest owned personal organization.
 */
export async function ensureLegacyResourcesBackfilled(
  prisma: PrismaService,
  userId: string,
): Promise<void> {
  if (migratedUsers.has(userId)) return;
  migratedUsers.add(userId);

  try {
    const personalOrg = await prisma.organization.findFirst({
      where: { ownerId: userId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!personalOrg) return;

    await Promise.all([
      prisma.project.updateMany({
        where: { ownerId: userId, organizationId: null },
        data: { organizationId: personalOrg.id },
      }),
      prisma.databaseInstance.updateMany({
        where: { ownerId: userId, organizationId: null },
        data: { organizationId: personalOrg.id },
      }),
      prisma.storageBucket.updateMany({
        where: { ownerId: userId, organizationId: null },
        data: { organizationId: personalOrg.id },
      }),
      prisma.subscription.updateMany({
        where: { userId, organizationId: null },
        data: { organizationId: personalOrg.id },
      }),
    ]);
  } catch {
    // Non-fatal; allow retry on next request if transient DB error occurred
    migratedUsers.delete(userId);
  }
}
