import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { MapsService } from './maps.service';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('MapsService', () => {
  let service: MapsService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new MapsService({
      get: jest.fn((key: string) => {
        if (key === 'GOOGLE_API_KEY') return 'google-key';
        return undefined;
      }),
    } as unknown as ConfigService);
  });

  it('no expone detalles del proveedor ni URLs con su clave en errores', async () => {
    mockedAxios.get.mockRejectedValue(
      new Error('https://maps.invalid/?key=synthetic-private'),
    );
    const result = await service.getDistanceToDestination('Test', 'Test');
    expect(result.error).toBeDefined();
    expect(JSON.stringify(result)).not.toContain('synthetic-private');
    expect(JSON.stringify(result)).not.toContain('maps.invalid');
  });

  it('rechaza direcciones resueltas solo como zona administrativa', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        status: 'OK',
        results: [
          {
            formatted_address: 'Las Heras, Mendoza Province, Argentina',
            place_id: 'las-heras-place',
            types: ['administrative_area_level_2', 'political'],
            address_components: [
              { types: ['administrative_area_level_2', 'political'] },
            ],
          },
        ],
      },
    });

    const result = await service.getDistanceToDestination(
      'Calle inexistente 123',
      'Las Heras, Mendoza',
    );

    expect(result).toEqual({
      error: 'La dirección es demasiado imprecisa',
      detail:
        'No se pudo identificar calle y altura. Revisá la dirección antes de calcular el envío.',
      needsMoreSpecificAddress: true,
      destinationResolved: 'Las Heras, Mendoza Province, Argentina',
    });
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
  });

  it('calcula distancia cuando Google resuelve calle y altura', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          status: 'OK',
          results: [
            {
              formatted_address: 'Av. San Martin 123, Las Heras, Mendoza',
              place_id: 'street-place',
              types: ['street_address'],
              address_components: [
                {
                  types: ['street_number'],
                  long_name: '123',
                  short_name: '123',
                },
                {
                  types: ['route'],
                  long_name: 'Avenida San Martin',
                  short_name: 'Av. San Martin',
                },
                {
                  types: ['locality', 'political'],
                  long_name: 'Las Heras',
                  short_name: 'Las Heras',
                },
                {
                  types: ['administrative_area_level_1', 'political'],
                  long_name: 'Mendoza Province',
                  short_name: 'Mendoza',
                },
                {
                  types: ['country', 'political'],
                  long_name: 'Argentina',
                  short_name: 'AR',
                },
                {
                  types: ['postal_code'],
                  long_name: 'M5539HAN',
                  short_name: 'M5539HAN',
                },
              ],
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          status: 'OK',
          origin_addresses: ['We Tech'],
          destination_addresses: ['Av. San Martin 123'],
          rows: [
            {
              elements: [
                {
                  status: 'OK',
                  distance: { text: '4.2 km', value: 4200 },
                  duration: { text: '10 mins', value: 600 },
                },
              ],
            },
          ],
        },
      });

    const result = await service.getDistanceToDestination(
      'Av. San Martin 123',
      'Las Heras, Mendoza',
    );

    expect(result).toMatchObject({
      distance: '4.2 km',
      duration: '10 mins',
      destinationResolved: 'Av. San Martin 123, Las Heras, Mendoza',
      originResolved: 'We Tech',
    });
    expect((result as any).direccionSeparada).toEqual({
      calle: 'Avenida San Martin',
      numero: '123',
      ciudad: 'Las Heras',
      provincia: 'Mendoza',
      codigoPostal: '5539',
      pais: 'AR',
    });
    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    expect(mockedAxios.get.mock.calls[1][0]).toContain(
      'destinations=place_id%3Astreet-place',
    );
  });

  it('usa provincia, pais y codigo postal para resolver destinos ambiguos', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        status: 'OK',
        results: [
          {
            formatted_address: 'Chile 2069, Mendoza, Argentina',
            place_id: 'mendoza-street-place',
            types: ['street_address'],
            address_components: [
              { types: ['street_number'] },
              { types: ['route'] },
            ],
          },
        ],
      },
    });

    await service.getDistanceToDestination('Chile 2069', 'Mendoza', {
      province: 'Mendoza',
      country: 'Argentina',
      postalCode: '5500',
    });

    const geocodeUrl = mockedAxios.get.mock.calls[0][0];
    expect(decodeURIComponent(geocodeUrl)).toContain(
      'address=Chile 2069, Mendoza, Mendoza, Argentina, 5500',
    );
  });

  it('cotiza por coordenadas sin geocodificar la calle', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        status: 'OK',
        rows: [
          {
            elements: [
              {
                status: 'OK',
                distance: { text: '7 km', value: 7000 },
                duration: { text: '15 mins', value: 900 },
              },
            ],
          },
        ],
      },
    });

    const result = await service.getDistanceToDestination(
      'Calle imprecisa',
      'Maipú',
      {
        pin: { latitud: -32.99, longitud: -68.79 },
      },
    );

    expect(result).toMatchObject({
      distance: '7 km',
      destinationResolved: 'Calle imprecisa, Maipú',
    });
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    const url = new URL(mockedAxios.get.mock.calls[0][0]);
    expect(url.pathname).toBe('/maps/api/distancematrix/json');
    expect(url.searchParams.get('destinations')).toBe('-32.99,-68.79');
  });

  it('V3 verifica coherencia del pin antes de aceptar los metros', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          status: 'OK',
          results: [
            {
              formatted_address: 'San Martin 100, Mendoza, Argentina',
              address_components: [
                { types: ['route'], long_name: 'San Martin' },
                { types: ['street_number'], long_name: '100' },
                { types: ['locality'], long_name: 'Mendoza' },
                {
                  types: ['administrative_area_level_1'],
                  short_name: 'Mendoza',
                },
                { types: ['country'], short_name: 'AR' },
                { types: ['postal_code'], short_name: 'M5500ABC' },
              ],
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          status: 'OK',
          rows: [
            {
              elements: [
                {
                  status: 'OK',
                  distance: { text: '10.5 km', value: 10500 },
                  duration: { text: '20 min', value: 1200 },
                },
              ],
            },
          ],
        },
      });

    const result = await service.getVerifiedDistanceToDestination(
      'San Martin 100',
      'Mendoza',
      {
        province: 'Mendoza',
        country: 'AR',
        postalCode: '5500',
        pin: { latitud: -32.9, longitud: -68.8 },
      },
    );

    expect(result).toMatchObject({
      destinationResolved: 'San Martin 100, Mendoza, Argentina',
      raw: { distance: { value: 10500 } },
    });
    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    expect(mockedAxios.get.mock.calls[0][0]).toContain('/geocode/json?latlng=');
  });

  it('V3 no calcula distancia si el pin pertenece a otra localidad', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        status: 'OK',
        results: [
          {
            formatted_address: 'San Martin 100, Maipu, Argentina',
            address_components: [
              { types: ['route'], long_name: 'San Martin' },
              { types: ['locality'], long_name: 'Maipu' },
              { types: ['administrative_area_level_1'], short_name: 'Mendoza' },
              { types: ['country'], short_name: 'AR' },
            ],
          },
        ],
      },
    });

    await expect(
      service.getVerifiedDistanceToDestination('San Martin 100', 'Mendoza', {
        province: 'Mendoza',
        country: 'AR',
        pin: { latitud: -32.9, longitud: -68.8 },
      }),
    ).resolves.toMatchObject({
      error: 'El pin no coincide con la direccion confirmada',
    });
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
  });
});
