import { useEffect, useRef, useState } from "react";
import { ScrollText, ChevronLeft, ChevronRight, Filter } from "lucide-react";
import { api, type AppItem, type LogItem } from "../lib/api";
import { EmptyState, ErrorNotice, Spinner, timeAgo } from "../components/ui";
import { useI18n } from "../i18n";

export function Logs() {
  const { t } = useI18n();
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
      <div className="flex items-center gap-2 text-sm text-slate-500"><Filter size={14} /> {t("Filter by app")}</div>
      <select className="input !w-auto !py-2 text-xs" value={appId} onChange={(e) => { setAppId(e.target.value); setPage(1); }}>
        <option value="">{t("All applications")}</option>
        {apps.map((app) => <option key={app.id} value={app.id}>{app.name}</option>)}
      </select>
      <div className="ml-auto text-sm text-slate-500">{t("{count} records · retention configured in Worker", { count: total })}</div>
    </div>
    <ErrorNotice message={error} />
    {loading ? <div className="grid min-h-[35vh] place-items-center"><Spinner size={24} /></div> : logs.length === 0 ? <EmptyState icon={<ScrollText size={26} />} title={t("No audit records")} description={t("Administrative changes, connection tests and MCP request statuses will appear here. Bodies, credentials, OAuth codes and session IDs are never recorded.")} /> : <div className="card overflow-x-auto scrollbar-thin">
      <table className="w-full min-w-[860px] border-collapse">
        <thead><tr><th className="table-head">{t("Time")}</th><th className="table-head">{t("Action")}</th><th className="table-head">{t("App")}</th><th className="table-head">{t("Actor")}</th><th className="table-head">{t("Status")}</th><th className="table-head">{t("Duration")}</th><th className="table-head">{t("Request ID")}</th></tr></thead>
        <tbody>{logs.map((log) => <tr key={log.id} className="hover-row">
          <td className="table-cell whitespace-nowrap text-xs text-slate-500" title={log.createdAt}>{timeAgo(log.createdAt)}</td>
          <td className="table-cell"><code className="rounded bg-[var(--ui-code)] px-2 py-1 text-xs text-slate-700">{t(log.action)}</code>{log.metadata?.protocol ? <span className="ml-2 text-xs text-slate-500">{String(log.metadata.protocol)}</span> : null}</td>
          <td className="table-cell text-xs text-slate-400">{log.appName || "—"}</td>
          <td className="table-cell"><span className="block max-w-[160px] truncate text-xs text-slate-500" title={log.actorId || ""}>{log.actorId || t("system")}</span></td>
          <td className="table-cell"><span className={`badge ${((log.status ?? 500) < 400) ? "status-success" : "status-error"}`}>{log.status ?? "—"}</span></td>
          <td className="table-cell text-xs text-slate-500">{log.durationMs != null ? `${log.durationMs} ms` : "—"}</td>
          <td className="table-cell"><code className="text-[10px] text-slate-600">{log.requestId.slice(0, 13)}</code></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {pages > 1 && <div className="mt-5 flex items-center justify-between">
      <button className="btn-secondary !py-2 text-xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={14} /> {t("Previous")}</button>
      <span className="text-xs text-slate-500">{t("Page {page} of {count}", { page, count: pages })}</span>
      <button className="btn-secondary !py-2 text-xs" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t("Next")} <ChevronRight size={14} /></button>
    </div>}
  </div>;
}
