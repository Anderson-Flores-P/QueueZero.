"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Queue = { id: string; business_name: string };
type Ticket = { id: string; ticket_code: string; customer_name: string; status: "waiting" | "called" | "completed" | "no_show"; created_at: string };
const SAVED_TICKET_KEY = "queuezero_ticket_id";

export default function HomePage() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [client, setClient] = useState<Ticket | null>(null);
  const [current, setCurrent] = useState<Ticket | null>(null);
  const [ahead, setAhead] = useState(0);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (savedId?: string | null) => {
    const supabase = createClient();
    if (!supabase) { setError("Falta configurar la conexión con Supabase."); setLoading(false); return; }
    const { data: queueData, error: queueError } = await supabase.from("queues").select("id, business_name").eq("is_open", true).order("created_at").limit(1).maybeSingle();
    if (queueError) { setError(queueError.message); setLoading(false); return; }
    const activeQueue = queueData as Queue | null;
    setQueue(activeQueue);
    if (!activeQueue) { setCurrent(null); setClient(null); setLoading(false); return; }

    const { data, error: ticketError } = await supabase.from("tickets").select("id, ticket_code, customer_name, status, created_at").eq("queue_id", activeQueue.id).order("created_at");
    if (ticketError) { setError(ticketError.message); setLoading(false); return; }
    const tickets = (data ?? []) as Ticket[];
    setCurrent(tickets.find((ticket) => ticket.status === "called") ?? null);
    const id = savedId === undefined ? window.localStorage.getItem(SAVED_TICKET_KEY) : savedId;
    const mine = id ? tickets.find((ticket) => ticket.id === id) ?? null : null;
    setClient(mine);
    if (!mine || mine.status === "no_show" || mine.status === "completed") {
      if (mine?.status === "no_show") setNotice("Tu turno pasó porque no te presentaste. Genera un nuevo ticket.");
      if (mine?.status === "completed") setNotice("Tu turno ya fue atendido. ¡Gracias!");
      if (mine) window.localStorage.removeItem(SAVED_TICKET_KEY);
      setAhead(0);
    } else {
      setNotice("");
      setAhead(tickets.filter((ticket) => ticket.status === "waiting" && ticket.created_at < mine.created_at).length);
    }
    setError(""); setLoading(false);
  }, []);

  useEffect(() => {
    void refresh(window.localStorage.getItem(SAVED_TICKET_KEY));
    const supabase = createClient();
    if (!supabase) return;
    const channel = supabase.channel("public-ticket-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "tickets" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "queues" }, () => { void refresh(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [refresh]);

  async function getTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!queue || !name.trim()) return;
    const supabase = createClient();
    if (!supabase) { setError("Falta configurar la conexión con Supabase."); return; }
    setBusy(true); setError(""); setNotice("");
    const { data, error: rpcError } = await supabase.rpc("create_atomic_ticket", { p_queue_id: queue.id, p_customer_name: name.trim() });
    const ticket = (Array.isArray(data) ? data[0] : data) as Ticket | null;
    if (rpcError || !ticket) { setError(rpcError?.message ?? "No se pudo crear el turno."); setBusy(false); return; }
    window.localStorage.setItem(SAVED_TICKET_KEY, ticket.id);
    setName(""); setNotice("Tu turno está listo.");
    await refresh(ticket.id); setBusy(false);
  }

  const cardTone = client?.status === "called" ? "border-emerald-300 bg-emerald-50 text-emerald-950" : client?.status === "no_show" ? "border-rose-300 bg-rose-50 text-rose-950" : "border-lime-200 bg-white text-stone-950";
  return (
    <main className="min-h-screen bg-stone-50 px-5 py-6 text-stone-950 sm:px-8 sm:py-10"><div className="mx-auto max-w-3xl">
      <header className="flex flex-wrap items-center justify-between gap-4"><Link href="/" className="text-lg font-extrabold tracking-tight">queue<span className="font-medium text-stone-500">zero</span></Link><nav aria-label="Navegación principal" className="flex items-center gap-2 sm:gap-3"><span className="hidden text-xs font-semibold uppercase tracking-[.14em] text-stone-400 sm:inline">Turnos en vivo</span><Link href="/login" className="rounded-lg px-3 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-100 hover:text-stone-950">Iniciar sesión</Link><Link href="/admin" className="rounded-lg bg-stone-950 px-3 py-2 text-sm font-semibold text-white hover:bg-stone-800">Panel anfitrión</Link></nav></header>
      <section className="mt-12 rounded-3xl border border-stone-200 bg-white p-6 shadow-sm sm:mt-16 sm:p-10">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-stone-500">{queue?.business_name ?? "Turnos en vivo"}</p><h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-5xl">Espera donde quieras.</h1><p className="mt-3 text-sm text-stone-600 sm:text-base">Toma tu turno y te avisaremos cuando sea tu momento.</p>
        <div key={current?.id ?? "no-current-ticket"} className="ticket-arrive mt-8 rounded-2xl bg-stone-950 p-6 text-white sm:p-8"><p className="text-xs font-semibold uppercase tracking-[.16em] text-stone-400">Atendiendo ahora</p><p className="mt-3 text-5xl font-bold tracking-tight sm:text-6xl">{current?.ticket_code ?? "Ninguno"}</p>{current && <p className="mt-2 text-sm text-stone-300">{current.customer_name}</p>}</div>
        {client ? <div key={`${client.id}-${client.status}`} className={`ticket-arrive mt-5 rounded-2xl border p-6 transition-colors sm:p-8 ${cardTone} ${client.status === "called" ? "ticket-called" : ""}`} aria-live="polite"><p className="text-xs font-bold uppercase tracking-[.16em] opacity-70">Tu ticket</p><p className="mt-2 text-4xl font-bold tracking-tight">{client.ticket_code}</p><p className="mt-2 text-sm font-semibold">{client.status === "called" ? "¡Es tu turno! Pasa ahora" : client.status === "no_show" ? "Tu turno pasó porque no te presentaste. Genera un nuevo ticket" : client.status === "completed" ? "Tu turno fue atendido." : `${ahead} ${ahead === 1 ? "persona" : "personas"} delante de ti`}</p>{client.status === "no_show" && <button type="button" onClick={() => { setClient(null); setNotice(""); }} className="mt-4 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white hover:bg-rose-800">Generar un nuevo ticket</button>}</div>
          : queue ? <form onSubmit={getTicket} className="mt-7 grid gap-3 sm:grid-cols-[1fr_auto]"><label className="sr-only" htmlFor="customer-name">Tu nombre</label><input id="customer-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Tu nombre" maxLength={100} required className="h-12 rounded-xl border border-stone-300 bg-white px-4 text-sm outline-none placeholder:text-stone-400 focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"/><button type="submit" disabled={busy || loading} className="h-12 rounded-xl bg-lime-300 px-6 text-sm font-bold text-stone-950 hover:bg-lime-200 disabled:cursor-wait disabled:opacity-60">{busy ? "Preparando…" : "Obtener mi turno"}</button></form>
          : !loading && <p className="mt-7 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">Todavía no hay una fila abierta. El anfitrión puede configurarla desde el panel.</p>}
        {loading && <p className="mt-4 text-xs text-stone-500">Conectando con la fila…</p>}{error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}{notice && !client && <p role="status" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{notice}</p>}{!client && queue && <p className="mt-4 text-xs leading-5 text-stone-500">Tu ticket se guarda en este dispositivo para consultar tu posición.</p>}
      </section><footer className="mt-7 text-center text-xs text-stone-400">QueueZero · Menos fila. Más vida.</footer>
    </div></main>
  );
}
