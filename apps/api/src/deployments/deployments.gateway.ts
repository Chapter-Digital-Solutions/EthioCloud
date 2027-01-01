import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { PrismaService } from '../common/prisma/prisma.service';
import { ApiKeysService } from '../auth/api-keys/api-keys.service';
import { resolveJwtSecret } from '../common/config/secrets';

interface WsAuthUser {
  id: string;
  organizationId?: string;
}

@WebSocketGateway({
  namespace: '/deployments',
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
  },
})
export class DeploymentsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(DeploymentsGateway.name);
  private readonly runtimeStreams = new Map<
    string,
    ChildProcessWithoutNullStreams[]
  >();

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  handleDisconnect(client: Socket) {
    this.stopRuntimeStream(client.id);
  }

  private stopRuntimeStream(clientId: string) {
    const existing = this.runtimeStreams.get(clientId);
    if (existing) {
      for (const proc of existing) {
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore if already exited
        }
      }
      this.runtimeStreams.delete(clientId);
    }
  }

  private extractCookieToken(cookieHeader?: string): string | null {
    if (!cookieHeader) return null;
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name === 'access_token') {
        const value = part.slice(idx + 1).trim();
        try {
          return decodeURIComponent(value);
        } catch {
          return value;
        }
      }
    }
    return null;
  }

  private extractToken(client: Socket): string | null {
    const authHeader = client.handshake?.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.slice('Bearer '.length).trim();
    }
    const authToken = client.handshake?.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.trim().replace(/^Bearer\s+/i, '');
    }
    const cookieHeader = client.handshake?.headers?.cookie;
    return this.extractCookieToken(
      typeof cookieHeader === 'string' ? cookieHeader : undefined,
    );
  }

  private async authenticateClient(client: Socket): Promise<WsAuthUser | null> {
    if (client.data?.user?.id) {
      return client.data.user as WsAuthUser;
    }

    const token = this.extractToken(client);
    if (!token) return null;

    try {
      if (token.startsWith('smy_live_')) {
        const keyHash = ApiKeysService.hashKey(token);
        const apiKey = await this.prisma.apiKey.findUnique({
          where: { keyHash },
          include: {
            createdBy: { select: { id: true, status: true } },
          },
        });
        if (
          !apiKey ||
          apiKey.revokedAt ||
          (apiKey.expiresAt && apiKey.expiresAt <= new Date()) ||
          apiKey.createdBy.status !== 'ACTIVE' ||
          !apiKey.scopes.includes('projects:read')
        ) {
          return null;
        }
        const authUser: WsAuthUser = {
          id: apiKey.createdByUserId,
          organizationId: apiKey.organizationId,
        };
        client.data = { ...(client.data || {}), user: authUser };
        return authUser;
      }

      const payload = await this.jwtService.verifyAsync<{ sub?: string }>(
        token,
        {
          secret: resolveJwtSecret(),
        },
      );
      if (!payload?.sub) return null;

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, status: true },
      });
      if (!user || user.status !== 'ACTIVE') return null;

      const authUser: WsAuthUser = { id: user.id };
      client.data = { ...(client.data || {}), user: authUser };
      return authUser;
    } catch {
      return null;
    }
  }

  async handleConnection(client: Socket) {
    const user = await this.authenticateClient(client);
    if (!user) {
      this.logger.warn(
        `Rejected unauthenticated /deployments WS connection (${client.id})`,
      );
      client.emit('deployment:error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  private async isAuthorizedForProject(
    user: WsAuthUser,
    project: { ownerId: string; organizationId: string | null },
  ): Promise<boolean> {
    if (user.organizationId) {
      return (
        project.organizationId === user.organizationId ||
        (!project.organizationId && project.ownerId === user.id)
      );
    }
    if (project.organizationId) {
      const member = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: project.organizationId,
            userId: user.id,
          },
        },
      });
      return Boolean(member);
    }
    return project.ownerId === user.id;
  }

  /**
   * Runtime logs can contain secrets the app printed, so they follow the
   * REST snapshot rule (OWNER/DEVELOPER only) — a VIEWER who is denied
   * GET /runtime-logs must not get the same lines over the socket.
   * Build logs (join) stay viewer-visible, matching GET /deployments/:id/logs.
   * API-key sockets carry an explicit projects:read scope grant.
   */
  private async canReadRuntimeLogs(
    user: WsAuthUser,
    project: { ownerId: string; organizationId: string | null },
  ): Promise<boolean> {
    if (!(await this.isAuthorizedForProject(user, project))) return false;
    if (user.organizationId) return true; // API key with projects:read
    if (!project.organizationId) return project.ownerId === user.id;
    if (project.ownerId === user.id) return true;
    const member = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: project.organizationId,
          userId: user.id,
        },
      },
      select: { role: true },
    });
    return Boolean(member && member.role !== 'VIEWER');
  }

  @SubscribeMessage('join')
  async handleJoin(
    @MessageBody() data: { deploymentId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const user = await this.authenticateClient(client);
    if (!user) {
      client.emit('deployment:error', { message: 'Unauthorized' });
      client.disconnect(true);
      return { ok: false, error: 'Unauthorized' };
    }

    const deploymentId =
      typeof data?.deploymentId === 'string' ? data.deploymentId.trim() : '';
    if (!deploymentId) {
      return { ok: false, error: 'deploymentId is required' };
    }

    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: {
        project: {
          select: { id: true, ownerId: true, organizationId: true },
        },
      },
    });
    if (!deployment?.project) {
      client.emit('deployment:error', { message: 'Deployment not found' });
      return { ok: false, error: 'Not found' };
    }

    const authorized = await this.isAuthorizedForProject(
      user,
      deployment.project,
    );
    if (!authorized) {
      client.emit('deployment:error', { message: 'Forbidden' });
      return { ok: false, error: 'Forbidden' };
    }

    await client.join(`deployment:${deploymentId}`);
    return { ok: true, deploymentId };
  }

  @SubscribeMessage('leave:runtime')
  handleLeaveRuntime(@ConnectedSocket() client: Socket) {
    this.stopRuntimeStream(client.id);
  }

  @SubscribeMessage('join:runtime')
  async handleJoinRuntime(
    @MessageBody() data: { projectId: string; tail?: number },
    @ConnectedSocket() client: Socket,
  ) {
    this.stopRuntimeStream(client.id);
    const user = await this.authenticateClient(client);
    if (!user) {
      client.emit('runtime:status', {
        projectId: data?.projectId,
        streaming: false,
        reason: 'Unauthorized',
      });
      client.disconnect(true);
      return { ok: false, error: 'Unauthorized' };
    }

    if (!data?.projectId) {
      return { ok: false, error: 'projectId is required' };
    }

    const project = await this.prisma.project.findUnique({
      where: { id: data.projectId },
      select: {
        id: true,
        ownerId: true,
        organizationId: true,
        containerId: true,
        containerIds: true,
      },
    });
    if (!project) {
      client.emit('runtime:status', {
        projectId: data.projectId,
        streaming: false,
        reason: 'Project not found.',
      });
      return { ok: false, error: 'Not found' };
    }

    const authorized = await this.canReadRuntimeLogs(user, project);
    if (!authorized) {
      client.emit('runtime:status', {
        projectId: data.projectId,
        streaming: false,
        reason:
          'Runtime logs are available to owners and developers only.',
      });
      return { ok: false, error: 'Forbidden' };
    }

    const validIds = Array.from(
      new Set(
        [
          ...(project.containerIds || []),
          ...(project.containerId ? [project.containerId] : []),
        ].filter((cid) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{5,127}$/.test(cid)),
      ),
    ).slice(0, 10); // bound docker-logs child processes per socket
    if (validIds.length === 0) {
      client.emit('runtime:status', {
        projectId: data.projectId,
        streaming: false,
        reason: 'No active container running for this project.',
      });
      return;
    }

    const children: ChildProcessWithoutNullStreams[] = [];
    this.runtimeStreams.set(client.id, children);
    // tail=0 lets the console stream only new lines after loading its
    // REST snapshot, instead of replaying (and duplicating) the last 100.
    const tail = Math.min(
      1000,
      Math.max(0, Math.floor(Number(data.tail ?? 100)) || 0),
    );
    client.emit('runtime:status', {
      projectId: data.projectId,
      streaming: true,
      containerId: validIds[0],
      containerIds: validIds,
    });

    let ended = 0;
    const onChildEnd = () => {
      ended += 1;
      if (ended < validIds.length) return;
      // Every docker-logs child is gone (container stopped/removed or
      // docker unavailable). Tell the client instead of leaving it
      // showing "Streaming" over a dead stream. Only report if this
      // stream is still the client's current one (not replaced/paused).
      if (this.runtimeStreams.get(client.id) === children) {
        this.runtimeStreams.delete(client.id);
        client.emit('runtime:status', {
          projectId: data.projectId,
          streaming: false,
          reason:
            'Log stream ended — the container may have stopped. Refresh or resume streaming to reconnect.',
        });
      }
    };

    validIds.forEach((cid, idx) => {
      const child = spawn('docker', [
        'logs',
        '-f',
        '--tail',
        String(tail),
        '--timestamps',
        cid,
      ]);
      children.push(child);

      const prefix = validIds.length > 1 ? `[r${idx + 1}] ` : '';
      // Buffer partial lines per stream: a chunk boundary mid-line must
      // not split one log line into two, and a burst must not silently
      // drop lines past an arbitrary per-chunk cap.
      const buffers = { out: '', err: '' };
      const emitChunk = (key: 'out' | 'err') => (chunk: Buffer) => {
        buffers[key] += chunk.toString('utf8');
        const parts = buffers[key].split(/\r?\n/);
        buffers[key] = parts.pop() ?? '';
        if (buffers[key].length > 65536) {
          parts.push(buffers[key].slice(0, 65536));
          buffers[key] = '';
        }
        for (const raw of parts) {
          if (!raw) continue;
          const line = raw.slice(0, 8192);
          client.emit('runtime:log', {
            projectId: data.projectId,
            line: prefix ? `${prefix}${line}` : line,
          });
        }
      };

      child.stdout.on('data', emitChunk('out'));
      child.stderr.on('data', emitChunk('err'));
      let childEnded = false;
      const finish = () => {
        if (childEnded) return;
        childEnded = true;
        const active = this.runtimeStreams.get(client.id);
        if (active && active !== children) {
          const remaining = active.filter((proc) => proc !== child);
          if (remaining.length === 0) this.runtimeStreams.delete(client.id);
          else this.runtimeStreams.set(client.id, remaining);
        }
        onChildEnd();
      };
      child.on('close', finish);
      child.on('error', finish);
    });
  }

  emitLog(deploymentId: string, line: string) {
    this.server?.to(`deployment:${deploymentId}`).emit('deployment:log', {
      deploymentId,
      line,
    });
  }

  emitStatus(deploymentId: string, status: string, url?: string | null) {
    this.server?.to(`deployment:${deploymentId}`).emit('deployment:status', {
      deploymentId,
      status,
      url: url || null,
    });
  }
}
