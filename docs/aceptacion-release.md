# Aceptación de GPS Ecuador Pro — paso a producción

**Estado:** API y receptor desplegados y comprobados en VPS; AAB 0.2.0 firmado, no publicado. La aceptación física sigue pendiente. Registrar evidencia, fecha, build y resultado por caso. No usar datos de clientes ni tarjetas reales.

| Caso | Comprobación requerida |
| --- | --- |
| Recepción FMC920 LATAM | SIM Hologram activada, APN y endpoint acordes a configuración del receptor. Confirmar posición válida en BD, IMEI no expuesto, reconexión tras pérdida de red y reporte de velocidad/ignición/alimentación cuando disponibles. Verificar puerto real antes de configurar. |
| Cuentas y flotas | Dos clientes diferentes y un administrador, con vehículos ficticios separados: comprobar acceso, gestión de observadores, revocación y ausencia de información ajena. |
| Mapa e historial | Revisar zoom, filtros, reproducción, fecha y hora, posición antigua, historial vacío, pérdida de conexión y retorno. Usar dos teléfonos físicos incluyendo pantalla pequeña. |
| Alertas | Activar reglas voluntariamente, generar cambios con hardware de prueba sin conducir de forma insegura, comprobar deduplicación, señal y bandeja. |
| Push | Configurar Firebase según docs/notificaciones-push.md; verificar recepción, silencio y revocación en dos Android físicos. |
| Mantenimiento y PDF | Comprobar fecha/km, historial y generación de PDF con datos autorizados, sin inventar odómetro. |
| Idiomas y apariencia | Español/inglés, claro/oscuro/sistema, scroll, mensajes, lectura y texto ampliado. |
| Enlace temporal | Crear desde Android; comprobar expiración, revocación y navegador sin sesión, sin envío de coordenadas a tercero hasta abrir mapa externo. |
| Recuperación | Configurar remitente y servicio transaccional autorizado; entrega real a buzón de prueba, un solo uso, expiración y revocación. |
| Mensualidades | Solo sandbox de Stripe, importe de servidor, cancelación, webhook firmado y conciliación. No activar cargos comerciales. |
| Privacidad | Verificar enlace público de eliminación, seguimiento de solicitud y eliminación apropiada de datos privados, conservación justificada de datos compartidos y copias. |
| Capacidad y restauración | Prueba prolongada con al menos 20 rastreadores sintéticos, medir errores y latencia, restaurar copia en entorno aislado antes de desplegar. |
| Lanzamiento | Revisar estado Play Console, firma y AAB, condiciones y privacidad; no publicar antes de aceptar hardware y seguridad. |

## Puertas de despliegue
1. CI Android y backend exitosas en commits relevantes.
2. Copia verificable y restauración probada en entorno aislado. Revisar migraciones y manifiestos de instalación; no reemplazar datos existentes sin copia.
3. Confirmar acceso al VPS correcto, identidad de host y autorización. No deshabilitar controles SSH ni abrir puertos por conveniencia.
4. Aplicar cambios de API y receptor de forma controlada; comprobar salud HTTPS y endpoints autenticados, sin exponer credenciales.
5. Mantener facturación, email y push desactivados hasta configurar y validar sus propios proveedores.
6. Si hay problemas, revertir versión de código al paquete anterior verificado y revisar datos/migraciones antes de cualquier restauración de BD. No borrar datos recientes a ciegas.

No marcar como completados casos que dependen de equipos reales, credenciales de proveedor, o aprobación de tiendas.

## Evidencia 16 de diciembre de 2026
- VPS preflight #49786034286; copia cifrada y restauración real en base aislada #49786121892, dos cuentas y dos vehículos, cero posiciones.
- API desplegada #49786206775: HTTPS status ok, acceso anónimo 401; datos conservados.
- Receptor actualizado #49786330741: posición y telemetría sintética persistidas una vez; fixture retirado.
- Capacidad #49786473268: 20 rastreadores simulados concurrentes, 20 posiciones únicas; fixtures retirados.
- AAB firmado #49786034288: firma verificada, mismo secreto de subida existente. Comparar certificado y código con Play Console antes de subir. La prueba FMC920 física aún no se ha realizado.


## Verificación del siguiente candidato Android
- Probar cierre de sesión mientras el inicio de sesión tarda y nuevo acceso con otra cuenta; una respuesta antigua no debe volver a abrir la sesión ni mostrar el historial previo. Intentar iniciar sesión dos veces y comprobar que se requiere cerrar sesión para cambiar de cuenta.
- Navegar en un Android con texto ampliado, orientación horizontal, barra de navegación y TalkBack: los controles de mapa deben desplazarse de forma independiente y las posiciones textuales mostrar coordenadas, hora, velocidad reportada o indisponible y antigüedad, sin depender del dibujo del mapa.
- Reproducción del historial: comprobar controles Anterior/Siguiente desactivados en sus límites, valor hablado del control de tiempo y ausencia de anuncios automáticos repetidos.
- Validar actualización de posiciones textuales tras revocar una asignación y rechazo 401/403. No aceptar estos casos hasta prueba física.
- El AAB firmado anteriormente no contiene los cambios de este candidato; se deberá recompilar, firmar con la clave existente y probar antes de publicar.

Evidencia de compilación del refuerzo Android (commit 471c9cb): prueba local de mapas 9/9; CI #49930111379 (testDebugUnitTest y assembleDebug) exitoso, APK de prueba artefacto 17060455688; AAB sin firma #49930111392, artefacto 17060756554, exitoso; Backend #49930120453 exitoso. El paquete actualizado todavía no se ha firmado ni publicado.

## Identidad visual 0.2.1
- Instalar el candidato en dos Android de prueba (no desinstalar la versión de clientes sin respaldo/consentimiento): comprobar que aparece el logo original del GPS con automóvil, señal, texto GPS Ecuador y tricolor, no el icono Android genérico, también en arranque, lista de apps, icono redondo y modo temático si se activa.
- Validar tarjetas, campos, botones, mapa y navegación con temas claro/oscuro, idiomas ES/EN, texto ampliado y TalkBack. Confirmar que las acciones presentes en 0.2.0 siguen disponibles, los estados no dependen únicamente del color y las teselas y colores semánticos del mapa no cambian.
- Probar notificaciones del GPS y alertas con su marca monocromática; Google Play requiere carga separada de la imagen de ficha 512 × 512 y verificación de firma/código. Sin publicación automática.
