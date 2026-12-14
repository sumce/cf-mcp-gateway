import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AppWindow,
  Clock3,
  KeyRound,
  Search,
  ShieldCheck,
  ShieldOff,
  User,
} from "lucide-react";
import { api, errorMessage, type GrantItem } from "../lib/api";
import { formatDate, timeAgo } from "../lib/format";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorNotice,
  PageHeader,
  PageLoading,
} from "../components/ui";
import { useToast } from "../components/Toast";

export function Authorizations() {
  const [grants, setGrants] = useState<GrantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<GrantItem | null>(null);
  const [revoking, setRevoking] = useState(false);
  const { toast } = useToast();

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await api.grants();
      setGrants(data.grants);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "无法加载 OAuth 授权。"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return grants;
    return grants.filter((grant) => [
      grant.appName,
      grant.slug,
      grant.subject,
      grant.clientId,
      grant.id,
      ...grant.scopes,
    ].filter(Boolean).some((value) => String(value).toLowerCase().includes(keyword)));
  }, [grants, query]);

  const revoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api.revokeGrant(revokeTarget.id);
      setGrants((current) => current.filter((grant) => grant.id !== revokeTarget.id));
      toast(`已撤销 ${revokeTarget.appName} / ${revokeTarget.clientId} 的授权。`);
      setRevokeTarget(null);
    } catch (err) {
      const message = errorMessage(err, "撤销授权失败。");
      setError(message);
      toast(message, "error");
    } finally {
      setRevoking(false);
    }
  };

  if (loading) return (
    <>
      <PageHeader eyebrow="OAUTH CONSENTS" title="访问授权" description="正在加载活跃授权…" />
      <PageLoading rows={4} />
    </>
  );

  return (
    <div>
      <PageHeader
        eyebrow="OAUTH CONSENTS"
        title="访问授权"
        description="每个授权绑定单个应用、客户端与用户。撤销会立即删除授权记录，并由 OAuth 提供方废止关联令牌。"
        actions={<Button variant="secondary" size="sm" className="h-9" onClick={() => void load()} loading={refreshing}>刷新授权</Button>}
      />

      <ErrorNotice message={error} onRetry={() => void load()} />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="panel flex items-center gap-3 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg border border-mint/15 bg-mint/[0.06] text-mint"><ShieldCheck size={17} /></div>
          <div><div className="font-mono text-[22px] leading-none">{grants.length}</div><div className="mt-1.5 text-[10px] text-faint">活跃授权记录</div></div>
        </div>
        <div className="panel flex items-center gap-3 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg border border-info/15 bg-info/[0.06] text-info"><AppWindow size={17} /></div>
          <div><div className="font-mono text-[22px] leading-none">{new Set(grants.map((grant) => grant.appId).filter(Boolean)).size}</div><div className="mt-1.5 text-[10px] text-faint">涉及应用</div></div>
        </div>
        <div className="panel flex items-center gap-3 p-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg border border-warning/15 bg-warning/[0.06] text-warning"><KeyRound size={17} /></div>
          <div><div className="font-mono text-[22px] leading-none">{new Set(grants.map((grant) => grant.clientId)).size}</div><div className="mt-1.5 text-[10px] text-faint">OAuth 客户端</div></div>
        </div>
      </div>

      {grants.length > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-xl border border-line bg-panel/75 px-3 py-2.5">
          <Search size={15} className="ml-1 shrink-0 text-faint" />
          <label htmlFor="grant-search" className="sr-only">搜索授权</label>
          <input
            id="grant-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-7 min-w-0 flex-1 border-0 bg-transparent text-[12px] outline-none placeholder:text-faint focus:ring-0"
            placeholder="搜索应用、用户、Client ID、Scope 或授权 ID…"
          />
          <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider text-faint">{filtered.length} / {grants.length}</span>
        </div>
      )}

      {grants.length === 0 && !error ? (
        <EmptyState
          icon={<ShieldCheck size={25} />}
          title="没有活跃的应用授权"
          description="MCP 客户端完成 OAuth 同意后，授权会出现在这里。仅注册动态客户端不会获得任何上游访问权限。"
          action={<Link to="/servers" className="btn-secondary">查看 MCP 服务</Link>}
        />
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Search size={24} />} title="没有匹配的授权" description="请更换关键词后重试。" compact />
      ) : (
        <div className="space-y-3">
          <div className="hidden overflow-hidden rounded-xl border border-line lg:block">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="table-head">应用 / Resource</th>
                  <th className="table-head">OAuth Client</th>
                  <th className="table-head">Subject / Scope</th>
                  <th className="table-head">授权与最近使用</th>
                  <th className="table-head text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((grant) => (
                  <tr key={grant.id} className="bg-panel/60 transition-colors hover:bg-white/[0.018]">
                    <td className="table-cell">
                      <div className="flex items-center gap-3">
                        <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border ${grant.appEnabled ? "border-info/15 bg-info/[0.06] text-info" : "border-line bg-white/[0.02] text-faint"}`}>
                          <AppWindow size={16} />
                        </div>
                        <div className="min-w-0">
                          {grant.appId && grant.slug ? (
                            <Link to={`/servers/${grant.appId}/edit`} className="block max-w-[210px] truncate text-[12px] font-bold hover:text-accent" title={grant.appName}>{grant.appName}</Link>
                          ) : (
                            <div className="max-w-[210px] truncate text-[12px] font-bold" title={grant.appName}>{grant.appName}</div>
                          )}
                          <div className="mt-1 font-mono text-[9px] text-faint">/{grant.slug || "retired"}/mcp</div>
                        </div>
                      </div>
                    </td>
                    <td className="table-cell">
                      <code className="block max-w-[210px] truncate rounded border border-line/70 bg-black/20 px-2 py-1.5 text-[10px] text-muted" title={grant.clientId}>{grant.clientId}</code>
                      <div className="mt-1.5 truncate font-mono text-[8px] text-faint/60" title={grant.id}>GRANT {grant.id}</div>
                    </td>
                    <td className="table-cell">
                      <div className="flex max-w-[210px] items-center gap-1.5 truncate text-[11px] text-muted" title={grant.subject}><User size={12} className="shrink-0 text-faint" />{grant.subject}</div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {grant.scopes.length ? grant.scopes.map((scope) => (
                          <span key={scope} className="rounded border border-mint/15 bg-mint/[0.05] px-1.5 py-0.5 font-mono text-[8px] text-mint/80">{scope}</span>
                        )) : <span className="text-[10px] text-faint">无 scope 记录</span>}
                      </div>
                    </td>
                    <td className="table-cell">
                      <div className="whitespace-nowrap text-[10px] text-muted" title={formatDate(grant.createdAt, true)}>{timeAgo(grant.createdAt)}授权</div>
                      <div className="mt-1.5 flex items-center gap-1 whitespace-nowrap text-[9px] text-faint" title={formatDate(grant.lastUsedAt, true)}>
                        <Clock3 size={10} /> {grant.lastUsedAt ? `${timeAgo(grant.lastUsedAt)}使用` : "从未使用"}
                      </div>
                      {!grant.appEnabled && <div className="mt-1.5 text-[9px] text-warning/70">应用已停用或删除</div>}
                    </td>
                    <td className="table-cell text-right">
                      <Button variant="danger" size="sm" onClick={() => setRevokeTarget(grant)} icon={<ShieldOff size={12} />}>撤销</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {filtered.map((grant) => (
            <article key={`mobile-${grant.id}`} className="panel p-4 lg:hidden">
              <div className="flex items-start gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-info/15 bg-info/[0.06] text-info"><AppWindow size={16} /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-bold">{grant.appName}</div>
                  <div className="mt-1 font-mono text-[9px] text-faint">/{grant.slug || "retired"}/mcp</div>
                </div>
                <Button variant="danger" size="sm" onClick={() => setRevokeTarget(grant)} icon={<ShieldOff size={12} />}>撤销</Button>
              </div>
              <dl className="mt-4 space-y-2.5 border-t border-line/70 pt-3 text-[10px]">
                <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2"><dt className="text-faint">Client</dt><dd className="truncate font-mono text-muted" title={grant.clientId}>{grant.clientId}</dd></div>
                <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2"><dt className="text-faint">Subject</dt><dd className="truncate text-muted">{grant.subject}</dd></div>
                <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2"><dt className="text-faint">Scope</dt><dd className="font-mono text-mint/75">{grant.scopes.join(" ") || "—"}</dd></div>
                <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2"><dt className="text-faint">授权时间</dt><dd className="text-muted">{formatDate(grant.createdAt)}</dd></div>
                <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2"><dt className="text-faint">最近使用</dt><dd className="text-muted">{formatDate(grant.lastUsedAt)}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!revokeTarget}
        title="撤销这条 OAuth 授权？"
        description={`${revokeTarget?.appName ?? "应用"} / ${revokeTarget?.clientId ?? "客户端"} 的授权与关联刷新令牌将被废止。客户端需要重新完成 OAuth 同意，已建立的 MCP 会话也会在后续校验中失效。`}
        confirmLabel="确认撤销授权"
        busy={revoking}
        onClose={() => { if (!revoking) setRevokeTarget(null); }}
        onConfirm={() => void revoke()}
      >
        {revokeTarget && (
          <div className="space-y-2 rounded-lg border border-line bg-black/20 p-3 font-mono text-[10px]">
            <div className="truncate text-muted">CLIENT {revokeTarget.clientId}</div>
            <div className="truncate text-faint">SUBJECT {revokeTarget.subject}</div>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
