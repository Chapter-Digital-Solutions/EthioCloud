import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateCheckoutDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^[a-z0-9][a-z0-9_-]{0,49}$/i, {
    message:
      'planId must contain only alphanumeric characters, hyphens, or underscores.',
  })
  planId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  planTier?: string;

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
