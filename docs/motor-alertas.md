# Motor de alertas — primera etapa
Implementado en `backend/lib/alert-engine.cjs`. Los resultados son eventos candidatos, no mensajes enviados al cliente.

- Geocercas circulares de 100 a 50 000 metros, con margen de histéresis de 10–50 m.
- Alerta de exceso de velocidad con límite entre 10 y 200 km/h y rearme 5 km/h por debajo del límite.
- La primera clasificación establece una referencia sin emitir eventos. Dos lecturas consecutivas confirman una transición. Después de más de cinco minutos entre reportes, se restablece la referencia sin inventar cruces.
- Datos sin valor, fuera de orden o demasiado antiguos no generan eventos. La velocidad nula nunca se convierte en cero.
- El algoritmo considera la hora de la ubicación, no la hora de recepción como si fuera la hora de paso. No detecta por sí solo que un GPS dejó de enviar posiciones.

Pruebas: `node --test backend/test/alert-engine.test.cjs`.

## Pendiente antes de activar alertas
1. Persistir preferencias, estado y eventos de forma transaccional y por cliente/vehículo autorizado (con deduplicación y revocación de acceso).
2. Integrar el motor con el receptor de posiciones; comprobar el efecto de retrasos, desconexiones y muestras de GPS reales.
3. Crear API y pantallas Android para administrar geocercas y preferencias, consultar eventos y leerlos.
4. Añadir evaluación periódica de pérdida de señal, notificaciones con consentimiento y horarios de silencio, y pruebas con dos teléfonos. Definir tratamiento de un vehículo que ya excedía el límite al iniciar el monitoreo.
No instalar este cambio en producción ni afirmar que se envían alertas reales hasta completar esos pasos.
