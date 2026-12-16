# GPS Ecuador 0.2.2 — actividad, diagnóstico y agenda

Incremento de la rama de mejoras sobre 0.2.1. Sin cambios en logo, mapa,
alertas existentes, autenticación, almacenamiento o infraestructura de producción.

## Nuevas funciones

- Bitácora estimada de viajes basada en dos o más tramos de movimiento válidos.
  Utiliza el mismo filtro que el reporte existente: hasta 5 min entre posiciones,
  descarte de velocidades geométricas mayores a 180 km/h y ruido inferior a 10 m;
  movimiento >5 km/h. Una pausa observada de 120 s cierra el viaje. Los límites
  incompletos se señalan, sin unir saltos ni atribuir trayectos a personas.
  Distancia solo de tramos identificados en movimiento; no equivale al odómetro.
- Actividad diaria, en zona horaria del teléfono, con días sin muestra omitidos
  y tramos asignados a la fecha local de inicio. Redondeos por día independientes.
- Comparación manual de dos períodos consecutivos de 1, 7 o 30 días, sin
  interpretar diferencias como rendimiento cuando falta cobertura. Muestra
  proporción temporal observada, no disponibilidad real de la red.
- Diagnóstico de las últimas 24 h: edad del reporte, cantidad de posiciones
  válidas, intervalos omitidos, encendido, movimiento y voltajes reportados.
  No se infiere cobertura celular, desconexión física ni telemetría ausente.
- Agenda: plantillas de matrícula, seguro y revisión técnica que reutilizan
  recordatorios por fecha existentes; no se duplican datos ni se promete una
  notificación automática de vencimiento que aún no esté configurada.
- Guía de primeros pasos dentro del menú de herramientas.

## Contrato y seguridad

Se amplía GET /api/customer/trip-summary con el parámetro opcional tz (zona
IANA; UTC por defecto), daily, trips, tripCount, tripsLimited, detailsPartial y
latestReport, conservando campos existentes. Se mantiene autorización por
vehículo en servidor y rango máximo de 31 días/10.000 posiciones. Se muestran
como máximo 200 viajes del conjunto consultado. latestReport corresponde al
último punto válido incluido en el conjunto, no al último dispositivo conectado;
si se alcanza el límite de posiciones, la pantalla no confirma actualidad.
No hay migración adicional: se reutilizan columnas de telemetría ya instaladas.
La app indica cuándo el servidor todavía no ofrece el nuevo contrato.
No se modifican los registros privados ni se agregan nuevos permisos.

## Pendientes reales (no marcados como implementados)

- Campo: FMC920 con SIM Hologram, recepción, lat/lon, encendido, voltajes,
  frecuencia y alertas, confirmar compatibilidad de IO. No hay puntuación
  de conducción hasta validar telemetría adecuada (frenadas/aceleración).
- Geocercas programadas, asignación de conductores con historial de vigencia,
  envío periódico de reportes con consentimiento y entrega comprobada.
- Portal web privado completo, gestión de incidencias de soporte y referidos.
- Publicación iOS y validación de planes comerciales/pagos; requieren
  cuentas, configuración de proveedores y pruebas separadas.
- Validar entrega real de Firebase y correo, firma de la nueva AAB y publicación
  mediante Play Console. Integrar nuevo backend solo después de las verificaciones.

Pruebas añadidas: preservación de la estimación existente, parada confirmada,
saltos de datos, límites parciales, recorrido insuficiente, fechas locales,
telemetría nula/false/0 y límite de listado. Se requieren CI y prueba en teléfono.
