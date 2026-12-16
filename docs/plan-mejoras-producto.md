# GPS Ecuador | Plan integral de mejoras
Fecha: 15 de diciembre de 2026. Este documento define el alcance de desarrollo, no declara características nuevas desplegadas. La base comprobada es Android 0.1.2 compilado y firmado, API HTTPS, dos cuentas, panel de consulta administrador, receptor local y una prueba simulada con 20 rastreadores. La prueba real de Teltonika y la publicación siguen pendientes.

## Fase 1 - experiencia de rastreo y seguridad
- Rastreo: mapa con última ubicación autorizada, dirección, velocidad, rumbo, fecha/hora, estado en movimiento/detenido/sin señal, indicador de datos antiguos y actualización adaptativa. Obtener velocidad/rumbo del dispositivo cuando estén disponibles; no inventarlos. Estados configurables y pruebas de pérdida/recuperación de señal. Tratar las ubicaciones como datos privados.
- Historial: filtros por vehículo y fechas, mapa y reproducción temporal, distancia calculada a partir de ubicaciones válidas, paradas y duración; mostrar intervalos sin información, limitar consultas largos y usar paginación. Descargar informes PDF con fechas, unidades y datos autorizados.
- Interfaz: navegación clara (Mapa, Vehículos, Historial, Alertas, Perfil), temas claro/oscuro, accesibilidad y textos español/inglés con recursos traducidos. Validar pantallas pequeñas, zonas horarias y funcionamiento offline sin presentar información desactualizada como nueva.
- Identidad: recuperación por enlace de un solo uso con caducidad, almacenamiento de hash, límites de intentos, revocación de sesiones; proteger rol administrativo, mantener demo separada y sin acceso a vehículos reales.

## Fase 2 - geocercas y alertas
- Geocercas por vehículo: crear, editar, pausar y eliminar zonas circulares con mapa, radio y nombre. Evaluar entrada/salida en backend; usar histéresis y deduplicación. Validar límite, señal deficiente y permisos.
- Alertas: exceso de velocidad (umbral configurable), desconexión, movimiento inesperado y batería baja si la telemetría lo permite; registrar eventos sin duplicar. Notificaciones móviles en segundo plano con consentimiento, preferencias, silencio y bandeja; distinguir monitor de disponibilidad HTTP ya activo de alertas vehiculares aún pendientes.
- Mantenimiento: odómetro o distancia estimada etiquetada, intervalo en km/fecha, recordatorios con parámetros por vehículo, historial de servicio; no inventar kilometraje del hardware.

## Fase 3 - administración y comercialización
- Admin: crear/invitar clientes sin contraseñas compartidas, activar/suspender, registrar IMEI del dispositivo bajo autorización, asignar/revocar vehículo, administrar flotas, auditoría de cambios; únicamente rol admin verificado en servidor. El panel existente es de consulta, no CRUD.
- Flotas: cliente empresarial con administradores delegados y vehículos asignados, aislamiento por organización, permisos mínimos, usuarios individuales.
- Planes, mensualidades y facturación: registrar estado del servicio, fecha de renovación y cobro mediante proveedor de pago, sin guardar datos de tarjeta; no cortar el servicio de forma insegura ni habilitar cobros sin aprobación. Revisar obligaciones y condiciones aplicables antes del lanzamiento.

## Criterios de lanzamiento
- Teltonika FMC920 LATAM + SIM Hologram probados con equipo real: registrar IMEI de modo privado, activar SIM, configurar APN y transporte seguro, validar recepción, reconexión y posición persistida; no abrir receptor innecesariamente.
- Dos teléfonos Android físicos: cuentas distintas, acceso correcto, aislamiento, mapa, historial, inicio/cierre de sesión, scroll, sin conexión/recuperación y notificaciones.
- Validar seguridad, restauración de copia, capacidad prolongada, privacidad y eliminación efectiva de cuentas; página y correo corporativo. Mantener datos de pruebas identificados como ficticios.
- Verificar AAB firmado y versión en Google Play Console; no publicar hasta superar pruebas del GPS real y de permisos.
- Sin Traccar; plataforma propia. No guardar credenciales, IMEI reales ni ubicaciones de clientes en repositorio público.
