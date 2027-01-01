import {
  IsString,
  IsNotEmpty,
  IsIn,
  IsOptional,
  Matches,
} from 'class-validator';

export class CreateBucketDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, {
    message:
      'Bucket name must be 3-63 characters, lowercase letters, numbers, hyphens or dots',
  })
  // semay-* is reserved for platform buckets (semay-db-backups holds all
  // tenants' database backups); tenants must never claim those names.
  @Matches(/^(?!semay-)/, {
    message:
      "Bucket name is reserved for Semay platform storage; choose a name that does not start with 'semay-'",
  })
  name: string;

  @IsString()
  @IsIn(['STARTER_1GB', 'PRO_20GB', 'SCALE_100GB'])
  tier: 'STARTER_1GB' | 'PRO_20GB' | 'SCALE_100GB';

  /** Defaults to private when omitted. */
  @IsOptional()
  @IsString()
  @IsIn(['public', 'private'])
  visibility?: 'public' | 'private';
}
