# GPS Ecuador — fase 2 (desarrollo, no producción)

La rama incluye fase 1 y las nuevas pantallas y API. No ejecutar la migración en Vultr ni activar funcionalidades en producción sin revisión, copia verificada y pruebas de hardware/aislamiento.

## Incorporado en código
- Historial con selector de vehículo, períodos 1/3/7 días, reproducción y avisos cuando hay datos parciales.
- Telemetría de velocidad y rumbo reales de Codec 8/8E, con campos opcionales; se conserva compatibilidad con la base anterior mientras la bandera esté apagada.
- Geocercas circulares con entrada/salida, margen de histéresis, alta, pausa/reactivación, eliminación. Entrada de coordenadas numéricas; no hay editor gráfico de zonas.
- Reglas de velocidad y falta de reportes, bandeja de alertas y estado leído. Escaneo cada 30 segundos, procesamiento de muestras recientes, deduplicación. La evaluación no reconstruye todos los eventos de desconexiones largas ni permite afirmar que un equipo nunca conectado está desconectado.
- Administración: creación de cliente, emisión de código privado de un uso (30 minutos), suspensión/reactivación con revocación de sesiones, registro de vehículo/IMEI, asignación/revocación, auditoría y mensualidad manual. No hay cobros automáticos ni correo de recuperación; el propietario debe comprobar identidad y entregar el código en privado.
- Flotas por cuenta, asignación de vehículos autorizados, recordatorios de mantenimiento por fecha, mensualidad de consulta.
- Exportación PDF de posiciones registradas (límite de la API, sin mapa base), tema nativo claro/oscuro y etiquetas bilingües principales del módulo nuevo.

## Validación y despliegue
1. Pruebas unitarias y mock de Node, compilación APK debug, integración de PostgreSQL aislado en Actions.
2. Revisar permisos y migración `backend/sql/product-features.sql`; requiere propietario de base de datos y roles existentes. Restaurar una copia en entorno de pruebas, no en servidor activo.
3. Habilitar `GPS_PRODUCT_FEATURES=1` solo en API y receptor de staging tras migración; fuera de staging, conservar la bandera apagada. No exponer el receptor TCP al público.
4. Probar Teltonika real y dos teléfonos, aislamiento, revocación, reinicios, recuperación y exportación; revisar retención de eventos y datos.
5. Pendientes antes de versión comercial: push en segundo plano, batería/movimiento con telemetría confirmada, editor visual de zonas, traducción completa de las pantallas antiguas, cálculo de distancia/odómetro y mantenimiento por km, edición y eliminación completas de flotas, delegación empresarial, correo de recuperación, proveedor de pagos, paginación del historial, revisión de privacidad. No publicar en Google Play hasta las pruebas físicas.
