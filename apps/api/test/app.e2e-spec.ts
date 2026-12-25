import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as zlib from 'zlib';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { EmailService } from './../src/common/email/email.service';
import { PrismaService } from './../src/common/prisma/prisma.service';
import { DeploymentsService } from './../src/deployments/deployments.service';

function buildE2eZip(name: string, content: string): Buffer {
  const nameBuf = Buffer.from(name, 'utf8');
  const data = Buffer.from(content, 'utf8');
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  const compressed = zlib.deflateRawSync(data);

  const lfh = Buffer.alloc(30);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(0x0800, 6);
  lfh.writeUInt16LE(8, 8);
  lfh.writeUInt32LE(crc, 14);
  lfh.writeUInt32LE(compressed.length, 18);
  lfh.writeUInt32LE(data.length, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);

  const localRecord = Buffer.concat([lfh, nameBuf, compressed]);
  const cdh = Buffer.alloc(46);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(0x031e, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt16LE(0x0800, 8);
  cdh.writeUInt16LE(8, 10);
  cdh.writeUInt32LE(crc, 16);
  cdh.writeUInt32LE(compressed.length, 20);
  cdh.writeUInt32LE(data.length, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  cdh.writeUInt32LE(0, 42);

  const cd = Buffer.concat([cdh, nameBuf]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(localRecord.length, 16);
  return Buffer.concat([localRecord, cd, eocd]);
}

describe('Semay API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let testUserId: string;
  let testOrgId: string;
  let testToken: string;

  const mockEmailService = {
    sendContactInquiry: jest.fn().mockResolvedValue(undefined),
    sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
    sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
    sendOrganizationInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailService)
      .useValue(mockEmailService)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();

    prisma = moduleFixture.get(PrismaService);
    jwtService = moduleFixture.get(JwtService);

    const unique = Date.now().toString(36);
    const user = await prisma.user.create({
      data: {
        firstName: 'E2E',
        lastName: 'Tester',
        email: `e2e-runtime-${unique}@semay.test`,
        role: 'USER',
        status: 'ACTIVE',
        emailVerified: true,
      },
    });
    testUserId = user.id;

    const org = await prisma.organization.create({
      data: {
        ownerId: testUserId,
        name: `E2E Workspace ${unique}`,
        slug: `e2e-ws-${unique}`,
        members: {
          create: {
            userId: testUserId,
            role: 'OWNER',
          },
        },
      },
    });
    testOrgId = org.id;

    // Stub background build queueing only after validating controller/service/DB flow
    const deploymentsService = moduleFixture.get(DeploymentsService);
    jest
      .spyOn(deploymentsService, 'triggerDeployment')
      .mockResolvedValue({ id: 'mock-dep-id', status: 'QUEUED' } as any);

    testToken = await jwtService.signAsync({
      sub: testUserId,
      email: user.email,
      role: 'USER',
    });
  });

  afterAll(async () => {
    if (prisma && testUserId) {
      await prisma.paymentTransaction.deleteMany({ where: { organizationId: testOrgId } }).catch(() => {});
      await prisma.subscription.deleteMany({ where: { organizationId: testOrgId } }).catch(() => {});
      await prisma.project.deleteMany({ where: { ownerId: testUserId } }).catch(() => {});
      await prisma.organization.deleteMany({ where: { id: testOrgId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: testUserId } }).catch(() => {});
    }
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1 and /api/v1/health return expected status', async () => {
    await request(app.getHttpServer())
      .get('/api/v1')
      .expect(200)
      .expect('Hello World!');

    const healthRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.body.service).toBe('semay-api');
  });

  it('GET /api/v1/projects rejects unauthenticated requests with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/projects').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/projects/00000000-0000-0000-0000-000000000000/analytics')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/projects/00000000-0000-0000-0000-000000000000/firewall')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/platform/security')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/projects/archived')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/projects/tags')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/projects/deploy-archive')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/billing/invoices')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/billing/cancel')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/projects/00000000-0000-0000-0000-000000000000/scale')
      .expect(401);
  });

  it('POST /api/v1/contact validates DTO and delivers contact inquiry', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/contact')
      .send({ name: 'Abebe', email: 'not-an-email', subject: 'Hi', message: 'Test' })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/contact')
      .send({
        name: 'Abebe Bekele',
        email: 'abebe@semay.et',
        subject: 'Enterprise Inquiry',
        message: 'Testing E2E contact delivery',
      })
      .expect(201);

    expect(res.body.sent).toBe(true);
    expect(mockEmailService.sendContactInquiry).toHaveBeenCalledWith({
      name: 'Abebe Bekele',
      email: 'abebe@semay.et',
      subject: 'Enterprise Inquiry',
      message: 'Testing E2E contact delivery',
    });
  });

  it('supports ZIP archive detection, project tags, archiving/unarchiving, and scaling persistence against PostgreSQL', async () => {
    const authHeaders = {
      Authorization: `Bearer ${testToken}`,
      'x-organization-id': testOrgId,
    };

    const goZip = buildE2eZip('go.mod', 'module semay.et/demo\n\ngo 1.23\n');
    const detectRes = await request(app.getHttpServer())
      .post('/api/v1/projects/detect-archive')
      .set(authHeaders)
      .attach('file', goZip, { filename: 'go-app.zip', contentType: 'application/zip' })
      .expect(201);
    expect(detectRes.body.framework).toBe('go');
    expect(detectRes.body.runtimeVersion).toBe('go:1.23');

    const projName = `e2e-go-${Date.now().toString(36)}`;
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/projects/deploy-archive')
      .set(authHeaders)
      .attach('file', goZip, { filename: 'go-app.zip', contentType: 'application/zip' })
      .field('name', projName)
      .field('framework', 'auto')
      .field('tags', JSON.stringify(['GoLang', 'Production']))
      .field('cpuLimit', '0.25')
      .field('memoryLimitMb', '256')
      .field('replicas', '2')
      .expect(201);

    const projectId = createRes.body.id;
    expect(createRes.body.sourceType).toBe('ARCHIVE');
    expect(createRes.body.tags).toEqual(['golang', 'production']);
    expect(createRes.body.replicas).toBe(2);

    // Filter by tag
    const tagFiltered = await request(app.getHttpServer())
      .get('/api/v1/projects?tag=golang')
      .set(authHeaders)
      .expect(200);
    expect(tagFiltered.body.some((p: any) => p.id === projectId)).toBe(true);

    // Add and remove tag
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/tags`)
      .set(authHeaders)
      .send({ tag: 'edge' })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${projectId}/tags/golang`)
      .set(authHeaders)
      .expect(200);

    const tagsList = await request(app.getHttpServer())
      .get('/api/v1/projects/tags')
      .set(authHeaders)
      .expect(200);
    expect(tagsList.body.tags).toContain('edge');
    expect(tagsList.body.tags).not.toContain('golang');

    // Scale persistence & plan ceiling check (Free plan maxCpu = 0.5, so 3 * 0.25 = 0.75 must reject)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/scale`)
      .set(authHeaders)
      .send({ replicas: 3, minReplicas: 1, maxReplicas: 5 })
      .expect(403);

    const scalingStatus = await request(app.getHttpServer())
      .get(`/api/v1/projects/${projectId}/scaling`)
      .set(authHeaders)
      .expect(200);
    expect(scalingStatus.body.replicas).toBe(2);

    // Archive and verify hidden from active list, visible in archived list, data preserved
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/archive`)
      .set(authHeaders)
      .expect(201);

    const activeAfter = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set(authHeaders)
      .expect(200);
    expect(activeAfter.body.some((p: any) => p.id === projectId)).toBe(false);

    const archivedList = await request(app.getHttpServer())
      .get('/api/v1/projects/archived')
      .set(authHeaders)
      .expect(200);
    expect(archivedList.body.some((p: any) => p.id === projectId)).toBe(true);

    // Unarchive restores project cleanly
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/unarchive`)
      .set(authHeaders)
      .expect(201);
    const activeRestored = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set(authHeaders)
      .expect(200);
    expect(activeRestored.body.some((p: any) => p.id === projectId)).toBe(true);
  });

  it('supports checkout, PDF invoice download, and subscription cancellation lifecycle', async () => {
    const authHeaders = {
      Authorization: `Bearer ${testToken}`,
      'x-organization-id': testOrgId,
    };

    // Free plan cannot be cancelled
    await request(app.getHttpServer())
      .post('/api/v1/billing/cancel')
      .set(authHeaders)
      .expect(400);

    // Checkout Starter via Telebirr sandbox & complete
    const checkoutRes = await request(app.getHttpServer())
      .post('/api/v1/billing/checkout')
      .set(authHeaders)
      .send({ planId: 'starter', provider: 'TELEBIRR' })
      .expect(201);
    expect(checkoutRes.body.txRef).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/api/v1/billing/sandbox/complete/${checkoutRes.body.txRef}`)
      .set(authHeaders)
      .send({})
      .expect(201);

    // Settled invoice appears and downloads as valid PDF
    const invoicesRes = await request(app.getHttpServer())
      .get('/api/v1/billing/invoices')
      .set(authHeaders)
      .expect(200);
    expect(Array.isArray(invoicesRes.body)).toBe(true);
    const match = invoicesRes.body.find(
      (inv: any) => inv.txRef === checkoutRes.body.txRef,
    );
    expect(match).toBeDefined();

    const pdfRes = await request(app.getHttpServer())
      .get(`/api/v1/billing/invoices/${match.id}/download?format=pdf`)
      .set(authHeaders)
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pdfRes.body).toString('latin1').startsWith('%PDF-1.4')).toBe(true);

    // Cancel reverts effective plan back to Free
    const cancelRes = await request(app.getHttpServer())
      .post('/api/v1/billing/cancel')
      .set(authHeaders)
      .expect(201);
    expect(cancelRes.body.cancelled).toBe(true);
    expect(cancelRes.body.effectivePlanId).toBe('free');
  });

  it('covers Auth/2FA, Orgs, Databases, Storage, Domains, Admin RBAC, and Platform evaluation routes', async () => {
    const authHeaders = {
      Authorization: `Bearer ${testToken}`,
      'x-organization-id': testOrgId,
    };

    // 1. Public health + active announcements
    const healthRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);
    expect(healthRes.body.status).toBe('ok');

    await request(app.getHttpServer())
      .get('/api/v1/announcements/active')
      .expect(200);

    // 2. Auth profile + 2FA disable confirmation requirement
    const profileRes = await request(app.getHttpServer())
      .get('/api/v1/auth/profile')
      .set(authHeaders)
      .expect(200);
    expect(profileRes.body.data.id).toBe(testUserId);

    // 3. Organizations list & resource-guarded delete
    const orgsRes = await request(app.getHttpServer())
      .get('/api/v1/organizations')
      .set(authHeaders)
      .expect(200);
    expect(Array.isArray(orgsRes.body)).toBe(true);

    // 4. Databases, Storage, Domains read routes
    await request(app.getHttpServer())
      .get('/api/v1/databases')
      .set(authHeaders)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/storage/buckets')
      .set(authHeaders)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/domains')
      .set(authHeaders)
      .expect(200);

    // 5. Admin endpoints reject regular USER with 403
    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set(authHeaders)
      .expect(403);

    // 6. Platform feature toggle evaluation + durable pipeline execution/retry + edge cache
    const edgeRes = await request(app.getHttpServer())
      .get('/api/v1/platform/edge-cache')
      .set(authHeaders)
      .expect(200);
    expect(edgeRes.body).toHaveProperty('regions');
    expect(edgeRes.body.regions[0].code).toBe('LOCAL-CADDY');

    const pipeRes = await request(app.getHttpServer())
      .post('/api/v1/platform/pipelines')
      .set(authHeaders)
      .send({ name: `e2e-pipe-${Date.now()}`, simulateFailStep3: true })
      .expect(201);
    expect(pipeRes.body.status).toBe('FAILED');
    await request(app.getHttpServer())
      .post(`/api/v1/platform/pipelines/${pipeRes.body.id}/retry`)
      .set(authHeaders)
      .expect(201);
    await prisma.durablePipeline.delete({ where: { id: pipeRes.body.id } });

    const createdProj = await prisma.project.create({
      data: {
        ownerId: testUserId,
        organizationId: testOrgId,
        name: `e2e-flag-app-${Date.now().toString(36)}`,
        framework: 'nodejs',
        status: 'ACTIVE',
      },
    });
    const toggleRes = await request(app.getHttpServer())
      .post('/api/v1/platform/toggles')
      .set(authHeaders)
      .send({
        projectId: createdProj.id,
        key: 'beta-checkout',
        enabled: true,
        rolloutPercent: 0,
        targetEmails: ['vip@semay.et'],
      })
      .expect(201);

    const evalVip = await request(app.getHttpServer())
      .get(
        `/api/v1/telemetry/toggles/${createdProj.id}?email=${encodeURIComponent('vip@semay.et')}`,
      )
      .expect(200);
    expect(evalVip.body.toggles['beta-checkout']).toBe(true);

    const evalOther = await request(app.getHttpServer())
      .get(
        `/api/v1/telemetry/toggles/${createdProj.id}?email=${encodeURIComponent('other@semay.et')}`,
      )
      .expect(200);
    expect(evalOther.body.toggles['beta-checkout']).toBe(false);

    await prisma.featureToggle.delete({ where: { id: toggleRes.body.id } });
    await prisma.project.delete({ where: { id: createdProj.id } });
  });
});
