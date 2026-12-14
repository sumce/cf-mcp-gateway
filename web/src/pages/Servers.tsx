import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiClientError, api, type AppItem } from "../lib/api";
import { CopyButton, EmptyState, ErrorNotice, Modal, Spinner, StatusBadge, TestBadge, timeAgo } from "../components/ui";
import { Plus, PlugZap, Power, Server, ShieldOff, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";

const PAGE_SIZE = 25;

export function Servers() {
  const { t } = useI18n();
  const [apps, setApps] = useState<AppItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("updated");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyActions, setBusyActions] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<AppItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const requestSequence = useRef(0);
  const navigate = useNavigate();

  const load = async () => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    try {
      const data = await api.apps(page, PAGE_SIZE, query, status, sort);
      if (sequence !== requestSequence.current) return;
      const lastPage = Math.max(1, Math.ceil(data.pagination.total / PAGE_SIZE));
      setTotal(data.pagination.total);
      if (page > lastPage) { setPage(lastPage); return; }
      setApps(data.apps);
      setError(null);
    } catch (err) {
      if (sequence === requestSequence.current) setError(err instanceof Error ? err.message : "Failed to load servers");
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    return () => { if (requestSequence.current > 0) requestSequence.current++; };
  }, [page, query, status, sort]);

  const isBusy = (id: string, kind: string) => !!busyActions[`${id}:${kind}`];
  const run = async (id: string, kind: string, action: () => Promise<unknown>): Promise<boolean> => {
    const key = `${id}:${kind}`;
    setBusyActions((current) => ({ ...current, [key]: true }));
    setActionError(null);
    try {
      await action();
      await load();
      return true;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Operation failed");
      if (err instanceof ApiClientError && err.status === 202) {
        await load();
        return true;
      }
      return false;
    } finally {
      setBusyActions((current) => { const next = { ...current }; delete next[key]; return next; });
    }
  };

  const toggle = (app: AppItem) => run(app.id, "toggle", () => api.updateApp(app.id, { enabled: !app.enabled }));
  const test = (app: AppItem) => run(app.id, "test", () => api.testApp(app.id));
  const revoke = (app: AppItem) => {
    if (!confirm(t("Revoke all current OAuth grants and sessions for {name}? Clients must authorize again.", { name: app.name }))) return;
    void run(app.id, "revoke", () => api.revokeApp(app.id));
  };
  const remove = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    if (await run(target.id, "delete", () => api.deleteApp(target.id))) setDeleteTarget(null);
  };
  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    setQuery(searchInput.trim());
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return <div>
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm text-slate-500">{loading ? t("Loading servers…") : t("{count} servers", { count: total })}</p><p className="mt-1 text-sm text-slate-500">{t("Each server has its own gateway URL and authorization boundary.")}</p></div>
      <Link to="/servers/new" className="btn-primary"><Plus size={16} /> {t("Add MCP server")}</Link>
    </div>
    <form onSubmit={submitSearch} className="mb-5 flex flex-wrap items-center gap-3">
      <input className="input !w-full sm:!w-64" type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder={t("Search name or slug")} aria-label={t("Search servers")} />
      <button className="btn-secondary !py-2 text-xs" type="submit">{t("Search")}</button>
      <select className="input !w-auto !py-2 text-xs" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }} aria-label={t("Filter servers by status")}>
        <option value="all">{t("All statuses")}</option><option value="enabled">{t("Enabled")}</option><option value="disabled">{t("Disabled")}</option><option value="success">{t("Test succeeded")}</option><option value="error">{t("Test failed")}</option><option value="untested">{t("Not tested")}</option>
      </select>
      <select className="input !w-auto !py-2 text-xs" value={sort} onChange={(event) => { setPage(1); setSort(event.target.value); }} aria-label={t("Sort servers")}>
        <option value="updated">{t("Recently updated")}</option><option value="created">{t("Recently added")}</option><option value="name">{t("Name A to Z")}</option><option value="status">{t("Test status")}</option>
      </select>
    </form>
    <ErrorNotice message={error || actionError} />
    {error && <button className="btn-secondary mb-4 !py-2 text-xs" onClick={() => void load()}>{t("Retry loading servers")}</button>}
    {loading && apps.length === 0 ? <div className="grid min-h-[30vh] place-items-center"><Spinner size={24} /></div>
      : error && apps.length === 0 ? <EmptyState icon={<Server size={25} />} title={t("Servers unavailable")} description={t("The server list could not be loaded. Retry after the control plane is reachable.")} />
      : apps.length === 0 ? <EmptyState icon={<Server size={25} />} title={t(query || status !== "all" ? "No matching servers" : "No MCP servers yet")} description={t(query || status !== "all" ? "Try another search or status filter." : "Add an allowed HTTPS upstream, test its connection and share its gateway URL with an MCP client.")} action={query || status !== "all" ? undefined : <Link to="/servers/new" className="btn-primary"><Plus size={15} /> {t("Add MCP server")}</Link>} />
        : <>
          <div className="hidden overflow-x-auto border-y border-[var(--ui-border)] lg:block">
            <table className="w-full min-w-[980px] border-collapse text-left">
              <thead><tr><th className="table-head">{t("Server")}</th><th className="table-head">{t("Upstream")}</th><th className="table-head">{t("Gateway endpoint")}</th><th className="table-head">{t("Connection test")}</th><th className="table-head">{t("Updated")}</th><th className="table-head text-right">{t("Actions")}</th></tr></thead>
              <tbody>{apps.map((app) => <tr key={app.id} className="hover-row">
                <td className="table-cell"><div className="flex items-center gap-2"><Server size={15} className="shrink-0 text-slate-500" /><div className="min-w-0"><Link to={`/servers/${app.id}/edit`} className="font-medium hover:underline">{app.name}</Link><div className="mt-1 flex items-center gap-2"><code className="text-xs text-slate-500">/{app.slug}</code><StatusBadge enabled={app.enabled} /></div></div></div></td>
                <td className="table-cell"><div className="max-w-[220px] truncate font-mono text-xs text-slate-500" title={app.upstreamUrl}>{app.upstreamUrl}</div><div className="mt-1 text-xs text-slate-500">{t(app.authType === "none" ? "No auth" : app.authType === "bearer" ? "Bearer token" : "Custom headers")}</div></td>
                <td className="table-cell"><div className="flex max-w-[260px] items-center gap-2"><code className="truncate font-mono text-xs text-slate-400" title={app.proxyUrl}>{app.proxyUrl}</code><CopyButton value={app.proxyUrl} label="" /></div></td>
                <td className="table-cell"><TestBadge app={app} /><div className="mt-1 text-xs text-slate-500">{timeAgo(app.lastTest?.at ?? null)}</div></td>
                <td className="table-cell whitespace-nowrap text-xs text-slate-500">{timeAgo(app.updatedAt)}</td>
                <td className="table-cell"><div className="flex justify-end gap-1">
                  <Link className="btn-ghost !px-2 !py-2 text-xs" to={`/servers/${app.id}/edit`}>{t("Edit")}</Link>
                  <button className="btn-ghost !px-2 !py-2 text-xs" disabled={isBusy(app.id, "test")} onClick={() => void test(app)} aria-label={t("Test {name}", { name: app.name })}>{isBusy(app.id, "test") ? <Spinner size={14} /> : <PlugZap size={14} />}</button>
                  <details className="relative"><summary className="btn-ghost cursor-pointer list-none !px-2 !py-2 text-xs" aria-label={t("More actions for {name}", { name: app.name })}>{t("More")}</summary><div className="surface-menu absolute right-0 z-20 mt-1 grid min-w-40 gap-1 rounded-lg p-1">
                    <button className="btn-ghost justify-start !px-2 !py-2 text-xs" disabled={isBusy(app.id, "toggle")} onClick={() => void toggle(app)}><Power size={14} /> {t(app.enabled ? "Disable" : "Enable")}</button>
                    <button className="btn-ghost justify-start !px-2 !py-2 text-xs" disabled={isBusy(app.id, "revoke")} onClick={() => revoke(app)}><ShieldOff size={14} /> {t("Revoke access")}</button>
                    <button className="btn-ghost danger-text justify-start !px-2 !py-2 text-xs" onClick={() => setDeleteTarget(app)}><Trash2 size={14} /> {t("Delete")}</button>
                  </div></details>
                </div></td>
              </tr>)}</tbody>
            </table>
          </div>

          <ul className="divide-y divide-[var(--ui-border)] border-y border-[var(--ui-border)] lg:hidden">
            {apps.map((app) => <li key={app.id} className="py-4">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><Link to={`/servers/${app.id}/edit`} className="font-medium hover:underline">{app.name}</Link><div className="mt-1 flex flex-wrap items-center gap-2"><code className="text-xs text-slate-500">/{app.slug}</code><StatusBadge enabled={app.enabled} /><TestBadge app={app} /></div></div><CopyButton value={app.proxyUrl} label="" /></div>
              <p className="mt-3 truncate font-mono text-xs text-slate-500" title={app.upstreamUrl}>{app.upstreamUrl}</p>
              <div className="mt-3 flex flex-wrap gap-2"><Link className="btn-ghost !px-2 !py-2 text-xs" to={`/servers/${app.id}/edit`}>{t("Edit")}</Link><button className="btn-ghost !px-2 !py-2 text-xs" disabled={isBusy(app.id, "test")} onClick={() => void test(app)}>{isBusy(app.id, "test") ? <Spinner size={14} /> : <PlugZap size={14} />} {t("Test")}</button><button className="btn-ghost !px-2 !py-2 text-xs" disabled={isBusy(app.id, "toggle")} onClick={() => void toggle(app)}><Power size={14} /> {t(app.enabled ? "Disable" : "Enable")}</button><button className="btn-ghost !px-2 !py-2 text-xs" onClick={() => revoke(app)}><ShieldOff size={14} /> {t("Revoke")}</button><button className="btn-ghost danger-text !px-2 !py-2 text-xs" onClick={() => setDeleteTarget(app)}><Trash2 size={14} /> {t("Delete")}</button></div>
            </li>)}
          </ul>
        </>}

    {pageCount > 1 && <div className="mt-5 flex items-center justify-between">
      <button className="btn-secondary !py-2 text-xs" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>{t("Previous")}</button>
      <span className="text-xs text-slate-500">{t("Page {page} of {count}", { page, count: pageCount })}</span>
      <button className="btn-secondary !py-2 text-xs" disabled={page >= pageCount || loading} onClick={() => setPage((value) => value + 1)}>{t("Next")}</button>
    </div>}

    <Modal open={!!deleteTarget} title={t("Delete MCP server?")} danger onClose={() => setDeleteTarget(null)}>
      <p className="text-sm leading-6 text-slate-500"><strong className="text-[var(--ui-text)]">{deleteTarget?.name}</strong> {t("will stop serving immediately. Its gateway sessions are invalidated and its URL slug is retired. OAuth provider cleanup can take a separate retry if the provider is temporarily unavailable.")}</p>
      <div className="mt-6 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setDeleteTarget(null)}>{t("Cancel")}</button><button className="btn-danger" disabled={!!deleteTarget && isBusy(deleteTarget.id, "delete")} onClick={() => void remove()}>{deleteTarget && isBusy(deleteTarget.id, "delete") ? <Spinner /> : <Trash2 size={15} />} {t("Delete permanently")}</button></div>
    </Modal>
  </div>;
}
