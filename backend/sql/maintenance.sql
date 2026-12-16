BEGIN;
CREATE TABLE IF NOT EXISTS public.vehicle_maintenance (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 due_date DATE,
 due_odometer_km INTEGER CHECK(due_odometer_km BETWEEN 0 AND 9999999),
 current_odometer_km INTEGER CHECK(current_odometer_km BETWEEN 0 AND 9999999),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500),
 completed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(customer_id,vehicle_id) REFERENCES public.customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE,
 CHECK(due_date IS NOT NULL OR due_odometer_km IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS vehicle_maintenance_customer_idx ON public.vehicle_maintenance(customer_id,id DESC);
COMMIT;
