alter table public.tickets add column if not exists call_alerted_at timestamptz;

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
