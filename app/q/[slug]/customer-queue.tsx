"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isWithinQueueHours } from "@/lib/queue-hours";

type Queue = { id: string; business_name: string; description: string | null; slug: string; logo_url: string | null; opens_at: string; closes_at: string; is_open: boolean; enforce_geofence: boolean; lat: number | null; lng: number | null; radius_meters: number | null };
type Ticket = { id: string; ticket_number: number; ticket_code: string; customer_name: string; status: "waiting" | "called" | "completed" | "no_show"; created_at: string; call_alerted_at: string | null };
type CustomerLocation = { latitude: number; longitude: number; distanceMeters: number };

function distanceInMeters(fromLat: number, fromLng: number, toLat: number, toLng: number) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(toLat - fromLat); const dLng = radians(toLng - fromLng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(fromLat)) * Math.cos(radians(toLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

function formatDistance(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export default function CustomerQueue({ queue }: { queue: Queue }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [mine, setMine] = useState<Ticket | null>(null);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [location, setLocation] = useState<CustomerLocation | null>(null);
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [canRetryGeolocation, setCanRetryGeolocation] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioContext = useRef<AudioContext | null>(null);
  const locationWatchId = useRef<number | null>(null);
  const mineId = useRef<string | null>(null);
  const previousStatus = useRef<Ticket["status"] | null>(null);
  const previousCallAlert = useRef<string | null>(null);
  const storageKey = `queuezero_ticket_${queue.slug}`;

  function playTurnChime() {
    try {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      const context = audioContext.current ?? (audioContext.current = new AudioContextConstructor());
      void context.resume().catch(() => undefined);
      [740, 988].forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const start = context.currentTime + index * 0.17;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.11, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.33);
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.start(start); oscillator.stop(start + 0.35);
      });
    } catch { /* El aviso visual sigue funcionando si el dispositivo bloquea audio. */ }
  }

  function playRemovedChime() {
    try {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      const context = audioContext.current ?? (audioContext.current = new AudioContextConstructor());
      void context.resume().catch(() => undefined);
      [587, 392, 262].forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const start = context.currentTime + index * 0.16;
        oscillator.type = "triangle";
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.085, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.27);
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.start(start); oscillator.stop(start + 0.29);
      });
    } catch { /* El aviso visual sigue funcionando si el dispositivo bloquea audio. */ }
  }

  function alertCalledTicket(ticket: Ticket) {
    playTurnChime();
    if ("vibrate" in navigator) navigator.vibrate([200, 100, 200]);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(`${queue.business_name}: es tu turno`, { body: `Pasa ahora. Tu número es ${ticket.ticket_code}.` });
    }
  }

  function alertRemovedTicket(ticket: Ticket) {
    playRemovedChime();
    if ("vibrate" in navigator) navigator.vibrate([120, 80, 120]);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(`${queue.business_name}: turno finalizado`, { body: `El turno ${ticket.ticket_code} ya no está en la fila.` });
    }
  }

  function unlockSound() {
    try {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      const context = audioContext.current ?? (audioContext.current = new AudioContextConstructor());
      void context.resume().then(() => setSoundReady(context.state === "running")).catch(() => setSoundReady(false));
    } catch { setSoundReady(false); }
  }

  const refresh = useCallback(async (ticketId?: string | null) => {
    const supabase = createClient(); if (!supabase) { setError("No se pudo conectar con esta fila."); setLoading(false); return; }
    const { data, error: queryError } = await supabase.from("tickets").select("id, ticket_number, ticket_code, customer_name, status, created_at, call_alerted_at").eq("queue_id", queue.id).order("ticket_number");
    if (queryError) { setError("No se pudo consultar la fila. Intenta recargar la página."); setLoading(false); return; }
    const rows = (data ?? []) as Ticket[]; setTickets(rows);
    const saved = ticketId === undefined ? window.localStorage.getItem(storageKey) ?? mineId.current : ticketId;
    const own = saved ? rows.find((ticket) => ticket.id === saved) ?? null : null;
    if (own) mineId.current = own.id;
    if (previousStatus.current === "waiting" && own?.status === "called") alertCalledTicket(own);
    if (own && (previousStatus.current === "waiting" || previousStatus.current === "called") && own.status === "no_show") alertRemovedTicket(own);
    if (own?.status === "called" && previousStatus.current === "called" && own.call_alerted_at && own.call_alerted_at !== previousCallAlert.current) alertCalledTicket(own);
    previousStatus.current = own?.status ?? null;
    previousCallAlert.current = own?.call_alerted_at ?? null;
    setMine(own);
    if (own && (own.status === "completed" || own.status === "no_show")) {
      window.localStorage.removeItem(storageKey);
    }
    setError(""); setLoading(false);
  }, [queue.id, storageKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => { if (queue.enforce_geofence) checkLocation(); }, 0);
    const unlock = () => unlockSound();
    document.addEventListener("pointerdown", unlock, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", unlock);
      if (locationWatchId.current !== null && navigator.geolocation) navigator.geolocation.clearWatch(locationWatchId.current);
    };
  }, [queue.enforce_geofence]);

  useEffect(() => {
    void refresh();
    const supabase = createClient(); if (!supabase) return;
    const channel = supabase.channel(`customer-queue-${queue.id}`).on("postgres_changes", { event: "*", schema: "public", table: "tickets", filter: `queue_id=eq.${queue.id}` }, () => { void refresh(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "queues", filter: `id=eq.${queue.id}` }, () => { window.location.reload(); }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queue.id, refresh]);

  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => () => { if (audioContext.current && audioContext.current.state !== "closed") void audioContext.current.close(); }, []);

  function checkLocation() {
    setLocationError(""); setCanRetryGeolocation(false);
    if (queue.lat == null || queue.lng == null) { setLocation(null); setLocationError("Este negocio aún no ha guardado la ubicación del local."); return; }
    if (!navigator.geolocation) { setLocationError("Este navegador no ofrece acceso a la ubicación o GPS."); setCanRetryGeolocation(true); return; }
    setCheckingLocation(true);
    if (locationWatchId.current !== null) navigator.geolocation.clearWatch(locationWatchId.current);
    locationWatchId.current = navigator.geolocation.watchPosition(({ coords }) => {
      setLocation({ latitude: coords.latitude, longitude: coords.longitude, distanceMeters: distanceInMeters(coords.latitude, coords.longitude, queue.lat!, queue.lng!) });
      setLocationError(""); setCanRetryGeolocation(false); setCheckingLocation(false);
    }, (cause) => {
      const message = cause.code === 1
        ? "El permiso de ubicación está bloqueado. Habilítalo en los ajustes de este sitio."
        : cause.code === 2
          ? "No hay una ubicación GPS disponible. Activa la ubicación del dispositivo y vuelve a intentar."
          : cause.code === 3
            ? "La verificación tardó demasiado. Comprueba la señal GPS e inténtalo de nuevo."
            : "No se pudo obtener tu ubicación.";
      setLocationError(message); setCanRetryGeolocation(true); setCheckingLocation(false);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  }

  async function getTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!name.trim()) return;
    unlockSound();
    if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
    const supabase = createClient(); if (!supabase) { setError("No se pudo conectar con esta fila."); return; }
    setBusy(true); setError("");
    const radius = queue.radius_meters ?? 500;
    if (queue.enforce_geofence && (!location || location.distanceMeters > radius)) { setError("Valida primero que estés dentro de la zona del negocio."); setBusy(false); return; }
    const { data, error: rpcError } = await supabase.rpc("create_atomic_ticket", { p_queue_id: queue.id, p_customer_name: name.trim(), p_user_lat: queue.enforce_geofence ? location?.latitude ?? null : null, p_user_lng: queue.enforce_geofence ? location?.longitude ?? null : null });
    const ticket = (Array.isArray(data) ? data[0] : data) as Ticket | null;
    if (rpcError || !ticket) { setError(rpcError?.message ?? "No se pudo crear tu turno."); setBusy(false); return; }
    mineId.current = ticket.id; previousStatus.current = ticket.status; window.localStorage.setItem(storageKey, ticket.id); setName(""); await refresh(ticket.id); setBusy(false);
  }

  const current = tickets.find((ticket) => ticket.status === "called") ?? null;
  const ahead = mine?.status === "waiting" ? tickets.filter((ticket) => ticket.status === "waiting" && ticket.ticket_number < mine.ticket_number).length : 0;
  const withinHours = isWithinQueueHours(queue.opens_at, queue.closes_at, now);
  const stillOpen = queue.is_open && withinHours;
  const radius = queue.radius_meters ?? 500;
  const inRange = !queue.enforce_geofence || (location !== null && location.distanceMeters <= radius);
  const canTakeTicket = stillOpen && inRange;

  return <main className="min-h-screen bg-[var(--paper)] px-5 py-6 text-[var(--ink)] sm:px-8 sm:py-9"><div className="mx-auto max-w-3xl">
    <header className="flex items-center justify-between border-b border-[var(--line)] pb-5"><Link className="brand" href="/" aria-label="QueueZero, inicio"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>queue<span className="brand-light">zero</span></span></Link><Link href="/turnos" className="text-xs font-semibold text-stone-600 hover:text-stone-950">← Ver locales abiertos</Link></header>
    <section className="mt-8 overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-sm sm:mt-12"><div className="p-6 sm:p-9"><div className="flex items-center gap-4">{queue.logo_url ? <img src={queue.logo_url} alt={`Logo de ${queue.business_name}`} className="h-14 w-14 rounded-2xl border border-stone-100 object-cover" /> : <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[#eff2e7] font-[Manrope] text-xl font-bold text-[#74854c]">{queue.business_name.slice(0, 1).toUpperCase()}</span>}<div className="min-w-0 flex-1"><span className={`business-status ${stillOpen ? "" : "closed"}`}><i />{stillOpen ? "Abierta" : "Cerrada"}</span><h1 className="mt-1 font-[Manrope] text-2xl font-bold tracking-tight sm:text-3xl">{queue.business_name}</h1></div></div>
      {queue.description && <p className="mt-5 whitespace-pre-line text-sm leading-6 text-stone-600">{queue.description}</p>}<p className="mt-4 text-xs text-stone-500">Horario · {queue.opens_at.slice(0, 5)}–{queue.closes_at.slice(0, 5)}</p>
      <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-stone-200 px-3 py-2 text-[11px] font-semibold text-stone-600" role="status"><span aria-hidden="true">◖))</span>{soundReady ? "Aviso sonoro activo" : "Aviso sonoro activo · se habilita con tu primera interacción"}</div>
      <div className="mt-7 rounded-2xl bg-stone-950 p-5 text-white sm:p-6"><span className="text-[10px] font-bold uppercase tracking-[.16em] text-stone-400">Atendiendo ahora</span><p className="mt-2 font-[Manrope] text-4xl font-extrabold tracking-tight text-[#dff3a6]">{current?.ticket_code ?? "—"}</p>{current && <p className="mt-1 text-xs text-stone-300">{current.customer_name}</p>}</div>
      {queue.enforce_geofence && stillOpen && <div className={`mt-5 rounded-xl border p-4 text-xs ${location && location.distanceMeters <= radius ? "border-emerald-200 bg-emerald-50 text-emerald-900" : location && location.distanceMeters > radius ? "border-rose-200 bg-rose-50 text-rose-900" : locationError ? "border-amber-200 bg-amber-50 text-amber-950" : "border-stone-200 bg-stone-50 text-stone-600"}`}><div className="flex flex-wrap items-center justify-between gap-3"><p className="m-0">{location ? location.distanceMeters <= radius ? `Dentro de zona: a ${formatDistance(location.distanceMeters)}` : `Fuera de rango: a ${formatDistance(location.distanceMeters)} — acércate a menos de ${formatDistance(radius)}` : queue.lat == null || queue.lng == null ? "El negocio aún no configuró su ubicación." : "Valida tu proximidad para solicitar turno."}</p><button type="button" onClick={checkLocation} disabled={checkingLocation || queue.lat == null || queue.lng == null} className="rounded-full border border-current px-3 py-2 font-bold disabled:opacity-50">{checkingLocation ? "Validando…" : locationError && canRetryGeolocation ? "Reintentar verificación" : location ? "Actualizar ubicación" : "Validar ubicación"}</button></div>{locationError && <div role="alert" className="mt-3 rounded-lg border border-amber-200 bg-white/80 p-3 text-amber-950"><p className="m-0 font-semibold">{locationError}</p>{canRetryGeolocation && <><p className="mb-2 mt-3 font-bold">Para habilitar la ubicación:</p><ol className="m-0 grid list-none gap-2 p-0 leading-5"><li><span className="mr-2 font-bold">1.</span>Toca el ícono de candado o ajustes del sitio junto a la barra de dirección.</li><li><span className="mr-2 font-bold">2.</span>Permite el acceso a Ubicación y presiona “Reintentar verificación”.</li></ol><button type="button" onClick={checkLocation} disabled={checkingLocation} className="mt-3 rounded-full bg-stone-950 px-4 py-2.5 font-bold text-white transition-colors hover:bg-stone-800 disabled:opacity-60">{checkingLocation ? "Validando…" : "Reintentar verificación"}</button></>}</div>}</div>}
      {mine ? <div className={`mt-4 rounded-2xl border p-5 ${mine.status === "called" ? "border-emerald-300 bg-emerald-50 text-emerald-950" : mine.status === "no_show" ? "border-rose-300 bg-rose-50 text-rose-950" : mine.status === "completed" ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-[#e2e9d3] bg-[#f8faf3] text-stone-950"}`} aria-live="polite"><span className="text-[10px] font-bold uppercase tracking-[.16em] opacity-60">{mine.status === "no_show" ? "Turno finalizado" : "Tu turno en esta fila"}</span><p className="mt-1 font-[Manrope] text-3xl font-extrabold">{mine.ticket_code}</p><p className="mt-1 text-xs font-semibold">{mine.status === "called" ? "¡Es tu turno! Pasa ahora" : mine.status === "no_show" ? "Tu turno pasó porque no te presentaste. Genera un nuevo ticket." : mine.status === "completed" ? "Este turno ya fue atendido." : `${ahead} ${ahead === 1 ? "persona" : "personas"} delante de ti.`}</p>{(mine.status === "no_show" || mine.status === "completed") && <button type="button" onClick={() => { mineId.current = null; window.localStorage.removeItem(storageKey); setMine(null); }} className={`mt-4 rounded-lg px-4 py-2 text-xs font-bold text-white ${mine.status === "no_show" ? "bg-rose-700 hover:bg-rose-800" : "bg-emerald-700 hover:bg-emerald-800"}`}>Generar un nuevo ticket</button>}</div> : <form onSubmit={getTicket} className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto]"><label className="sr-only" htmlFor="customer-name">Tu nombre</label><input id="customer-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Escribe tu nombre" maxLength={100} required disabled={!stillOpen || busy} className="h-12 rounded-xl border border-stone-300 px-4 text-sm outline-none focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100"/><button type="submit" disabled={busy || loading || !canTakeTicket} className="h-12 rounded-xl bg-lime-300 px-6 text-sm font-bold text-stone-950 hover:bg-lime-200 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Preparando…" : "Obtener mi turno"}</button></form>}
      {loading && <p className="mt-3 text-xs text-stone-500">Cargando el estado de la fila…</p>}{!stillOpen && <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-950">{queue.is_open ? "Este negocio está fuera de su horario de atención." : "Este negocio cerró la fila temporalmente."} Vuelve a consultar durante el horario indicado.</p>}{error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-xs text-rose-800">{error}</p>}
    </div><div className="border-t border-stone-100 bg-stone-50 px-6 py-4 text-[10px] text-stone-500 sm:px-9">Los turnos se sincronizan en vivo y quedan asociados a {queue.business_name}.</div></section>
    <footer className="mt-7 text-center text-xs text-stone-400">QueueZero · Menos fila. Más vida.</footer>
  </div></main>;
}
