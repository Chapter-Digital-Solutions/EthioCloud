import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { EmailService } from './../src/common/email/email.service';

describe('Semay API (e2e)', () => {
  let app: INestApplication<App>;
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
  });

  afterAll(async () => {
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
});
