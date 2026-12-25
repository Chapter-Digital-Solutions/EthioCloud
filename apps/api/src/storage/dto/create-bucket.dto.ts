import { IsString, IsNotEmpty, IsIn, Matches } from 'class-validator';

export class CreateBucketDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, {
    message:
      'Bucket name must be 3-63 characters, lowercase letters, numbers, hyphens or dots',
  })
  name: string;

  @IsString()
  @IsIn(['STARTER_1GB', 'PRO_20GB', 'SCALE_100GB'])
  tier: 'STARTER_1GB' | 'PRO_20GB' | 'SCALE_100GB';

  @IsString()
  @IsIn(['public', 'private'])
  visibility?: 'public' | 'private';
}
