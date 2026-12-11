alter table public.tickets add column if not exists service_day date;
update public.tickets
set service_day = ((coalesce(created_at, now()) at time zone 'America/El_Salvador')::date)
where service_day is null;
alter table public.tickets alter column service_day set default ((now() at time zone 'America/El_Salvador')::date);
alter table public.tickets alter column service_day set not null;
alter table public.tickets drop constraint if exists tickets_queue_ticket_number_key;
alter table public.tickets drop constraint if exists tickets_queue_ticket_code_key;
create unique index if not exists tickets_queue_day_ticket_number_key on public.tickets (queue_id, service_day, ticket_number);
create unique index if not exists tickets_queue_day_ticket_code_key on public.tickets (queue_id, service_day, ticket_code);

create or replace function public.create_atomic_ticket(
  p_queue_id uuid,
  p_customer_name text,
  p_user_lat double precision default null,
  p_user_lng double precision default null
)
returns public.tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_queue public.queues%rowtype;
  v_ticket public.tickets%rowtype;
  v_number integer;
  v_service_day date;
  v_daily_max integer;
  v_local_time time;
  v_haversine_a double precision;
  v_distance_meters double precision;
begin
  if p_customer_name is null or length(btrim(p_customer_name)) = 0 then
    raise exception 'El nombre del cliente es obligatorio.' using errcode = '22023';
  end if;

  select q.* into v_queue from public.queues q where q.id = p_queue_id for update;
  if not found then
    raise exception 'La fila no existe.' using errcode = 'P0002';
  end if;
  if v_queue.is_open is distinct from true then
    raise exception 'La fila está cerrada.' using errcode = '55000';
  end if;

  v_local_time := (now() at time zone 'America/El_Salvador')::time;
  if v_queue.opens_at <= v_queue.closes_at then
    if v_local_time < v_queue.opens_at or v_local_time > v_queue.closes_at then
      raise exception 'Fuera del horario de atención de esta fila' using errcode = '55000';
    end if;
  elsif v_local_time < v_queue.opens_at and v_local_time > v_queue.closes_at then
    raise exception 'Fuera del horario de atención de esta fila' using errcode = '55000';
  end if;

  if v_queue.enforce_geofence is true and v_queue.lat is not null and v_queue.lng is not null then
    if p_user_lat is null or p_user_lng is null then
      raise exception 'Debes compartir tu ubicación para tomar turno.' using errcode = '22023';
    end if;
    if p_user_lat < -90 or p_user_lat > 90 or p_user_lng < -180 or p_user_lng > 180 then
      raise exception 'Las coordenadas de ubicación no son válidas.' using errcode = '22023';
    end if;
    v_haversine_a := power(sin(radians(p_user_lat - v_queue.lat) / 2), 2)
      + cos(radians(v_queue.lat)) * cos(radians(p_user_lat))
      * power(sin(radians(p_user_lng - v_queue.lng) / 2), 2);
    v_distance_meters := 2 * 6371000
      * asin(sqrt(least(1::double precision, greatest(0::double precision, v_haversine_a))));
    if v_distance_meters > coalesce(v_queue.radius_meters, 500) then
      raise exception 'Debes estar a menos de 500 metros del establecimiento para tomar turno' using errcode = '22023';
    end if;
  end if;

  v_service_day := (now() at time zone 'America/El_Salvador')::date;
  select max(t.ticket_number) into v_daily_max
  from public.tickets t where t.queue_id = v_queue.id and t.service_day = v_service_day;
  v_number := coalesce(v_daily_max, 0) + 1;

  update public.queues set last_ticket_seq = v_number where id = v_queue.id returning last_ticket_seq into v_number;
  insert into public.tickets (queue_id, service_day, ticket_number, ticket_code, customer_name, status)
  values (v_queue.id, v_service_day, v_number, 'T-' || lpad(v_number::text, 3, '0'), btrim(p_customer_name), 'waiting')
  returning * into v_ticket;
  return v_ticket;
end;
$$;

revoke all on function public.create_atomic_ticket(uuid, text, double precision, double precision) from public;
grant execute on function public.create_atomic_ticket(uuid, text, double precision, double precision) to anon, authenticated;

create or replace function public.close_queue_day(p_queue_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_queue public.queues%rowtype;
  v_affected integer;
begin
  select q.* into v_queue from public.queues q where q.id = p_queue_id for update;
  if not found then
    raise exception 'La fila no existe.' using errcode = 'P0002';
  end if;
  if v_queue.owner_id is distinct from auth.uid() then
    raise exception 'No tienes permiso para cerrar esta jornada.' using errcode = '42501';
  end if;

  update public.tickets set status = 'no_show', completed_at = now()
  where queue_id = p_queue_id and status in ('waiting', 'called');
  get diagnostics v_affected = row_count;

  update public.queues set is_open = false, last_ticket_seq = 0 where id = p_queue_id;
  return v_affected;
end;
$$;

revoke all on function public.close_queue_day(uuid) from public, anon;
grant execute on function public.close_queue_day(uuid) to authenticated;
