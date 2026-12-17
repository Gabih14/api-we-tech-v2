# Aprobación de cohorte WG — plantilla

Estado: PENDIENTE. No contiene SKU reales. Copiar fuera de Git y completar con la
consulta GET autorizada; no sustituir vacíos por valores supuestos.

- Responsable / fecha de revisión: PENDIENTE.
- Confirmación vigente de WG PRUEBA: PENDIENTE (referencia, sin credenciales).
- Corrida GET / fecha UTC / hash de candidatos.json: PENDIENTE.
- Hash de candidatos.json de segunda observación, si corresponde: PENDIENTE.
- Paginación completa / cantidad de páginas / total / moneda: PENDIENTE.
- Metadatos NG revisados por / fecha / hash del archivo privado de revisión: PENDIENTE.
- Decisión: PENDIENTE. Exportación NG autorizada: **NO**.

| Plaza | SKU exacto WG | Nombre WG | Padre WG / esPadre | Familia NG (ID/nombre) | Peso Neto NG (valor/unidad originales) | Material NG | Colores/multihex NG | visible / discontinuado / disponibleWeb WG | Caso | Evidencia y decisión |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Variante A | PENDIENTE |
| 2 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Variante B, mismo padre que A | PENDIENTE |
| 3 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Padre común observado en WG | PENDIENTE |
| 4 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Otro material/marca/línea/origen | PENDIENTE |
| 5 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Otro peso | PENDIENTE |
| 6 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Multicolor/franja, si existe | PENDIENTE |
| 7 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Vendible sin padre | PENDIENTE |
| 8 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Otra familia/categoría | PENDIENTE |
| 9 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | Visible con disponibleWeb cero | PENDIENTE |
| 10 | PENDIENTE | PENDIENTE | PENDIENTE | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE_NG | PENDIENTE | No visible; discontinuado como control adicional si existe | PENDIENTE |

Se pueden combinar casos para quedar en 8–10 SKU distintos; no duplicar filas para
aparentar cobertura. Incluir al padre como control, sin esperar que sea comprable.
Registrar además padres NG requeridos por el cierre y atributos_padre utilizados,
aunque no sean SKU adicionales observados en WG. Si falta un caso, marcar NO_OBSERVADO
y dejarlo pendiente; no fabricar una fila ni atribuirlo a disponibilidad NG.

Estados permitidos para datos pendientes: PENDIENTE_NG, AUSENTE_CONFIRMADO,
NO_APLICA_CONFIRMADO, INVALIDO. NULL o falta de campo no equivalen a peso cero,
familia vacía, artículo sin padre o color simple.

Antes de aprobar: IDs exactos compatibles con pack (sin renombrar), familias y
referencias válidas, clases completas, textos revisados sin datos personales,
conversión/collation revisada, precio/moneda minorista conocidos para los casos
publicables y disponibilidad con fecha de observación. No concluir que la
disponibilidad permanecerá igual tras el GET.

Aprobación comercial de la selección: PENDIENTE / responsable / fecha.
Autorización separada para consultas NG de metadatos comerciales: PENDIENTE.
Autorización separada para exportación limitada NG: NO OTORGADA.
