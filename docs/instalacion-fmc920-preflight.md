# FMC920 — preparación para la instalación física (18 de diciembre de 2026)
## Estado y seguridad
El receptor Codec 8/8E existente escucha en 127.0.0.1:5028. No es un endpoint público.
El puente TLS separado en backend/teltonika-tls-bridge.cjs es un candidato; por defecto escucha solo en loopback y no modifica el receptor. Exige certificados y TLS >=1.2. No abrir un puerto público antes de provisionar certificados, verificar firmware, registrar el IMEI autorizado y establecer una política de exposición limitada. TLS de servidor cifra y autentica el servidor ante el dispositivo cuando este valida su certificado; no sustituye autenticación por dispositivo ni convierte el IMEI en secreto fuerte.
- Ejecutar node --test backend/tests/teltonika-tls-bridge-test.cjs y node backend/tests/teltonika-codec-test.cjs.
- Provisión posterior: generar CA y certificado de servidor con SAN DNS del servicio, RSA compatible, proteger claves privadas fuera de Git y nunca entregarlas al cliente. Cargar únicamente el certificado público de la CA en el configurador. Validar compatibilidad del firmware y rotación. Usar un servicio dedicado con mínimos privilegios y límites, enlazado inicialmente a loopback; verificar TLS 1.2, conexión a receptor y rechazo de tráfico sin TLS.
- Si no existe ruta privada Hologram/VPN, evaluar el endpoint TLS dedicado y firewall limitado; no publicar PostgreSQL, API interna ni puerto 5028. No abrir puerto 5528 hasta verificar configuración y autorización operativa. Confirmar que el DNS del nombre usado coincide con el certificado.
- Revisar configuraciones del proveedor sin imprimir claves. Push, recuperación y facturación sandbox no están activados hasta probar su configuración real.

## Laptop Windows y dispositivo
1. Instalar Teltonika Configurator desde el fabricante para el modelo y firmware correctos; conectar por USB con alimentación conforme al manual. Guardar la configuración original en la laptop.
2. Confirmar modelo FMC920 LATAM y firmware; no actualizar firmware automáticamente. Revisar SIM/ICCID y habilitación en Hologram Dashboard, verificar plan y cobertura; colocar SIM con GPS desconectado de alimentación. Mantener números IMEI/ICCID en un canal privado, nunca Git.
3. Configurar APN estándar hologram, usuario y contraseña vacíos si el plan no exige otros valores. Confirmar sesión de datos. Configuración GPRS: protocolo TCP, servidor y puerto TLS confirmados en el VPS (5528 reservado como candidato, aún no operativo de forma pública). Activar TLS y cargar CA pública compatible antes de enviar datos. No usar el puerto 5028 interno.
4. Registrar únicamente el IMEI del equipo autorizado y asignarlo a un vehículo de prueba desde el panel administrativo privado. No usar el IMEI de prueba sintético. No compartir ubicación sin consentimiento.
5. Confirmar en el servidor una trama reconocida, un registro único, coordenadas válidas, hora, velocidad, rumbo, ignición y voltaje cuando el dispositivo los reporte. Revisar reconexión, no duplicación y aislamiento entre cuentas. Registrar solo resultados agregados en Git.
6. Instalar APK de prueba en teléfonos de prueba, no reemplazar la app de Google Play sin respaldo. Probar login/logout, mapa/historial, rutas privadas, alertas y pantalla pequeña. Si todo pasa, verificar firma de subida y versionCode de Play antes de presentar AAB; no publicar automáticamente.

Fuentes oficiales: https://wiki.teltonika-gps.com/view/FMC920_GPRS_settings y https://www.hologram.io/start/ y https://www.hologram.io/blog/three-ways-to-send-data-to-your-cellular-iot-devices/
