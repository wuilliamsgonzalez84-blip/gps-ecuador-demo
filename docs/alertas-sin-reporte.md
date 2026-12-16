# Avisos de ausencia de reportes GPS
Desarrollo en rama de prueba, sin despliegue. El receptor conserva la hora local de recepción y la hora del fix GPS más reciente de cada dispositivo activo. Los reportes duplicados, fuera de orden, viejos, sin fix o provenientes del teléfono no actualizan esa marca. Los reportes de un dispositivo reasignado a otro vehículo dejan de contar para el anterior.
- El cliente configura un tiempo de espera de 5 a 1440 minutos mediante una regla de tipo signal.
- El temporizador del receptor evalúa reglas habilitadas cada 30 segundos, en lotes. Una regla debe observar un reporte válido posterior a su configuración antes de producir un aviso.
- Se genera un evento de ausencia de nuevos reportes al alcanzar el umbral y otro de recuperación al recibir un reporte fresco. Las transacciones, bloqueos y restricciones evitan duplicados y conservan el estado después de reiniciar el proceso.
- Se trata de ausencia de un reporte GPS reciente, no de una prueba de caída de SIM, corte de corriente o robo del vehículo. Si el receptor está detenido, la detección se retrasa hasta su regreso. Un lapso sin reporte completamente entre dos verificaciones podría no registrarse. Varios dispositivos activos del mismo vehículo cuentan como un único estado, usando el último reporte.
- La API y Android permiten crear, editar, pausar y eliminar estas reglas y consultar sus eventos. No hay notificaciones push en esta versión.

## Instalación futura
Aplicar signal-alerts.sql después de vehicle-alerts.sql; el upgrade es aditivo, incluye nuevas restricciones y no rellena fechas históricas. Otorgar permiso de actualización al rol receptor solo sobre las tres nuevas columnas de devices. Instalar signal-monitor.cjs en el receptor. No ejecutar restauración, despliegue ni reinicio de producción sin copia y validación. La futura función para desactivar/reactivar dispositivos deberá limpiar sus marcas de reportes si se desea un nuevo baseline.

## Validación
Pruebas locales de motor, almacenamiento y temporizador, y ejercicio CI con PostgreSQL desechable, dos clientes, reglas de señal, duplicados, alerta y recuperación. Backend checks #49771084262 exitoso con ambos trabajos Node y PostgreSQL. Validar el receptor real con FMC920/Hologram antes de activar en producción.
