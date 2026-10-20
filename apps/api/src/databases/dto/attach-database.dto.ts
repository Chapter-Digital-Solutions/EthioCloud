import { IsString, IsNotEmpty } from 'class-validator';

export class AttachDatabaseDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;
}
