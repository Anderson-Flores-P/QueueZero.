"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isWithinQueueHours } from "@/lib/queue-hours";

type Business = { id: string; business_name: string; description: string | null; slug: string; logo_url: string | null; opens_at: string; closes_at: string; is_open: boolean; enforce_geofence: boolean; lat: number | null; lng: number | null };

export default function CustomerDirectory() {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const refresh = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) { setError("No se pudo conectar con los negocios. Intenta de nuevo más tarde."); setLoading(false); return; }
    const { data, error: queryError } = await supabase.from("queues").select("id, business_name, description, slug, logo_url, opens_at, closes_at, is_open, enforce_geofence, lat, lng").eq("is_open", true).order("created_at");
    if (queryError) setError("No se pudieron cargar los negocios disponibles.");
    else { setBusinesses((data ?? []) as Business[]); setError(""); }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const supabase = createClient();
    if (!supabase) return;
    const channel = supabase.channel("public-queue-directory").on("postgres_changes", { event: "*", schema: "public", table: "queues" }, () => { void refresh(); }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [refresh]);

  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(timer); }, []);

  const accepting = useMemo(() => businesses.filter((business) => isWithinQueueHours(business.opens_at, business.closes_at, now)), [businesses, now]);
  const filtered = useMemo(() => { const term = search.trim().toLocaleLowerCase("es"); return accepting.filter((business) => `${business.business_name} ${business.description ?? ""}`.toLocaleLowerCase("es").includes(term)); }, [accepting, search]);

  return <main className="min-h-screen bg-[var(--paper)] px-5 py-6 text-[var(--ink)] sm:px-8 sm:py-9">
    <div className="mx-auto max-w-5xl">
      <header className="flex items-center justify-between border-b border-[var(--line)] pb-5"><Link className="brand" href="/" aria-label="QueueZero, inicio"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>queue<span className="brand-light">zero</span></span></Link><Link href="/login" className="text-xs font-semibold text-stone-600 hover:text-stone-950">Soy anfitrión ↗</Link></header>
      <section className="py-10 sm:py-14"><span className="eyebrow"><span className="pulse-dot" /> TURNOS DISPONIBLES</span><div className="mt-4 flex flex-wrap items-end justify-between gap-5"><div><h1 className="font-[Manrope] text-4xl font-bold tracking-[-.06em] sm:text-6xl">Elige dónde<br /><span className="text-[#a3af7d]">hacer tu fila.</span></h1><p className="mt-4 max-w-lg text-sm leading-6 text-stone-600">Explora negocios que están atendiendo ahora. Tu turno siempre se crea en la fila del lugar que elijas.</p></div><span className="rounded-full border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-600">{accepting.length} {accepting.length === 1 ? "local disponible" : "locales disponibles"}</span></div>
        <label className="mt-8 flex h-12 max-w-xl items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 shadow-sm focus-within:border-[#9bab72] focus-within:ring-2 focus-within:ring-lime-100"><span className="text-xl text-stone-400" aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar un negocio" aria-label="Buscar un negocio" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-stone-400" /></label>
      </section>
      {loading ? <div className="rounded-2xl border border-stone-200 bg-white p-8 text-sm text-stone-500">Buscando locales abiertos…</div> : error ? <div role="alert" className="rounded-2xl bg-rose-50 p-6 text-sm text-rose-800">{error}<button className="ml-3 font-bold underline" onClick={() => { setLoading(true); void refresh(); }}>Reintentar</button></div> : filtered.length ? <section aria-label="Negocios abiertos" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filtered.map((business) => <Link key={business.id} href={`/q/${business.slug}`} className="group flex min-h-52 flex-col rounded-2xl border border-stone-200 bg-white p-5 shadow-sm transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-[#c8d2ae] hover:shadow-md active:scale-[.99]"><div className="flex items-start justify-between gap-3"><span className="grid h-12 w-12 place-items-center overflow-hidden rounded-xl bg-[#eff2e7] font-[Manrope] text-lg font-bold text-[#74854c]">{business.logo_url ? <img src={business.logo_url} alt={`Logo de ${business.business_name}`} className="h-full w-full object-cover" /> : business.business_name.slice(0, 1).toUpperCase()}</span><span className="business-status"><i />Abierto</span></div><h2 className="mt-5 font-[Manrope] text-lg font-bold tracking-tight">{business.business_name}</h2><p className="mt-2 line-clamp-2 flex-1 text-xs leading-5 text-stone-500">{business.description || "Consulta la fila y toma tu turno virtual."}</p><div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3 text-[10px] text-stone-500"><span>{business.opens_at.slice(0, 5)}–{business.closes_at.slice(0, 5)}</span><span className="font-bold text-[#718443] group-hover:text-stone-950">Ver fila <span aria-hidden="true">↗</span></span></div></Link>)}</section> : <div className="rounded-2xl border border-stone-200 bg-white px-6 py-10 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-[#eff2e7] text-xl text-[#74854c]">⌕</span><h2 className="mt-4 font-[Manrope] text-lg font-bold">{search ? "No encontramos ese negocio" : "No hay locales abiertos ahora"}</h2><p className="mx-auto mt-2 max-w-md text-xs leading-5 text-stone-500">{search ? "Prueba con otro nombre o borra la búsqueda para ver todos los locales disponibles." : "Vuelve a consultar más tarde. Los negocios aparecerán aquí cuando su horario y fila estén activos."}</p>{search && <button onClick={() => setSearch("")} className="mt-4 text-xs font-bold text-[#718443]">Limpiar búsqueda</button>}</div>}
      <footer className="mt-12 border-t border-[var(--line)] py-5 text-center text-xs text-stone-400">QueueZero · Cada turno, en el lugar correcto.</footer>
    </div>
  </main>;
}
