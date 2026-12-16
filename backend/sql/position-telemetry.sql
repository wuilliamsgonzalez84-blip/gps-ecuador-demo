-- Apply before installing the new receiver and customer API. No backfill: old telemetry is unknown.
BEGIN;
ALTER TABLE public.positions
 ADD COLUMN IF NOT EXISTS speed_kmh INTEGER CHECK (speed_kmh >= 0 AND speed_kmh < 65535),
 ADD COLUMN IF NOT EXISTS heading_degrees INTEGER CHECK (heading_degrees >= 0 AND heading_degrees < 360);
COMMIT;
