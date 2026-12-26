# GPS Ecuador Pro · lanzamiento comercial 0.3.0

## Catálogo aprobado
| Producto Google Play | Plan base | Precio USD mensual | Vehículos |
|---|---|---:|---:|
| ruta_esencial | monthly | 7.99 | 1 |
| centinela_360 | monthly | 10.99 | 1 |
| flota_elite_5 | monthly | 42.45 | 5 |

Equipo, instalación y SIM/datos móviles no incluidos. Flotas de más de 5 por cotización. Google Play muestra el precio localizado definitivo antes de cobrar; configurar Ecuador y Estados Unidos. No crear ofertas gratuitas ni descuentos hasta que estén implementados y validados.

## Estado de implementación
- App: usa Google Play Billing para las compras. Obtiene los detalles oficiales del producto y confirma vía API de Google. No abre Stripe desde la app.
- Web: compra recurrente mediante Stripe Checkout en el portal privado; gestión de renovación mediante Stripe Customer Portal. La página de retorno no demuestra un pago.
- Se excluyen probadores compartidos, administrador y cuentas no activadas. El cliente puede solicitar registro individual y verificar correo cuando se habilita el registro; el administrador también puede convertir expresamente una cuenta individual activada desde Clientes.
- Registro de órdenes verificadas por proveedor, estado y fecha. Solo una orden actual por cliente, aunque cambie de canal. Sin datos de tarjetas en la aplicación.
- Una compra confirmada por el proveedor habilita automáticamente las funciones correspondientes en las cuentas comerciales administradas; todavía se necesita provisionar e instalar el GPS y asignar los vehículos. La API exige mensualidad vigente y limita nuevas asignaciones al plan; conserva datos y acceso a soporte/facturación al vencer. Los probadores y las cuentas anteriores no convertidas conservan sus permisos.
- No se admiten compras de prueba de Google Play como pagos reales. Stripe de prueba usa el módulo anterior. El flujo real se mantiene apagado hasta completar validación.

## Habilitación (no hacer hasta confirmar cuentas comerciales)
1. Crear y verificar perfil de pagos/merchant en Play Console y Stripe; completar identidad, cuenta bancaria, política de reembolso, términos de suscripción, impuestos y atención al cliente.
2. En Play Console, configurar las tres suscripciones con el plan base mensual autorrenovable, precios y países anteriores. Crear una cuenta de servicio con permisos mínimos para consultar y gestionar compras. Guardar GPS_PLAY_SERVICE_ACCOUNT_JSON y una clave estable AES de 32 bytes en GPS_PLAY_TOKEN_KEY en el servidor; nunca en GitHub público, APK, chat o logs. Probar con licencia de Google Play en un entorno separado sin conceder servicios reales. Configurar una cola RTDN con autenticación o validar la reconciliación periódica ante caída y renovación antes de operar.
3. Stripe: verificar la cuenta y configurar Customer Portal para permitir cancelación de renovación, historial de facturas y método de pago, sin cambios de producto. Configurar webhook HTTPS /api/customer/paid-plans/stripe/webhook, eventos checkout.session.completed, checkout.session.expired, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, invoice.paid, invoice.payment_failed, invoice.voided. Guardar GPS_STRIPE_LIVE_KEY y GPS_STRIPE_LIVE_WEBHOOK_SECRET únicamente en servidor. Validar primero en sandbox con un despliegue separado.
4. Migrar PostgreSQL de manera aditiva con backend/sql/commercial.sql o backend/sql/paid-plans.sql después de un respaldo verificado. Instalar backend; mantener GPS_PAID_STRIPE_ENABLED=no y GPS_PAID_PLAY_ENABLED=no inicialmente. Confirmar rutas de salud, autenticación, catálogo y compras deshabilitadas.
5. Verificar compilación Android y probar AAB firmado en prueba cerrada, con cuentas individuales, sin modificar países ni probadores existentes. El acceso a producción fue aprobado por Google Play el 15 de diciembre de 2026; eso no equivale a publicar ni a verificar el perfil de pagos. No publicar hasta completar los controles comerciales.
6. Habilitar canales solo tras pruebas de proveedor, confirmación explícita de términos/impuestos y autorización del titular. Para cada cliente: activar el registro por correo tras verificar el proveedor; el cliente solicita su código, activa contraseña y contrata. El administrador puede habilitar compras en una cuenta individual creada manualmente, aplicando límites de plan; no habilitar la cuenta compartida.
7. Realizar una compra real autorizada de extremo a extremo (no realizar automáticamente ni usar una tarjeta sin consentimiento): confirmar recibo, estado, renovación, cancelación, prueba de salida de sesión y que otro cliente no pueda apropiarse del token. Revisar los ingresos en cada panel. Verificar que no hay cobros dobles.
8. Conciliar pagos y activar GPS/software según el plan. El panel de administración muestra órdenes, no datos de tarjeta. Mantener procedimiento de soporte para compras abandonadas/pendientes y cambios de plan; no repetir el cobro a ciegas.

## Limitaciones del primer piloto
El alta autoservicio y los controles de acceso por mensualidad están implementados en la rama comercial; el alta permanece deshabilitada hasta configurar y probar correo. No incluye cambio de plan prorrateado, impuestos automáticos configurados ni integración RTDN desplegada. La reconciliación periódica consulta compras ya registradas; la restauración de compras Play es necesaria si el cliente cerró la app antes de confirmar. No cobrar hasta completar las comprobaciones anteriores. El estado de una mensualidad no afirma que un equipo esté instalado o transmitiendo.

Consulta [Registro y acceso comercial](registro-y-acceso-comercial.md) para permisos, migraciones, configuración y validaciones.
