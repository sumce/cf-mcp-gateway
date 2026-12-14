import { useEffect, useRef, useState } from "react";
import { ScrollText, ChevronLeft, ChevronRight, Filter } from "lucide-react";
import { api, type AppItem, type LogItem } from "../lib/api";
import { EmptyState, ErrorNotice, Spinner, timeAgo } from "../components/ui";

export function Logs() {
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [appId, setAppId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSequence = useRef(0);

  useEffect(() => { void api.apps(1, 100).then((data) => setApps(data.apps)).catch(() => undefined); }, []);
  useEffect(() => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    api.logs(page, appId || undefined).then((data) => {
      if (sequence === requestSequence.current) {
        setLogs(data.logs); setTotal(data.pagination.total); setError(null);
      }
    }).catch((err) => {
      if (sequence === requestSequence.current) setError(err instanceof Error ? err.message : "Failed to load logs");
    }).finally(() => {
      if (sequence === requestSequence.current) setLoading(false);
    });
    return () => { if (sequence === requestSequence.current) requestSequence.current++; };
  }, [page, appId]);

  const pages = Math.max(1, Math.ceil(total / 25));
  return <div>
    <div className="mb-5 flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-2 text-xs text-slate-500"><Filter size={14} /> Filter by app</div>
      <select className="input !w-auto !py-2 text-xs" value={appId} onChange={(e) => { setAppId(e.target.value); setPage(1); }}>
        <option value="">All applications</option>
        {apps.map((app) => <option key={app.id} value={app.id}>{app.name}</option>)}
      </select>
      <div className="ml-auto text-xs text-slate-600">{total} records · retention configured in Worker</div>
    </div>
    <ErrorNotice message={error} />
    {loading ? <div className="grid min-h-[35vh] place-items-center"><Spinner size={24} /></div> : logs.length === 0 ? <EmptyState icon={<ScrollText size={26} />} title="No audit records" description="Administrative changes, connection tests and MCP request statuses will appear here. Bodies, credentials, OAuth codes and session IDs are never recorded." /> : <div className="card overflow-x-auto scrollbar-thin">
      <table className="w-full min-w-[860px] border-collapse">
        <thead><tr><th className="table-head">Time</th><th className="table-head">Action</th><th className="table-head">App</th><th className="table-head">Actor</th><th className="table-head">Status</th><th className="table-head">Duration</th><th className="table-head">Request ID</th></tr></thead>
        <tbody>{logs.map((log) => <tr key={log.id} className="hover:bg-white/[0.018]">
          <td className="table-cell whitespace-nowrap text-xs text-slate-500" title={log.createdAt}>{timeAgo(log.createdAt)}</td>
          <td className="table-cell"><code className="rounded-md bg-white/[0.04] px-2 py-1 text-[11px] text-slate-300">{log.action}</code>{log.metadata?.protocol ? <span className="ml-2 text-[10px] text-slate-600">{String(log.metadata.protocol)}</span> : null}</td>
          <td className="table-cell text-xs text-slate-400">{log.appName || "—"}</td>
          <td className="table-cell"><span className="block max-w-[160px] truncate text-[11px] text-slate-500" title={log.actorId || ""}>{log.actorId || "system"}</span></td>
          <td className="table-cell"><span className={`text-xs font-semibold ${(log.status ?? 500) < 400 ? "text-emerald-300" : "text-rose-300"}`}>{log.status ?? "—"}</span></td>
          <td className="table-cell text-xs text-slate-500">{log.durationMs != null ? `${log.durationMs} ms` : "—"}</td>
          <td className="table-cell"><code className="text-[10px] text-slate-600">{log.requestId.slice(0, 13)}</code></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {pages > 1 && <div className="mt-5 flex items-center justify-between">
      <button className="btn-secondary !py-2 text-xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={14} /> Previous</button>
      <span className="text-xs text-slate-500">Page {page} of {pages}</span>
      <button className="btn-secondary !py-2 text-xs" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight size={14} /></button>
    </div>}
  </div>;
}
