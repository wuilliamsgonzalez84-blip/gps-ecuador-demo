# Telemetría FMC920 — etapa de desarrollo
El decodificador Codec 8/8E conserva velocidad (km/h) y rumbo (grados) cuando la posición es válida. El receptor guarda ambos datos junto a coordenadas, el API privado los devuelve únicamente en sus consultas existentes con autorización por vehículo, y Android los muestra en el mapa. Los registros antiguos y los del teléfono siguen con valores nulos: no se inventa velocidad, rumbo o estado. El movimiento se describe solo para reportes recientes; velocidad cero no significa motor apagado.

## Instalación futura (no ejecutada en producción)
1. Confirmar copia restaurable y esquema de posiciones.
2. Aplicar `backend/sql/position-telemetry.sql` como administrador de PostgreSQL; es aditiva, transaccional y no rellena datos anteriores. Los procesos antiguos siguen funcionando.
3. Instalar receptor y API compatibles tras validar en entorno de prueba.
4. Compilar Android y probar con dos cuentas, datos antiguos y FMC920 real.
Los workflows de restauración quedan solo con ejecución manual para impedir que una fusión de código reinicie el VPS. No abrir el puerto TCP, activar despliegues ni publicar hasta completar pruebas físicas y de privacidad. Ante rollback de código, conservar las columnas nuevas y los datos registrados.

Las alertas por velocidad, geocercas y notificaciones todavía no están implementadas por este cambio.
