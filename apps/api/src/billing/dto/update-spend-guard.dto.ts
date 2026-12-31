import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateSpendGuardDto {
  /** Hard monthly cap in whole ETB, or null to remove the cap. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  monthlyCapEtb: number | null;

  @IsOptional()
  @IsBoolean()
  autoPause?: boolean;
}
