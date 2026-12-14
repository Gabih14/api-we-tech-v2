# Comparación de columnas NG → perfil mínimo

Fuente: archivo local de estructura suministrado por Gabriel; leído como texto, nunca ejecutado.

SHA256 fuente: `334f800f903aab04136276edfb9bf0e2958349fe2bd68b4317e4dd1094c2578c`.

Cada celda muestra tipo / NULL permitido / DEFAULT / AUTO_INCREMENT. Se ignora sólo el ancho de visualización INT/TINYINT y se normalizan defaults numéricos equivalentes. Collation y claves se revisan por separado en el informe.

## stk_item

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | varchar(20) / NO / <sin default> / NO | varchar(20) / NO / <sin default> / NO | Coincide |
| id_auxiliar | varchar(20) / SI / null / NO | — | Omitida del perfil mínimo |
| descripcion | varchar(2048) / SI / null / NO | varchar(2048) / SI / null / NO | Coincide |
| presentacion | varchar(100) / SI / null / NO | varchar(100) / SI / null / NO | Coincide |
| tipo | enum('pt','se','mp','cp','bu','s','c','e','x') / SI / null / NO | enum('pt','se','mp','cp','bu','s','c','e','x') / SI / null / NO | Coincide |
| grupo | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| subgrupo | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| familia | varchar(20) / SI / null / NO | varchar(20) / SI / null / NO | Coincide |
| rubro | varchar(30) / SI / null / NO | — | Omitida del perfil mínimo |
| barcode | varchar(128) / SI / null / NO | — | Omitida del perfil mínimo |
| version | varchar(5) / SI / null / NO | — | Omitida del perfil mínimo |
| unidad | varchar(5) / SI / null / NO | — | Omitida del perfil mínimo |
| decimales | int(1) / SI / null / NO | — | Omitida del perfil mínimo |
| unidad_aux | varchar(5) / SI / null / NO | — | Omitida del perfil mínimo |
| decimales_aux | int(1) / SI / null / NO | — | Omitida del perfil mínimo |
| stock_minimo | decimal(14,4) / SI / 0 / NO | — | Omitida del perfil mínimo |
| stock_maximo | decimal(14,4) / SI / null / NO | — | Omitida del perfil mínimo |
| punto_pedido | decimal(14,4) / SI / null / NO | — | Omitida del perfil mínimo |
| ingreso | date / SI / null / NO | — | Omitida del perfil mínimo |
| egreso | date / SI / null / NO | — | Omitida del perfil mínimo |
| peso | decimal(9,4) / SI / null / NO | — | Omitida del perfil mínimo |
| vencimiento | int(11) / SI / null / NO | — | Omitida del perfil mínimo |
| factor_conv | decimal(16,8) / SI / null / NO | — | Omitida del perfil mínimo |
| dividir_conv | tinyint(1) / SI / 1 / NO | — | Omitida del perfil mínimo |
| unidad_conv | varchar(5) / SI / null / NO | — | Omitida del perfil mínimo |
| decimales_conv | int(1) / SI / null / NO | — | Omitida del perfil mínimo |
| is_padre | tinyint(1) / SI / 0 / NO | tinyint(1) / SI / 0 / NO | Coincide |
| id_padre | varchar(20) / SI / null / NO | varchar(20) / SI / null / NO | Coincide |
| comision | decimal(6,3) / SI / null / NO | — | Omitida del perfil mínimo |
| comision$ | decimal(10,2) / SI / null / NO | — | Omitida del perfil mínimo |
| unidad_fex | varchar(5) / SI / null / NO | — | Omitida del perfil mínimo |
| item_matrix | varchar(13) / SI / null / NO | — | Omitida del perfil mínimo |
| unidad_matrix | varchar(5) / SI / null / NO | — | Omitida del perfil mínimo |
| foto | blob / SI / null / NO | blob / SI / null / NO | Coincide |
| notas | text / SI / null / NO | text / SI / null / NO | Coincide |
| modulos | char(3) / SI / null / NO | — | Omitida del perfil mínimo |
| formulas | varchar(20) / SI / null / NO | — | Omitida del perfil mínimo |
| color | varchar(11) / SI / null / NO | — | Omitida del perfil mínimo |
| orden | int(11) / SI / null / NO | — | Omitida del perfil mínimo |
| visible | bit(1) / SI / b'1' / NO | bit(1) / SI / b'1' / NO | Coincide |

## stk_familia

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | varchar(20) / NO / <sin default> / NO | varchar(20) / NO / <sin default> / NO | Coincide |
| descripcion | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| version_formula | varchar(5) / SI / null / NO | varchar(5) / SI / null / NO | Coincide |
| version_receta | varchar(5) / SI / null / NO | varchar(5) / SI / null / NO | Coincide |
| version_especif | varchar(5) / SI / null / NO | varchar(5) / SI / null / NO | Coincide |
| version_proceso | varchar(5) / SI / null / NO | varchar(5) / SI / null / NO | Coincide |
| orden | int(11) / SI / null / NO | int / SI / null / NO | Coincide |

## stk_atributo

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | varchar(10) / NO / '' / NO | varchar(10) / NO / '' / NO | Coincide |
| nombre | varchar(30) / SI / null / NO | varchar(30) / SI / null / NO | Coincide |
| clase | varchar(20) / SI / null / NO | varchar(20) / SI / null / NO | Coincide |
| grupo_atributo | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| subgrupo_atributo | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| grupo | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| subgrupo | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| color | varchar(11) / SI / null / NO | varchar(11) / SI / null / NO | Coincide |
| orden | int(11) / SI / null / NO | int / SI / null / NO | Coincide |

## stk_atributo_nodo

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| arbol | varchar(20) / NO / '' / NO | varchar(20) / NO / '' / NO | Coincide |
| camino | varchar(64) / NO / '' / NO | varchar(64) / NO / '' / NO | Coincide |
| atributo | varchar(10) / SI / null / NO | varchar(10) / SI / null / NO | Coincide |
| atributo_padre | varchar(10) / SI / null / NO | varchar(10) / SI / null / NO | Coincide |

## stk_atributo_arbol

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | varchar(20) / NO / '' / NO | varchar(20) / NO / '' / NO | Coincide |
| nombre | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| splitc | char(1) / SI / null / NO | char(1) / SI / null / NO | Coincide |
| splitv | char(1) / SI / null / NO | char(1) / SI / null / NO | Coincide |
| color | varchar(11) / SI / null / NO | varchar(11) / SI / null / NO | Coincide |
| orden | int(11) / SI / null / NO | int / SI / null / NO | Coincide |
| visible | bit(1) / SI / b'1' / NO | bit(1) / SI / b'1' / NO | Coincide |

## stk_atributo_color_hex

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | int(11) / NO / <sin default> / SI | int / NO / <sin default> / SI | Coincide |
| atributo_id | varchar(10) / NO / <sin default> / NO | varchar(10) / NO / <sin default> / NO | Coincide |
| hex | varchar(11) / NO / <sin default> / NO | varchar(11) / NO / <sin default> / NO | Coincide |
| orden | int(11) / NO / <sin default> / NO | int / NO / <sin default> / NO | Coincide |

## stk_precio

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| lista | varchar(20) / NO / '' / NO | varchar(20) / NO / '' / NO | Coincide |
| item | varchar(20) / NO / '' / NO | varchar(20) / NO / '' / NO | Coincide |
| precio | decimal(14,4) / SI / 0 / NO | decimal(14,4) / SI / 0 / NO | Coincide |
| ganancia | decimal(6,2) / SI / null / NO | decimal(6,2) / SI / null / NO | Coincide |
| utilidad | decimal(6,2) / SI / null / NO | decimal(6,2) / SI / null / NO | Coincide |
| preciovta | decimal(14,4) / SI / null / NO | decimal(14,4) / SI / null / NO | Coincide |
| alicuota | decimal(5,2) / SI / null / NO | decimal(5,2) / SI / null / NO | Coincide |
| ivainc | tinyint(1) / SI / null / NO | tinyint(1) / SI / null / NO | Coincide |
| iibb | decimal(5,2) / SI / null / NO | — | Omitida del perfil mínimo |
| iibbinc | tinyint(1) / SI / null / NO | — | Omitida del perfil mínimo |
| precio_costo | decimal(14,4) / SI / null / NO | — | Omitida del perfil mínimo |
| precio_venta | decimal(14,4) / SI / null / NO | — | Omitida del perfil mínimo |
| impuestos | decimal(5,2) / SI / null / NO | — | Omitida del perfil mínimo |
| impuestos$ | decimal(12,4) / SI / null / NO | — | Omitida del perfil mínimo |
| cargos | decimal(5,2) / SI / null / NO | — | Omitida del perfil mínimo |
| cargos$ | decimal(12,4) / SI / null / NO | — | Omitida del perfil mínimo |
| ivavta | tinyint(1) / SI / null / NO | — | Omitida del perfil mínimo |
| moneda | varchar(5) / SI / null / NO | varchar(5) / SI / null / NO | Coincide |
| fecha | date / SI / null / NO | date / SI / null / NO | Coincide |

## stk_existencia

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| item | varchar(20) / NO / '' / NO | varchar(20) / NO / '' / NO | Coincide |
| deposito | varchar(20) / NO / '' / NO | varchar(20) / NO / '' / NO | Coincide |
| cantidad | decimal(14,4) / SI / 0 / NO | decimal(14,4) / SI / 0 / NO | Coincide |
| produccion | decimal(14,4) / SI / 0 / NO | decimal(14,4) / SI / 0 / NO | Coincide |
| comprometido | decimal(14,4) / SI / 0 / NO | decimal(14,4) / SI / 0 / NO | Coincide |
| ubicacion | varchar(20) / SI / null / NO | varchar(20) / SI / null / NO | Coincide |

## stk_deposito

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | varchar(20) / NO / <sin default> / NO | varchar(20) / NO / <sin default> / NO | Coincide |
| descripcion | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| direccion | varchar(50) / SI / null / NO | varchar(50) / SI / null / NO | Coincide |
| existencia_lote | tinyint(1) / SI / 0 / NO | tinyint(1) / SI / 0 / NO | Coincide |
| lote_existencia | tinyint(1) / SI / 0 / NO | tinyint(1) / SI / 0 / NO | Coincide |
| color | varchar(11) / SI / null / NO | — | Omitida del perfil mínimo |
| orden | int(11) / SI / null / NO | int / SI / null / NO | Coincide |
| visible | tinyint(1) / SI / 1 / NO | — | Omitida del perfil mínimo |

## bas_moneda

| Columna | NG 5.5.62 | Perfil MySQL 8 | Resultado |
|---|---|---|---|
| id | varchar(5) / NO / <sin default> / NO | varchar(5) / NO / <sin default> / NO | Coincide |
| id_fe | varchar(3) / SI / null / NO | — | Omitida del perfil mínimo |
| nombre | varchar(25) / SI / null / NO | varchar(25) / SI / null / NO | Coincide |
| simbolo | char(3) / SI / null / NO | char(3) / SI / null / NO | Coincide |
| cotizacion | decimal(10,4) / SI / null / NO | decimal(10,4) / SI / null / NO | Coincide |
| color | varchar(11) / SI / null / NO | varchar(11) / SI / null / NO | Coincide |
| color$ | varchar(11) / SI / null / NO | — | Omitida del perfil mínimo |
| icono | blob / SI / null / NO | blob / SI / null / NO | Coincide |
| orden | int(11) / NO / 0 / NO | int / NO / 0 / NO | Coincide |

Totales: 72 columnas comunes, 41 omitidas, 0 diferencias pendientes en columnas comunes.
