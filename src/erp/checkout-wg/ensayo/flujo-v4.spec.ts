import { ensayoFlujoV4 } from './flujo-v4';
import { fuenteEnMemoria } from './fuente-memoria';

describe('ensayo V3 -> V4 (mismo codigo que corre contra MySQL)', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
    });
    jest.setSystemTime(Date.parse('2026-12-15T15:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('exercise y restart en procesos distintos sobre la misma base', async () => {
    const db = fuenteEnMemoria();
    // La base en memoria no ejecuta SQL: el SELECT directo devuelve la fila.
    const fuente = Object.assign(db.back, {
      query: (_: string, [id]: string[]) =>
        Promise.resolve(db.rows().filter((r) => r.id === id)),
    });
    const primera = await ensayoFlujoV4('exercise', [fuente, fuente], null);
    expect(primera.evidencia).toBeDefined();
    expect(
      db
        .rows()
        .map((r) => r.estado)
        .sort(),
    ).toEqual([
      'INICIANDO_PAGO',
      'RESERVANDO',
      'RESERVA_INCIERTA',
      'RESERVA_INCIERTA',
    ]);
    jest.setSystemTime(Date.now() + 30_001);
    const segunda = await ensayoFlujoV4(
      'restart',
      [fuente, fuente],
      JSON.parse(JSON.stringify(primera.evidencia)),
    );
    expect(segunda.resumen).toMatch(/sin otro ALTA/);
    expect(db.rows().every((r) => r.external_id.startsWith('test-'))).toBe(
      true,
    );
  });
});
