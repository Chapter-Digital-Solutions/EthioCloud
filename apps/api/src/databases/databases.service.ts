import { Injectable, NotFoundException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateDatabaseDto } from './dto/create-database.dto';
import * as crypto from 'crypto';

@Injectable()
export class DatabasesService {
  constructor(private prisma: PrismaService) {}

  async create(userId: string, dto: CreateDatabaseDto) {
    // Generate secure credentials
    const cleanName = dto.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const randomHash = crypto.randomBytes(4).toString('hex');
    
    const dbName = `db_${cleanName}_${randomHash}`;
    const username = `usr_${randomHash}`;
    const password = crypto.randomBytes(16).toString('hex');
    
    let host = 'db.ethiocloud.internal';
    let port = 5432;
    let connectionString = '';

    if (dto.type === 'POSTGRES') {
      port = 5432;
      connectionString = `postgresql://${username}:${password}@${host}:${port}/${dbName}?sslmode=require`;
    } else if (dto.type === 'REDIS') {
      port = 6379;
      connectionString = `rediss://default:${password}@${host}:${port}`;
    } else if (dto.type === 'MYSQL') {
      port = 3306;
      connectionString = `mysql://${username}:${password}@${host}:${port}/${dbName}`;
    } else if (dto.type === 'MONGODB') {
      port = 27017;
      connectionString = `mongodb+srv://${username}:${password}@${host}/${dbName}?retryWrites=true&w=majority`;
    }

    const instance = await this.prisma.databaseInstance.create({
      data: {
        ownerId: userId,
        name: dto.name,
        type: dto.type,
        status: 'PROVISIONING',
        host,
        port,
        dbName,
        username,
        password,
        connectionString,
      },
    });

    // Simulate cluster provisioning delay
    setTimeout(async () => {
      try {
        await this.prisma.databaseInstance.update({
          where: { id: instance.id },
          data: { status: 'ACTIVE' },
        });
      } catch (e) {
        console.error('Failed to update DB status to ACTIVE', e);
      }
    }, 4000);

    return instance;
  }

  async findAll(userId: string) {
    return this.prisma.databaseInstance.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(userId: string, id: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ownerId: userId },
    });
    if (!db) {
      throw new NotFoundException('Database instance not found');
    }
    return db;
  }

  async attachToProject(userId: string, dbId: string, projectId: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id: dbId, ownerId: userId },
    });
    if (!db) {
      throw new NotFoundException('Database instance not found');
    }

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    // Upsert DATABASE_URL variable
    const keyName = db.type === 'REDIS' ? 'REDIS_URL' : 'DATABASE_URL';

    await this.prisma.environmentVariable.upsert({
      where: {
        projectId_key: {
          projectId,
          key: keyName,
        },
      },
      create: {
        projectId,
        key: keyName,
        value: db.connectionString,
        isSecret: true,
      },
      update: {
        value: db.connectionString,
      },
    });

    return {
      success: true,
      message: `Database connection string attached to project "${project.name}" as ${keyName}`,
    };
  }

  async remove(userId: string, id: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ownerId: userId },
    });
    if (!db) {
      throw new NotFoundException('Database instance not found');
    }

    await this.prisma.databaseInstance.delete({
      where: { id },
    });

    return { success: true, message: 'Database deprovisioned successfully' };
  }
}
