import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  ExternalLink,
  Pencil,
  PlugZap,
  Plus,
  Power,
  Search,
  ServerCog,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react";
import { api, errorMessage, type AppItem } from "../lib/api";
import { formatDate, formatLatency, timeAgo } from "../lib/format";
import {
  AppGlyph,
  Button,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorNotice,
  PageHeader,
  PageLoading,
  StatusBadge,
  TestBadge,
} from "../components/ui";
import { useToast } from "../components/Toast";

type Filter = "all" | "enabled" | "disabled" | "error";
type Action = "test" | "toggle" | "revoke" | "delete";
type Confirmation = { type: "revoke" | "delete"; app: AppItem } | null;

export function Servers() {
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState<{ id: string; action: Action } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const navigate = useNavigate();
  const { toast } = useToast();

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await api.apps();
      setApps(data.apps);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "无法加载 MCP 服务。"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const filteredApps = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return apps.filter((app) => {
      if (filter === "enabled" && !app.enabled) return false;
      if (filter === "disabled" && app.enabled) return false;
      if (filter === "error" && app.lastTest?.status !== "error") return false;
      if (!keyword) return true;
      return [app.name, app.slug, app.upstreamUrl, app.proxyUrl, app.authType]
        .some((value) => value.toLowerCase().includes(keyword));
    });
  }, [apps, filter, query]);

  const run = async (app: AppItem, action: Action) => {
    setBusy({ id: app.id, action });
    setError(null);
    try {
      if (action === "test") {
        const { result } = await api.testApp(app.id);
        setApps((current) => current.map((item) => item.id === app.id ? {
          ...item,
          lastTest: { ...result, at: new Date().toISOString() },
        } : item));
        if (result.status === "success") {
          toast(`${app.name} 连接成功 · ${formatLatency(result.latencyMs)} · ${result.toolCount ?? 0} 个工具。`);
        } else {
          toast(`${app.name} 连接失败：${result.error || "未知上游错误"}`, "error");
        }
        void load();
      } else if (action === "toggle") {
        const { app: updated } = await api.updateApp(app.id, { enabled: !app.enabled });
        setApps((current) => current.map((item) => item.id === app.id ? updated : item));
        toast(updated.enabled ? `${app.name} 已启用。` : `${app.name} 已停用，现有会话与授权已失效。`);
      } else if (action === "revoke") {
        await api.revokeApp(app.id);
        toast(`已撤销 ${app.name} 的全部授权、会话与刷新令牌。`);
        setConfirmation(null);
        void load();
      } else if (action === "delete") {
        await api.deleteApp(app.id);
        setApps((current) => current.filter((item) => item.id !== app.id));
        toast(`${app.name} 已删除，slug ${app.slug} 已永久停用。`);
        setConfirmation(null);
      }
    } catch (err) {
      const message = errorMessage(err, "操作失败，请稍后重试。");
      setError(message);
      toast(message, "error");
    } finally {
      setBusy(null);
    }
  };

  const clearFilters = () => {
    setQuery("");
    setFilter("all");
  };

  const filterOptions: Array<{ value: Filter; label: string; count?: number }> = [
    { value: "all", label: "全部", count: apps.length },
    { value: "enabled", label: "已启用", count: apps.filter((app) => app.enabled).length },
    { value: "disabled", label: "已停用", count: apps.filter((app) => !app.enabled).length },
    { value: "error", label: "测试失败", count: apps.filter((app) => app.lastTest?.status === "error").length },
  ];

  if (loading) return (
    <>
      <PageHeader eyebrow="UPSTREAM REGISTRY" title="MCP 服务" description="正在加载上游配置与连接状态…" />
      <PageLoading rows={3} />
    </>
  );

  return (
    <div>
      <PageHeader
        eyebrow="UPSTREAM REGISTRY"
        title="MCP 服务"
        description="每个应用拥有独立代理地址、上游凭据与 OAuth 受众。配置变更立即生效，无需重新部署。"
        actions={
          <Link to="/servers/new" className="btn-primary">
            <Plus size={16} /> 接入 MCP 服务
          </Link>
        }
      />

      <ErrorNotice message={error} onRetry={() => void load()} />

      {apps.length > 0 && (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-panel/75 p-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1 lg:max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-3 top-3 text-faint" />
            <label htmlFor="server-search" className="sr-only">搜索服务</label>
            <input
              id="server-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="input h-9 border-transparent bg-black/[0.16] pl-9 pr-8 py-1.5 text-[12px]"
              placeholder="搜索名称、slug 或上游地址…"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded text-faint hover:text-ink" aria-label="清除搜索">
                <X size={13} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {filterOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setFilter(option.value)}
                aria-pressed={filter === option.value}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[10px] font-semibold transition ${
                  filter === option.value
                    ? "bg-accent/[0.1] text-accent ring-1 ring-inset ring-accent/15"
                    : "text-faint hover:bg-white/[0.035] hover:text-muted"
                }`}
              >
                {option.label}
                <span className="font-mono text-[9px] opacity-65">{option.count}</span>
              </button>
            ))}
          </div>
          <span className="hidden font-mono text-[9px] uppercase tracking-[0.12em] text-faint lg:ml-auto lg:block">
            {refreshing ? "SYNCING…" : `${filteredApps.length} / ${apps.length} SHOWN`}
          </span>
        </div>
      )}

      {apps.length === 0 && !error ? (
        <EmptyState
          icon={<ServerCog size={25} />}
          title="尚未配置 MCP 服务"
          description="接入一个已允许的 HTTPS Streamable HTTP 上游。保存后即可复制专属代理 URL、执行握手测试并授权 MCP 客户端。"
          action={<Link to="/servers/new" className="btn-primary"><Plus size={16} /> 添加第一个服务</Link>}
        />
      ) : filteredApps.length === 0 ? (
        <EmptyState
          icon={<Search size={24} />}
          title="没有匹配的服务"
          description="尝试其他关键词，或清除当前状态筛选。"
          action={<Button variant="secondary" onClick={clearFilters}>清除筛选</Button>}
          compact
        />
      ) : (
        <div className="grid items-start gap-4 2xl:grid-cols-2">
          {filteredApps.map((app) => {
            const appBusy = busy?.id === app.id ? busy.action : null;
            const disabled = !!busy;
            return (
              <article
                key={app.id}
                className={`panel group relative overflow-hidden p-5 transition-colors ${app.enabled ? "hover:border-line-strong" : "opacity-[0.82]"}`}
              >
                <div className="flex items-start gap-3">
                  <AppGlyph app={app} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="max-w-full truncate text-[14px] font-bold tracking-tight" title={app.name}>{app.name}</h3>
                      <StatusBadge enabled={app.enabled} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                      <span>/{app.slug}/mcp</span>
                      <span className="text-line-strong">/</span>
                      <span>{app.authType} auth</span>
                      {app.hasCredentials && <span className="text-mint/60">credentials stored</span>}
                    </div>
                  </div>
                  <div className="hidden shrink-0 sm:block">
                    <TestBadge test={app.lastTest} />
                  </div>
                </div>

                <div className="mt-5 rounded-lg border border-line/90 bg-[#0a0e0b] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[8px] uppercase tracking-[0.17em] text-faint">Public proxy endpoint</span>
                    <div className="flex items-center gap-1">
                      <CopyButton
                        value={app.proxyUrl}
                        label="复制 URL"
                        compact
                        onCopied={() => toast(`${app.name} 的代理 URL 已复制。`)}
                        onError={(message) => toast(message, "error")}
                      />
                      <a
                        href={app.proxyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="grid h-8 w-8 place-items-center rounded-md text-faint transition hover:bg-white/[0.04] hover:text-ink"
                        title="在新窗口打开端点"
                        aria-label={`打开 ${app.name} 的代理端点`}
                      >
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  </div>
                  <code className="block truncate font-mono text-[11px] text-mint/85" title={app.proxyUrl}>{app.proxyUrl}</code>
                </div>

                <div className="mt-4 grid gap-2 text-[10px] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="flex min-w-0 items-center gap-2 text-faint">
                    <ArrowUpRight size={12} className="shrink-0" />
                    <span className="truncate font-mono" title={app.upstreamUrl}>{app.upstreamUrl}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[9px] text-faint" title={formatDate(app.lastTest?.at, true)}>
                    TEST {timeAgo(app.lastTest?.at).toUpperCase()}
                  </span>
                </div>

                {app.lastTest?.status === "success" && (
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-md bg-mint/[0.035] px-3 py-2 font-mono text-[9px] text-mint/65">
                    <span>LATENCY {formatLatency(app.lastTest.latencyMs)}</span>
                    <span>TOOLS {app.lastTest.toolCount ?? "—"}</span>
                    <span className="truncate">PROTOCOL {app.lastTest.protocol || "unknown"}</span>
                  </div>
                )}
                {app.lastTest?.status === "error" && (
                  <div className="mt-3 rounded-md border border-danger/10 bg-danger/[0.04] px-3 py-2 text-[10px] leading-5 text-danger/75">
                    <span className="mr-2 font-mono text-[8px] uppercase tracking-wider text-danger/50">LAST ERROR</span>
                    <span className="line-clamp-2" title={app.lastTest.error || ""}>{app.lastTest.error || "上游连接失败"}</span>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-1 border-t border-line/80 pt-3">
                  <Button variant="ghost" size="sm" onClick={() => navigate(`/servers/${app.id}/edit`)} icon={<Pencil size={13} />} disabled={disabled}>
                    编辑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void run(app, "test")}
                    loading={appBusy === "test"}
                    icon={<PlugZap size={13} />}
                    disabled={disabled && appBusy !== "test"}
                  >
                    {appBusy === "test" ? "测试中" : "测试"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void run(app, "toggle")}
                    loading={appBusy === "toggle"}
                    icon={<Power size={13} />}
                    disabled={disabled && appBusy !== "toggle"}
                  >
                    {appBusy === "toggle" ? "提交中" : app.enabled ? "停用" : "启用"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="hover:!text-warning"
                    onClick={() => setConfirmation({ type: "revoke", app })}
                    icon={<ShieldOff size={13} />}
                    disabled={disabled}
                  >
                    撤销授权
                  </Button>
                  <button
                    type="button"
                    className="icon-button ml-auto h-8 w-8 hover:!border-danger/20 hover:!bg-danger/[0.07] hover:!text-danger"
                    onClick={() => setConfirmation({ type: "delete", app })}
                    disabled={disabled}
                    title="删除服务"
                    aria-label={`删除 ${app.name}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmation?.type === "revoke"}
        title={`撤销 ${confirmation?.app.name ?? ""} 的全部授权？`}
        description="这会递增应用授权纪元，撤销所有 OAuth 授权、MCP 会话与刷新令牌。现有客户端需要重新完成授权；上游配置和加密凭据不会改变。"
        confirmLabel="撤销全部授权"
        busy={busy?.action === "revoke" && busy.id === confirmation?.app.id}
        onClose={() => { if (!busy) setConfirmation(null); }}
        onConfirm={() => { if (confirmation) void run(confirmation.app, "revoke"); }}
      />

      <ConfirmDialog
        open={confirmation?.type === "delete"}
        title={`永久删除 ${confirmation?.app.name ?? ""}？`}
        description="服务会立即停止，凭据被清除，全部授权和会话失效。slug 将永久保留在停用名单中，不能用于替代应用。此操作无法撤销。"
        confirmLabel="永久删除"
        busy={busy?.action === "delete" && busy.id === confirmation?.app.id}
        onClose={() => { if (!busy) setConfirmation(null); }}
        onConfirm={() => { if (confirmation) void run(confirmation.app, "delete"); }}
      >
        {confirmation && (
          <div className="rounded-lg border border-danger/15 bg-black/20 px-3 py-2.5 font-mono text-[11px] text-danger/80">
            /{confirmation.app.slug}/mcp
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
