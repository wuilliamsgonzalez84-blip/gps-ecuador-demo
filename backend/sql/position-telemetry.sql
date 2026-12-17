-- Apply before installing the new receiver and customer API. No backfill: old telemetry is unknown.
BEGIN;
ALTER TABLE public.positions
 ADD COLUMN IF NOT EXISTS speed_kmh INTEGER CHECK (speed_kmh >= 0 AND speed_kmh < 65535),
 ADD COLUMN IF NOT EXISTS heading_degrees INTEGER CHECK (heading_degrees >= 0 AND heading_degrees < 360);
ALTER TABLE public.positions
 ADD COLUMN IF NOT EXISTS ignition_on BOOLEAN,
 ADD COLUMN IF NOT EXISTS movement_detected BOOLEAN,
 ADD COLUMN IF NOT EXISTS external_mv INTEGER CHECK (external_mv >= 0 AND external_mv < 65535),
 ADD COLUMN IF NOT EXISTS internal_mv INTEGER CHECK (internal_mv >= 0 AND internal_mv < 65535);
COMMIT;
