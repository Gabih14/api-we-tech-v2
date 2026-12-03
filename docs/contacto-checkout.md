# Contacto del cliente en checkout

`POST /vta-cliente/consulta` recibe `{ "cuit": "20432802281" }` y devuelve email
y teléfono parcialmente ocultos. No requiere un secreto de referencia.
También devuelve `observaciones` con las notas del cliente del sistema de gestión,
o `null` si no tiene notas.

Al crear el pedido con `POST /pedido`, el frontend puede agregar `contacto` al
payload habitual y omitir los campos duplicados correspondientes:

```json
{
  "cliente_cuit": "20432802281",
  "contacto": {
    "email": { "usarExistente": true },
    "telefono": { "usarExistente": false, "valor": "2615551234" }
  }
}
```

El ejemplo es un fragmento: los demás datos del pedido siguen siendo necesarios.

- `usarExistente: true`: no enviar `valor`. El backend busca el contacto real por
  CUIT, con o sin guiones. Si el cliente o el contacto no existen o el contacto es
  inválido, responde 400 para que el checkout solicite el dato completo.
- `usarExistente: false`: enviar `valor` completo. Se valida y se usa en el pedido.
  Si el cliente ya existe, también se actualiza su ficha antes de guardar el pedido,
  después de validar productos e importes y reservar stock. Un teléfono nuevo
  actualiza también `contacto`, usando el formato telefónico habitual del ERP.
- Cada decisión reemplaza ambos campos antiguos: `email`/`cliente_mail` o
  `telefono`/`mobile`. Estos campos pueden omitirse cuando existe la decisión
  correspondiente. Si se incluyen, se reemplazan por el valor resuelto.
- Los datos con asteriscos son solo de presentación: nunca se deben mandar como
  `valor`. Tampoco se aceptan en los campos de contacto del formato anterior.
- Sin `contacto`, se mantiene el flujo anterior. Si solo se especifica un campo
  dentro de `contacto`, el otro debe enviarse completo mediante el formato anterior.

El pedido, el proveedor de pago y las notificaciones usan los contactos reales.
En la respuesta de creación del pedido, los contactos confirmados con
`usarExistente: true` siguen ocultos. Los contactos editados se devuelven completos.
Para clientes nuevos se mantiene la creación de la ficha al generar el comprobante.

La confirmación por CUIT no verifica identidad. Según el comportamiento solicitado,
editar un contacto actualiza la ficha sin exigir verificación por código. La ficha
y el pedido se guardan en bases distintas: si falla el guardado del pedido después
de actualizar la ficha, el cambio de contacto puede quedar aplicado.
