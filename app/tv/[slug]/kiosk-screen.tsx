"use client";

import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { createClient } from "@/lib/supabase/client";

type KioskQueue = { id: string; slug: string; business_name: string; logo_url: string | null };
type KioskTicket = { id: string; ticket_number: number; ticket_code: string; customer_name: string; status: "waiting" | "called" | "completed" | "no_show"; created_at: string; called_at: string | null; completed_at: string | null };

function activityTime(ticket: KioskTicket) {
  return new Date(ticket.completed_at ?? ticket.called_at ?? ticket.created_at).getTime();
}

export default function KioskScreen({ queue }: { queue: KioskQueue }) {
  const [current, setCurrent] = useState<KioskTicket | null>(null);
  const [waiting, setWaiting] = useState<KioskTicket[]>([]);
  const [recent, setRecent] = useState<KioskTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [qrValue, setQrValue] = useState(`/q/${queue.slug}`);
  const [clock, setClock] = useState(() => new Date());

  const refresh = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) { setError("No se pudo conectar con QueueZero."); setLoading(false); return; }
    const [calledResult, waitingResult, recentResult] = await Promise.all([
      supabase.from("tickets").select("id, ticket_number, ticket_code, customer_name, status, created_at, called_at, completed_at").eq("queue_id", queue.id).eq("status", "called").order("called_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("tickets").select("id, ticket_number, ticket_code, customer_name, status, created_at, called_at, completed_at").eq("queue_id", queue.id).eq("status", "waiting").order("ticket_number", { ascending: true }).limit(4),
      supabase.from("tickets").select("id, ticket_number, ticket_code, customer_name, status, created_at, called_at, completed_at").eq("queue_id", queue.id).in("status", ["completed", "called"]).order("ticket_number", { ascending: false }).limit(12),
    ]);
    const queryError = calledResult.error ?? waitingResult.error ?? recentResult.error;
    if (queryError) setError("No se pudieron actualizar los turnos.");
    else {
      setCurrent((calledResult.data as KioskTicket | null) ?? null);
      setWaiting((waitingResult.data ?? []) as KioskTicket[]);
      setRecent(((recentResult.data ?? []) as KioskTicket[]).sort((a, b) => activityTime(b) - activityTime(a)).slice(0, 3));
      setError("");
    }
    setLoading(false);
  }, [queue.id]);

  useEffect(() => {
    void refresh();
    const supabase = createClient();
    if (!supabase) return;
    const channel = supabase.channel(`kiosk-queue-${queue.id}`).on("postgres_changes", { event: "*", schema: "public", table: "tickets", filter: `queue_id=eq.${queue.id}` }, () => { void refresh(); }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queue.id, refresh]);

  useEffect(() => { setQrValue(`${window.location.origin}/q/${queue.slug}`); }, [queue.slug]);
  useEffect(() => { const timer = window.setInterval(() => setClock(new Date()), 1000); return () => window.clearInterval(timer); }, []);

  return <main className="kiosk-screen">
    <header className="kiosk-header"><div className="kiosk-business">{queue.logo_url ? <img src={queue.logo_url} alt="" /> : <span aria-hidden="true">{queue.business_name.slice(0, 1).toUpperCase()}</span>}<div><p>QUEUEZERO · PANTALLA DE ESPERA</p><h1>{queue.business_name}</h1></div></div><div className="kiosk-live"><i/>EN VIVO <time>{clock.toLocaleTimeString("es-SV", { hour: "2-digit", minute: "2-digit" })}</time></div></header>
    <div className="kiosk-main-grid"><section className="kiosk-current"><div className="kiosk-section-label"><i/>ATENDIENDO AHORA</div>{current ? <><p className="kiosk-current-code">{current.ticket_code}</p><p className="kiosk-current-name">{current.customer_name}</p></> : <div className="kiosk-idle"><span>—</span><p>En breve llamaremos al siguiente turno</p></div>}<span className="kiosk-current-caption">Por favor, acércate al mostrador</span></section>
      <section className="kiosk-upcoming"><div className="kiosk-panel-heading"><div><span>PREPÁRATE</span><h2>Próximos turnos</h2></div><strong>{waiting.length.toString().padStart(2, "0")}</strong></div><div className="kiosk-ticket-list">{loading ? <p className="kiosk-empty">Conectando con la fila…</p> : waiting.length ? waiting.map((ticket, index) => <article className="kiosk-ticket-row" key={ticket.id}><span className="kiosk-ticket-position">{String(index + 1).padStart(2, "0")}</span><span className="kiosk-ticket-code">{ticket.ticket_code}</span><span className="kiosk-ticket-customer">{ticket.customer_name}</span></article>) : <p className="kiosk-empty">No hay turnos esperando</p>}</div></section></div>
    <div className="kiosk-bottom-grid"><section className="kiosk-recent"><div className="kiosk-panel-heading"><div><span>ACTIVIDAD RECIENTE</span><h2>Turnos llamados</h2></div><span className="kiosk-recent-mark">✓</span></div>{recent.length ? <div className="kiosk-recent-list">{recent.map((ticket) => <article key={ticket.id}><span className="kiosk-recent-check">✓</span><strong>{ticket.ticket_code}</strong><span>{ticket.customer_name}</span><small>{ticket.status === "called" ? "En atención" : "Atendido"}</small></article>)}</div> : <p className="kiosk-empty kiosk-recent-empty">Los turnos llamados aparecerán aquí.</p>}</section>
      <section className="kiosk-join"><div><span className="kiosk-join-kicker">¿ACABAS DE LLEGAR?</span><h2>Escanea y toma<br/>tu turno.</h2><p>Abre la fila desde tu teléfono.</p></div><div className="kiosk-qr"><QRCodeSVG value={qrValue} size={142} level="M" includeMargin /></div><span className="kiosk-join-url">queuezero · /q/{queue.slug}</span></section></div>
    {error && <p role="alert" className="kiosk-error">{error} <button onClick={() => { setLoading(true); void refresh(); }}>Reintentar</button></p>}
    <footer className="kiosk-footer"><span>QUEUEZERO</span><span>LOS TURNOS SE ACTUALIZAN AUTOMÁTICAMENTE <i>✳</i></span></footer>
  </main>;
}
