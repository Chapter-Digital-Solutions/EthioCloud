import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as dns from 'dns';
import { PrismaService } from '../common/prisma/prisma.service';
import { ProxyService } from './proxy.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';

@Injectable()
export class DomainsService {
  constructor(
    private prisma: PrismaService,
    private proxy: ProxyService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  async findAllForUser(userId: string, organizationId?: string) {
    return this.prisma.customDomain.findMany({
      where: { project: workspaceWhere(userId, organizationId) },
      include: { project: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForProject(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    return this.prisma.customDomain.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async addDomain(
    userId: string,
    projectId: string,
    rawDomain: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    const domain = rawDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');

    if (!domain || !domain.includes('.')) {
      throw new BadRequestException(
        'Please enter a valid domain name (e.g. app.yourdomain.com).',
      );
    }

    const existing = await this.prisma.customDomain.findUnique({
      where: { domain },
    });
    if (existing) {
      throw new ConflictException(`Domain '${domain}' is already registered.`);
    }

    const verificationToken = `semay-verify=${crypto.randomBytes(12).toString('hex')}`;

    const created = await this.prisma.customDomain.create({
      data: {
        projectId,
        domain,
        verified: false,
        sslStatus: 'PENDING',
        verificationToken,
      },
    });
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'domain',
      action: 'DOMAIN_ADDED',
      title: 'Custom domain added',
      subtitle: `${domain} -> ${project.name}`,
    });
    return created;
  }

  async verifyDomain(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
      include: {
        project: {
          include: {
            deployments: {
              where: { status: 'READY' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!record) throw new NotFoundException('Custom domain not found');

    let dnsVerified = false;
    const expectedTarget = this.proxy.getSubdomainHost(record.project.name);

    // Allow .localhost / .local domains to verify directly in local dev
    if (
      record.domain.endsWith('.localhost') ||
      record.domain.endsWith('.local')
    ) {
      dnsVerified = true;
    } else {
      try {
        const cnames = await dns.promises.resolveCname(record.domain);
        if (
          cnames.some(
            (c) =>
              c.toLowerCase().includes(expectedTarget) ||
              c.toLowerCase().includes('semay'),
          )
        ) {
          dnsVerified = true;
        }
      } catch {}

      if (!dnsVerified) {
        try {
          const txtRecords = await dns.promises.resolveTxt(
            `_semay.${record.domain}`,
          );
          const flat = txtRecords.flat();
          if (flat.includes(record.verificationToken)) {
            dnsVerified = true;
          }
        } catch {}
      }
    }

    if (!dnsVerified) {
      throw new BadRequestException(
        `DNS verification failed for '${record.domain}'. Add a CNAME pointing to '${expectedTarget}' or a TXT record at '_semay.${record.domain}' with value '${record.verificationToken}'.`,
      );
    }

    // Register route in Caddy if project has an active deployment port
    const latestUrl = record.project.deployments?.[0]?.url;
    const portMatch = latestUrl?.match(/:(\d+)/);
    if (portMatch) {
      await this.proxy.registerRoute(record.domain, Number(portMatch[1]));
    }

    const updated = await this.prisma.customDomain.update({
      where: { id: record.id },
      data: {
        verified: true,
        sslStatus: 'SECURED',
      },
    });
    void this.activity?.recordAudit({
      organizationId: record.project.organizationId,
      actorUserId: userId,
      category: 'domain',
      action: 'DOMAIN_VERIFIED',
      title: 'Domain SSL verified',
      subtitle: `${record.domain} (TLS active)`,
    });
    return updated;
  }

  async setRedirect(
    userId: string,
    domainId: string,
    targetDomain: string,
    statusCode = 301,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
    });
    if (!record) throw new NotFoundException('Custom domain not found');

    const cleanTarget = targetDomain.trim().toLowerCase().replace(/\/+$/, '');
    if (!cleanTarget || cleanTarget === record.domain) {
      throw new BadRequestException(
        'Please provide a valid target domain different from the source domain.',
      );
    }

    const registered = await this.proxy.registerRedirect(
      record.domain,
      cleanTarget,
      statusCode,
    );
    return {
      success: true,
      domain: record.domain,
      redirectTo: cleanTarget,
      statusCode: statusCode === 302 ? 302 : 301,
      proxySynced: registered,
    };
  }

  async removeDomain(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
    });
    if (!record) throw new NotFoundException('Custom domain not found');

    await this.proxy.removeRoute(record.domain);
    await this.prisma.customDomain.delete({ where: { id: domainId } });
    return { success: true, message: `Domain '${record.domain}' removed.` };
  }
}
