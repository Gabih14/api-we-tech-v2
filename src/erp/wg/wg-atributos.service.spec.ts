import { WgAtributosService } from './wg-atributos.service';

describe('WgAtributosService', () => {
  const setup = (rows: { arbol: string; clase: string; valor: string }[]) => {
    const qb: Record<string, jest.Mock> = {};
    for (const name of [
      'innerJoin',
      'select',
      'addSelect',
      'where',
      'andWhere',
    ])
      qb[name] = jest.fn(() => qb);
    qb.getRawMany = jest.fn().mockResolvedValue(rows);
    const repo = { createQueryBuilder: jest.fn(() => qb) };
    return { qb, repo, service: new WgAtributosService(repo as never) };
  };

  it('prioriza el valor propio, hereda del padre WG y consulta una sola vez', async () => {
    const { service, qb } = setup([
      { arbol: 'PADRE', clase: 'Marca', valor: 'Heredada' },
      { arbol: 'PADRE', clase: 'Material', valor: 'PLA' },
      { arbol: 'A', clase: 'Marca', valor: ' Propia ' },
    ]);
    const result = await service.leerIdentidades([
      { id: 'A', idPadre: 'PADRE' },
      { id: 'B ', idPadre: 'PADRE' },
    ]);
    expect(result.get('A')).toEqual({ marca: 'Propia', material: 'PLA' });
    expect(result.get('B ')).toEqual({ marca: 'Heredada', material: 'PLA' });
    expect(qb.getRawMany).toHaveBeenCalledTimes(1);
    expect(qb.where).toHaveBeenCalledWith('n.arbol IN (:...arboles)', {
      arboles: ['A', 'PADRE', 'B'],
    });
  });

  it('no elige entre valores contradictorios ni completa ausentes', async () => {
    const { service } = setup([
      { arbol: 'A', clase: 'Marca', valor: 'Uno' },
      { arbol: 'A', clase: 'Marca', valor: 'Dos' },
    ]);
    const result = await service.leerIdentidades([{ id: 'A', idPadre: null }]);
    expect(result.get('A')).toEqual({ marca: null, material: null });
  });
});
