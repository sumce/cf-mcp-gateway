import { useEffect, useRef, useState } from "react";
import { ShieldCheck, ShieldOff, User, AppWindow, KeyRound } from "lucide-react";
import { api, type GrantItem } from "../lib/api";
import { EmptyState, ErrorNotice, Spinner, timeAgo } from "../components/ui";

export function Authorizations() {
  const [grants, setGrants] = useState<GrantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const loadSequence = useRef(0);

  const load = async () => {
    const sequence = ++loadSequence.current;
    try {
      const data = await api.grants();
      if (sequence === loadSequence.current) { setGrants(data.grants); setError(null); }
    } catch (err) {
      if (sequence === loadSequence.current) setError(err instanceof Error ? err.message : "Failed to load grants");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const revoke = async (grant: GrantItem) => {
    if (!confirm(`Revoke this ${grant.appName} authorization for ${grant.clientId}?`)) return;
    setBusy((current) => ({ ...current, [grant.id]: true }));
    try { await api.revokeGrant(grant.id); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Revocation failed"); }
    finally { setBusy((current) => { const next = { ...current }; delete next[grant.id]; return next; }); }
  };

  if (loading) return <div className="grid min-h-[40vh] place-items-center"><Spinner size={24} /></div>;
  return <div>
    <div className="mb-5 rounded-xl border border-sky-400/15 bg-sky-400/[0.05] px-4 py-3 text-xs leading-5 text-sky-100/70">
      Tokens are audience-bound to one app. Disabling, deleting, revoking or changing upstream credentials increments the app authorization epoch and invalidates old tokens, sessions and refresh grants.
    </div>
    <ErrorNotice message={error} />
    {grants.length === 0 ? <EmptyState icon={<ShieldCheck size={26} />} title="No active application grants" description="When an MCP client completes OAuth consent, its grant appears here. Dynamic client registration alone never grants access to an upstream application." /> : <div className="card overflow-x-auto scrollbar-thin">
      <table className="w-full min-w-[820px] border-collapse">
        <thead><tr><th className="table-head">Application</th><th className="table-head">Client</th><th className="table-head">Subject</th><th className="table-head">Scope</th><th className="table-head">Authorized</th><th className="table-head text-right">Action</th></tr></thead>
        <tbody>{grants.map((grant) => <tr key={grant.id} className="hover:bg-white/[0.018]">
          <td className="table-cell"><div className="flex items-center gap-2"><AppWindow size={15} className="text-sky-300" /><div><div className="font-semibold">{grant.appName}</div><div className="font-mono text-[10px] text-slate-600">/{grant.slug || "retired"}/mcp</div></div></div></td>
          <td className="table-cell"><div className="flex max-w-[230px] items-center gap-2"><KeyRound size={14} className="shrink-0 text-slate-600" /><code className="truncate text-[11px] text-slate-400" title={grant.clientId}>{grant.clientId}</code></div></td>
          <td className="table-cell"><div className="flex items-center gap-2 text-xs text-slate-400"><User size={13} />{grant.subject}</div></td>
          <td className="table-cell"><span className="badge border-emerald-400/15 bg-emerald-400/[0.06] font-mono text-emerald-300">{grant.scopes.join(" ")}</span></td>
          <td className="table-cell text-xs text-slate-500">{timeAgo(grant.createdAt)}</td>
          <td className="table-cell text-right"><button className="btn-danger !px-3 !py-2 text-xs" disabled={!!busy[grant.id]} onClick={() => revoke(grant)}>{busy[grant.id] ? <Spinner size={13} /> : <ShieldOff size={13} />} Revoke</button></td>
        </tr>)}</tbody>
      </table>
    </div>}
  </div>;
}
