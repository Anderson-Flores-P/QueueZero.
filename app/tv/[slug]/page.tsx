import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import KioskScreen from "./kiosk-screen";

export default async function KioskPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await createClient();
  if (!supabase) notFound();
  const { data, error } = await supabase.from("queues").select("id, slug, business_name, logo_url").eq("slug", slug).maybeSingle();
  if (error || !data) notFound();
  return <KioskScreen queue={data} />;
}
