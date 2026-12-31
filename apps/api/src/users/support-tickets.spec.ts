import { SupportTicketsService, parseTicketThread } from './support-tickets.service';

describe('SupportTicketsService (Help Desk)', () => {
  let rows: any[];
  let prisma: any;
  let email: any;
  let service: SupportTicketsService;

  beforeEach(() => {
    rows = [];
    prisma = {
      supportTicket: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(rows.filter((r) => r.userId === where.userId)),
        ),
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(
            rows.find(
              (r) =>
                (where.id === undefined || r.id === where.id) &&
                (where.userId === undefined || r.userId === where.userId) &&
                (where.subject === undefined || r.subject === where.subject) &&
                (where.status === undefined ||
                  (where.status.in
                    ? where.status.in.includes(r.status)
                    : r.status === where.status)),
            ) || null,
          ),
        ),
        count: jest.fn(({ where }) =>
          Promise.resolve(
            rows.filter(
              (r) =>
                r.userId === where.userId &&
                (where.createdAt === undefined || r.createdAt > where.createdAt.gt) &&
                (where.status === undefined || where.status.in.includes(r.status)),
            ).length,
          ),
        ),
        create: jest.fn(({ data }) => {
          const row = {
            id: `t-${rows.length + 1}`,
            status: 'OPEN',
            resolutionNote: null,
            deploymentId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          };
          rows.push(row);
          return Promise.resolve(row);
        }),
        update: jest.fn(({ where, data }) => {
          const row = rows.find((r) => r.id === where.id);
          Object.assign(row, data, { updatedAt: new Date() });
          return Promise.resolve(row);
        }),
      },
      deployment: { findFirst: jest.fn(() => Promise.resolve(null)) },
      user: {
        findUnique: jest.fn(() =>
          Promise.resolve({ email: 'a@b.et', firstName: 'A', lastName: 'B' }),
        ),
      },
      auditLog: { create: jest.fn(() => Promise.resolve({})) },
    };
    email = { sendContactInquiry: jest.fn(() => Promise.resolve()) };
    service = new SupportTicketsService(prisma, email);
  });

  const dto = { subject: 'Build fails', description: 'The build fails with a long error message here.' };

  it('creates a ticket, notifies the support inbox, and lists only own tickets', async () => {
    const created = await service.createTicket('user-1', 'org-1', dto);
    expect(created.status).toBe('OPEN');
    expect(created.supportEmail).toBe('atoradepuda694@gmail.com');
    expect(email.sendContactInquiry).toHaveBeenCalled();
    await service.createTicket('user-2', 'org-1', { ...dto, subject: 'Other person ticket' });
    const mine = await service.listOwnTickets('user-1');
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toBe('Build fails');
  });

  it('IDOR: another user cannot reply/resolve/reopen my ticket (404, not 403)', async () => {
    const created = await service.createTicket('user-1', 'org-1', dto);
    await expect(service.replyToTicket('user-2', created.id, 'hi there')).rejects.toThrow(
      'Support ticket not found.',
    );
    await expect(service.resolveTicket('user-2', created.id)).rejects.toThrow(
      'Support ticket not found.',
    );
    await expect(service.reopenTicket('user-2', created.id)).rejects.toThrow(
      'Support ticket not found.',
    );
  });

  it('reply appends to the thread; replying after resolve reopens', async () => {
    const created = await service.createTicket('user-1', 'org-1', dto);
    const replied = await service.replyToTicket('user-1', created.id, 'More logs attached in text.');
    expect(replied.messages).toHaveLength(2);
    expect(replied.messages[1]).toMatchObject({ author: 'you', body: 'More logs attached in text.' });
    const resolved = await service.resolveTicket('user-1', created.id);
    expect(resolved.status).toBe('RESOLVED');
    const reopened = await service.replyToTicket('user-1', created.id, 'Still broken actually.');
    expect(reopened.status).toBe('OPEN');
    expect(reopened.messages).toHaveLength(3);
  });

  it('admin resolutionNote surfaces as the support message', () => {
    const messages = parseTicketThread({
      description: 'Help me please with this deploy',
      resolutionNote: 'Fixed — redeploy now.',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(messages[1]).toMatchObject({ author: 'support', body: 'Fixed — redeploy now.' });
  });

  it('spam guard: hourly cap and duplicate open subject', async () => {
    await service.createTicket('user-1', 'org-1', dto);
    await expect(service.createTicket('user-1', 'org-1', dto)).rejects.toThrow(/duplicate/);
    for (let i = 0; i < 4; i++) {
      await service.createTicket('user-1', 'org-1', { ...dto, subject: `Issue number ${i}` });
    }
    await expect(
      service.createTicket('user-1', 'org-1', { ...dto, subject: 'One too many' }),
    ).rejects.toThrow(/last hour/);
  });

  it('validates priority and deployment ownership', async () => {
    await expect(
      service.createTicket('user-1', 'org-1', { ...dto, priority: 'WHATEVER' }),
    ).rejects.toThrow(/Priority/);
    await expect(
      service.createTicket('user-1', 'org-1', { ...dto, deploymentId: 'not-mine' }),
    ).rejects.toThrow('Deployment not found');
  });
});
