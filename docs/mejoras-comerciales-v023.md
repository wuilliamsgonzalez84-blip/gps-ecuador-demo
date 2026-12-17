# GPS Ecuador 0.2.3 — ampliación sin duplicar funciones

Versión candidata (Android versionCode 7). Mantiene marca y funciones de 0.2.2.
No despliega infraestructura, no publica automáticamente y no modifica datos de producción.

## Funciones nuevas

- Geocercas programadas: días ISO (lunes=1), horario local IANA e intervalos
  que pueden cruzar medianoche. Fin exclusivo e inicio inclusivo. No se une
  una posición fuera de horario con una dentro; la primera observación del
  nuevo intervalo establece referencia. Las reglas preexistentes son 24/7.
  Clientes antiguos que omitan schedule al editar no lo eliminan.
  **El receptor y la API deben actualizarse juntos** antes de ofrecer horarios.
- Conductores: asignación manual de alias con consentimiento, inicio y fin
  registrados por servidor, un conductor activo por vehículo y cuenta,
  historial y borrado de registros finalizados. No identifica al conductor
  real ni calcula su rendimiento. Una revocación de acceso elimina el historial.
- Reportes automáticos privados: semanas UTC (lunes) y meses UTC (día 1);
  cada tarea procesa hasta cinco suscripciones, cada cinco minutos, con bloqueo
  y deduplicación. Conserva 12 informes por suscripción, hasta 10.000 puntos
  por reporte, usa las mismas estimaciones de 0.2.2. Si hay una interrupción,
  genera el último período completado y no promete recuperar todos los pasados.
  Al cancelar se borran los informes de esa programación. Sin correo ni pagos.
- Portal web privado: /api/customer/portal en el servidor API, mismo origen
  y autenticación existente, token en memoria, sin recursos de terceros,
  CSP, sin caché ni almacenamiento de posiciones, sin compartir credenciales
  con la app. Vehículos, última posición, historial, actividad, alertas,
  mantenimiento y conductor. El enlace externo de mapa solo se abre al tocarlo.
  El manifest y el icono permiten añadir la web al inicio de un móvil compatible;
  mantiene el logo PNG original exacto de la app. No es una app iOS nativa,
  no funciona offline ni ofrece notificaciones push en la web.
- Soporte: solicitudes privadas, respuesta de administrador, cierre y
  borrado de solicitudes cerradas; máx. 5 abiertas/100 por cliente.
  La bandeja interna no usa correo; no es un servicio de emergencias.
- Referidos: códigos opt-in de 18 caracteres aleatorios, registro único
  por cuenta creada en los últimos 30 días, sin autorreferidos, conteo
  privado sin revelar la identidad de invitados. No hay premios, descuentos
  ni cambios en el sistema de cobros.

## Seguridad, migraciones y despliegue

Los cambios son aditivos en vehicle-alerts.sql y maintenance.sql.
Los scripts de restauración incluyen los activos web y permisos de nuevas
tablas. Restaurar primero API y luego receptor; mantener geocercas
programadas desactivadas hasta verificar las dos instalaciones juntas.
Las pruebas del backend ejecutan migraciones repetidas y un PostgreSQL
desechable con roles mínimos, permisos cruzados, revocación, generación de
reportes, geocercas, soporte, referidos y portal. No utilizar la base
productiva para las pruebas.

## Pendiente fuera de este incremento

- Probar FMC920 real y Hologram, especialmente señales AVL de frenado y
  aceleración antes de evaluar conducción; asociación manual no sustituye
  identificación real del conductor.
- Validar la experiencia web y acceso desde un iPhone físico. Para
  publicación nativa en App Store se requiere implementación Swift/iOS,
  entorno Xcode, cuenta de desarrollador Apple, firma y pruebas.
- Definir recompensas de referidos, precios y condiciones antes de
  implementar dinero o descuentos.
- Verificar funcionamiento real del correo y notificaciones push;
  publicación, firma AAB y despliegue siguen siendo independientes.
