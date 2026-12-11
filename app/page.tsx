"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isWithinQueueHours } from "@/lib/queue-hours";

type Business = {
  id: string;
  name: string;
  slug: string;
  open: boolean;
  category: string;
  wait: string;
};

function normalizeBusiness(row: Record<string, unknown>, index: number): Business | null {
  const name = row.business_name;
  const slug = row.slug;
  if (typeof name !== "string" || typeof slug !== "string" || row.is_open !== true || typeof row.opens_at !== "string" || typeof row.closes_at !== "string" || !isWithinQueueHours(row.opens_at, row.closes_at)) return null;
  const open = true;
  return {
    id: String(row.id ?? slug ?? index),
    name,
    slug,
    open,
    category: String(row.description ?? "Negocio cercano"),
    wait: "Disponible",
  };
}

const steps = [
  { number: "01", icon: "⌕", title: "Encuentra tu lugar", copy: "Busca el negocio o escanea su código QR para ver su fila." },
  { number: "02", icon: "◎", title: "Toma tu turno", copy: "Únete cuando estés a menos de 500 metros del lugar." },
  { number: "03", icon: "↗", title: "Llega justo a tiempo", copy: "Sigue el avance en vivo y recibe el aviso cuando sea tu turno." },
];

export default function Home() {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadBusinesses() {
      const supabase = createClient();
      if (!supabase) {
        if (active) { setBusinesses([]); setLoading(false); }
        return;
      }
      const { data, error } = await supabase.from("queues").select("id, business_name, slug, is_open, opens_at, closes_at, description").eq("is_open", true).order("created_at").limit(50);
      if (!active) return;
      if (!error && data) {
        setConnected(true);
        const normalized = data.map((row, index) => normalizeBusiness(row as Record<string, unknown>, index)).filter((row): row is Business => row !== null);
        setBusinesses(normalized);
      } else {
        setBusinesses([]);
      }
      setLoading(false);
    }
    void loadBusinesses();
    return () => { active = false; };
  }, []);

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es");
    return businesses.filter((business) => !term || `${business.name} ${business.category}`.toLocaleLowerCase("es").includes(term));
  }, [businesses, search]);

  return (
    <main>
      <header className="site-header page-shell">
        <Link className="brand" href="/" aria-label="QueueZero, inicio">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span>queue<span className="brand-light">zero</span></span>
        </Link>
        <nav className="header-nav" aria-label="Navegación principal">
          <a href="#como-funciona">Cómo funciona</a>
          <Link className="login-link" href="/turnos">Ver turnos <span aria-hidden="true">↗</span></Link>
          <Link className="login-link" href="/login">Acceso para negocios <span aria-hidden="true">↗</span></Link>
        </nav>
      </header>

      <section className="hero page-shell">
        <div className="hero-copy">
          <div className="eyebrow"><span className="pulse-dot" /> MENOS FILA. MÁS VIDA.</div>
          <h1>Tu tiempo vale<br />más que una <span>fila.</span></h1>
          <p className="hero-description">Pide tu turno virtual y sigue la fila en vivo. Únete solo a menos de 500 metros y dentro del horario de atención; llega cuando sea tu momento.</p>
          <div className="hero-actions">
            <a className="button button-dark" href="#buscar">Encontrar un negocio <span aria-hidden="true">↓</span></a>
            <span className="distance-note"><span aria-hidden="true">◎</span> Turnos disponibles a 500 m</span>
          </div>
          <div className="social-proof"><div className="avatar-stack"><span>MG</span><span>JR</span><span>AL</span><b>+</b></div><span>Una mejor espera<br /><strong>para todos.</strong></span></div>
        </div>

        <div className="hero-visual" aria-label="Vista previa de un turno virtual">
          <div className="visual-orbit orbit-one" /><div className="visual-orbit orbit-two" />
          <div className="float-tag tag-top"><span className="mini-dot" /> Cerca de ti <b>· 320 m</b></div>
          <div className="ticket-card">
            <div className="ticket-top"><span className="ticket-logo">N</span><div><strong>Café Nómada</strong><small>San Salvador, ES</small></div><span className="open-label"><i /> Abierto</span></div>
            <div className="ticket-rule" />
            <div className="ticket-caption">TU TURNO VIRTUAL</div>
            <div className="ticket-number">A<span>024</span></div>
            <div className="ticket-bottom"><div><small>Personas delante</small><strong>03</strong></div><div><small>Espera aproximada</small><strong>12 <em>min</em></strong></div><span className="ticket-arrow">↗</span></div>
          </div>
          <div className="float-tag tag-bottom"><span className="live-wave"><i /><i /><i /></span> Tu turno avanza <b>en vivo</b></div>
          <span className="visual-cross cross-a">✳</span><span className="visual-cross cross-b">✳</span>
        </div>
        <div className="hero-index">01 <span /> 03</div>
      </section>

      <section className="how-section" id="como-funciona">
        <div className="page-shell how-inner">
          <div className="section-heading"><div><div className="eyebrow eyebrow-muted">ASÍ DE FÁCIL</div><h2>La fila, <span>sin la fila.</span></h2></div><p>Tres pasos para recuperar<br />tu tiempo.</p></div>
          <div className="steps-grid">{steps.map((step) => <article className="step-card" key={step.number}><div className="step-top"><span className="step-icon">{step.icon}</span><span>{step.number}</span></div><h3>{step.title}</h3><p>{step.copy}</p><span className="step-line" /></article>)}</div>
        </div>
      </section>

      <section className="action-section page-shell" id="buscar">
        <div className="action-intro"><div className="eyebrow eyebrow-muted">EMPIEZA POR AQUÍ</div><h2>¿Qué necesitas<br />hacer hoy?</h2><p>Encuentra un lugar o administra tu propio espacio.</p></div>
        <div className="action-cards">
          <div className="search-card">
            <div className="card-heading"><div><span className="card-kicker">PARA CLIENTES</span><h3>Encuentra tu lugar</h3></div><span className="card-icon search-icon" aria-hidden="true">⌕</span></div>
            <label className="search-box"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Busca una empresa o tienda" aria-label="Buscar empresa o tienda" /><kbd>⌘ K</kbd></label>
            <div className="results-header"><span>{search ? "RESULTADOS" : "CERCA DE TI"}</span><span>{connected ? "EN VIVO" : "VISTA PREVIA"} <i className={connected ? "live-dot" : "preview-dot"} /></span></div>
            <div className="business-list" aria-live="polite">
              {loading ? <div className="empty-state">Buscando lugares…</div> : filtered.length ? filtered.slice(0, 3).map((business) => <Link className="business-row" href={`/q/${business.slug}`} key={business.id}><span className="business-avatar">{business.name.slice(0, 1).toUpperCase()}</span><span className="business-info"><strong>{business.name}</strong><small>{business.category}</small></span><span className="business-status"><i />{business.wait}</span><span className="row-arrow">↗</span></Link>) : <div className="empty-state">{connected ? search ? `No encontramos “${search}”. Prueba otro nombre.` : "No hay negocios abiertos en este momento." : "Los locales disponibles aparecerán aquí cuando el servicio esté conectado."}</div>}
            </div>
            <Link className="search-footnote" href="/turnos"><span>↗</span> Ver todos los locales abiertos</Link>
            <p className="search-footnote"><span>◎</span> Solo puedes unirte a una fila cuando estés a menos de 500 m.</p>
          </div>
          <div className="host-card"><div className="host-decoration">Q<span>0</span></div><div className="host-content"><span className="card-kicker">PARA NEGOCIOS</span><h3>Tu fila también<br />puede ser inteligente.</h3><p>Organiza tus turnos, atiende mejor y deja que tus clientes esperen donde quieran.</p><Link className="button button-lime" href="/login">Soy anfitrión / Gestionar mi fila <span aria-hidden="true">↗</span></Link></div><div className="host-footer"><span>QUEUEZERO PARA EQUIPOS</span><span>→</span></div></div>
        </div>
      </section>

      <footer className="site-footer page-shell"><Link className="brand footer-brand" href="/"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>queue<span className="brand-light">zero</span></span></Link><span>© 2026 QueueZero. Tu tiempo, de vuelta.</span><span>HECHO PARA ESPERAR MENOS <span className="footer-heart">✳</span></span></footer>
    </main>
  );
}
