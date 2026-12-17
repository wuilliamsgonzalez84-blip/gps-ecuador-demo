# Personalización de vehículos
- En Vehículos, mantenimiento y reportes → Personalizar vehículo, el cliente puede elegir nombre privado de hasta 60 caracteres e icono predeterminado, auto, camioneta, moto o camión.
- GET /api/customer/vehicles devuelve nombre visible, nombre original, nombre privado, icono y permiso de personalización. PUT /api/customer/vehicles/:id/preferences acepta name (null para restaurar) e icon (lista permitida).
- Solo puede editar la asignación que corresponde a su propia sesión; incluso administrador sin asignación no edita preferencias de otra cuenta. La asignación y sus preferencias se eliminan juntas al revocar acceso.
- El mapa conserva colores de antigüedad de la posición y usa el icono seleccionado. No altera el nombre global administrativo ni la ubicación. Se actualiza al abrir/refrescar el mapa.
- Migración aditiva de customer-accounts.sql; permiso UPDATE exclusivo de display_name,map_icon para el rol de API.
- Prueba de aislamiento con usuarios que comparten un vehículo, revocación y restauración. Pendiente CI y revisión visual en teléfono real.
