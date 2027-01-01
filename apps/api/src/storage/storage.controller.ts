import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  Request,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { StorageService } from './storage.service';
import { CreateBucketDto } from './dto/create-bucket.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';

@Controller('storage')
@UseGuards(JwtAuthGuard, OrgRoleGuard)
export class StorageController {
  constructor(private storageService: StorageService) {}

  @Post('buckets')
  @RequireRole('OWNER', 'DEVELOPER')
  createBucket(@Request() req: any, @Body() dto: CreateBucketDto) {
    return this.storageService.createBucket(
      req.user.id,
      dto,
      req.organizationId,
    );
  }

  @Get('buckets')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listBuckets(@Request() req: any) {
    return this.storageService.findAll(req.user.id, req.organizationId);
  }

  @Get('buckets/:id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getBucket(@Request() req: any, @Param('id') id: string) {
    return this.storageService.findOne(
      req.user.id,
      id,
      req.organizationId,
      req.orgRole,
    );
  }

  @Delete('buckets/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteBucket(@Request() req: any, @Param('id') id: string) {
    return this.storageService.deleteBucket(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post('buckets/:id/upload')
  @RequireRole('OWNER', 'DEVELOPER')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }),
  )
  uploadFile(
    @Request() req: any,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file provided for upload.');
    }
    return this.storageService.uploadFile(
      req.user.id,
      id,
      file,
      req.organizationId,
    );
  }

  @Get('buckets/:id/files/:key/url')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getFileUrl(
    @Request() req: any,
    @Param('id') id: string,
    @Param('key') key: string,
  ) {
    return this.storageService.getDownloadUrl(
      req.user.id,
      id,
      key,
      req.organizationId,
    );
  }

  @Delete('buckets/:id/files/:key')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteFile(
    @Request() req: any,
    @Param('id') id: string,
    @Param('key') key: string,
  ) {
    return this.storageService.deleteFile(
      req.user.id,
      id,
      key,
      req.organizationId,
    );
  }
}
