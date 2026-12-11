# Production access and host model

## Ticket rows and Realtime

The public customer and kiosk screens subscribe to Supabase Postgres Changes, so anonymous `SELECT` access to ticket rows remains intentional. The select policy only permits tickets attached to a queue with a non-empty public slug. Ticket reads in the app must also include `.eq("queue_id", queue.id)`; that filter is present in the customer, host, and kiosk queries.

Postgres RLS decides which rows a role may read. It cannot verify that a PostgREST request included a particular query parameter, so the policy does not make the `queue_id` filter a security boundary. Keeping anonymous Realtime means a determined caller with the public API key can still request rows across valid queues. If that becomes unacceptable, replace public table subscriptions with a per-ticket authenticated read model or a private Realtime Broadcast design before claiming tickets are private.

Ticket updates are restricted to authenticated owners of the related queue by both `USING` and `WITH CHECK`. Queue updates, including changes to `last_ticket_seq`, are restricted to `auth.uid() = owner_id`. The close-day RPC runs as the caller and checks ownership before updating tickets or resetting the counter.

## Queues per host

The current schema deliberately enforces one queue per host with `queues.owner_id UNIQUE`. `/dashboard` retrieves that row with `maybeSingle()` and has no queue selector. This is the supported production model in this release. To support multiple queues per host later, remove that unique constraint in a migration and add a queue selector before changing the dashboard query to return multiple rows; the ticket dashboard, realtime channel, and actions already scope their work to the selected `queue.id`.
