# Continuación de GPS Ecuador 0.2.7 — 20 dic 2026 (Miami)
Base de trabajo: rama mejoras/mapa-demo-v026, commit 67ccf165838614818a8950ca0e59cbaaaac82293. 0.2.6 (código 10) comprobada en Google Play Console, canal Alpha publicado el 18 de diciembre. No publicar el borrador de producción 0.1.1 (código 2); hay también un cambio pendiente de países US/EC. API HTTPS en /api/health responde {"status":"ok"}, dominio raíz y www abren por HTTPS. No modificar DNS funcional ni divulgar datos privados.

## Cambios candidatos (NO desplegados)
- Android: 0.2.7 (código 11, comprobar contra máximo de Play antes de subir), AGP 8.13.2, Gradle 8.13, Kotlin 2.3.0 y JDK 17. Se conserva applicationId, API HTTPS y recursos de marca. Se alinean los workflows. Compilación y firma se verifican por CI; no cambia la versión de Play automáticamente.
- Firma: comparar SHA-256 del AAB con certificado de la compilación firmada 0.2.6, ejecución #50232156087. No se sustituye la clave.
- Portal móvil/iPhone: safe areas, campos de tamaño legible, instrucciones para acceso desde Safari como web app, actualización cada 30 s solo con la página visible y conexión disponible, limpieza de datos cuando se oculta o pierde conexión y revocación best effort al salir. Vista satelital externa voluntaria de última posición, no rastreo en vivo y no teselas satelitales propias. Pruebas de regresión de recuperación y portal: 6/6 local.
- Compatibilidad: https://developer.android.com/build/releases/gradle-plugin ; https://kotlinlang.org/docs/gradle-configure-project.html . No se cambia el SDK objetivo 36 ni se elimina soporte Android 8+.

## Pendientes concretos de habilitación
- Recuperación por correo ya tiene código y UI. Remitente/dominio verificado y credencial de Resend privada son necesarios; no habilitar envíos ficticios ni sustituir recuperación manual.
- Firebase ya tiene integración y permisos; requiere proyecto de la app, variables de compilación y cuenta de servicio de permiso mínimo en VPS. No registrar secretos en Git. Comprobar con dos teléfonos.
- Gestión comercial y facturación sandbox ya implementadas. Validar operaciones de administración sobre cuentas ficticias y Stripe test; no autorizar cobros reales.
- La versión web es alternativa para iPhone; una app nativa requiere desarrollo y compilación con Xcode/Apple Developer. No afirmar publicación iOS.
- Hardware FMC920/Hologram, CA y TLS preparados según docs/instalacion-fmc920-preflight.md; conexión física, registro de IMEI privado, configuración y lectura real siguen pendientes. No abrir 5028 sin transporte seguro.
- 2FA real: implementado candidato con TOTP, códigos de recuperación y revocación, Android y login web. Sigue deshabilitado; ver docs/verificacion-dos-pasos.md y esperar pruebas de CI, revisión de seguridad, notificación de cambios y validación física. La verificación biométrica local no equivale a MFA.
- No desplegar cambios ni publicar producción hasta pasar aceptación y copia de seguridad.

## Refuerzo del receptor TCP — 21 dic 2026
- Se rechazan bytes no ASCII en el IMEI antes de consultar la BD; una sesión rechazada no puede reintentar otra identificación en la misma conexión.
- Se bloquea la fila de dispositivo con FOR NO KEY UPDATE durante el almacenamiento de cada paquete para coordinar cambios administrativos de estado y reportes concurrentes; no se amplían los privilegios de producción.
- Pruebas locales en sockets reales de loopback con almacenamiento simulado: 9 casos del receptor, además del ensayo TLS y Codec 8/8E. Incluyen fragmentación, paquetes consecutivos, replay, IMEI incorrecto, CRC, tamaño, confirmación tras COMMIT, rollback/reintento, suspensión y falta de fix.
- CI añade prueba de PostgreSQL desechable con el rol restringido, dos conexiones concurrentes y suspensión administrativa. El ensayo del FMC920 con Hologram, la revisión de CI y el despliegue siguen siendo requisitos independientes. Sin cambios al VPS, al firewall, a clientes ni a Google Play.
