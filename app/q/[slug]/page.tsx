import { notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import CustomerQueue from "./customer-queue";

export default async function QueuePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await createClient();
  if (!supabase) notFound();
  const { data, error } = await supabase.from("queues").select("id, business_name, description, slug, logo_url, opens_at, closes_at, is_open, enforce_geofence, lat, lng, radius_meters").eq("slug", slug).maybeSingle();
  if (error || !data) return <main className="min-h-screen bg-[var(--paper)] px-5 py-8 text-[var(--ink)] sm:px-8"><div className="mx-auto max-w-3xl"><Link className="brand" href="/" aria-label="QueueZero, inicio"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>queue<span className="brand-light">zero</span></span></Link><section className="mt-16 rounded-3xl border border-stone-200 bg-white px-6 py-12 text-center shadow-sm sm:mt-24"><span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#eff2e7] font-[Manrope] text-2xl font-bold text-[#74854c]">?</span><h1 className="mt-5 font-[Manrope] text-3xl font-bold tracking-tight">No encontramos esta fila</h1><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-stone-600">El enlace puede estar incompleto o el negocio ya no tiene una fila disponible.</p><Link href="/" className="button button-dark mt-6">Explorar negocios <span aria-hidden="true">↗</span></Link></section></div></main>;
  return <CustomerQueue queue={data} />;
}
