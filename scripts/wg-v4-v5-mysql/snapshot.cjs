'use strict';
const C = require('./common.cjs');
const assert = require('node:assert/strict');
module.exports = async function snapshot(q, soloCentinelas = false) {
  const datos = {}, ddl = {};
  for (const table of ['pedido','checkout_wg_intento','erp_outbox','checkout_wg_pago']) {
    ddl[table] = C.sha(JSON.stringify(await q('SHOW CREATE TABLE `' + table + '`')).replace(/AUTO_INCREMENT=\d+/g, 'AUTO_INCREMENT=N'));
    const filtros = { pedido: 'id=1', checkout_wg_intento: "id='00000000-0000-4000-8000-000000000001'",
      erp_outbox: 'id=1', checkout_wg_pago: "id='" + 'f'.repeat(64) + "'" };
    const rows = await q('SELECT * FROM `' + table + '`' + (soloCentinelas ? ' WHERE ' + filtros[table] : '') + ' ORDER BY id');
    // Nuevas columnas NULL no son una alteracion de los valores antiguos.
    datos[table] = C.sha(JSON.stringify(rows.map(r => {
      const copy = { ...r };
      if (table === 'pedido') {
        if ('total_wg_centavos' in copy && copy.erp_camino==='NG') assert.equal(copy.total_wg_centavos,null);
        delete copy.total_wg_centavos;
      }
      if (table === 'checkout_wg_intento') {
        if ('pedido_id' in copy && copy.id==='00000000-0000-4000-8000-000000000001') assert.equal(copy.pedido_id,null);
        delete copy.pedido_id;
      }
      return copy;
    })));
  }
  return { datos, ddl };
};
