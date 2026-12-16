# Telemetría FMC920 — etapa de desarrollo
El decodificador Codec 8/8E conserva velocidad (km/h) y rumbo (grados) cuando la posición es válida. El receptor guarda ambos datos junto a coordenadas, el API privado los devuelve únicamente en sus consultas existentes con autorización por vehículo, y Android los muestra en el mapa. Los registros antiguos y los del teléfono siguen con valores nulos: no se inventa velocidad, rumbo o estado. El movimiento se describe solo para reportes recientes; velocidad cero no significa motor apagado.

## Instalación futura (no ejecutada en producción)
1. Confirmar copia restaurable y esquema de posiciones.
2. Aplicar `backend/sql/position-telemetry.sql` como administrador de PostgreSQL; es aditiva, transaccional y no rellena datos anteriores. Los procesos antiguos siguen funcionando.
3. Instalar receptor y API compatibles tras validar en entorno de prueba.
4. Compilar Android y probar con dos cuentas, datos antiguos y FMC920 real.
Los workflows de restauración quedan solo con ejecución manual para impedir que una fusión de código reinicie el VPS. No abrir el puerto TCP, activar despliegues ni publicar hasta completar pruebas físicas y de privacidad. Ante rollback de código, conservar las columnas nuevas y los datos registrados.

Las alertas por velocidad, geocercas y notificaciones todavía no están implementadas por este cambio.


## Señales AVL I/O
- Codec 8 y 8E: se extraen 239 (ignición), 240 (movimiento), 66 (alimentación externa en mV) y 67 (batería interna en mV). Validar el mapa de identificadores y la configuración de envío en el FMC920 físico antes de habilitar alertas.
- Campos opcionales: ausentes, ambiguos o con ancho inesperado se conservan como desconocidos. Solo se guardan con posición GPS válida por ahora. Los datos históricos no se rellenan artificialmente.
- API autorizada y mapa: muestran los valores del último reporte, no en tiempo real garantizado. La ignición del dispositivo no equivale necesariamente a motor girando.
- Prueba de tramas sintéticas para ambos códecs; pendiente comprobación física (ignición, movimiento, alimentación y batería) y recepción de I/O sin fix GPS. Reglas opt-in de transición de ignición, vigilancia de movimiento y posible remolque: dos muestras válidas consecutivas, primera referencia silenciosa, sin alertas ante datos antiguos o duplicados. No se activa una regla de vigilancia por defecto. Pendiente validación física; no garantiza robo ni motor en marcha.


## Alertas de voltaje (configurables)
- Dos reglas opt-in: alimentación externa baja e interna del GPS baja; umbral entero en mV (100–60000), sin valor predeterminado. Confirmar límites según instalación y mediciones de equipo físico.
- Dos muestras consecutivas válidas bajo umbral disparan aviso; dos muestras por encima del umbral + máximo de 100 mV o 2% confirman recuperación. Si el primer estado confirmado es bajo, se avisa; tras una brecha larga se establece nueva referencia sin inventar transiciones.
- Sin fix GPS válido, señal ausente, lectura caducada o repetida no confirma corte. Diferenciar caída de voltaje de un corte físico o de ausencia de reportes; batería interna del rastreador no es batería de arranque del vehículo.
- El modo de alerta queda desactivado inicialmente en el formulario. Pruebas locales sintéticas, CI y validación física separadas.
