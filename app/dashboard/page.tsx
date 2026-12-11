import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import SignOutButton from "./sign-out-button";
import HostDashboard, { type Queue } from "./host-dashboard";

export default async function DashboardPage() {
  const supabase = await createClient();
  if (!supabase) redirect("/login?setup=required");

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data } = await supabase.from("queues").select("id, owner_id, business_name, description, slug, logo_url, lat, lng, radius_meters, enforce_geofence, opens_at, closes_at, is_open").eq("owner_id", user.id).maybeSingle();
  const queue = data as Queue | null;

  return (
    <main className="dashboard-page dashboard-page-wide">
      <header className="dashboard-header">
        <Link className="brand" href="/" aria-label="QueueZero, inicio"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>queue<span className="brand-light">zero</span></span></Link>
        <div className="dashboard-user"><span>{user.email}</span><SignOutButton /></div>
      </header>
      <HostDashboard userId={user.id} initialQueue={queue} />
      <footer className="auth-footer dashboard-footer"><span>© 2026 QueueZero</span><span>QUEUEZERO PARA EQUIPOS <i>✳</i></span></footer>
    </main>
  );
}
