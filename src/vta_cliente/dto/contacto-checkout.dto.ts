import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  Length,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class CampoContactoCheckoutDto {
  @IsBoolean()
  usarExistente: boolean;

  @IsOptional()
  @IsString()
  @Length(1, 256)
  valor?: string;
}

export class ContactoCheckoutDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => CampoContactoCheckoutDto)
  email?: CampoContactoCheckoutDto;

  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => CampoContactoCheckoutDto)
  telefono?: CampoContactoCheckoutDto;
}
