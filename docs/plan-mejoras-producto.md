# GPS Ecuador | Plan integral de mejoras
Actualizado: 16 de diciembre de 2026. Este documento define el alcance de desarrollo, registra el despliegue de API y receptor verificados el 16 de diciembre; la aplicación aún no está publicada. La base comprobada es Android 0.1.2 compilado y firmado, API HTTPS, dos cuentas, panel de consulta administrador, receptor local y una prueba simulada con 20 rastreadores. Google Play concedió acceso a producción el 15 de diciembre; la publicación efectiva y prueba real de Teltonika siguen pendientes. Candidato 0.2.0 (código 4) compilado: APK #49785407079, AAB sin firma #49785407430 y AAB firmado con clave existente #49786034288 exitosos; verificar el código más alto de Play Console antes de subir.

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
- Admin: crear/invitar clientes sin contraseñas compartidas, activar/suspender, registrar IMEI del dispositivo bajo autorización, asignar/revocar vehículo, administrar flotas, auditoría de cambios; únicamente rol admin verificado en servidor. El panel de desarrollo incluye operaciones de gestión restringidas al administrador; verificar en teléfonos y entorno de pruebas.
- Flotas: cliente empresarial con administradores delegados y vehículos asignados, aislamiento por organización, permisos mínimos, usuarios individuales.
- Planes, mensualidades y facturación: registrar estado del servicio, fecha de renovación y cobro mediante proveedor de pago, sin guardar datos de tarjeta; no cortar el servicio de forma insegura ni habilitar cobros sin aprobación. Revisar obligaciones y condiciones aplicables antes del lanzamiento.

## Fase 4 - mejoras adicionales aprobadas
- [ ] Señal de ignición: lectura y visualización del último reporte implementadas; alertas de transición implementadas, CI exitoso, pendiente verificación de hardware. No equivale necesariamente al motor girando.
- [ ] Alimentación y batería: lectura, visualización, alertas de baja alimentación externa y batería interna con umbral configurable, y recuperación implementadas; CI Backend #49774816045 y Android #49774816019 exitosos, pruebas físicas pendientes. Distinguir ausencia de reportes de corte confirmado.
- [ ] Vigilancia de movimiento: regla opt-in por vehículo, confirmación con dos muestras del sensor. CI exitoso; falta validar falsos positivos con hardware.
- [ ] Posible remolque: regla opt-in con ignición desactivada y movimiento confirmado. CI exitoso; falta validar señales/falsos positivos con hardware. No confirma robo ni remolque.
- [ ] Compartir ubicación temporal: código de enlaces privados con consentimiento, caducidad 15/60/240 minutos, revocación y token hash, solo última ubicación de un vehículo. Pruebas locales de regresión y Backend CI #49775775881 exitosas; Android #49775775912 exitoso; navegador HTTPS y teléfono pendientes.
- [ ] Personalización de iconos (auto, camioneta, moto, camión) y nombre privado por asignación de cuenta: código implementado, CI Backend #49774998806 y Android #49774998757 exitosos; revisión visual en teléfono pendiente.
- [x] Estadísticas del período (24 h, 7 días, 30 días): estimación de distancia, velocidad reportada, tiempo de movimiento y tramos sin datos. Código y CI exitosos; falta prueba en teléfonos y hardware real. Añadir desglose por día/semana/mes de calendario si se necesita.
 
## Estado acumulado de la rama de desarrollo
- [x] Mapa, filtros de historial/reproducción, velocidad y rumbo, estados por antigüedad de reporte.
- [x] Geocercas con selector en mapa, alertas de velocidad y ausencia/recuperación de reportes, bandeja privada.
- [x] Mantenimiento por fecha/odómetro manual, estadísticas por período y PDF con trazado esquemático.
- [ ] Push y preferencias/silencio: registro FID con consentimiento y sesión vigente, aviso genérico sin ubicación, revocación, silencio 1/8/24h y despacho FCM HTTP v1 implementados. Backend #49776897158 y Android #49777109798 exitosos tras habilitar AndroidX. Configuración Firebase y entrega a dos teléfonos pendientes.
- [x] Gestión comercial inicial: clientes, códigos de recuperación de un uso, asignación de vehículos, registro GPS, flotas agrupadas por cuenta, auditoría y planes/mensualidades manuales. Backend y compilación Android exitosos.
- [ ] Recuperación de contraseña por correo: código de un solo uso, respuesta uniforme, límites de envío y transporte transaccional opcional implementados. Backend #49776421042 y Android #49776421726 exitosos; dominio remitente verificado, clave de proveedor y entrega real pendientes. Activación manual sigue disponible.
- [ ] Flotas multiusuario: propietario, gestor y observador con permisos limitados a la flota, últimas posiciones, administración de observadores y revocación incorporadas. Backend #49777251598 y Android #49777251391 exitosos; revisión física pendiente, historial y reglas delegadas no habilitados.
- [ ] Facturación: suscripciones recurrentes Stripe exclusivamente de prueba, consentimiento explícito, precio del servidor, webhook firmado, facturas y cancelación de prueba implementados. Pruebas unitarias locales exitosas (28/28), Backend #49779182261 y Android #49779182314 exitosos; Backend #49779448480 del último refuerzo de orden de eventos exitoso, sandbox real pendiente. Cobro real deliberadamente deshabilitado; conciliación, configuración y validación comercial pendientes.
- [ ] Apariencia claro/oscuro/sistema implementada para pantallas nativas y controles del mapa; las teselas conservan colores originales. Preferencia local aplicada en próxima apertura, sin cerrar sesión. CI Android #49775914935 exitoso; pendiente revisión visual en Android físico.
- [ ] Español/inglés: preferencia local implementada, traducción amplia de menús, notificaciones, administración, reportes y webview de mapas. 8 pruebas de mapas aprobadas localmente; Corrección de sintaxis aplicada; CI Android #49779182314 exitoso; portal público y correo también bilingües (Backend #49779293662 exitoso); revisión visual y comprobación de textos restantes en teléfono pendientes. Navegación y accesibilidad requieren prueba física.
- [ ] Actualización segura: respaldo de BD y versión anterior, sumas SHA-256, conservación de configuración y reversión de código ante fallo; restauración sintética añadida en CI; corregida incompatibilidad de versión del cliente pg_restore utilizando PostgreSQL 16 del servicio de pruebas. Backend CI #49785407100 exitoso, incluida restauración sintética. Modo manual de preflight de solo lectura antes de instalar. Respaldo real cifrado y restauración aislada #49786121892 exitosos; despliegue API #49786206775 exitoso, estado HTTPS confirmado. Receptor #49786330741 exitoso; capacidad de 20 dispositivos simulados #49786473268 exitosa.
- [x] API y receptor de la rama desplegados en servidor, con respaldo y pruebas de funcionamiento exitosas; rama de código aún no fusionada.
- [ ] Verificación física del Teltonika, revisión de Android en teléfonos, configuración de proveedores y publicación efectiva de Google Play.
CI Backend checks #49773472716 y Compilar GPS Ecuador Android #49773696253 concluyeron correctamente para los cambios comerciales. La ampliación I/O de ignición, vigilancia y posible remolque pasó Backend checks #49774283144 y Android #49774283063; falta validación física. Las alertas de voltaje pasaron CI Backend #49774816045 y Android #49774816019; falta prueba física. No equivale a prueba física del dispositivo ni a publicación.

## Criterios de lanzamiento
Consultar [lista de aceptación de release](aceptacion-release.md).
- Teltonika FMC920 LATAM + SIM Hologram probados con equipo real: registrar IMEI de modo privado, activar SIM, configurar APN y transporte seguro, validar recepción, reconexión y posición persistida; no abrir receptor innecesariamente.
- Dos teléfonos Android físicos: cuentas distintas, acceso correcto, aislamiento, mapa, historial, inicio/cierre de sesión, scroll, sin conexión/recuperación y notificaciones.
- Validar seguridad, restauración de copia, capacidad prolongada, privacidad y eliminación efectiva de cuentas; página y correo corporativo. Mantener datos de pruebas identificados como ficticios.
- Verificar AAB firmado y versión en Google Play Console; no publicar hasta superar pruebas del GPS real y de permisos.
- Sin Traccar; plataforma propia. No guardar credenciales, IMEI reales ni ubicaciones de clientes en repositorio público.


## Refuerzo de accesibilidad y sesiones (siguiente candidato)
- Inicio de sesión con exclusión de solicitudes simultáneas e invalidación de respuestas tardías al cerrar sesión; se limpia el historial visible y se intenta revocar cualquier token emitido por un intento cancelado.
- Etiquetas visibles de campos, estados accesibles, protección del contenido frente a barras del sistema en Android 15+, controles del mapa desplazables y alternativa de posiciones en texto bilingüe. Los datos siguen identificados como último reporte guardado.
- Pruebas unitarias Android de estado de login y formato textual, y regresión JS de reproducción accesible. 9 pruebas JavaScript aprobadas localmente; CI Android #49930111379 ejecutó testDebugUnitTest y assembleDebug exitosamente, AAB sin firma #49930111392 y Backend #49930120453 exitosos. Pendiente firma del candidato nuevo y verificación física en dos teléfonos, tamaño de letra ampliado y TalkBack. Sin cambios de servidor ni publicación automática.

## Identidad visual Android 0.2.1
- Nuevo diseño basado en los materiales de marca azul marino, celeste, amarillo y rojo; cabecera con icono GPS y vehículo, tarjetas de cuenta, mapa, servicios, GPS local y configuración. Se conservan todos los controles existentes, idioma y opciones claro/oscuro/sistema.
- Icono Android adaptable para las pantallas de inicio normales y redondas, variante monocromática para iconos temáticos, icono del inicio/splash y marcador blanco para notificaciones. El recurso separado assets/gps-ecuador-play-icon-512.png es un PNG de 512 × 512 para la ficha de Google Play, pendiente de carga efectiva.
- El candidato Android sube a 0.2.1 (versionCode 5); no cambia API ni receptor instalados. Incluye pruebas de referencias de recursos, contraste de la paleta, tamaño del PNG y regresiones de mapas. Compilación CI y pruebas físicas pendientes; verificar código de Play Console y firmar antes de publicar.
