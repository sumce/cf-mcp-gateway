import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Plus, ServerCog, ShieldCheck, TriangleAlert } from "lucide-react";
import { api, type AppItem, type LogItem } from "../lib/api";
import { CopyButton, EmptyState, ErrorNotice, Spinner, StatusBadge, TestBadge, timeAgo } from "../components/ui";

interface Stats { apps: number; enabledApps: number; calls24h: number; errors24h: number; activeGrants: number }

export function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [appsLoaded, setAppsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const [dashboardResult, appsResult, logsResult] = await Promise.allSettled([
      api.dashboard(), api.apps(1, 5), api.logs(1),
    ]);
    const nextErrors: string[] = [];
    if (dashboardResult.status === "fulfilled") setStats(dashboardResult.value.stats);
    else { setStats(null); nextErrors.push("Dashboard metrics are unavailable."); }
    if (appsResult.status === "fulfilled") { setApps(appsResult.value.apps); setAppsLoaded(true); }
    else { setAppsLoaded(false); nextErrors.push("Server list is unavailable."); }
    if (logsResult.status === "fulfilled") setLogs(logsResult.value.logs.slice(0, 5));
    else { setLogs([]); nextErrors.push("Recent activity is unavailable."); }
    setErrors(nextErrors);
    setLoading(false);
  };
  useEffect(() => { void load(); }, []);

  const cards = [
    { label: "MCP servers", value: stats?.apps ?? "—", hint: stats ? `${stats.enabledApps} enabled` : "Unavailable", icon: ServerCog },
    { label: "Requests · 24h", value: stats?.calls24h ?? "—", hint: stats ? "Recorded MCP requests" : "Unavailable", icon: Activity },
    { label: "HTTP errors · 24h", value: stats?.errors24h ?? "—", hint: stats ? "Recorded 4xx and 5xx responses" : "Unavailable", icon: TriangleAlert },
    { label: "Grant records", value: stats?.activeGrants ?? "—", hint: stats ? "OAuth grants indexed in D1" : "Unavailable", icon: ShieldCheck },
  ];

  if (loading) return <div className="grid min-h-[40vh] place-items-center text-slate-500"><Spinner size={24} /></div>;
  const needsAttention = apps.filter((app) => app.lastTest?.status === "error");

  return <div>
    <ErrorNotice message={errors.length ? errors.join(" ") : null} />
    <section className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div><h2 className="text-xl font-semibold tracking-tight">Gateway status</h2><p className="mt-1 text-sm text-slate-500">Current services, recorded requests and recent changes.</p></div>
      <Link to="/servers/new" className="btn-primary"><Plus size={16} /> Add MCP server</Link>
    </section>

    <section aria-label="Gateway metrics" className="mb-8 grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-5">
      {cards.map(({ label, value, hint, icon: Icon }) => <div key={label} className="border-b border-[#29313a] py-4 sm:py-5">
        <div className="flex items-center gap-2 text-sm text-slate-500"><Icon size={15} />{label}</div>
        <div className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{value}</div>
        <div className="mt-1 text-xs text-slate-500">{hint}</div>
      </div>)}
    </section>

    <div className="grid gap-8 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
      <section>
        <div className="mb-3 flex items-center justify-between"><h3 className="text-base font-semibold">Recent servers</h3><Link to="/servers" className="text-sm text-slate-500 hover:text-slate-200">View all <ArrowRight className="ml-1 inline" size={14} /></Link></div>
        {!appsLoaded ? <p className="py-8 text-sm text-slate-500">Server data could not be loaded.</p>
          : apps.length === 0 ? <EmptyState icon={<ServerCog size={24} />} title="No MCP servers yet" description="Add an allowed HTTPS upstream, test its connection, then share its gateway URL with an MCP client." action={<Link to="/servers/new" className="btn-primary"><Plus size={15} /> Add MCP server</Link>} />
            : <div className="divide-y divide-[#29313a] border-y border-[#29313a]">
              {apps.slice(0, 5).map((app) => <div key={app.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><Link to={`/servers/${app.id}/edit`} className="font-medium hover:underline">{app.name}</Link><StatusBadge enabled={app.enabled} /><TestBadge app={app} /></div>
                  <div className="mt-1 truncate font-mono text-xs text-slate-500">{app.proxyUrl}</div>
                  <div className="mt-1 text-xs text-slate-500">Updated {timeAgo(app.updatedAt)}</div>
                </div>
                <CopyButton value={app.proxyUrl} />
              </div>)}
            </div>}
      </section>

      <div className="space-y-8">
        <section>
          <h3 className="mb-3 text-base font-semibold">Needs attention</h3>
          {needsAttention.length === 0
            ? <p className="border-y border-[#29313a] py-4 text-sm text-slate-500">{appsLoaded ? "No failed connection tests recorded." : "Status is unavailable."}</p>
            : <ul className="divide-y divide-[#29313a] border-y border-[#29313a]">{needsAttention.slice(0, 5).map((app) => <li key={app.id} className="flex items-start justify-between gap-3 py-3"><div className="min-w-0"><Link className="font-medium hover:underline" to={`/servers/${app.id}/edit`}>{app.name}</Link><p className="mt-1 truncate text-xs text-slate-500">{app.lastTest?.error}</p></div><span className="shrink-0 text-xs text-slate-500">{timeAgo(app.lastTest?.at ?? null)}</span></li>)}</ul>}
        </section>
        <section>
          <div className="mb-3 flex items-center justify-between"><h3 className="text-base font-semibold">Recent activity</h3><Link to="/logs" className="text-sm text-slate-500 hover:text-slate-200">View logs <ArrowRight className="ml-1 inline" size={14} /></Link></div>
          {errors.some((error) => error.startsWith("Recent activity"))
            ? <p className="border-y border-[#29313a] py-4 text-sm text-slate-500">Activity is unavailable.</p>
            : logs.length === 0 ? <p className="border-y border-[#29313a] py-4 text-sm text-slate-500">No recent audit records.</p>
              : <ul className="divide-y divide-[#29313a] border-y border-[#29313a]">{logs.map((log) => <li key={log.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{log.action}{log.appName ? ` · ${log.appName}` : ""}</p><p className="mt-1 truncate text-xs text-slate-500">{log.actorId || "System"}</p></div><span className="shrink-0 text-xs text-slate-500">{timeAgo(log.createdAt)}</span></li>)}</ul>}
        </section>
      </div>
    </div>
  </div>;
}
