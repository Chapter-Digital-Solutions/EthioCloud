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
    @MessageBody() data: { projectId: string },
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

    const authorized = await this.isAuthorizedForProject(user, project);
    if (!authorized) {
      client.emit('runtime:status', {
        projectId: data.projectId,
        streaming: false,
        reason: 'Forbidden',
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
    client.emit('runtime:status', {
      projectId: data.projectId,
      streaming: true,
      containerId: validIds[0],
      containerIds: validIds,
    });

    validIds.forEach((cid, idx) => {
      const child = spawn('docker', [
        'logs',
        '-f',
        '--tail',
        '100',
        '--timestamps',
        cid,
      ]);
      children.push(child);

      const prefix = validIds.length > 1 ? `[r${idx + 1}] ` : '';
      const emitChunk = (chunk: Buffer) => {
        const lines = chunk
          .toString('utf8')
          .split(/\r?\n/)
          .filter((l) => l.length > 0)
          .slice(0, 200)
          .map((l) => l.slice(0, 8192));
        for (const line of lines) {
          client.emit('runtime:log', {
            projectId: data.projectId,
            line: prefix ? `${prefix}${line}` : line,
          });
        }
      };

      child.stdout.on('data', emitChunk);
      child.stderr.on('data', emitChunk);
      child.on('close', () => {
        const active = this.runtimeStreams.get(client.id);
        if (active) {
          const remaining = active.filter((p) => p !== child);
          if (remaining.length === 0) this.runtimeStreams.delete(client.id);
          else this.runtimeStreams.set(client.id, remaining);
        }
      });
      child.on('error', () => {
        const active = this.runtimeStreams.get(client.id);
        if (active && active.every((p) => p.killed)) {
          this.stopRuntimeStream(client.id);
        }
      });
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
