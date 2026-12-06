import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { PrismaService } from '../common/prisma/prisma.service';

@WebSocketGateway({
  namespace: '/deployments',
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
  },
})
export class DeploymentsGateway implements OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly runtimeStreams = new Map<
    string,
    ChildProcessWithoutNullStreams
  >();

  constructor(private readonly prisma: PrismaService) {}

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

  @SubscribeMessage('join')
  handleJoin(
    @MessageBody() data: { deploymentId: string },
    @ConnectedSocket() client: Socket,
  ) {
    if (data?.deploymentId) {
      client.join(`deployment:${data.deploymentId}`);
    }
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
