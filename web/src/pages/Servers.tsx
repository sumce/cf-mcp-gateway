import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Server, Pencil, Trash2, Power, PlugZap, ShieldOff, Copy, ExternalLink } from "lucide-react";
import { api, type AppItem } from "../lib/api";
import { CopyButton, EmptyState, ErrorNotice, Modal, Spinner, StatusBadge, TestBadge, timeAgo } from "../components/ui";

export function Servers() {
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AppItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const navigate = useNavigate();

  const load = async () => {
    try {
      const data = await api.apps();
      setApps(data.apps);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load servers");
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const run = async (id: string, action: () => Promise<unknown>, message?: string) => {
    setBusyId(id);
    setActionError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : message || "Operation failed");
    } finally { setBusyId(null); }
  };

  const toggle = (app: AppItem) => run(app.id, () => api.updateApp(app.id, { enabled: !app.enabled }));
  const test = (app: AppItem) => run(app.id, () => api.testApp(app.id));
  const revoke = (app: AppItem) => {
    if (!confirm(`Revoke all current OAuth grants and sessions for ${app.name}? Clients must authorize again.`)) return;
    void run(app.id, () => api.revokeApp(app.id));
  };
  const remove = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    await run(target.id, () => api.deleteApp(target.id));
    setDeleteTarget(null);
  };

  if (loading) return <div className="grid min-h-[40vh] place-items-center text-slate-500"><Spinner size={24} /></div>;

  return <div>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="text-sm text-slate-500">{apps.length} application{apps.length === 1 ? "" : "s"} · changes take effect immediately, no redeploy.</div>
      <Link to="/servers/new" className="btn-primary"><Plus size={17} /> Add server</Link>
    </div>
    <ErrorNotice message={error || actionError} />
    {apps.length === 0 ? <EmptyState
      icon={<Server size={26} />}
      title="No MCP servers configured"
      description="Add Coolify, Home Assistant or another HTTPS Streamable HTTP MCP endpoint. Each application gets a separate URL, credential and OAuth audience."
      action={<Link to="/servers/new" className="btn-primary"><Plus size={16} /> Add MCP server</Link>}
    /> : <div className="grid gap-4 xl:grid-cols-2">
      {apps.map((app) => <article key={app.id} className="card group p-5">
        <div className="flex items-start gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#293a4b] bg-gradient-to-br from-[#1a2a38] to-[#111923] text-[#83c9ef]"><Server size={20} /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-[15px] font-bold">{app.name}</h3><StatusBadge enabled={app.enabled} /></div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">/{app.slug}/mcp · {app.authType}</div>
          </div>
          <TestBadge app={app} />
        </div>

        <div className="mt-4 rounded-xl border border-[#1d2a36] bg-[#0a1016] p-3">
          <div className="mb-1.5 text-[9px] font-bold uppercase tracking-[0.16em] text-slate-600">Public MCP endpoint</div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#8bdcc0]">{app.proxyUrl}</code>
            <CopyButton value={app.proxyUrl} label="" />
            <a className="icon-button h-8 w-8" href={app.proxyUrl} target="_blank" rel="noreferrer" title="Open endpoint" aria-label="Open endpoint"><ExternalLink size={14} /></a>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-slate-500">
          <span className="truncate">{app.upstreamUrl}</span>
          <span className="shrink-0">Tested {timeAgo(app.lastTest?.at ?? null)}</span>
        </div>
        {app.lastTest?.status === "success" && <div className="mt-2 text-[11px] text-slate-500">{app.lastTest.toolCount ?? 0} tools · protocol {app.lastTest.protocol || "unknown"}</div>}
        {app.lastTest?.status === "error" && <div className="mt-2 line-clamp-2 rounded-lg bg-rose-500/[0.05] px-2.5 py-2 text-[11px] text-rose-300/80" title={app.lastTest.error || ""}>{app.lastTest.error}</div>}

        <div className="mt-4 flex flex-wrap items-center gap-1 border-t border-[#1c2833] pt-3">
          <button className="btn-ghost !px-2.5 !py-2 text-xs" onClick={() => navigate(`/servers/${app.id}/edit`)}><Pencil size={14} /> Edit</button>
          <button className="btn-ghost !px-2.5 !py-2 text-xs" disabled={busyId === app.id} onClick={() => test(app)}>{busyId === app.id ? <Spinner size={14} /> : <PlugZap size={14} />} Test</button>
          <button className="btn-ghost !px-2.5 !py-2 text-xs" disabled={busyId === app.id} onClick={() => toggle(app)}><Power size={14} /> {app.enabled ? "Disable" : "Enable"}</button>
          <button className="btn-ghost !px-2.5 !py-2 text-xs" disabled={busyId === app.id} onClick={() => revoke(app)} title="Revoke OAuth grants and sessions"><ShieldOff size={14} /> Revoke</button>
          <button className="icon-button ml-auto hover:!text-rose-300" onClick={() => setDeleteTarget(app)} title="Delete" aria-label={`Delete ${app.name}`}><Trash2 size={16} /></button>
        </div>
      </article>)}
    </div>}

    <Modal open={!!deleteTarget} title="Delete MCP server?" danger onClose={() => setDeleteTarget(null)}>
      <p className="text-sm leading-6 text-slate-400"><strong className="text-slate-200">{deleteTarget?.name}</strong> will stop serving immediately. Its OAuth grants and sessions are revoked, and <code className="text-rose-300">{deleteTarget?.slug}</code> is permanently retired to prevent an old grant being reused by a replacement.</p>
      <div className="mt-6 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button><button className="btn-danger" disabled={busyId === deleteTarget?.id} onClick={remove}>{busyId === deleteTarget?.id ? <Spinner /> : <Trash2 size={15} />} Delete permanently</button></div>
    </Modal>
  </div>;
}
