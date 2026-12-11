"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { createClient } from "@/lib/supabase/client";
import { getElSalvadorDayWindow } from "@/lib/queue-day";

export type Queue = {
  id: string; owner_id: string; business_name: string; description: string | null; slug: string;
  logo_url: string | null; lat: number | null; lng: number | null; radius_meters: number | null;
  enforce_geofence: boolean; opens_at: string; closes_at: string; is_open: boolean;
};
type Ticket = { id: string; ticket_code: string; ticket_number: number; customer_name: string; status: "waiting" | "called" | "completed" | "no_show"; created_at: string; called_at: string | null; completed_at: string | null; call_alerted_at: string | null };

export default function HostDashboard({ userId, initialQueue }: { userId: string; initialQueue: Queue | null }) {
  const [queue, setQueue] = useState(initialQueue);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [form, setForm] = useState(() => ({ business_name: initialQueue?.business_name ?? "", description: initialQueue?.description ?? "", opens_at: initialQueue?.opens_at?.slice(0, 5) ?? "08:00", closes_at: initialQueue?.closes_at?.slice(0, 5) ?? "18:00", is_open: initialQueue?.is_open ?? true, enforce_geofence: initialQueue?.enforce_geofence ?? true }));
  const [customerName, setCustomerName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirmCloseDay, setConfirmCloseDay] = useState(false);
  const [logoPreview, setLogoPreview] = useState<string | null>(initialQueue?.logo_url ?? null);

  const refresh = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) { setError("Falta configurar la conexión con Supabase."); setLoading(false); return; }
    if (!initialQueue) { setTickets([]); setLoading(false); return; }
    const { data, error: queryError } = await supabase.from("tickets").select("id, ticket_code, ticket_number, customer_name, status, created_at, called_at, completed_at, call_alerted_at").eq("queue_id", initialQueue?.id ?? "").order("ticket_number");
    if (queryError) setError(queryError.message);
    else setTickets((data ?? []) as Ticket[]);
    setLoading(false);
  }, [initialQueue]);

  useEffect(() => {
    void refresh();
    const supabase = createClient();
    if (!supabase || !initialQueue) return;
    const channel = supabase.channel(`host-queue-${initialQueue.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tickets", filter: `queue_id=eq.${initialQueue.id}` }, () => { void refresh(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "queues", filter: `id=eq.${initialQueue.id}` }, (payload) => {
        const updated = payload.new as Queue;
        setQueue(updated);
        setForm({ business_name: updated.business_name, description: updated.description ?? "", opens_at: updated.opens_at.slice(0, 5), closes_at: updated.closes_at.slice(0, 5), is_open: updated.is_open, enforce_geofence: updated.enforce_geofence });
        setLogoPreview(updated.logo_url);
      }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [refresh, initialQueue]);

  const current = tickets.find((ticket) => ticket.status === "called") ?? null;
  const waiting = tickets.filter((ticket) => ticket.status === "waiting");
  const dayWindow = getElSalvadorDayWindow();
  const todayTickets = tickets.filter((ticket) => ticket.created_at >= dayWindow.start && ticket.created_at < dayWindow.end);
  const averageMinutes = (durations: number[]) => durations.length ? `${(durations.reduce((total, value) => total + value, 0) / durations.length).toFixed(1)} min` : "—";
  const waitDurations = todayTickets.flatMap((ticket) => {
    if (!ticket.called_at) return [];
    const duration = (new Date(ticket.called_at).getTime() - new Date(ticket.created_at).getTime()) / 60000;
    return duration >= 0 ? [duration] : [];
  });
  const serviceDurations = todayTickets.flatMap((ticket) => {
    if (ticket.status !== "completed" || !ticket.completed_at || !ticket.called_at) return [];
    const duration = (new Date(ticket.completed_at).getTime() - new Date(ticket.called_at).getTime()) / 60000;
    return duration >= 0 ? [duration] : [];
  });
  const directUrl = queue ? `/q/${queue.slug}` : "";
  const setField = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((previous) => ({ ...previous, [key]: value }));

  async function saveBusiness(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = createClient();
    if (!supabase) return setError("Falta configurar la conexión con Supabase.");
    setBusy(true); setError(""); setNotice("");
    const cleanName = form.business_name.trim();
    if (!cleanName) { setError("El nombre del negocio es obligatorio."); setBusy(false); return; }
    const values = { business_name: cleanName, description: form.description.trim() || null, opens_at: form.opens_at, closes_at: form.closes_at, is_open: form.is_open, enforce_geofence: form.enforce_geofence, radius_meters: 500 };
    if (queue) {
      const { data, error: updateError } = await supabase.from("queues").update(values).eq("id", queue.id).select("*").single();
      if (updateError) setError(updateError.message); else { setQueue(data as Queue); setNotice("Configuración guardada."); }
    } else {
      const base = cleanName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
      const { data, error: insertError } = await supabase.from("queues").insert({ ...values, owner_id: userId, slug: `${base || "mi-negocio"}-${userId.slice(0, 6)}` }).select("*").single();
      if (insertError) setError(insertError.message); else { setQueue(data as Queue); setNotice("Tu fila ya está configurada."); }
    }
    setBusy(false);
  }

  async function captureLocation() {
    if (!navigator.geolocation) { setError("Este navegador no permite capturar la ubicación."); return; }
    setBusy(true); setError(""); setNotice("");
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const supabase = createClient();
      if (!supabase || !queue) { setError("Guarda primero el negocio para asociar su ubicación."); setBusy(false); return; }
      const { data, error: updateError } = await supabase.from("queues").update({ lat: coords.latitude, lng: coords.longitude }).eq("id", queue.id).select("*").single();
      if (updateError) setError(updateError.message); else { setQueue(data as Queue); setNotice("Ubicación del negocio guardada."); }
      setBusy(false);
    }, (cause) => { setError(cause.message || "No se pudo obtener la ubicación."); setBusy(false); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  }

  async function uploadLogo(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("Selecciona un archivo de imagen."); return; }
    if (!queue) { setError("Guarda primero tu negocio para subir el logo."); return; }
    const supabase = createClient(); if (!supabase) return;
    setBusy(true); setError(""); setNotice("");
    const ext = file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "") || "png";
    const path = `${userId}/logo-${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from("brand-logos").upload(path, file, { upsert: false, contentType: file.type });
    if (uploadError) setError(uploadError.message);
    else {
      const { data } = supabase.storage.from("brand-logos").getPublicUrl(path);
      const { data: updated, error: updateError } = await supabase.from("queues").update({ logo_url: data.publicUrl }).eq("id", queue.id).select("*").single();
      if (updateError) setError(updateError.message); else { setQueue(updated as Queue); setLogoPreview(data.publicUrl); setNotice("Logo actualizado."); }
    }
    setBusy(false);
  }

  async function addManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!queue || !customerName.trim()) return;
    const supabase = createClient(); if (!supabase) return;
    setBusy(true); setError("");
    const { error: rpcError } = await supabase.rpc("create_atomic_ticket", { p_queue_id: queue.id, p_customer_name: customerName.trim() });
    if (rpcError) setError(rpcError.message); else { setCustomerName(""); await refresh(); }
    setBusy(false);
  }

  async function advance(currentTicketId: string | null, resolution: "completed" | "no_show" = "completed") {
    if (!queue) return;
    const supabase = createClient(); if (!supabase) return;
    setBusy(true); setError("");
    const { error: rpcError } = await supabase.rpc("advance_queue_ticket", { p_queue_id: queue.id, p_current_ticket_id: currentTicketId, p_resolution: resolution });
    if (rpcError) setError(rpcError.message); else await refresh();
    setBusy(false);
  }

  async function ringCurrentTicket() {
    if (!queue || !current) return;
    const supabase = createClient();
    if (!supabase) { setError("Falta configurar la conexión con Supabase."); return; }
    setBusy(true); setError(""); setNotice("");
    const { error: rpcError } = await supabase.rpc("ring_queue_ticket", { p_ticket_id: current.id });
    if (rpcError) setError(rpcError.message);
    else setNotice(`Repetí el aviso para ${current.ticket_code}.`);
    setBusy(false);
  }

  function exportDayCsv() {
    if (!queue) return;
    const columns: (keyof Ticket)[] = ["ticket_code", "customer_name", "status", "created_at", "called_at", "completed_at"];
    const escapeCsv = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = `\uFEFF${[columns.map(escapeCsv).join(","), ...todayTickets.map((ticket) => columns.map((column) => escapeCsv(ticket[column])).join(","))].join("\r\n")}`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${queue.slug}-jornada-${dayWindow.dayKey}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function closeDay() {
    if (!queue) return;
    const supabase = createClient();
    if (!supabase) { setError("Falta configurar la conexión con Supabase."); return; }
    setBusy(true); setError(""); setNotice("");
    const { data, error: rpcError } = await supabase.rpc("close_queue_day", { p_queue_id: queue.id });
    if (rpcError) setError(rpcError.message);
    else {
      setQueue({ ...queue, is_open: false });
      setForm((previous) => ({ ...previous, is_open: false }));
      setNotice(`Jornada cerrada. ${Number(data ?? 0)} turnos pendientes se marcaron como no presentados.`);
      setConfirmCloseDay(false);
      await refresh();
    }
    setBusy(false);
  }

  async function copyLink() {
    if (!directUrl) return;
    try { await navigator.clipboard.writeText(new URL(directUrl, window.location.origin).toString()); setCopied(true); window.setTimeout(() => setCopied(false), 1600); }
    catch { setError("No se pudo copiar el enlace en este navegador."); }
  }

  return <section className="host-dashboard">
    <div className="host-welcome"><div><span className="eyebrow"><span className="pulse-dot" /> ESPACIO DEL ANFITRIÓN</span><h1>{queue ? <>Hola,<br /><span>{queue.business_name}.</span></> : <>Tu negocio<br /><span>empieza aquí.</span></>}</h1><p>Administra tu negocio y atiende cada turno desde un solo lugar.</p></div>{queue && <span className={`business-status host-status ${queue.is_open ? "" : "closed"}`}><i />{queue.is_open ? "Fila abierta" : "Fila cerrada"}</span>}</div>

    <div className="host-grid">
      <section className="host-panel business-panel"><div className="host-panel-heading"><div><span className="card-kicker">CONFIGURACIÓN</span><h2>{queue ? "Tu negocio" : "Configura tu negocio"}</h2></div><span className="host-step">01</span></div>
        <form className="host-form" onSubmit={saveBusiness}>
          <label>Nombre del negocio<input value={form.business_name} onChange={(e) => setField("business_name", e.target.value)} required maxLength={100} placeholder="Ej. Café Central" /></label>
          <label>Descripción e instrucciones<textarea value={form.description} onChange={(e) => setField("description", e.target.value)} maxLength={1000} rows={3} placeholder="Qué debe saber el cliente antes de tomar turno…" /></label>
          <div className="host-form-row"><label>Abre a<input type="time" value={form.opens_at} onChange={(e) => setField("opens_at", e.target.value)} required /></label><label>Cierra a<input type="time" value={form.closes_at} onChange={(e) => setField("closes_at", e.target.value)} required /></label></div>
          <div className="host-switches"><label className="host-switch"><span><strong>Fila abierta</strong><small>Permitir nuevos turnos</small></span><input type="checkbox" checked={form.is_open} onChange={(e) => setField("is_open", e.target.checked)} /><i /></label><label className="host-switch"><span><strong>Restricción de ubicación</strong><small>Limitar a 500 m del local</small></span><input type="checkbox" checked={form.enforce_geofence} onChange={(e) => setField("enforce_geofence", e.target.checked)} /><i /></label></div>
          <div className="host-actions"><button disabled={busy} className="button button-dark" type="submit">{busy ? "Guardando…" : queue ? "Guardar cambios" : "Crear negocio"}<span aria-hidden="true">↗</span></button>{queue && <button className="button button-outline" type="button" disabled={busy} onClick={() => void captureLocation()}>⌖ <span>Capturar ubicación actual</span></button>}</div>
        </form>
        {queue && <div className="logo-field"><div className="logo-preview">{logoPreview ? <img src={logoPreview} alt="Logo del negocio" /> : <span>{queue.business_name.slice(0, 1).toUpperCase()}</span>}</div><div><strong>Logo del negocio</strong><small>Imagen cuadrada recomendada</small><label className="logo-upload">Subir imagen<input type="file" accept="image/*" onChange={(e) => void uploadLogo(e.target.files?.[0])} disabled={busy} /></label></div></div>}
        {queue && <p className="location-note">{queue.lat != null && queue.lng != null ? `Ubicación guardada · ${queue.lat.toFixed(4)}, ${queue.lng.toFixed(4)}` : "Aún no guardas la ubicación del local."}</p>}
      </section>

      {queue && <section className="host-panel share-panel"><div className="host-panel-heading"><div><span className="card-kicker">COMPÁRTELO</span><h2>Tu fila, a un escaneo</h2></div><span className="host-step">02</span></div><div className="qr-card"><QRCodeSVG value={directUrl || `/q/${queue.slug}`} size={164} level="M" includeMargin /></div><p className="queue-url">{directUrl || `/q/${queue.slug}`}</p><button type="button" onClick={() => void copyLink()} className="button button-outline copy-link">{copied ? "Enlace copiado ✓" : "Copiar enlace directo"}</button><Link href={`/q/${queue.slug}`} target="_blank" rel="noopener noreferrer" className="open-queue-link">Abrir vista cliente ↗</Link><Link href={`/tv/${queue.slug}`} target="_blank" rel="noopener noreferrer" className="kiosk-open-link">Abrir pantalla TV / Kiosco ↗</Link></section>}
    </div>

    {queue && <section className="host-kpi-panel" aria-label="Indicadores de la jornada actual"><div className="host-kpi-heading"><div><span className="card-kicker">RESUMEN · {dayWindow.dayKey}</span><h2>La jornada en números</h2></div><div className="host-kpi-actions"><button type="button" className="button button-outline" onClick={exportDayCsv}>Exportar jornada (CSV) <span aria-hidden="true">↓</span></button><button type="button" className="host-close-day-button" onClick={() => setConfirmCloseDay(true)} disabled={!queue.is_open}>Cerrar jornada y reiniciar contador</button></div></div><div className="host-kpi-grid"><article className="host-kpi-card"><span>Total emitidos</span><strong>{todayTickets.length}</strong></article><article className="host-kpi-card"><span>Atendidos</span><strong>{todayTickets.filter((ticket) => ticket.status === "completed").length}</strong></article><article className="host-kpi-card"><span>No se presentaron</span><strong>{todayTickets.filter((ticket) => ticket.status === "no_show").length}</strong></article><article className="host-kpi-card"><span>Espera promedio</span><strong>{averageMinutes(waitDurations)}</strong></article><article className="host-kpi-card"><span>Atención promedio</span><strong>{averageMinutes(serviceDurations)}</strong></article></div></section>}

    {queue && <section className="live-control"><div className="live-heading"><div><span className="card-kicker">CENTRO DE CONTROL · EN VIVO</span><h2>Turnos de hoy</h2></div><span className="waiting-count"><i />{waiting.length} en espera</span></div>
      <div className="live-grid"><div className="current-ticket"><div><span className="current-label">{current ? "ATENDIENDO AHORA" : "LISTO PARA LLAMAR"}</span><p className="current-code">{current?.ticket_code ?? "—"}</p>{current && <p className="current-name">{current.customer_name}</p>}{!current && <p className="current-name">{waiting.length ? "El siguiente cliente está esperando." : "Cuando llegue alguien, aparecerá aquí."}</p>}</div>{current ? <div className="current-actions"><button disabled={busy} onClick={() => void advance(current.id, "completed")} className="attended-button">✓ Asistió</button><button disabled={busy} onClick={() => void advance(current.id, "no_show")} className="noshow-button">× No se presentó</button><button disabled={busy} onClick={() => void ringCurrentTicket()} className="ring-ticket-button">◖)) Repetir aviso al cliente</button></div> : <button disabled={busy || waiting.length === 0} onClick={() => void advance(null)} className="call-next-button">Llamar siguiente <span>→</span></button>}</div>
      <form className="manual-ticket" onSubmit={addManual}><div><span className="card-kicker">MOSTRADOR</span><h3>Agregar turno manual</h3><p>Para clientes que están en el local</p></div><label className="sr-only" htmlFor="manual-customer">Nombre del cliente</label><input id="manual-customer" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Nombre del cliente" required maxLength={100} /><button disabled={busy} className="button button-dark" type="submit">Agregar turno <span>+</span></button></form></div>
      <div className="waiting-section"><div className="waiting-title"><h3>Próximos en la fila</h3><span>{waiting.length} turnos</span></div><div className="waiting-list">{loading ? <p className="waiting-empty">Conectando con la fila…</p> : waiting.length === 0 ? <p className="waiting-empty">No hay clientes esperando por ahora.</p> : waiting.map((ticket, index) => <article className="waiting-row" key={ticket.id}><span className="waiting-position">{String(index + 1).padStart(2, "0")}</span><div className="waiting-customer"><strong>{ticket.customer_name}</strong><small>En espera · {new Date(ticket.created_at).toLocaleTimeString("es-SV", { hour: "2-digit", minute: "2-digit" })}</small></div><span className="waiting-code">{ticket.ticket_code}</span></article>)}</div></div>
    </section>}

    {error && <p role="alert" className="host-feedback error">{error}</p>}{notice && <p role="status" className="host-feedback success">{notice}</p>}

    {confirmCloseDay && <div className="close-day-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setConfirmCloseDay(false); }}><section className="close-day-dialog" role="dialog" aria-modal="true" aria-labelledby="close-day-title"><span className="card-kicker">CONFIRMA LA ACCIÓN</span><h2 id="close-day-title">¿Cerrar la jornada?</h2><p>Los turnos en espera o en atención pasarán a <strong>no presentados</strong> y la fila quedará cerrada. El siguiente día, los turnos comenzarán de nuevo en T-001.</p><div><button className="button button-outline" type="button" disabled={busy} onClick={() => setConfirmCloseDay(false)}>Volver</button><button className="host-close-day-button" type="button" disabled={busy} onClick={() => void closeDay()}>{busy ? "Cerrando…" : "Cerrar jornada"}</button></div></section></div>}
  </section>;
}
