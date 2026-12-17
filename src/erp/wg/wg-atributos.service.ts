import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StkAtributo } from '../../stk-item/entities/stk-atributo.entity';
import { StkAtributoNodo } from '../../stk-item/entities/stk-atributo-nodo.entity';

export interface IdentidadComercialWg {
  marca: string | null;
  material: string | null;
}
type FilaAtributo = {
  arbol: string | null;
  clase: string | null;
  valor: string | null;
};

const normalizar = (valor: string | null): string =>
  (valor ?? '').trim().toUpperCase();

/**
 * Lectura auxiliar de Marca y Material para el camino WG. Solo consulta
 * stk_atributo_nodo y stk_atributo, autorizadas expresamente como solo lectura;
 * precio, stock, descripcion y padre siguen viniendo de WG.
 */
@Injectable()
export class WgAtributosService {
  constructor(
    @InjectRepository(StkAtributoNodo)
    private readonly nodos: Repository<StkAtributoNodo>,
  ) {}

  /** El resultado se indexa por el SKU recibido. Lo no resuelto queda en null. */
  async leerIdentidades(
    items: ReadonlyArray<{ id: string; idPadre: string | null }>,
  ): Promise<Map<string, IdentidadComercialWg>> {
    const arboles = [
      ...new Set(
        items
          .flatMap(({ id, idPadre }) => [id.trim(), idPadre?.trim() ?? ''])
          .filter(Boolean),
      ),
    ];
    const filas = arboles.length
      ? await this.nodos
          .createQueryBuilder('n')
          .innerJoin(StkAtributo, 'a', 'a.id = n.atributo')
          .select('n.arbol', 'arbol')
          .addSelect('a.clase', 'clase')
          .addSelect('a.nombre', 'valor')
          .where('n.arbol IN (:...arboles)', { arboles })
          .andWhere('a.clase IN (:...clases)', {
            clases: ['Marca', 'Material'],
          })
          .getRawMany<FilaAtributo>()
      : [];

    const valores = (arbol: string | null, clase: string) => {
      const distintos = new Map<string, string>();
      if (arbol)
        for (const fila of filas)
          if (
            fila.arbol?.trim() === arbol.trim() &&
            normalizar(fila.clase) === clase &&
            fila.valor?.trim()
          )
            distintos.set(normalizar(fila.valor), fila.valor.trim());
      return [...distintos.values()];
    };
    // El valor propio prevalece sobre el heredado; dos valores distintos en el
    // mismo nivel son una contradiccion de datos y no se elige ninguno.
    const resolver = (
      item: { id: string; idPadre: string | null },
      clase: string,
    ): string | null => {
      const propios = valores(item.id, clase);
      const candidatos = propios.length
        ? propios
        : valores(item.idPadre, clase);
      return candidatos.length === 1 ? candidatos[0] : null;
    };
    return new Map(
      items.map((item) => [
        item.id,
        {
          marca: resolver(item, 'MARCA'),
          material: resolver(item, 'MATERIAL'),
        },
      ]),
    );
  }
}
