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
