import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Check,
  CircleHelp,
  ClipboardList,
  Database,
  ExternalLink,
  Globe2,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import { api, errorMessage, type GatewaySettings } from "../lib/api";
import {
  Button,
  CopyButton,
  DetailRow,
  ErrorNotice,
  PageHeader,
  StatusBadge,
} from "../components/ui";
import { useToast } from "../components/Toast";

function SettingCard({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex items-start gap-3 border-b border-line px-5 py-4">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line-strong bg-panel-2 text-accent">{icon}</div>
        <div>
          <h2 className="text-[12px] font-bold">{title}</h2>
          {description && <p className="mt-1 text-[10px] leading-4 text-faint">{description}</p>}
        </div>
      </div>
      <div className="px-5 py-2">{children}</div>
    </section>
  );
}

function BooleanState({ enabled, enabledText, disabledText }: { enabled: boolean; enabledText: string; disabledText: string }) {
  return (
    <span className={enabled ? "inline-flex items-center gap-1.5 text-mint" : "inline-flex items-center gap-1.5 text-faint"}>
      {enabled ? <Check size={13} /> : <X size={13} />}
      {enabled ? enabledText : disabledText}
    </span>
  );
}

export function Settings() {
  const [settings, setSettings] = useState<GatewaySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await api.settings();
      setSettings(data.settings);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "无法加载运行设置。"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  if (loading) {
    return (
      <div>
        <PageHeader eyebrow="CONFIGURATION" title="运行设置" description="正在读取 Worker 的非敏感运行状态…" />
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.65fr)]">
          <div className="panel h-[480px] animate-pulse p-5"><div className="skeleton h-4 w-40" /><div className="mt-8 space-y-5">{Array.from({ length: 9 }, (_, index) => <div key={index} className="skeleton h-8 w-full" />)}</div></div>
          <div className="space-y-5"><div className="panel h-56 animate-pulse p-5"><div className="skeleton h-full w-full" /></div><div className="panel h-44 animate-pulse p-5"><div className="skeleton h-full w-full" /></div></div>
        </div>
      </div>
    );
  }

  if (!settings) {
    return (
      <div>
        <PageHeader eyebrow="CONFIGURATION" title="运行设置" />
        <ErrorNotice message={error || "设置暂不可用。"} onRetry={() => void load(true)} />
      </div>
    );
  }

  const allowedHosts = Array.isArray(settings.allowedUpstreamHosts) ? settings.allowedUpstreamHosts : [];
  const adminEmails = Array.isArray(settings.adminEmails) ? settings.adminEmails : [];

  return (
    <div>
      <PageHeader
        eyebrow="CONFIGURATION / READ ONLY"
        title="运行设置"
        description="以下为 Worker 当前公开的非敏感配置快照。修改变量或 Secret 需通过部署配置完成，本页面不提供写入接口。"
        actions={<Button variant="secondary" size="sm" className="h-9" onClick={() => void load()} loading={refreshing} icon={<RefreshCw size={13} />}>重新读取</Button>}
      />

      <ErrorNotice message={error} onRetry={() => void load()} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,0.72fr)]">
        <div className="space-y-5">
          <SettingCard
            icon={<Globe2 size={16} />}
            title="公开入口与上游边界"
            description="规范源必须与 OAuth issuer、客户端回调及代理 URL 保持一致。"
          >
            <dl className="divide-y divide-line/60">
              <DetailRow label="Public base URL" mono>
                <span className="flex min-w-0 items-start gap-2">
                  <span className="min-w-0 flex-1 break-all">{settings.publicBaseUrl}</span>
                  <CopyButton value={settings.publicBaseUrl} compact label="复制公开地址" onCopied={() => toast("公开地址已复制。")} onError={(message) => toast(message, "error")} />
                </span>
              </DetailRow>
              <DetailRow label="上游主机允许列表">
                {allowedHosts.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {allowedHosts.map((host) => <code key={host} className="rounded border border-line bg-black/20 px-2 py-1 text-[10px] text-mint/75">{host}</code>)}
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-warning"><TriangleAlert size={13} /> 列表为空，新增或修改上游会被拒绝</span>
                )}
              </DetailRow>
              <DetailRow label="传输协议" mono>{settings.protocol}</DetailRow>
              <DetailRow label="OAuth scope" mono><span className="text-accent/80">{settings.scope}</span></DetailRow>
              <DetailRow label="审计保留期">{settings.logRetentionDays} 天 <span className="ml-2 font-sans text-[10px] text-faint">由 Worker 清理任务执行</span></DetailRow>
            </dl>
          </SettingCard>

          <SettingCard
            icon={<ShieldCheck size={16} />}
            title="管理员与 OAuth"
            description="仅展示功能是否配置，不显示密码、密钥或完整身份凭据。"
          >
            <dl className="divide-y divide-line/60">
              <DetailRow label="Cloudflare Access">
                <BooleanState enabled={settings.accessConfigured} enabledText="已配置并校验 JWT" disabledText="未配置 · 使用管理员密码会话" />
              </DetailRow>
              <DetailRow label="管理员密码登录">
                <BooleanState enabled={settings.passwordLoginConfigured} enabledText="ADMIN_PASSWORD 已配置" disabledText="未配置" />
              </DetailRow>
              <DetailRow label="允许的管理员邮箱">
                {adminEmails.length ? (
                  <span className="flex flex-wrap gap-1.5">{adminEmails.map((email) => <code key={email} className="rounded bg-white/[0.04] px-2 py-1 text-[10px]">{email}</code>)}</span>
                ) : <span className="text-faint">未返回邮箱白名单（可能使用其他 Access 策略）</span>}
              </DetailRow>
              <DetailRow label="Dynamic Client Registration">
                <BooleanState enabled={settings.dcrEnabled} enabledText="已启用 · 受速率限制" disabledText="已禁用" />
              </DetailRow>
              <DetailRow label="Client ID Metadata Documents">
                <BooleanState enabled={settings.cimdEnabled} enabledText="已启用" disabledText="已禁用" />
              </DetailRow>
            </dl>
          </SettingCard>

          <SettingCard
            icon={<KeyRound size={16} />}
            title="凭据加密"
            description="上游密钥仅在 Worker 运行时解密，管理 API 不会返回明文。"
          >
            <dl className="divide-y divide-line/60">
              <DetailRow label="当前密钥版本" mono>{settings.credentialKeyVersion}</DetailRow>
              <DetailRow label="Master key">
                <BooleanState enabled={settings.credentialMasterKeyConfigured} enabledText="已配置" disabledText="缺失 · 无法安全创建或测试凭据" />
              </DetailRow>
              <DetailRow label="加密方式" mono>AES-256-GCM · app-bound associated data</DetailRow>
            </dl>
          </SettingCard>
        </div>

        <aside className="space-y-5 xl:sticky xl:top-[93px]">
          <section className="panel relative overflow-hidden p-5">
            <div className="absolute -right-10 -top-12 h-32 w-32 rounded-full bg-accent/[0.05] blur-3xl" />
            <div className="flex items-center gap-2">
              <Database size={16} className="text-info" />
              <h2 className="text-[12px] font-bold">数据边界</h2>
            </div>
            <ul className="mt-4 space-y-3.5">
              {[
                ["D1", "应用配置、加密凭据、授权索引、会话绑定与审计日志。"],
                ["OAUTH_KV", "OAuth 客户端、授权码、授权记录与令牌数据。"],
                ["Secrets", "管理员会话、Access 与凭据主密钥，不通过 API 返回。"],
                ["Request path", "每次请求读取应用状态；启停与授权纪元变更不依赖边缘缓存。"],
              ].map(([label, text]) => (
                <li key={label} className="flex gap-3">
                  <span className="mt-0.5 w-[76px] shrink-0 font-mono text-[8px] uppercase tracking-[0.1em] text-faint">{label}</span>
                  <span className="text-[10px] leading-5 text-muted">{text}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel p-5">
            <div className="flex items-center gap-2">
              <Users size={16} className="text-mint" />
              <h2 className="text-[12px] font-bold">管理员身份</h2>
            </div>
            <p className="mt-3 text-[10px] leading-5 text-faint">
              当前会话身份显示在左侧账户区域。Access 与密码登录可同时存在；所有管理 API 请求都需要有效会话，并写入审计记录。
            </p>
            <a href="/api/admin/session" className="mt-4 inline-flex items-center gap-1.5 font-mono text-[9px] text-accent/70 hover:text-accent">
              GET /api/admin/session <ExternalLink size={10} />
            </a>
          </section>

          <section className="rounded-xl border border-warning/20 bg-warning/[0.045] p-5">
            <div className="flex items-center gap-2 text-[12px] font-bold text-warning">
              <CircleHelp size={16} /> 公开部署前检查
            </div>
            <ul className="mt-3 space-y-2.5 text-[10px] leading-5 text-warning/70">
              {[
                "使用 HTTPS 规范源，并完成 D1 迁移。",
                "配置强管理员密码或 Cloudflare Access。",
                "将上游主机限制为必要的最小集合。",
                "确认 Access 不拦截 /token、/authorize、发现文档与 MCP 端点。",
                "使用真实 MCP 客户端完成 OAuth 与工具调用验证。",
              ].map((text) => <li key={text} className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-warning/60" />{text}</li>)}
            </ul>
            <a href="/health" target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1.5 text-[10px] font-semibold text-warning hover:text-[#ffdda0]">
              打开健康检查 <ExternalLink size={11} />
            </a>
          </section>

          <div className="flex items-start gap-2 px-1 text-[9px] leading-5 text-faint/70">
            <LockKeyhole size={12} className="mt-0.5 shrink-0" />
            <span>控制台不包含分析追踪、外部脚本或遥测。字体资源如无法访问，将自动回退到本地无衬线与等宽字体。</span>
          </div>

          <div className="flex items-center justify-between px-1 font-mono text-[8px] uppercase tracking-[0.14em] text-faint/50">
            <span className="inline-flex items-center gap-1.5"><ClipboardList size={11} /> CF MCP Gateway</span>
            <StatusBadge enabled={settings.credentialMasterKeyConfigured} />
          </div>
        </aside>
      </div>
    </div>
  );
}
