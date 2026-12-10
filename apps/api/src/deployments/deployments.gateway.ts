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
    ChildProcessWithoutNullStreams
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
      try {
        existing.kill('SIGTERM');
      } catch {
        // ignore if already exited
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

  private async authenticateClient(
    client: Socket,
  ): Promise<WsAuthUser | null> {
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

    let authorized = false;
    if (user.organizationId) {
      authorized =
        deployment.project.organizationId === user.organizationId ||
        (!deployment.project.organizationId &&
          deployment.project.ownerId === user.id);
    } else if (deployment.project.organizationId) {
      const member = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: deployment.project.organizationId,
            userId: user.id,
          },
        },
      });
      authorized = Boolean(member);
    } else {
      authorized = deployment.project.ownerId === user.id;
    }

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
    if (!data?.projectId) return;

    const project = await this.prisma.project.findUnique({
      where: { id: data.projectId },
      select: { id: true, containerId: true },
    });

    const containerId = project?.containerId || '';
    if (!/^[a-zA-Z0-9_-]{6,128}$/.test(containerId)) {
      client.emit('runtime:status', {
        projectId: data.projectId,
        streaming: false,
        reason: 'No active container running for this project.',
      });
      return;
    }

    const child = spawn('docker', [
      'logs',
      '-f',
      '--tail',
      '100',
      '--timestamps',
      containerId,
    ]);
    this.runtimeStreams.set(client.id, child);
    client.emit('runtime:status', {
      projectId: data.projectId,
      streaming: true,
      containerId,
    });

    const emitChunk = (chunk: Buffer) => {
      const lines = chunk
        .toString('utf8')
        .split(/\r?\n/)
        .filter((l) => l.length > 0);
      for (const line of lines) {
        client.emit('runtime:log', {
          projectId: data.projectId,
          line,
        });
      }
    };

    child.stdout.on('data', emitChunk);
    child.stderr.on('data', emitChunk);
    child.on('close', () => {
      if (this.runtimeStreams.get(client.id) === child) {
        this.runtimeStreams.delete(client.id);
      }
    });
    child.on('error', () => {
      this.stopRuntimeStream(client.id);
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
