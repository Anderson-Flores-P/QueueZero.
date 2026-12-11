"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isWithinQueueHours } from "@/lib/queue-hours";

type Queue = {
  id: string;
  business_name: string;
  slug: string;
  description: string | null;
  logo_url: string | null;
  opens_at: string;
  closes_at: string;
  is_open: boolean;
};

const steps = [
  { number: "01", title: "Busca o escanea el negocio", detail: "Encuentra la fila que necesitas o abre su enlace directo." },
  { number: "02", title: "Toma tu turno cerca", detail: "Solicítalo a menos de 500 metros, durante el horario de atención." },
  { number: "03", title: "Sigue tu lugar en vivo", detail: "Consulta el avance y recibe el aviso cuando te llamen." },
];

function QueueZeroLogo() {
  return <span className="qz-wordmark"><svg aria-hidden="true" viewBox="0 0 32 32" fill="none"><rect width="32" height="32" rx="10" fill="currentColor"/><path d="M9 10h14M9 16h9M9 22h14" stroke="#D7F36A" strokeWidth="2.5" strokeLinecap="round"/><circle cx="22" cy="16" r="2.2" fill="#D7F36A"/></svg><span>queue<span>zero</span></span></span>;
}

function formatTime(value: string) {
  return value.slice(0, 5);
}

export default function Home() {
  const [queues, setQueues] = useState<Queue[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [hostHref, setHostHref] = useState("/login");
  const [hasSession, setHasSession] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const loadQueues = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) { setLoadError(true); setLoading(false); return; }
    const { data, error } = await supabase.from("queues").select("id, business_name, slug, description, logo_url, opens_at, closes_at, is_open").order("created_at", { ascending: false }).limit(200);
    if (error) { setLoadError(true); setQueues([]); }
    else { setLoadError(false); setQueues((data ?? []) as Queue[]); }
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialLoad() {
      const supabase = createClient();
      if (!supabase) { if (active) { setLoadError(true); setLoading(false); } return; }
      const { data, error } = await supabase.from("queues").select("id, business_name, slug, description, logo_url, opens_at, closes_at, is_open").order("created_at", { ascending: false }).limit(200);
      if (!active) return;
      if (error) { setLoadError(true); setQueues([]); }
      else { setLoadError(false); setQueues((data ?? []) as Queue[]); }
      setLoading(false);
    }
    void initialLoad();
    const supabase = createClient();
    const channel = supabase?.channel("homepage-queue-directory").on("postgres_changes", { event: "*", schema: "public", table: "queues" }, () => { void loadQueues(); }).subscribe();
    return () => { active = false; if (channel && supabase) void supabase.removeChannel(channel); };
  }, [loadQueues]);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    void supabase.auth.getUser().then(({ data }) => { const signedIn = Boolean(data.user); setHasSession(signedIn); setHostHref(signedIn ? "/dashboard" : "/login"); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => { const signedIn = Boolean(session); setHasSession(signedIn); setHostHref(signedIn ? "/dashboard" : "/login"); });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(timer); }, []);

  const filteredQueues = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es");
    return queues
      .filter((queue) => !term || `${queue.business_name} ${queue.slug}`.toLocaleLowerCase("es").includes(term))
      .map((queue) => ({ ...queue, accepting: queue.is_open && isWithinQueueHours(queue.opens_at, queue.closes_at, now) }))
      .sort((a, b) => Number(b.accepting) - Number(a.accepting) || a.business_name.localeCompare(b.business_name, "es"));
  }, [queues, search, now]);

  return <main className="qz-home">
    <header className="qz-navbar"><Link href="/" aria-label="QueueZero, inicio"><QueueZeroLogo /></Link><Link className="qz-host-button" href={hostHref}>{hasSession ? "Ir a mi panel" : "Soy anfitrión"}<span aria-hidden="true">→</span></Link></header>

    <section className="qz-hero">
      <div className="qz-hero-copy"><span className="qz-eyebrow"><i /> TU TIEMPO, DE VUELTA</span><h1>Turnos virtuales.<br /><span>Sin filas físicas.</span></h1><p>QueueZero conecta tu llegada con el momento justo. Elige un negocio, toma tu turno desde el teléfono y sigue la fila en tiempo real. Disponible dentro de 500 metros y en horario de atención.</p><a className="qz-primary-link" href="#negocios">Buscar un negocio <span aria-hidden="true">↓</span></a><div className="qz-hero-note"><span aria-hidden="true">◎</span> Proximidad validada · Horarios claros · Avance en vivo</div></div>
      <div className="qz-hero-art" aria-label="Ilustración de un turno virtual que avanza en vivo"><div className="qz-art-orbit qz-art-orbit-one"/><div className="qz-art-orbit qz-art-orbit-two"/><div className="qz-art-card"><div className="qz-art-card-top"><span className="qz-art-mark">Q</span><span><strong>Tu turno virtual</strong><small>En tiempo real</small></span><i>●</i></div><div className="qz-art-ticket">QZ<span>024</span></div><div className="qz-art-progress"><span/><span/><span/><span/><span/></div><div className="qz-art-card-bottom"><span>Tu lugar avanza</span><strong>03 delante</strong></div></div><span className="qz-art-caption qz-art-caption-top">Sin esperar en el local <b>↗</b></span><span className="qz-art-caption qz-art-caption-bottom"><i/> Estado actualizado en vivo</span><span className="qz-art-spark qz-art-spark-one">✳</span><span className="qz-art-spark qz-art-spark-two">✳</span></div>
    </section>

    <section className="qz-steps" aria-labelledby="qz-steps-title"><div className="qz-section-heading"><div><span className="qz-eyebrow">ASÍ DE FÁCIL</span><h2 id="qz-steps-title">Tu turno, en tres pasos.</h2></div><p>Menos tiempo esperando.<br/>Más tiempo para ti.</p></div><div className="qz-steps-grid">{steps.map((step) => <article className="qz-step" key={step.number}><span className="qz-step-number">{step.number}</span><span className="qz-step-arrow" aria-hidden="true">↗</span><h3>{step.title}</h3><p>{step.detail}</p></article>)}</div></section>

    <section className="qz-directory" id="negocios" aria-labelledby="qz-directory-title"><div className="qz-directory-heading"><div><span className="qz-eyebrow">DIRECTORIO DE NEGOCIOS</span><h2 id="qz-directory-title">¿A dónde vas hoy?</h2><p>Busca una empresa por nombre o encuentra su fila por enlace.</p></div><span className="qz-live-indicator"><i/> Sincronizado en vivo</span></div>
      <label className="qz-search"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><circle cx="8.7" cy="8.7" r="5.8" stroke="currentColor" strokeWidth="1.6"/><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por empresa o slug" aria-label="Buscar por empresa o slug"/><kbd>⌕</kbd></label>
      {loading ? <div className="qz-empty-state"><span className="qz-loader"/><p>Cargando filas...</p></div> : loadError ? <div role="alert" className="qz-empty-state"><span className="qz-empty-icon">!</span><h3>No pudimos cargar los negocios</h3><p>Revisa tu conexión e inténtalo de nuevo.</p><button type="button" onClick={() => { setLoading(true); void loadQueues(); }}>Reintentar</button></div> : filteredQueues.length === 0 ? <div className="qz-empty-state"><span className="qz-empty-icon">⌕</span><h3>{search ? "No hay coincidencias" : "Aún no hay filas registradas"}</h3><p>{search ? "Prueba con otro nombre o slug." : "Cuando un negocio configure su fila, podrás encontrarla aquí."}</p>{search && <button type="button" onClick={() => setSearch("")}>Limpiar búsqueda</button>}</div> : <div className="qz-business-grid">{filteredQueues.map((queue) => <Link className="qz-business-card" href={`/q/${queue.slug}`} key={queue.id}><div className="qz-business-top">{queue.logo_url ? <img className="qz-business-logo" src={queue.logo_url} alt={`Logo de ${queue.business_name}`}/> : <span className="qz-business-initial" aria-hidden="true">{queue.business_name.slice(0, 1).toUpperCase()}</span>}<span className={`qz-status ${queue.accepting ? "is-open" : "is-closed"}`}><i/>{queue.accepting ? "Abierta" : "Cerrada"}</span></div><h3>{queue.business_name}</h3><p className="qz-business-description">{queue.description?.trim() || "Consulta la fila y sus instrucciones al abrir este negocio."}</p><div className="qz-business-footer"><span className="qz-business-hours"><svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.3"/><path d="M8 4.5V8l2.2 1.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>{formatTime(queue.opens_at)} – {formatTime(queue.closes_at)}</span><span className="qz-card-link">Ver fila <b aria-hidden="true">↗</b></span></div></Link>)}</div>}
    </section>

    <footer className="qz-footer"><Link href="/" aria-label="QueueZero, inicio"><QueueZeroLogo /></Link><span>Menos fila. Más vida. <i>✳</i></span></footer>
  </main>;
}
