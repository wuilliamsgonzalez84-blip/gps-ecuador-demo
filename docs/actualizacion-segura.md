# Actualización segura del servidor GPS Ecuador Pro

La actualización de API prepara una copia local, instala dependencias desde package-lock.json y comprueba la sintaxis antes de cambiar la versión que atiende solicitudes. No se utiliza como restauración de datos histórica.

- Un único bloqueo de instalación compartido entre actualizaciones de API y receptor evita que ambos procesos modifiquen la base a la vez.
- El instalador conserva customer.env existente y los archivos opcionales de proveedores; copia el directorio de API y unidad systemd, y crea un respaldo PostgreSQL en formato custom, con índice de archivo y sumas SHA-256.
- Las copias se mantienen únicamente en /var/backups/gps-ecuador, en directorios accesibles por root. Contienen datos privados; no subir a GitHub ni adjuntar a logs. La copia local no protege ante pérdida completa del VPS. Guardar una copia externa cifrada por canal autorizado antes de un lanzamiento comercial; verificar espacio y aplicar política de retención manual.
- La actualización cambia de versión después de preparar código y migraciones. Si la nueva API falla los controles, intenta volver a poner la versión de código y unidad anteriores; verifica el estado de la API. Los cambios aditivos de esquema **no** se revierten automáticamente ni se restaura la base encima de datos recientes. Si la conexión cae a mitad del cambio, revisar directorios temporales, servicio y copia antes de reintentar.
- El receptor conserva su configuración de red existente; su instalación es independiente. No se abre ningún puerto nuevo con este cambio.
- La prueba CI usa una BD sintética, exporta y restaura en otra BD de prueba y comprueba contenidos y permisos. Nunca apunta al servidor real.

Antes de ejecutar: comprobar CI, identidad SSH conocida, espacio disponible, disponibilidad de API y copia externa; aprobar una ventana de mantenimiento. Después: verificar API HTTPS, autenticación con dos cuentas de prueba y consultas al receptor. No activar cobros reales ni cambiar configuración Firebase/correo automáticamente.

El flujo manual de actualización ofrece dos modos: `verify` (predeterminado, inspección de disponibilidad, base local y espacio sin cambios) y `deploy` (aplica la actualización). Usar primero `verify` desde la rama que contiene estas protecciones; no ejecutar una revisión antigua del instalador.

## Ejecución real del 16 de diciembre de 2026
Preflight #49786034286, respaldo cifrado y restauración #49786121892, API #49786206775 y receptor #49786330741 exitosos. El receptor también conservó su unidad y realizó copia verificada del código; posición sintética y prueba concurrente de 20 dispositivos #49786473268 aprobadas. Las pruebas eliminaron únicamente sus propios registros sintéticos. Los flujos extraordinarios de una ejecución quedaron retirados; el modo manual de API vuelve a verificar por defecto.
