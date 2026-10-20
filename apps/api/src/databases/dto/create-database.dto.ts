import { IsString, IsNotEmpty, IsIn } from 'class-validator';

export class CreateDatabaseDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsIn(['POSTGRES', 'REDIS', 'MYSQL', 'MONGODB'])
  type: 'POSTGRES' | 'REDIS' | 'MYSQL' | 'MONGODB';
}
