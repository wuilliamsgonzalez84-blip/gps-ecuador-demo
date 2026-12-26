# Registro de clientes y acceso por mensualidad

## Antes de habilitar
- Aplicar la migración aditiva `backend/sql/paid-plans.sql` como administrador de PostgreSQL (en la restauración integral ya se aplica vía commercial.sql).
- Actualizar API privada, receptor y archivos web mediante el procedimiento de despliegue con copia de seguridad. El receptor realiza comprobaciones de pertenencia al plan sin recibir acceso al token de compra.
- Configurar el correo transaccional: `RECOVERY_EMAIL_API_KEY`, `RECOVERY_EMAIL_FROM` (remitente del dominio verificado). Probar el envío real al propietario y la recuperación. Solo entonces `GPS_COMMERCIAL_SIGNUP_ENABLED=yes`. Por defecto desactivado. No registrar ninguna clave en Git.
- Activar Stripe y Google Play únicamente cuando estén creadas y verificadas las cuentas de cobros y los productos. Consultar cobros-comerciales.md. Probar compra/renovación/cancelación con los entornos de prueba oficiales antes de publicar.
- Confirmar privacidad, términos comerciales, gestión de cuenta/borrado y consentimiento de rastreo antes del lanzamiento general.

## Flujo
1. Desde la app o portal, el cliente solicita crear su cuenta con su propio correo. La API devuelve una respuesta genérica; solo si se crea la cuenta se envía un código de un solo uso de 30 minutos. El código se guarda como hash, no como texto.
2. El cliente utiliza el flujo existente de activación para elegir su contraseña. Si el correo falla o vence el código, puede solicitar recuperación. No se convierte una cuenta anterior en comercial ni se asignan vehículos automáticamente.
3. Inicia sesión y elige plan. La elegibilidad de compras no significa que haya pagado. La API habilita el acceso únicamente tras un pedido activo, verificado por el proveedor y no vencido. Un pago pendiente, expirado o atrasado no da acceso.
4. El administrador instala/registra el GPS y asigna el vehículo al cliente. La asignación nueva requiere mensualidad vigente y respeta el límite. Elegir un plan inferior exige liberar los vehículos excedentes antes de cobrar. No se borra GPS ni telemetría por impago.
5. Ruta Esencial: un vehículo, mapa, historial y ubicación compartida; Centinela: un vehículo, lo anterior más alertas, diagnóstico, centro de control y notificaciones; Flota Élite: cinco vehículos, lo anterior más flotas, mantenimiento, conductores y reportes. Los miembros autorizados pueden ver la flota vigente del propietario sin comprar otro plan.
6. Las cuentas preexistentes y probadores mantienen sus permisos anteriores. El administrador puede consultar el estado de las cuentas comerciales, correos pendientes y vehículos. Los registros nuevos se someten a estas reglas; desde Administración se puede convertir expresamente una cuenta individual activada al habilitar compras con límites. No hacerlo para probadores ni clientes anteriores sin revisar condiciones.
7. Un cliente administrado con mensualidad vencida conserva acceso a cuenta, facturación, soporte y eliminación de configuraciones; las consultas de rastreo y nuevas alertas/reportes se bloquean. No se detiene el receptor ni se eliminan sus datos. El pago y la instalación no son lo mismo.

## Validaciones
Pruebas de funciones de acceso y capacidad, y una prueba de extremo a extremo con PostgreSQL desechable: creación, código, login, pago simulado por fixture, límite, funciones, vencimiento, aislamiento. Ninguna prueba cobra dinero. Las banderas permanecen apagadas hasta la revisión de proveedores y correo.
