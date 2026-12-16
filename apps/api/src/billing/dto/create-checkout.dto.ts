import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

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

  @IsOptional()
  @IsString()
  @Matches(/^(09|07|\+?251[79])\d{8}$/, {
    message:
      'telebirrPhone must be a valid Ethiopian mobile number (e.g. 0911000000).',
  })
  telebirrPhone?: string;
}
