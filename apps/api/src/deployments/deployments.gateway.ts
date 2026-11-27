import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

@WebSocketGateway({
  namespace: '/deployments',
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
  },
})
export class DeploymentsGateway {
  @WebSocketServer()
  server: Server;

  @SubscribeMessage('join')
  handleJoin(
    @MessageBody() data: { deploymentId: string },
    @ConnectedSocket() client: Socket,
  ) {
    if (data?.deploymentId) {
      client.join(`deployment:${data.deploymentId}`);
    }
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
