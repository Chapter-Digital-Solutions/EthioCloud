import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../common/email/email.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';

/**
 * User-facing Help Desk. Lives in users/ (registered by UsersModule) because
 * the legacy /platform/support routes are org-scoped: every workspace member,
 * including VIEWERs, could read every ticket. Here a ticket is private to
 * its author — list/reply/resolve/reopen all filter by userId (IDOR-safe).
 *
 * There is no SupportTicketMessage model yet (schema change requested from
 * the parent slice), so the conversation thread is appended to `description`
 * in a readable, parseable form. Admin replies still land in
 * `resolutionNote` and are surfaced as the support message. Nothing here is
 * in-memory: every reply/resolve/reopen is persisted on the ticket row.
 */
export const SUPPORT_EMAIL = 'atoradepuda694@gmail.com';
const THREAD_MARKER = '\n\n— You replied ';
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const MAX_TICKETS_PER_HOUR = 5;
const MAX_REPLIES_PER_HOUR = 20;
const MAX_OPEN_TICKETS = 20;

export interface SupportMessage {
  author: 'you' | 'support';
  body: string;
  at: string | null;
}

export function parseTicketThread(ticket: {
  description: string;
  resolutionNote?: string | null;
  createdAt: Date | string;
  updatedAt?: Date | string | null;
}): SupportMessage[] {
  const parts = String(ticket.description || '').split(THREAD_MARKER);
  const messages: SupportMessage[] = [
    {
      author: 'you',
      body: parts[0].trim(),
      at: new Date(ticket.createdAt).toISOString(),
    },
  ];
  for (const part of parts.slice(1)) {
    const nl = part.indexOf(':\n');
    const stamp = nl >= 0 ? part.slice(0, nl).trim() : '';
    const body = (nl >= 0 ? part.slice(nl + 2) : part).trim();
    if (!body) continue;
    const parsed = stamp ? new Date(stamp) : null;
    messages.push({
      author: 'you',
      body,
      at: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
    });
  }
  if (ticket.resolutionNote?.trim()) {
    messages.push({
      author: 'support',
      body: ticket.resolutionNote.trim(),
      at: ticket.updatedAt ? new Date(ticket.updatedAt).toISOString() : null,
    });
  }
  return messages;
}

@Injectable()
export class SupportTicketsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly email?: EmailService,
  ) {}

  private present(ticket: any) {
    return {
      id: ticket.id,
      subject: ticket.subject,
      description: String(ticket.description || '').split(THREAD_MARKER)[0],
      deploymentId: ticket.deploymentId ?? null,
      priority: ticket.priority,
      status: ticket.status,
      resolutionNote: ticket.resolutionNote ?? null,
      messages: parseTicketThread(ticket),
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      supportEmail: SUPPORT_EMAIL,
    };
  }

  private async audit(userId: string, action: string, title: string, subtitle: string, organizationId?: string | null) {
    try {
      await (this.prisma as any).auditLog?.create?.({
        data: {
          organizationId: organizationId ?? null,
          actorUserId: userId,
          category: 'support',
          action,
          title: title.slice(0, 255),
          subtitle: subtitle.slice(0, 2000),
        },
      });
    } catch {
      // Audit is best-effort; never block the user's ticket on it.
    }
  }

  private async notifySupportInbox(subject: string, message: string, fromEmail: string, fromName: string) {
    try {
      await this.email?.sendContactInquiry({
        name: fromName || 'Semay user',
        email: fromEmail,
        subject,
        message,
      });
    } catch {
      // Ticket is stored regardless; email is a courtesy copy. The UI says
      // so honestly instead of claiming an email was delivered.
    }
  }

  async listOwnTickets(userId: string) {
    const rows = await this.prisma.supportTicket.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((t: any) => this.present(t));
  }

  async createTicket(
    userId: string,
    organizationId: string | undefined,
    dto: { subject?: string; description?: string; deploymentId?: string; priority?: string },
  ) {
    const subject = (dto.subject || '').trim();
    const description = (dto.description || '').trim();
    if (subject.length < 3 || subject.length > 200) {
      throw new BadRequestException('Subject must be 3–200 characters.');
    }
    if (description.length < 10 || description.length > 4000) {
      throw new BadRequestException(
        'Describe the issue in 10–4000 characters: what happened, what you expected, and any error text.',
      );
    }
    const priority = (dto.priority || 'NORMAL').toUpperCase();
    if (!PRIORITIES.includes(priority)) {
      throw new BadRequestException(`Priority must be one of ${PRIORITIES.join(', ')}.`);
    }
    // Spam guard (DB-backed, so it holds across API replicas): a small
    // hourly cap plus an open-ticket ceiling. Urgent is a label for triage,
    // not a pager, so it does not bypass the cap.
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const [recent, open] = await Promise.all([
      this.prisma.supportTicket.count({ where: { userId, createdAt: { gt: hourAgo } } }),
      this.prisma.supportTicket.count({
        where: { userId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      }),
    ]);
    if (recent >= MAX_TICKETS_PER_HOUR) {
      throw new HttpException(
        `You opened ${MAX_TICKETS_PER_HOUR} tickets in the last hour. Reply on an existing ticket, or email ${SUPPORT_EMAIL} if this is a different emergency.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (open >= MAX_OPEN_TICKETS) {
      throw new HttpException(
        `You already have ${MAX_OPEN_TICKETS} open tickets. Resolve or reply on one of those first.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const duplicate = await this.prisma.supportTicket.findFirst({
      where: { userId, subject, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      select: { id: true },
    });
    if (duplicate) {
      throw new BadRequestException(
        'You already have an open ticket with this subject — reply on that ticket instead of opening a duplicate.',
      );
    }

    let deploymentId: string | null = null;
    if (dto.deploymentId?.trim()) {
      const deployment = await this.prisma.deployment.findFirst({
        where: { id: dto.deploymentId.trim(), project: workspaceWhere(userId, organizationId) },
        select: { id: true },
      });
      if (!deployment) throw new NotFoundException('Deployment not found');
      deploymentId = deployment.id;
    }

    const ticket = await this.prisma.supportTicket.create({
      data: {
        organizationId: organizationId ?? null,
        userId,
        subject,
        description,
        deploymentId,
        priority,
      },
    });
    const user = await this.prisma.user
      .findUnique({ where: { id: userId }, select: { email: true, firstName: true, lastName: true } })
      .catch(() => null);
    await this.audit(userId, 'SUPPORT_TICKET_CREATED', `Opened support ticket: ${subject}`, `priority=${priority}`, organizationId);
    if (user?.email) {
      await this.notifySupportInbox(
        `[${priority}] ${subject}`,
        `${description}\n\nTicket: ${ticket.id}${deploymentId ? `\nDeployment: ${deploymentId}` : ''}\nReply in Semay admin → Support; the user sees the reply on their Help Desk ticket.`,
        user.email,
        `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      );
    }
    return this.present(ticket);
  }

  private async ownTicket(userId: string, id: string) {
    const ticket = await this.prisma.supportTicket.findFirst({ where: { id, userId } });
    // Same 404 for "not yours" and "does not exist": no IDOR oracle.
    if (!ticket) throw new NotFoundException('Support ticket not found.');
    return ticket;
  }

  async replyToTicket(userId: string, id: string, rawBody?: string) {
    const body = (rawBody || '').trim();
    if (body.length < 1 || body.length > 4000) {
      throw new BadRequestException('Reply must be 1–4000 characters.');
    }
    const ticket = await this.ownTicket(userId, id);
    const repliesLastHour = String(ticket.description || '')
      .split(THREAD_MARKER)
      .slice(1)
      .filter((part) => {
        const stamp = part.slice(0, part.indexOf(':\n')).trim();
        const at = new Date(stamp).getTime();
        return Number.isFinite(at) && Date.now() - at < 60 * 60 * 1000;
      }).length;
    if (repliesLastHour >= MAX_REPLIES_PER_HOUR) {
      throw new HttpException(
        'Too many replies on this ticket in the last hour. Wait a bit, or email support.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const wasClosed = ['RESOLVED', 'CLOSED'].includes(String(ticket.status).toUpperCase());
    const updated = await this.prisma.supportTicket.update({
      where: { id: ticket.id },
      data: {
        description: `${ticket.description}${THREAD_MARKER}${new Date().toISOString()}:\n${body}`,
        // Replying to a resolved ticket reopens it — the conversation is
        // clearly not finished, and support must see it as open again.
        ...(wasClosed ? { status: 'OPEN' } : {}),
      },
    });
    await this.audit(userId, wasClosed ? 'SUPPORT_TICKET_REOPENED' : 'SUPPORT_TICKET_REPLIED', `${wasClosed ? 'Reopened' : 'Replied to'} support ticket: ${ticket.subject}`, body.slice(0, 200), ticket.organizationId);
    const user = await this.prisma.user
      .findUnique({ where: { id: userId }, select: { email: true, firstName: true, lastName: true } })
      .catch(() => null);
    if (user?.email) {
      await this.notifySupportInbox(
        `Re: ${ticket.subject}${wasClosed ? ' (reopened)' : ''}`,
        `${body}\n\nTicket: ${ticket.id}`,
        user.email,
        `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      );
    }
    return this.present(updated);
  }

  async resolveTicket(userId: string, id: string) {
    const ticket = await this.ownTicket(userId, id);
    if (['RESOLVED', 'CLOSED'].includes(String(ticket.status).toUpperCase())) {
      return this.present(ticket);
    }
    const updated = await this.prisma.supportTicket.update({
      where: { id: ticket.id },
      data: { status: 'RESOLVED' },
    });
    await this.audit(userId, 'SUPPORT_TICKET_RESOLVED_BY_USER', `Marked support ticket resolved: ${ticket.subject}`, 'Resolved by the ticket author.', ticket.organizationId);
    return this.present(updated);
  }

  async reopenTicket(userId: string, id: string) {
    const ticket = await this.ownTicket(userId, id);
    if (String(ticket.status).toUpperCase() === 'OPEN') return this.present(ticket);
    const updated = await this.prisma.supportTicket.update({
      where: { id: ticket.id },
      data: { status: 'OPEN' },
    });
    await this.audit(userId, 'SUPPORT_TICKET_REOPENED', `Reopened support ticket: ${ticket.subject}`, 'Reopened by the ticket author.', ticket.organizationId);
    return this.present(updated);
  }
}
