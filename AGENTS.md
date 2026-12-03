# Reglas de negocio

## Pedidos por transferencia

- Al crear un pedido por transferencia, la API reserva stock: descuenta del disponible y aumenta el comprometido.
- Al aprobar un pedido por transferencia, la API no modifica el stock disponible ni el comprometido. Ese movimiento corresponde al sistema de gestión.
- La conciliación automática tampoco debe modificar stock de pedidos por transferencia aprobados.
