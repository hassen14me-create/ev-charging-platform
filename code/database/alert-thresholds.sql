-- Excerpt: configurable alert thresholds and one edge-triggered alert.
--
-- Trimmed and generalized: threshold values are omitted. It shows the design
-- and is not a runnable migration.
--
-- Problem: the alert triggers had every threshold hardcoded in their function
-- bodies, and the numbers had been tuned for the simulator's fictional electrical
-- model, not real mains power. Changing a threshold meant writing a migration.
--
-- Fix: a one-row configuration table the triggers read. From then on, tuning a
-- threshold is a plain UPDATE: no migration, no redeploy.
--
-- The singleton pattern (a boolean primary key that defaults to true, plus a
-- check constraint) guarantees exactly one row can ever exist, so every
-- trigger can read it without a WHERE clause or LIMIT.

create table public.alert_thresholds (
  singleton            boolean primary key default true,
  voltage_critical_low numeric not null,
  ecu_temp_warning     numeric not null,
  ecu_temp_critical    numeric not null,
  cabinet_temp_warning numeric not null,
  cabinet_temp_critical numeric not null,
  updated_at           timestamptz not null default now(),
  constraint alert_thresholds_singleton check (singleton)
);

alter table public.alert_thresholds enable row level security;

-- Edge-triggered and context-aware, scoped per PORT:
--   * charging: critical when voltage CROSSES below the floor
--   * idle:     critical when power appears where nothing is plugged in
--               (a possible stuck relay)
-- "Crosses" means the old value was on one side and the new on the other, so a
-- port reporting every few seconds raises one alert per event, not hundreds.

create or replace function public.check_voltage_alert()
returns trigger
language plpgsql
set search_path to 'public'
as $$
declare
  v_charging boolean;
  v_floor numeric;
begin
  select voltage_critical_low into v_floor from alert_thresholds where singleton;

  -- Scoped to THIS port. Scoped to the location, a car charging on one port
  -- would hide a fault on the idle sibling.
  select exists (
    select 1 from sessions where port_id = new.id and status = 'active'
  ) into v_charging;

  if v_charging then
    if new.voltage < v_floor and coalesce(old.voltage, v_floor) >= v_floor then
      insert into alerts (type, severity, port_id, title, message)
      values ('station_error', 'critical', new.id,
              'Low voltage while charging',
              'Voltage fell below the critical floor during an active session.');
    end if;
  else
    -- was off before, is not off now
    if coalesce(old.voltage, 0) = 0 and coalesce(old.amperage, 0) = 0
       and not (coalesce(new.voltage, 0) = 0 and coalesce(new.amperage, 0) = 0) then
      insert into alerts (type, severity, port_id, title, message)
      values ('station_error', 'critical', new.id,
              'Power present while idle',
              'Output detected with no active session. Possible stuck contactor.');
    end if;
  end if;

  return new;
end;
$$;
