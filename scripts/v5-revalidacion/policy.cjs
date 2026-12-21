'use strict';
const assert=require('node:assert/strict');
function validarSQL(sql){
 assert(!/^\s*(CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|DELETE)\b/i.test(sql),'DDL/delete forbidden');
 assert(!(/^\s*(INSERT|UPDATE|REPLACE)\b/i.test(sql)&&/\bpedido\b/i.test(sql)),'Pedido writes forbidden');
 assert(!/\b(foreign_key_checks|unique_checks)\b/i.test(sql),'Do not disable constraints');
 assert(!/^\s*SET\s+(GLOBAL|PERSIST)\b/i.test(sql),'Global changes forbidden');
}
function indicePermitido(index){return Number.isInteger(index)&&index>=2&&index<=60;}
module.exports={validarSQL,indicePermitido};
