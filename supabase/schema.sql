-- QueueZero: base inicial para Supabase. Puede volver a ejecutarse sin duplicar objetos.
create extension if not exists pgcrypto;

create table if not exists public.queues (
  id uuid primary key default gen_random_uuid(),
  -- Diseño actual: una fila por anfitrión. /dashboard usa maybeSingle() y no tiene selector de filas.
  owner_id uuid not null unique references auth.users (id) on delete cascade,
  slug text not null unique,
  business_name text not null,
  description text,
  logo_url text,
  lat double precision,
  lng double precision,
  radius_meters integer default 500,
  enforce_geofence boolean default true,
  opens_at time not null default '08:00',
  closes_at time not null default '18:00',
  last_ticket_seq integer default 0,
  is_open boolean default true,
  created_at timestamptz default now()
);

create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid not null references public.queues (id) on delete cascade,
  service_day date not null default ((now() at time zone 'America/El_Salvador')::date),
  ticket_number integer not null,
  ticket_code text not null,
  customer_name text not null,
  status text not null check (status in ('waiting', 'called', 'completed', 'no_show')),
  created_at timestamptz default now(),
  called_at timestamptz,
  completed_at timestamptz,
  call_alerted_at timestamptz
);

alter table public.tickets add column if not exists call_alerted_at timestamptz;

-- Números y códigos vuelven a empezar por jornada, manteniendo su unicidad dentro de cada fecha.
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

create index if not exists tickets_queue_created_at_idx on public.tickets (queue_id, created_at);
create index if not exists tickets_queue_status_idx on public.tickets (queue_id, status);

alter table public.queues enable row level security;
alter table public.tickets enable row level security;

drop policy if exists "Anyone can read queues" on public.queues;
create policy "Anyone can read queues" on public.queues
  for select to anon, authenticated using (true);

drop policy if exists "Owners can create their queue" on public.queues;
create policy "Owners can create their queue" on public.queues
  for insert to authenticated with check ((select auth.uid()) = owner_id);

drop policy if exists "Owners can update their queue" on public.queues;
create policy "Owners can update their queue" on public.queues
  for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "Anyone can read tickets" on public.tickets;
drop policy if exists "Valid queue tickets are readable" on public.tickets;
create policy "Valid queue tickets are readable" on public.tickets
  for select to anon, authenticated
  using (exists (
    select 1
    from public.queues q
    where q.id = tickets.queue_id
      and q.slug is not null
      and length(btrim(q.slug)) > 0
  ));

drop policy if exists "Queue owners can update tickets" on public.tickets;
create policy "Queue owners can update tickets" on public.tickets
  for update to authenticated
  using (exists (
    select 1 from public.queues q
    where q.id = tickets.queue_id and q.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.queues q
    where q.id = tickets.queue_id and q.owner_id = (select auth.uid())
  ));

comment on policy "Valid queue tickets are readable" on public.tickets is
  'Public Postgres Changes are retained for client and kiosk views. App selects must filter by queue_id. RLS cannot enforce that a request includes a query filter.';

-- RLS controls row visibility, not whether a PostgREST request included a queue_id filter.
-- Keep every application ticket query scoped to one known queue; this policy rejects tickets
-- without a valid public queue and the UPDATE policy above restricts mutations to its owner.

grant select on public.queues, public.tickets to anon, authenticated;
grant insert, update on public.queues to authenticated;
grant update on public.tickets to authenticated;

-- SECURITY DEFINER permite crear tickets sin abrir INSERT directo sobre tickets.
-- La zona horaria operativa es America/El_Salvador.
drop function if exists public.create_atomic_ticket(uuid, text);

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

  select q.* into v_queue
  from public.queues q
  where q.id = p_queue_id
  for update;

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
    -- También admite horarios que cruzan la medianoche, por ejemplo 22:00–06:00.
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
  from public.tickets t
  where t.queue_id = v_queue.id and t.service_day = v_service_day;
  v_number := coalesce(v_daily_max, 0) + 1;

  update public.queues
  set last_ticket_seq = v_number
  where id = v_queue.id
  returning last_ticket_seq into v_number;

  insert into public.tickets (queue_id, service_day, ticket_number, ticket_code, customer_name, status)
  values (v_queue.id, v_service_day, v_number, 'T-' || lpad(v_number::text, 3, '0'), btrim(p_customer_name), 'waiting')
  returning * into v_ticket;

  return v_ticket;
end;
$$;

revoke all on function public.create_atomic_ticket(uuid, text, double precision, double precision) from public;
grant execute on function public.create_atomic_ticket(uuid, text, double precision, double precision) to anon, authenticated;

-- Cierra el ticket actual y llama al siguiente, serializando operaciones por fila.
create or replace function public.advance_queue_ticket(
  p_queue_id uuid,
  p_current_ticket_id uuid default null,
  p_resolution text default 'completed'
)
returns table (
  resolved_ticket public.tickets,
  called_ticket public.tickets
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_queue public.queues%rowtype;
  v_resolved_ticket public.tickets%rowtype;
  v_called_ticket public.tickets%rowtype;
  v_next_ticket_id uuid;
begin
  if p_resolution is null or p_resolution not in ('completed', 'no_show') then
    raise exception 'La resolución debe ser completed o no_show.' using errcode = '22023';
  end if;

  select q.* into v_queue
  from public.queues q
  where q.id = p_queue_id
  for update;

  if not found then
    raise exception 'La fila no existe.' using errcode = 'P0002';
  end if;
  if v_queue.owner_id is distinct from auth.uid() then
    raise exception 'No tienes permiso para gestionar esta fila.' using errcode = '42501';
  end if;

  if p_current_ticket_id is not null then
    update public.tickets t
    set status = p_resolution,
        completed_at = now()
    where t.id = p_current_ticket_id
      and t.queue_id = p_queue_id
      and t.status = 'called'
    returning t.* into v_resolved_ticket;

    if not found then
      raise exception 'El ticket actual no existe o ya no está en atención.' using errcode = 'P0002';
    end if;
  elsif exists (
    select 1
    from public.tickets t
    where t.queue_id = p_queue_id and t.status = 'called'
  ) then
    raise exception 'Ya hay un ticket en atención.' using errcode = '55000';
  end if;

  select t.id into v_next_ticket_id
  from public.tickets t
  where t.queue_id = p_queue_id and t.status = 'waiting'
  order by t.ticket_number asc
  limit 1
  for update;

  if v_next_ticket_id is not null then
    update public.tickets t
    set status = 'called',
        called_at = now()
    where t.id = v_next_ticket_id
      and t.queue_id = p_queue_id
      and t.status = 'waiting'
    returning t.* into v_called_ticket;
  end if;

  resolved_ticket := v_resolved_ticket;
  called_ticket := v_called_ticket;
  return next;
  return;
end;
$$;

revoke all on function public.advance_queue_ticket(uuid, uuid, text) from public, anon;
grant execute on function public.advance_queue_ticket(uuid, uuid, text) to authenticated;

-- Finaliza los turnos pendientes, cierra la fila y deja listo el contador para la siguiente jornada.
create or replace function public.close_queue_day(p_queue_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_queue public.queues%rowtype;
  v_affected integer;
begin
  select q.* into v_queue
  from public.queues q
  where q.id = p_queue_id
  for update;

  if not found then
    raise exception 'La fila no existe.' using errcode = 'P0002';
  end if;
  if v_queue.owner_id is distinct from auth.uid() then
    raise exception 'No tienes permiso para cerrar esta jornada.' using errcode = '42501';
  end if;

  update public.tickets t
  set status = 'no_show',
      completed_at = now()
  where t.queue_id = p_queue_id and t.status in ('waiting', 'called');
  get diagnostics v_affected = row_count;

  update public.queues q
  set is_open = false,
      last_ticket_seq = 0
  where q.id = p_queue_id;

  return v_affected;
end;
$$;

revoke all on function public.close_queue_day(uuid) from public, anon;
grant execute on function public.close_queue_day(uuid) to authenticated;

-- Permite al anfitrión repetir el aviso sonoro del ticket que sigue en atención.
create or replace function public.ring_queue_ticket(p_ticket_id uuid)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_alerted_at timestamptz;
begin
  update public.tickets t
  set call_alerted_at = clock_timestamp()
  where t.id = p_ticket_id
    and t.status = 'called'
    and exists (
      select 1 from public.queues q
      where q.id = t.queue_id and q.owner_id = (select auth.uid())
    )
  returning t.call_alerted_at into v_alerted_at;

  if not found then
    raise exception 'El ticket no está en atención o no pertenece a tu fila.' using errcode = '42501';
  end if;

  return v_alerted_at;
end;
$$;

revoke all on function public.ring_queue_ticket(uuid) from public, anon;
grant execute on function public.ring_queue_ticket(uuid) to authenticated;

-- Bucket público: lectura abierta; cada usuario solo escribe en su carpeta (auth.uid()).
insert into storage.buckets (id, name, public)
values ('brand-logos', 'brand-logos', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "Anyone can read brand logos" on storage.objects;
create policy "Anyone can read brand logos" on storage.objects
  for select to public using (bucket_id = 'brand-logos');

drop policy if exists "Users can upload their brand logos" on storage.objects;
create policy "Users can upload their brand logos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'brand-logos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can update their brand logos" on storage.objects;
create policy "Users can update their brand logos" on storage.objects
  for update to authenticated
  using (bucket_id = 'brand-logos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'brand-logos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Añade ambas tablas a Realtime solo si aún no pertenecen a la publicación.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'queues'
  ) then
    alter publication supabase_realtime add table public.queues;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tickets'
  ) then
    alter publication supabase_realtime add table public.tickets;
  end if;
end;
$$;
