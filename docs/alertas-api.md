# Alertas privadas: integración en desarrollo
Se añadieron reglas privadas por cliente/vehículo con FK a la asignación de acceso, eventos persistentes y control de lectura. El receptor Teltonika procesa las reglas dentro de la misma transacción que inserta la posición deduplicada. Solo las posiciones válidas, recientes y posteriores a la configuración se evalúan. Esta fase no evalúa posiciones del teléfono ni genera push. Ver alertas-sin-reporte.md para el temporizador de falta de reportes.

## API autorizada
Todas las rutas están bajo /api/customer y requieren el token de sesión.
- GET /alert-rules: reglas propias.
- POST /alert-rules: crear; máximo 20 por asignación. Campos: vehicleId, name, kind (speed o geofence), enabled; para speed, limitKmh entero 10–200; para geofence, latitude, longitude y radiusMeters entero 100–50000; para signal, silenceMinutes entero 5–1440.
- PUT /alert-rules/:id: editar o pausar, vuelve a establecer referencia; no puede cambiar vehículo/tipo.
- DELETE /alert-rules/:id: elimina la regla y sus eventos; debe confirmarse en la interfaz.
- GET /alerts?beforeId=...: 50 eventos propios por página, ordenados del más reciente insertado al más antiguo.
- POST /alerts/:id/read: marcar como leído.

La asignación explícita de acceso es necesaria incluso para un administrador. Revocarla elimina reglas/eventos asociados para no conservar acceso a información ajena. No hay notificaciones externas ni cobros.

## Instalación futura
Aplicar primero customer-accounts.sql, position-telemetry.sql y vehicle-alerts.sql; otorgar los permisos específicos de cada proceso según los scripts manuales de restauración. Instalar módulos alert-routes, alert-store y alert-engine junto con sus consumidores. No ejecutar restauración ni reinicio remoto sin pruebas y respaldo. La evaluación se hace en la transacción del receptor: una falla de base de datos impide el ACK y el dispositivo debe reintentar. Validar esta propiedad bajo carga antes de activarla.

## Pruebas
Pruebas locales de lógica/almacenamiento simulado, sintaxis y rutas existentes. Se agregó una prueba de aislamiento, revocación, permisos de rol y persistencia contra PostgreSQL desechable en CI; no se confunde con una prueba en Vultr. La prueba PostgreSQL desechable y el trabajo de verificaciones Node finalizaron correctamente en CI (run 49767730509). La interfaz Android incorpora bandeja paginada, lectura, alta, edición/pausa y eliminación de reglas. Para una geocerca, se selecciona el centro tocando el mapa (círculo de radio visible) o introduciendo coordenadas manualmente. No se guarda hasta confirmar la regla. Compilación Android anterior (run 49767907971) exitosa; pendiente verificar la nueva versión y prueba física del selector. La ausencia de reportes ya cuenta con motor y API; falta push y validación física.
