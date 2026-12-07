import { Type } from 'class-transformer';
import { IsObject, IsOptional, IsString, ValidateIf, ValidateNested } from 'class-validator';
import { UbicacionPinDto } from '../../common/dto/ubicacion-pin.dto';

export class GetDistanceDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => UbicacionPinDto)
  pin?: UbicacionPinDto;

  @ValidateIf((dto: GetDistanceDto, value) => !dto.pin || value !== undefined)
  @IsString()
  address?: string;

  @ValidateIf((dto: GetDistanceDto, value) => !dto.pin || value !== undefined)
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  province?: string;

  @IsOptional()
  @IsString()
  region?: string;

  @IsOptional()
  @IsString()
  provincia?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  pais?: string;

  @IsOptional()
  @IsString()
  postalCode?: string;

  @IsOptional()
  @IsString()
  postal_code?: string;

  @IsOptional()
  @IsString()
  codigoPostal?: string;

  @IsOptional()
  @IsString()
  codigo_postal?: string;
}
