# Candidato de publicación Android

GPS Ecuador obtuvo acceso a producción de Google Play el 15 de diciembre de 2026. Este permiso no equivale a publicación ni aprobación del paquete de una nueva versión.

Se prepara versión candidata 0.2.1, versionCode 5, con nueva identidad visual e icono de inicio. Reemplaza al candidato de desarrollo 0.2.0 (código 4), no publicado. Antes de subir, contrastar que Play Console no tenga ya un código 5 o mayor. Si lo tiene, incrementar el código. El PNG de 512 × 512 en assets/gps-ecuador-play-icon-512.png está listo para configurar por separado la ficha de tienda.

El flujo AAB genera automáticamente un archivo **sin firma** en cambios Android. No se sube a Google Play. En ejecución manual permite firmar únicamente con la clave existente de subida de Play, usando los secretos GPS_UPLOAD_KEYSTORE_BASE64, GPS_UPLOAD_STORE_PASSWORD y GPS_UPLOAD_KEY_PASSWORD, y las variables GPS_UPLOAD_KEY_ALIAS (opcional) y GPS_UPLOAD_CERT_SHA256. La huella debe provenir de la sección Integridad de la aplicación de Google Play (certificado de subida, no certificado de firma de Google). El flujo comprueba la huella del almacén y del AAB firmado. Si falta la clave o no coincide, falla sin crear una clave nueva. Nunca guardar la clave ni contraseñas en Git.

Tras compilar: probar primero el APK en teléfonos físicos y el AAB en prueba interna, verificar la API y el equipo Teltonika, revisar privacidad/datos y permisos, y solo luego presentar a revisión de producción. Los planes de prueba y proveedores no deben activarse sin configuración y validación. No se realiza ningún despliegue automático.

## Validación CI del candidato 0.2.0
- Android debug #49785407079: exitoso; artefacto GPS-Ecuador-Android-debug.
- AAB sin firma #49785407430: exitoso; artefacto GPS-Ecuador-AAB-unsigned. No apto para subir sin firma.
- Backend #49785407100: exitoso, incluyendo restauración de BD sintética.
- La firma con clave existente se completó en el flujo GPS Ecuador Play Bundle #49786034288; API y receptor instalados. Faltan pruebas físicas, cotejo con Play Console y publicación.

AAB firmado: artefacto GPS-Ecuador-Play-signed-AAB (run 49786034288, id 16993617047). Se reutilizó el secreto GPS_KEYSTORE_BASE64 y la contraseña de subida existentes; firma criptográfica verificada. No se ha enviado a Google Play.

## Validación CI del candidato visual 0.2.1
- Logo original conservado por preferencia del propietario (7db6266). 12/12 pruebas JavaScript locales; Android #49934470150 exitoso, AAB sin firma #49934470032 exitoso y Backend #49934477175 exitoso. Pendiente prueba física, firma con clave existente y publicación. No cambia el servidor.
