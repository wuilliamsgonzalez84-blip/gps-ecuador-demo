-- Idempotent upgrade from the first vehicle-alerts migration.
BEGIN;
ALTER TABLE public.devices
 ADD COLUMN IF NOT EXISTS last_fresh_fix_at TIMESTAMPTZ,
 ADD COLUMN IF NOT EXISTS last_fresh_report_at TIMESTAMPTZ,
 ADD COLUMN IF NOT EXISTS last_fresh_vehicle_id BIGINT;
ALTER TABLE public.vehicle_alert_rules ADD COLUMN IF NOT EXISTS silence_minutes INTEGER, ADD COLUMN IF NOT EXISTS voltage_limit_mv INTEGER,
 ADD COLUMN IF NOT EXISTS route_points JSONB, ADD COLUMN IF NOT EXISTS route_width_meters INTEGER;
ALTER TABLE public.vehicle_alert_rules
 DROP CONSTRAINT IF EXISTS vehicle_alert_rules_kind_check,
 DROP CONSTRAINT IF EXISTS vehicle_alert_rules_check,
 DROP CONSTRAINT IF EXISTS vehicle_alert_rule_parameters_check;
ALTER TABLE public.vehicle_alert_rules
 ADD CONSTRAINT vehicle_alert_rules_kind_check CHECK (kind IN ('geofence','speed','signal','ignition','watch','tow','external_power','internal_battery','route')),
 ADD CONSTRAINT vehicle_alert_rule_parameters_check CHECK (
 (kind='geofence' AND latitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude IS NOT NULL AND longitude BETWEEN -180 AND 180
  AND radius_meters IS NOT NULL AND radius_meters BETWEEN 100 AND 50000 AND limit_kmh IS NULL AND silence_minutes IS NULL AND voltage_limit_mv IS NULL)
 OR (kind='speed' AND latitude IS NULL AND longitude IS NULL AND radius_meters IS NULL AND limit_kmh IS NOT NULL AND limit_kmh BETWEEN 10 AND 200 AND silence_minutes IS NULL AND voltage_limit_mv IS NULL)
 OR (kind='signal' AND latitude IS NULL AND longitude IS NULL AND radius_meters IS NULL AND limit_kmh IS NULL
  AND silence_minutes IS NOT NULL AND silence_minutes BETWEEN 5 AND 1440 AND voltage_limit_mv IS NULL)
 OR (kind IN ('ignition','watch','tow') AND latitude IS NULL AND longitude IS NULL AND radius_meters IS NULL AND limit_kmh IS NULL AND silence_minutes IS NULL AND voltage_limit_mv IS NULL)
 OR (kind IN ('external_power','internal_battery') AND latitude IS NULL AND longitude IS NULL AND radius_meters IS NULL AND limit_kmh IS NULL AND silence_minutes IS NULL AND voltage_limit_mv IS NOT NULL AND voltage_limit_mv BETWEEN 100 AND 60000)
 OR (kind='route' AND latitude IS NULL AND longitude IS NULL AND radius_meters IS NULL AND limit_kmh IS NULL AND silence_minutes IS NULL AND voltage_limit_mv IS NULL)
 );
ALTER TABLE public.vehicle_alert_rules DROP CONSTRAINT IF EXISTS vehicle_alert_route_parameters_check;
ALTER TABLE public.vehicle_alert_rules ADD CONSTRAINT vehicle_alert_route_parameters_check CHECK (
 CASE WHEN kind='route' THEN route_points IS NOT NULL AND jsonb_typeof(route_points)='array' AND jsonb_array_length(route_points) BETWEEN 2 AND 60 AND route_width_meters IS NOT NULL AND route_width_meters BETWEEN 100 AND 5000
 ELSE route_points IS NULL AND route_width_meters IS NULL END
 );
ALTER TABLE public.vehicle_alert_events DROP CONSTRAINT IF EXISTS vehicle_alert_events_kind_check;
ALTER TABLE public.vehicle_alert_events ADD CONSTRAINT vehicle_alert_events_kind_check
 CHECK (kind IN ('geofence_enter','geofence_exit','speed_exceeded','gps_report_missing','gps_report_restored','ignition_on','ignition_off','watch_movement','possible_tow','external_voltage_low','external_voltage_restored','gps_battery_low','gps_battery_restored','route_deviation','route_restored'));
CREATE INDEX IF NOT EXISTS vehicle_alert_signal_rules_idx ON public.vehicle_alert_rules(id) WHERE kind='signal' AND enabled;
COMMIT;
