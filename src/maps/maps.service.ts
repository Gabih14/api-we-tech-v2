import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import type { UbicacionPinDto } from '../common/dto/ubicacion-pin.dto';

type GoogleAddressComponent = {
  types?: string[];
  long_name?: string;
  short_name?: string;
};

// 🏠 Dirección ya separada, con los mismos nombres de campo que usa el
// checkout, para que el front pueda completar cada input sin parsear strings.
export type DireccionSeparada = {
  calle: string;
  numero: string;
  ciudad: string;
  provincia: string;
  codigoPostal: string;
  pais: string;
};

type GoogleGeocodeResult = {
  formatted_address?: string;
  place_id?: string;
  types?: string[];
  address_components?: GoogleAddressComponent[];
};

type DestinationContext = {
  province?: string;
  department?: string;
  country?: string;
  postalCode?: string;
  pin?: UbicacionPinDto;
};

@Injectable()
export class MapsService {
  private readonly googleApiKey: string;
  private readonly originPlaceId = 'place_id:ChIJaWI2TDwJfpYRx4Y5N9AgsAY';

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('GOOGLE_API_KEY');
    if (!apiKey) {
      throw new Error('GOOGLE_API_KEY is not defined in environment variables');
    }
    this.googleApiKey = apiKey;
  }

  async getDistanceToDestination(
    address = '',
    city = '',
    context: DestinationContext = {},
  ) {
    const destination = this.formatDestination(address, city, context);

    try {
      const { pin } = context;
      const geocodeResult = pin
        ? null
        : await this.geocodeDestination(destination);

      if (!pin && !this.isSpecificStreetAddress(geocodeResult)) {
        return {
          error: 'La dirección es demasiado imprecisa',
          detail:
            'No se pudo identificar calle y altura. Revisá la dirección antes de calcular el envío.',
          needsMoreSpecificAddress: true,
          destinationResolved: geocodeResult?.formatted_address ?? null,
        };
      }

      const destinationParam = pin
        ? `${pin.latitud},${pin.longitud}`
        : `place_id:${geocodeResult?.place_id}`;
      const url = `https://maps.googleapis.com/maps/api/distancematrix/json?destinations=${encodeURIComponent(destinationParam)}&origins=${this.originPlaceId}&key=${this.googleApiKey}`;

      const response = await axios.get(url);
      const data = response.data;

      if (data.status !== 'OK') {
        throw new Error(
          data.error_message || 'Error en la respuesta de la API',
        );
      }

      const element = data.rows?.[0]?.elements?.[0];

      if (!element || element.status !== 'OK') {
        throw new Error(element?.status || 'Destino no alcanzable');
      }

      return {
        distance: element.distance.text,
        duration: element.duration.text,
        destinationResolved:
          (pin ? destination : geocodeResult?.formatted_address) ||
          data.destination_addresses?.[0] ||
          destinationParam,
        ...(geocodeResult && {
          direccionSeparada: this.separarDireccion(geocodeResult),
        }),
        originResolved: data.origin_addresses?.[0],
        raw: element,
      };
    } catch (err) {
      return {
        error: 'No se pudo obtener la distancia',
        detail:
          'El proveedor de mapas no pudo resolver la consulta. Intentelo nuevamente.',
      };
    }
  }

  /** V3: valida el pin por geocodificacion inversa antes de usar sus metros. */
  async getVerifiedDistanceToDestination(
    address: string,
    city: string,
    context: DestinationContext & { pin: UbicacionPinDto },
  ) {
    try {
      const geocodeResult = await this.reverseGeocodePin(context.pin);
      if (
        !geocodeResult ||
        !this.isCoherentDestination(geocodeResult, address, city, context)
      ) {
        return {
          error: 'El pin no coincide con la direccion confirmada',
          detail: 'Revisa calle, localidad, provincia, pais y codigo postal.',
        };
      }
      const route = await this.getDistanceToDestination(address, city, context);
      if ('error' in route) return route;
      return {
        ...route,
        destinationResolved:
          geocodeResult.formatted_address ?? route.destinationResolved,
        direccionSeparada: this.separarDireccion(geocodeResult),
      };
    } catch {
      return {
        error: 'No se pudo verificar la direccion',
        detail:
          'El proveedor de mapas no pudo confirmar el pin y la direccion.',
      };
    }
  }

  private async reverseGeocodePin(
    pin: UbicacionPinDto,
  ): Promise<GoogleGeocodeResult | null> {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${pin.latitud},${pin.longitud}`)}&key=${this.googleApiKey}`;
    const response = await axios.get(url);
    const data = response.data;
    if (data.status !== 'OK')
      throw new Error(data.error_message || 'Error al validar el pin');
    return data.results?.[0] ?? null;
  }

  private isCoherentDestination(
    result: GoogleGeocodeResult,
    address: string,
    city: string,
    context: DestinationContext,
  ): boolean {
    const resolved = this.separarDireccion(result);
    const normalize = (value?: string) =>
      (value ?? '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('es-AR');
    const addressNormalized = normalize(address);
    const street = normalize(resolved.calle);
    const resolvedCity = normalize(resolved.ciudad);
    const requestedCity = normalize(city);
    const requestedDepartment = normalize(context.department);
    const coherentCity =
      resolvedCity === requestedCity ||
      (requestedDepartment &&
        requestedCity === `${resolvedCity} - ${requestedDepartment}`);
    return Boolean(
      street &&
      addressNormalized.includes(street) &&
      coherentCity &&
      (!context.province ||
        normalize(resolved.provincia) === normalize(context.province)) &&
      (!context.country ||
        normalize(resolved.pais) === normalize(context.country)) &&
      (!context.postalCode ||
        resolved.codigoPostal === context.postalCode.trim()),
    );
  }

  private async geocodeDestination(
    destination: string,
  ): Promise<GoogleGeocodeResult | null> {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(destination)}&key=${this.googleApiKey}`;
    const response = await axios.get(url);
    const data = response.data;

    if (data.status !== 'OK') {
      throw new Error(data.error_message || 'Error al validar la dirección');
    }

    return data.results?.[0] ?? null;
  }

  private formatDestination(
    address: string,
    city: string,
    context: DestinationContext,
  ): string {
    return [
      address,
      city,
      context.province,
      context.country,
      context.postalCode,
    ]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(', ');
  }

  /**
   * 🏠 Lee los address_components tipados que ya devuelve Google en vez de
   * partir el formatted_address por comas. Cada dato viene etiquetado por
   * Google, así que no depende de cuántas comas trajo el string.
   */
  private separarDireccion(result: GoogleGeocodeResult): DireccionSeparada {
    const componentes = result.address_components ?? [];

    const buscar = (tipo: string, corto = false): string => {
      const componente = componentes.find((c) => c.types?.includes(tipo));
      if (!componente) return '';
      return (corto ? componente.short_name : componente.long_name) ?? '';
    };

    // El ERP guarda el CP corto de 4 dígitos (2.645 de 2.653 registros),
    // no el CPA extendido: de "M5502HAN" nos quedamos con "5502".
    const codigoPostalCrudo = buscar('postal_code', true);
    const codigoPostal = codigoPostalCrudo.match(/\d{4}/)?.[0] ?? '';

    // Google devuelve "Mendoza Province" en long_name; el short_name viene sin
    // el sufijo y es lo que espera vta_cliente.provincia (varchar 20).
    const provincia =
      buscar('administrative_area_level_1', true) ||
      buscar('administrative_area_level_1');

    return {
      calle: buscar('route'),
      numero: buscar('street_number'),
      ciudad:
        buscar('locality') ||
        buscar('sublocality') ||
        buscar('administrative_area_level_2'),
      provincia: provincia.replace(/\s+(Province|Provincia)$/i, ''),
      codigoPostal,
      pais: buscar('country', true),
    };
  }

  private isSpecificStreetAddress(result: GoogleGeocodeResult | null): boolean {
    if (!result?.place_id) {
      return false;
    }

    const components = result.address_components ?? [];
    const hasStreetNumber = components.some((component) =>
      component.types?.includes('street_number'),
    );
    const hasRoute = components.some((component) =>
      component.types?.includes('route'),
    );

    return hasStreetNumber && hasRoute;
  }
}
