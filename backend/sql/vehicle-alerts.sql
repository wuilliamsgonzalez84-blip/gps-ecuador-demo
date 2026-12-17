-- Additive migration. Requires the customer accounts/access schema.
BEGIN;
CREATE TABLE IF NOT EXISTS public.vehicle_alert_rules (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
 kind TEXT NOT NULL CHECK (kind IN ('geofence','speed')),
 enabled BOOLEAN NOT NULL DEFAULT true,
 latitude DOUBLE PRECISION,
 longitude DOUBLE PRECISION,
 radius_meters INTEGER,
 limit_kmh INTEGER,
 state JSONB,
 configured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(customer_id,vehicle_id) REFERENCES public.customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE,
 CHECK ((kind='geofence' AND latitude IS NOT NULL AND latitude BETWEEN -90 AND 90
  AND longitude IS NOT NULL AND longitude BETWEEN -180 AND 180
  AND radius_meters IS NOT NULL AND radius_meters BETWEEN 100 AND 50000 AND limit_kmh IS NULL)
  OR (kind='speed' AND latitude IS NULL AND longitude IS NULL AND radius_meters IS NULL
  AND limit_kmh IS NOT NULL AND limit_kmh BETWEEN 10 AND 200)),
 UNIQUE(customer_id,vehicle_id,name)
);
-- Optional; all existing circular zones continue operating 24/7.
ALTER TABLE public.vehicle_alert_rules ADD COLUMN IF NOT EXISTS schedule JSONB;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.vehicle_alert_rules'::regclass AND conname='vehicle_alert_rules_schedule_check') THEN
  ALTER TABLE public.vehicle_alert_rules ADD CONSTRAINT vehicle_alert_rules_schedule_check CHECK(schedule IS NULL OR (kind='geofence' AND jsonb_typeof(schedule)='object'));
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS vehicle_alert_rules_vehicle_idx ON public.vehicle_alert_rules(vehicle_id,id) WHERE enabled;
CREATE TABLE IF NOT EXISTS public.vehicle_alert_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 rule_id BIGINT NOT NULL REFERENCES public.vehicle_alert_rules(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('geofence_enter','geofence_exit','speed_exceeded')),
 recorded_at TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 read_at TIMESTAMPTZ,
 UNIQUE(rule_id,kind,recorded_at)
);
CREATE INDEX IF NOT EXISTS vehicle_alert_events_rule_idx ON public.vehicle_alert_events(rule_id,id DESC);
COMMIT;
