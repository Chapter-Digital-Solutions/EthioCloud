import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { Prisma, User } from '@ethiocloud/database';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  private normalizeEmail(email?: string): string | undefined {
    return email ? email.trim().toLowerCase() : email;
  }

  async user(
    userWhereUniqueInput: Prisma.UserWhereUniqueInput,
  ): Promise<User | null> {
    const where = { ...userWhereUniqueInput } as any;
    if (where.email) where.email = this.normalizeEmail(where.email);
    return this.prisma.user.findUnique({ where });
  }

  async createUser(data: Prisma.UserCreateInput): Promise<User> {
    return this.prisma.user.create({
      data: {
        ...data,
        email: this.normalizeEmail(data.email as string) as string,
      },
    });
  }
}
