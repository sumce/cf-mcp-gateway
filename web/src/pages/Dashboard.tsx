import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  KeyRound,
  Plus,
  RefreshCw,
  ServerCog,
  ShieldCheck,
  TriangleAlert,
  Waypoints,
} from "lucide-react";
import { api, errorMessage, type AppItem, type DashboardStats } from "../lib/api";
import { formatNumber, formatLatency, timeAgo } from "../lib/format";
import {
  AppGlyph,
  Button,
  CopyButton,
  ErrorNotice,
  PageLoading,
  StatusBadge,
  TestBadge,
} from "../components/ui";
import { useToast } from "../components/Toast";

export function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [appsError, setAppsError] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);

    const [statsResult, appsResult] = await Promise.allSettled([api.dashboard(), api.apps()]);

    if (statsResult.status === "fulfilled") {
      setStats(statsResult.value.stats);
      setStatsError(null);
    } else {
      setStatsError(errorMessage(statsResult.reason, "无法加载概览统计。"));
    }

    if (appsResult.status === "fulfilled") {
      setApps(appsResult.value.apps);
      setAppsError(null);
    } else {
      setAppsError(errorMessage(appsResult.reason, "无法加载最近服务。"));
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const error = statsError || appsError;
  const errorRate = stats && stats.calls24h > 0 ? (stats.errors24h / stats.calls24h) * 100 : null;
  const tested = apps.filter((app) => app.lastTest).length;
  const healthy = apps.filter((app) => app.lastTest?.status === "success").length;

  if (loading) return <PageLoading rows={4} />;

  const cards = [
    {
      label: "MCP 应用",
      en: "APPLICATIONS",
      value: stats?.apps,
      hint: stats ? `${stats.enabledApps} 个已启用 · ${Math.max(0, stats.apps - stats.enabledApps)} 个已停用` : "统计暂不可用",
      icon: ServerCog,
      accent: "text-accent",
      bg: "border-accent/15 bg-accent/[0.06]",
    },
    {
      label: "24h MCP 调用",
      en: "REQUESTS / 24H",
      value: stats?.calls24h,
      hint: "已记录的 MCP 请求",
      icon: Activity,
      accent: "text-info",
      bg: "border-info/15 bg-info/[0.06]",
    },
    {
      label: "24h 错误响应",
      en: "ERRORS / 24H",
      value: stats?.errors24h,
      hint: errorRate === null ? "暂无调用样本" : `错误率 ${errorRate < 0.1 ? "<0.1" : errorRate.toFixed(1)}%`,
      icon: TriangleAlert,
      accent: stats?.errors24h ? "text-danger" : "text-warning",
      bg: stats?.errors24h ? "border-danger/15 bg-danger/[0.06]" : "border-warning/15 bg-warning/[0.06]",
    },
    {
      label: "活跃 OAuth 授权",
      en: "ACTIVE GRANTS",
      value: stats?.activeGrants,
      hint: "授权记录实时计入",
      icon: ShieldCheck,
      accent: "text-mint",
      bg: "border-mint/15 bg-mint/[0.06]",
    },
  ];

  return (
    <div>
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="eyebrow mb-2">SYSTEM OVERVIEW / 24H WINDOW</div>
          <h2 className="text-balance text-[25px] font-extrabold tracking-[-0.04em] sm:text-[30px]">
            网关运行态势
          </h2>
          <p className="mt-2 text-[12px] leading-6 text-muted">从上游连通性到客户端授权，掌握当前边缘的每一个入口。</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void load()} loading={refreshing} icon={<RefreshCw size={13} />} className="h-9">
            刷新数据
          </Button>
          <Link to="/servers/new" className="btn-primary btn-sm h-9">
            <Plus size={14} /> 接入服务
          </Link>
        </div>
      </div>

      <ErrorNotice message={error} onRetry={() => void load()} />

      <section className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="关键指标">
        {cards.map((card, index) => {
          const Icon = card.icon;
          return (
            <article
              key={card.label}
              className="panel group relative overflow-hidden p-5 transition-colors hover:border-line-strong"
              style={{ animationDelay: `${index * 45}ms` }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.15em] text-faint">{card.en}</div>
                  <div className="mt-2 text-[12px] font-semibold text-muted">{card.label}</div>
                </div>
                <div className={`grid h-8 w-8 place-items-center rounded-lg border ${card.bg} ${card.accent}`}>
                  <Icon size={15} strokeWidth={1.9} />
                </div>
              </div>
              <div className="mt-4 font-mono text-[34px] font-medium leading-none tracking-[-0.06em] text-ink">
                {formatNumber(card.value)}
              </div>
              <div className="mt-3 truncate text-[10px] text-faint" title={card.hint}>{card.hint}</div>
              <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/[0.07] to-transparent" />
            </article>
          );
        })}
      </section>

      <section className="mb-5 grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(290px,0.75fr)]">
        <div className="panel overflow-hidden">
          <div className="panel-header">
            <div>
              <h3 className="text-[13px] font-bold">最近接入</h3>
              <p className="mt-1 text-[10px] text-faint">服务端点与最新连接测试</p>
            </div>
            <Link to="/servers" className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent/85 transition hover:text-accent">
              全部服务 <ArrowRight size={12} />
            </Link>
          </div>

          {apps.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-14 text-center">
              <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl border border-line-strong bg-panel-2 text-faint">
                <Waypoints size={22} />
              </div>
              <h4 className="text-[14px] font-bold">尚未接入上游 MCP 服务</h4>
              <p className="mt-2 max-w-md text-[11px] leading-5 text-muted">
                添加远程 Streamable HTTP MCP 端点后，网关会生成独立的 OAuth 保护地址。
              </p>
              <Link to="/servers/new" className="btn-primary btn-sm mt-5"><Plus size={14} /> 添加第一个服务</Link>
            </div>
          ) : (
            <div className="divide-y divide-line/70">
              {apps.slice(0, 5).map((app) => (
                <article key={app.id} className="group px-4 py-4 transition-colors hover:bg-white/[0.015] sm:px-5">
                  <div className="flex items-center gap-3">
                    <AppGlyph app={app} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/servers/${app.id}/edit`} className="truncate text-[13px] font-bold transition hover:text-accent">
                          {app.name}
                        </Link>
                        <StatusBadge enabled={app.enabled} />
                      </div>
                      <div className="mt-1 truncate font-mono text-[10px] text-faint" title={app.proxyUrl}>{app.proxyUrl}</div>
                    </div>
                    <div className="hidden flex-col items-end gap-1.5 sm:flex">
                      <TestBadge test={app.lastTest} />
                      <span className="font-mono text-[9px] text-faint">{timeAgo(app.lastTest?.at)}</span>
                    </div>
                    <CopyButton
                      value={app.proxyUrl}
                      compact
                      label={`复制 ${app.name} 的代理 URL`}
                      onCopied={() => toast("代理 URL 已复制。")}
                      onError={(message) => toast(message, "error")}
                    />
                    <Link to={`/servers/${app.id}/edit`} className="icon-button h-8 w-8" aria-label={`编辑 ${app.name}`}>
                      <ArrowUpRight size={15} />
                    </Link>
                  </div>
                  {app.lastTest?.status === "error" && app.lastTest.error && (
                    <p className="ml-14 mt-2 line-clamp-1 text-[10px] text-danger/70" title={app.lastTest.error}>
                      {app.lastTest.error}
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="panel relative overflow-hidden p-5">
            <div className="absolute -right-12 -top-16 h-36 w-36 rounded-full bg-accent/[0.06] blur-3xl" />
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-bold">连通性概览</h3>
              <span className="eyebrow">LIVE RECORDS</span>
            </div>
            <div className="mt-6 flex items-end gap-2">
              <span className="font-mono text-[42px] font-medium leading-none tracking-[-0.07em]">{healthy}</span>
              <span className="pb-1 font-mono text-[13px] text-faint">/ {tested || apps.length}</span>
              <span className="mb-1 ml-auto text-[10px] text-faint">最近测试成功</span>
            </div>
            <div className="mt-4 flex h-1.5 gap-1 overflow-hidden rounded-full bg-white/[0.04]">
              {apps.length > 0 && (
                <>
                  <div className="h-full rounded-full bg-mint transition-all" style={{ width: `${(healthy / apps.length) * 100}%` }} />
                  <div className="h-full rounded-full bg-danger/70" style={{ width: `${(apps.filter((app) => app.lastTest?.status === "error").length / apps.length) * 100}%` }} />
                </>
              )}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[9px] text-faint">
              <span><i className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-mint" />正常 {healthy}</span>
              <span><i className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-danger/70" />失败 {apps.filter((app) => app.lastTest?.status === "error").length}</span>
              <span><i className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-faint" />未测 {apps.filter((app) => !app.lastTest).length}</span>
            </div>
            <Link to="/servers" className="mt-5 flex items-center justify-between rounded-lg border border-line bg-black/[0.12] px-3 py-2.5 text-[10px] text-muted transition hover:border-line-strong hover:text-ink">
              管理连接与执行测试 <ArrowRight size={12} />
            </Link>
          </div>

          <div className="panel p-5">
            <div className="flex items-center gap-2">
              <KeyRound size={14} className="text-warning" />
              <h3 className="text-[12px] font-bold">安全边界</h3>
            </div>
            <ul className="mt-4 space-y-3">
              {[
                ["凭据", "AES-256-GCM 加密，API 永不回显"],
                ["授权", "按应用绑定受众，撤销即时生效"],
                ["入口", "同源管理请求与写操作来源校验"],
              ].map(([label, text]) => (
                <li key={label} className="flex gap-3 text-[10px] leading-5 text-faint">
                  <span className="w-8 shrink-0 font-mono text-[9px] uppercase tracking-wider text-muted">{label}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <Link to="/authorizations" className="mt-4 inline-flex items-center gap-1 text-[10px] font-semibold text-accent/80 hover:text-accent">
              查看访问授权 <ArrowRight size={11} />
            </Link>
          </div>
        </div>
      </section>

      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 font-mono text-[10px] text-accent sm:grid">MCP</div>
          <div>
            <h3 className="text-[12px] font-bold">客户端接入地址格式</h3>
            <p className="mt-1.5 font-mono text-[10px] leading-5 text-faint">{'{PUBLIC_BASE_URL}/{slug}/mcp'} · Streamable HTTP (JSON + SSE) · OAuth scope: mcp:access</p>
          </div>
        </div>
        <Link to="/settings" className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-muted hover:text-accent">
          查看部署配置 <ArrowUpRight size={12} />
        </Link>
      </section>
    </div>
  );
}
