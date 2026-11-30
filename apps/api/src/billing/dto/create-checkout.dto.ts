import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateCheckoutDto {
  @IsOptional()
  @IsString()
  @IsIn(['free', 'starter', 'pro'])
  planId?: string;

  @IsOptional()
  @IsString()
  @IsIn(['FREE', 'STARTER', 'PRO'])
  planTier?: 'FREE' | 'STARTER' | 'PRO';

  @IsOptional()
  @IsString()
  @IsIn(['CHAPA', 'TELEBIRR'])
  provider?: 'CHAPA' | 'TELEBIRR';
}
