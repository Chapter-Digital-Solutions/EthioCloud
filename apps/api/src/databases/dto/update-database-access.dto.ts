import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateDatabaseAccessDto {
  @IsBoolean()
  @IsOptional()
  publicAccess?: boolean;

  @IsString()
  @IsOptional()
  ipWhitelist?: string;
}
