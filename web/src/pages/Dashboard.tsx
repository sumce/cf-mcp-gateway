import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ServerCog, Activity, TriangleAlert, ShieldCheck, Plus, ArrowRight, Waypoints, KeyRound } from "lucide-react";
import { api, type AppItem } from "../lib/api";
import { CopyButton, ErrorNotice, Spinner, StatusBadge, TestBadge, timeAgo } from "../components/ui";

interface Stats { apps: number; enabledApps: number; calls24h: number; errors24h: number; activeGrants: number }

export function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [dash, appData] = await Promise.all([api.dashboard(), api.apps()]);
      setStats(dash.stats);
      setApps(appData.apps);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const cards = [
    { label: "MCP applications", value: stats?.apps ?? "—", hint: `${stats?.enabledApps ?? 0} enabled`, icon: ServerCog, color: "text-sky-300 bg-sky-400/10" },
    { label: "MCP calls · 24h", value: stats?.calls24h ?? "—", hint: "All authenticated methods", icon: Activity, color: "text-emerald-300 bg-emerald-400/10" },
    { label: "Errors · 24h", value: stats?.errors24h ?? "—", hint: "HTTP 4xx and 5xx responses", icon: TriangleAlert, color: "text-amber-300 bg-amber-400/10" },
    { label: "OAuth grants", value: stats?.activeGrants ?? "—", hint: "Indexed active consents", icon: ShieldCheck, color: "text-violet-300 bg-violet-400/10" },
  ];

  if (loading) return <div className="grid min-h-[40vh] place-items-center text-slate-500"><Spinner size={24} /></div>;

  return <div>
    <ErrorNotice message={error} />
    <section className="card mb-7 p-6 sm:p-8">
      <div className="max-w-3xl">
        <div className="mb-3 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#67dcb5]"><Waypoints size={14} /> {apps.length === 0 ? "First-use checklist" : "Gateway overview"}</div>
        <h2 className="text-2xl font-bold tracking-tight sm:text-[30px]">{apps.length === 0 ? "Connect your first MCP server." : "Keep your MCP gateway healthy."}</h2>
        <p className="mt-3 text-sm leading-6 text-slate-400">{apps.length === 0 ? "Complete the short setup path below. Credentials stay encrypted at rest and never reach MCP clients." : "Review real traffic, authorization and connection-test results from one place."}</p>
        {apps.length === 0 ? <div className="mt-6 grid gap-2 text-sm sm:grid-cols-2"><div className="rounded-xl border border-[#243141] bg-[#0b1118] px-4 py-3 text-slate-300"><span className="mr-2 text-emerald-300">1</span> Add an allowed upstream hostname</div><div className="rounded-xl border border-[#243141] bg-[#0b1118] px-4 py-3 text-slate-300"><span className="mr-2 text-emerald-300">2</span> Add and test the MCP service</div><div className="rounded-xl border border-[#243141] bg-[#0b1118] px-4 py-3 text-slate-300"><span className="mr-2 text-emerald-300">3</span> Copy the public MCP URL</div><div className="rounded-xl border border-[#243141] bg-[#0b1118] px-4 py-3 text-slate-300"><span className="mr-2 text-emerald-300">4</span> Authorize it in your client</div></div> : null}
        <div className="mt-6 flex flex-wrap gap-3"><Link to="/servers/new" className="btn-primary"><Plus size={17} /> {apps.length === 0 ? "Add MCP server" : "Add another server"}</Link><Link to="/servers" className="btn-secondary">Manage servers <ArrowRight size={15} /></Link></div>
      </div>
    </section>

    <section className="mb-7 grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
      {cards.map(({ label, value, hint, icon: Icon, color }) => <div key={label} className="card p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[11px] font-semibold text-slate-500 sm:text-xs">{label}</div>
          <div className={`grid h-8 w-8 place-items-center rounded-lg ${color}`}><Icon size={16} /></div>
        </div>
        <div className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{value}</div>
        <div className="mt-1 text-[11px] text-slate-600">{hint}</div>
      </div>)}
    </section>

    <section className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-[#202c39] px-5 py-4">
        <div><h3 className="text-sm font-bold">Recent servers</h3><p className="mt-0.5 text-xs text-slate-500">Latest connection test and endpoint</p></div>
        <Link to="/servers" className="text-xs font-semibold text-[#6ee7b7] hover:text-[#a2f5d5]">View all</Link>
      </div>
      {apps.length === 0 ? <div className="px-6 py-14 text-center">
        <KeyRound className="mx-auto mb-3 text-slate-600" size={30} />
        <h4 className="font-semibold">No upstream connected yet</h4>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">Start with Coolify: allow its hostname in <code className="text-slate-300">ALLOWED_UPSTREAM_HOSTS</code>, then add its MCP URL and read-only API token.</p>
        <Link to="/servers/new" className="btn-primary mt-5"><Plus size={16} /> Add your first server</Link>
      </div> : <div className="divide-y divide-[#1b2631]">
        {apps.slice(0, 5).map((app) => <div key={app.id} className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><Link to={`/servers/${app.id}/edit`} className="font-semibold hover:text-[#74efc3]">{app.name}</Link><StatusBadge enabled={app.enabled} /></div>
            <div className="mt-1 truncate font-mono text-[11px] text-slate-500">{app.proxyUrl}</div>
          </div>
          <div className="flex items-center gap-4">
            <TestBadge app={app} />
            <span className="hidden text-[11px] text-slate-600 md:block">{timeAgo(app.lastTest?.at ?? null)}</span>
            <CopyButton value={app.proxyUrl} />
          </div>
        </div>)}
      </div>}
    </section>
  </div>;
}
