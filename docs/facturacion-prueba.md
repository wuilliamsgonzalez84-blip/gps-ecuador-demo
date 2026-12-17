# Facturación mensual — exclusivamente de prueba

El módulo crea suscripciones recurrentes de prueba mediante Stripe Checkout alojado; usa el importe USD registrado por el administrador. No recoge tarjetas en la app ni cambia el plan de servicio real. Se exige consentimiento explícito y se comprueba el precio. La pantalla de retorno no confirma pagos; solo eventos firmados del proveedor registran estado y facturas de prueba.

## Activación opcional
- Desactivado de forma predeterminada. Configurar únicamente una cuenta de prueba Stripe, con un secreto de webhook de prueba y una clave de prueba (sk_test_ o rk_test_).
- En el VPS, crear /etc/gps-ecuador/billing-test.env con permisos 0600 y variables GPS_STRIPE_TEST_KEY y GPS_STRIPE_TEST_WEBHOOK_SECRET. No incluir claves en Git ni en la APK.
- En Stripe, configurar el webhook de prueba HTTPS a https://api.gpsecuadorpro.com/api/customer/billing/webhook, versión 2025-03-31.basil, para checkout.session.completed, checkout.session.expired, invoice.paid, invoice.payment_failed y customer.subscription.deleted.
- Reiniciar el servicio de API después de aplicar migraciones y configurar secretos. Usar exclusivamente datos de tarjeta de prueba. Verificar cobro simulado, facturas, repetición del webhook, cancelación y aislamiento entre cuentas.

No se ha conectado una cuenta real ni se han realizado cobros. Antes de cualquier uso comercial se requieren aprobación del proveedor/negocio, política de cancelación, revisión fiscal y de términos, conciliación de eventos fuera de orden y sesiones pendientes, pruebas con sandbox real, reembolsos y revisión de seguridad. No sustituir claves de prueba por claves reales: el código las rechaza deliberadamente.
