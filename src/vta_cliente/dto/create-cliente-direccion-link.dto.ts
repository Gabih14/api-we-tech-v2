import { Type } from 'class-transformer';
import { IsObject, IsOptional, IsString, IsUrl, Length, ValidateNested } from 'class-validator';
import { UbicacionPinDto } from '../../common/dto/ubicacion-pin.dto';

export class CreateClienteDireccionLinkDto {
  @IsString()
  @IsUrl({ require_tld: false })
  @Length(1, 1024)
  link: string;

  @IsOptional()
  @IsString()
  @Length(0, 512)
  direccionTexto?: string;

  @IsOptional()
  @IsString()
  @Length(0, 100)
  etiqueta?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => UbicacionPinDto)
  pin?: UbicacionPinDto | null;
}
