# Reglas de negocio

## Pedidos por transferencia

- Al crear un pedido, la API reserva stock aumentando solo el comprometido, sin modificar la existencia (`cantidad`).
- El disponible para vender es `cantidad - comprometido`, con minimo cero por deposito.
- Al aprobar un pedido por transferencia, la API resta el comprometido reservado sin modificar la existencia. El movimiento de existencia corresponde al sistema de gestion.
- Al cancelar, rechazar o liberar una reserva, la API resta solo el comprometido, sin aumentar la existencia.
- La conciliacion automatica no debe modificar stock de pedidos por transferencia ya aprobados.
