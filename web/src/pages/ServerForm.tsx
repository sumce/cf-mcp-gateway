import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Globe2,
  KeyRound,
  LockKeyhole,
  Plus,
  PlugZap,
  Save,
  ServerCog,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  api,
  errorMessage,
  type AppInput,
  type AuthType,
  type ConnectionTest,
} from "../lib/api";
import { formatDate, formatLatency, slugify } from "../lib/format";
import {
  Button,
  ErrorNotice,
  InfoNotice,
  PageLoading,
  TestBadge,
  WarningNotice,
} from "../components/ui";
import { useToast } from "../components/Toast";

interface HeaderRow {
  key: number;
  name: string;
  value: string;
}

const RESERVED_SLUGS = new Set([
  "admin", "api", "oauth", "authorize", "token", "register", "health", "login", "logout",
  "callback", "well-known", ".well-known", "mcp", "sse", "messages", "static", "assets",
  "dashboard", "logs", "settings", "auth", "favicon.ico", "robots.txt",
]);

const FORBIDDEN_HEADERS = new Set([
  "authorization", "cookie", "host", "content-length", "connection", "transfer-encoding",
  "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "upgrade",
  "forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip",
]);

const AUTH_OPTIONS: Array<{ value: AuthType; label: string; hint: string }> = [
  { value: "bearer", label: "Bearer Token", hint: "Authorization: Bearer …" },
  { value: "headers", label: "自定义请求头", hint: "X-API-Key 等完整头部集" },
  { value: "none", label: "无上游认证", hint: "不注入任何凭据" },
];

function newRow(key: number): HeaderRow {
  return { key, name: "", value: "" };
}

function validateUpstream(raw: string, allowedHosts: string[] | null): string | null {
  const value = raw.trim();
  if (value.length < 12 || value.length > 2048) return "请输入 12–2048 字符的完整上游 URL。";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "上游 URL 格式无效，请输入绝对地址。";
  }
  if (url.protocol !== "https:") return "上游必须使用 HTTPS。";
  if (url.username || url.password) return "URL 中不能包含用户名或密码，请使用凭据区域。";
  if (url.hash) return "上游 URL 不能包含 #fragment。";
  if (url.port && url.port !== "443") return "上游仅允许默认 HTTPS 端口 443。";

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const isIp = host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^(?:0x[0-9a-f]+|\d+)$/i.test(host);
  if (!host || isIp || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    return "不允许 IP、localhost 或内部主机名。";
  }
  if (allowedHosts) {
    if (allowedHosts.length === 0) return "网关尚未配置 ALLOWED_UPSTREAM_HOSTS，暂时无法保存上游。";
    const normalized = allowedHosts.map((item) => item.toLowerCase().replace(/\.$/, ""));
    if (!normalized.includes(host)) return `主机 ${host} 不在 ALLOWED_UPSTREAM_HOSTS 中。`;
  }
  return null;
}

function Section({
  index,
  icon,
  title,
  description,
  children,
}: {
  index: string;
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex items-start gap-3 border-b border-line px-5 py-5 sm:px-6">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line-strong bg-panel-2 text-accent">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[9px] text-faint">{index}</span>
            <h2 className="text-[13px] font-bold">{title}</h2>
          </div>
          <p className="mt-1 text-[10px] leading-5 text-faint">{description}</p>
        </div>
      </div>
      <div className="p-5 sm:p-6">{children}</div>
    </section>
  );
}

export function ServerForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { toast } = useToast();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [upstreamUrl, setUpstreamUrl] = useState("");
  const [authType, setAuthType] = useState<AuthType>("bearer");
  const [initialAuthType, setInitialAuthType] = useState<AuthType>("bearer");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [headers, setHeaders] = useState<HeaderRow[]>([newRow(1)]);
  const [enabled, setEnabled] = useState(true);
  const [hasCredentials, setHasCredentials] = useState(false);
  const [existingProxyUrl, setExistingProxyUrl] = useState<string | null>(null);
  const [lastTest, setLastTest] = useState<ConnectionTest | null>(null);

  const [allowedHosts, setAllowedHosts] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(editing);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const nextRowKey = useRef(2);

  const loadApp = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const { app } = await api.app(id);
      setName(app.name);
      setSlug(app.slug);
      setUpstreamUrl(app.upstreamUrl);
      setAuthType(app.authType);
      setInitialAuthType(app.authType);
      setEnabled(app.enabled);
      setHasCredentials(app.hasCredentials);
      setExistingProxyUrl(app.proxyUrl);
      setLastTest(app.lastTest);
      setDirty(false);
    } catch (err) {
      setLoadError(errorMessage(err, "无法加载服务配置。"));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (id) void loadApp();
  }, [id, loadApp]);

  useEffect(() => {
    let active = true;
    void api.settings().then(({ settings }) => {
      if (active) setAllowedHosts(settings.allowedUpstreamHosts);
    }).catch(() => {
      if (active) setAllowedHosts(null);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  const authChanged = editing && authType !== initialAuthType;
  const credentialsRequired = authType !== "none" && (!editing || authChanged || !hasCredentials);
  const previewUrl = existingProxyUrl || `{PUBLIC_BASE_URL}/${slug || "your-slug"}/mcp`;

  const updateHeader = (key: number, field: "name" | "value", value: string) => {
    setHeaders((rows) => rows.map((row) => row.key === key ? { ...row, [field]: value } : row));
  };

  const validateAndBuild = (): AppInput | null => {
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 80) {
      setError("显示名称必填，且不能超过 80 个字符。");
      return null;
    }
    if (!editing) {
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) {
        setError("slug 需为 1–63 位小写字母、数字或连字符，并以字母或数字开头。");
        return null;
      }
      if (RESERVED_SLUGS.has(slug)) {
        setError("该 slug 是网关保留字，请使用其他名称。");
        return null;
      }
    }

    const urlError = validateUpstream(upstreamUrl, allowedHosts);
    if (urlError) {
      setError(urlError);
      return null;
    }

    const input: AppInput = {
      name: trimmedName,
      upstreamUrl: upstreamUrl.trim(),
      authType,
      enabled,
    };
    if (!editing) input.slug = slug;

    if (authType === "none") {
      if (editing && initialAuthType !== "none") input.clearCredentials = true;
      return input;
    }

    if (authType === "bearer") {
      if (/[\r\n\0]/.test(token) || token.length > 8192) {
        setError("Bearer Token 不能包含换行或空字符，且不能超过 8192 个字符。");
        return null;
      }
      if (token) {
        input.credentials = { token };
      } else if (credentialsRequired) {
        setError(authChanged ? "切换认证类型后必须提供新的 Bearer Token。" : "请输入 Bearer Token。");
        return null;
      }
      return input;
    }

    const hasAnyRowContent = headers.some((row) => row.name || row.value);
    if (!hasAnyRowContent) {
      if (credentialsRequired) {
        setError(authChanged ? "切换认证类型后必须提供完整的新请求头。" : "请至少配置一个自定义请求头。");
        return null;
      }
      return input;
    }

    const credentialHeaders: Record<string, string> = {};
    const seen = new Set<string>();
    for (const [index, row] of headers.entries()) {
      const headerName = row.name.trim();
      const headerValue = row.value;
      if (!headerName && !headerValue) continue;
      if (!headerName || !headerValue) {
        setError(`第 ${index + 1} 行请求头必须同时填写名称和密钥值。`);
        return null;
      }
      if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/i.test(headerName) || headerName.length > 128) {
        setError(`请求头名称 “${headerName}” 无效或超过 128 个字符。`);
        return null;
      }
      const lowerName = headerName.toLowerCase();
      if (FORBIDDEN_HEADERS.has(lowerName) || lowerName.startsWith("cf-") || lowerName.startsWith("x-forwarded-")) {
        setError(`请求头 ${headerName} 由网关保留，不能配置为上游凭据。`);
        return null;
      }
      if (seen.has(lowerName)) {
        setError(`请求头 ${headerName} 重复（名称不区分大小写）。`);
        return null;
      }
      if (/[\r\n\0]/.test(headerValue) || headerValue.length > 8192) {
        setError(`请求头 ${headerName} 的值无效、包含换行或超过 8192 个字符。`);
        return null;
      }
      seen.add(lowerName);
      credentialHeaders[headerName] = headerValue;
    }

    if (Object.keys(credentialHeaders).length > 20) {
      setError("最多配置 20 个自定义请求头。");
      return null;
    }
    if (Object.keys(credentialHeaders).length === 0 && credentialsRequired) {
      setError("请至少填写一个完整的自定义请求头。");
      return null;
    }
    if (Object.keys(credentialHeaders).length > 0) input.credentials = { headers: credentialHeaders };
    return input;
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setTestError(null);
    const input = validateAndBuild();
    if (!input) return;

    setSaving(true);
    try {
      const saved = editing
        ? (await api.updateApp(id!, input)).app
        : (await api.createApp(input)).app;
      toast(editing ? `${saved.name} 的配置已保存。` : `${saved.name} 已接入，代理端点已生成。`);
      navigate("/servers", { replace: true, state: { savedId: saved.id } });
    } catch (err) {
      setError(errorMessage(err, "保存失败，请检查配置后重试。"));
    } finally {
      setSaving(false);
    }
  };

  const testSaved = async () => {
    if (!id) return;
    setTesting(true);
    setTestError(null);
    setError(null);
    try {
      const { result } = await api.testApp(id);
      const tested: ConnectionTest = { ...result, at: new Date().toISOString() };
      setLastTest(tested);
      if (result.status === "success") {
        toast(`连接成功 · ${formatLatency(result.latencyMs)} · ${result.toolCount ?? 0} 个工具。`);
      } else {
        setTestError(result.error || "上游连接失败，请检查 URL、凭据与网关出口策略。");
      }
    } catch (err) {
      setTestError(errorMessage(err, "测试请求失败。"));
    } finally {
      setTesting(false);
    }
  };

  const authHint = useMemo(() => {
    if (authType === "none") return "公开的是网关 OAuth 端点，并不意味着客户端可以绕过网关认证。";
    if (authChanged) return "认证类型已改变，保存时旧凭据会被清除，必须提供新类型的完整凭据。";
    if (hasCredentials) return "已保存的密钥不会回显。留空并保存将保留现有凭据；填写新值会替换原凭据。";
    return "该认证类型尚未保存凭据，创建或切换后必须提供。";
  }, [authType, authChanged, hasCredentials]);

  if (loading) return <PageLoading rows={4} />;

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl">
        <Link to="/servers" className="mb-5 inline-flex items-center gap-1.5 text-[11px] text-faint hover:text-accent">
          <ArrowLeft size={13} /> 返回服务列表
        </Link>
        <ErrorNotice message={loadError} onRetry={() => void loadApp()} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1160px]">
      <Link to="/servers" className="group mb-5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-faint transition hover:text-accent">
        <ArrowLeft size={13} className="transition-transform group-hover:-translate-x-0.5" />
        返回服务列表
      </Link>

      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="eyebrow mb-2">{editing ? `APPLICATION / ${slug}` : "APPLICATION / CREATE"}</div>
          <h2 className="text-[26px] font-extrabold tracking-[-0.04em]">{editing ? "编辑 MCP 服务" : "接入 MCP 服务"}</h2>
          <p className="mt-2 max-w-2xl text-[12px] leading-6 text-muted">
            {editing ? "更新上游地址、认证与启用状态。影响安全边界的变更会使旧授权和会话失效。" : "配置上游 Streamable HTTP 端点，网关将为其生成独立的 OAuth 保护地址。"}
          </p>
        </div>
        {editing && lastTest && (
          <div className="flex items-center gap-2">
            <span className="font-mono text-[9px] uppercase tracking-wider text-faint">Last test</span>
            <TestBadge test={lastTest} />
          </div>
        )}
      </div>

      <ErrorNotice message={error} />

      <form onSubmit={(event) => void submit(event)} onChange={() => setDirty(true)}>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-5">
            <Section
              index="01"
              icon={<ServerCog size={17} />}
              title="基本信息与上游地址"
              description="名称仅用于控制台；slug 决定公开代理路径，创建后不可修改。"
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="app-name" className="label">显示名称 <span className="font-mono text-[9px] font-normal text-faint">REQUIRED</span></label>
                  <input
                    id="app-name"
                    className="input"
                    value={name}
                    onChange={(event) => {
                      const value = event.target.value;
                      setName(value);
                      if (!editing && !slugTouched) setSlug(slugify(value));
                    }}
                    placeholder="例如 Home Assistant"
                    maxLength={80}
                    required
                    autoComplete="off"
                  />
                  <p className="field-hint">{name.length}/80 · 便于识别的应用名称</p>
                </div>
                <div>
                  <label htmlFor="app-slug" className="label">
                    <span>路径标识 slug</span>
                    {editing && <span className="font-mono text-[9px] font-normal uppercase text-faint">Immutable</span>}
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center rounded-l-lg border border-r-0 border-line-strong bg-panel-2 px-3 font-mono text-[11px] text-faint">/</span>
                    <input
                      id="app-slug"
                      className="input input-mono rounded-l-none"
                      value={slug}
                      onChange={(event) => {
                        setSlugTouched(true);
                        setSlug(slugify(event.target.value));
                      }}
                      disabled={editing}
                      placeholder="home-assistant"
                      maxLength={63}
                      pattern="[a-z0-9][a-z0-9-]{0,62}"
                      required
                      title="1–63 位小写字母、数字或连字符"
                    />
                  </div>
                  <p className="field-hint">{editing ? "为避免旧授权被复用，slug 创建后不可更改。" : "仅使用小写字母、数字和连字符；删除后不可复用。"}</p>
                </div>
              </div>

              <div className="mt-5">
                <label htmlFor="upstream-url" className="label">
                  <span>上游 MCP URL</span>
                  <span className="font-mono text-[9px] font-normal uppercase text-faint">HTTPS only</span>
                </label>
                <div className="relative">
                  <Globe2 size={15} className="pointer-events-none absolute left-3.5 top-3.5 text-faint" />
                  <input
                    id="upstream-url"
                    type="url"
                    className="input input-mono pl-10"
                    value={upstreamUrl}
                    onChange={(event) => setUpstreamUrl(event.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    maxLength={2048}
                    required
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <p className="field-hint">
                  仅允许默认 443 端口、公网主机名，且域名需加入 <code className="text-muted">ALLOWED_UPSTREAM_HOSTS</code>；不接受 URL 内嵌凭据、片段或重定向。
                </p>
                {allowedHosts !== null && (
                  <div className={`mt-2 rounded-md border px-3 py-2 font-mono text-[9px] leading-5 ${allowedHosts.length ? "border-line/80 bg-black/[0.14] text-faint" : "border-warning/20 bg-warning/[0.05] text-warning/80"}`}>
                    {allowedHosts.length
                      ? `ALLOWED: ${allowedHosts.join(", ")}`
                      : "ALLOWED_UPSTREAM_HOSTS 为空，网关将拒绝新增或修改上游。"}
                  </div>
                )}
              </div>

              <label className="mt-5 flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-line bg-black/[0.13] px-4 py-3.5 transition hover:border-line-strong">
                <span>
                  <span className="block text-[12px] font-semibold text-ink/90">启用此应用</span>
                  <span className="mt-1 block text-[10px] leading-5 text-faint">停用后，代理请求、OAuth 刷新和现有会话会立即被拒绝；重新启用会使旧授权失效。</span>
                </span>
                <span className="relative mt-0.5 shrink-0">
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={enabled}
                    onChange={(event) => setEnabled(event.target.checked)}
                  />
                  <span className="block h-5 w-9 rounded-full border border-line-strong bg-panel-3 transition peer-checked:border-accent/50 peer-checked:bg-accent/20 peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40" />
                  <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full transition ${enabled ? "translate-x-4 bg-accent" : "bg-faint"}`} />
                </span>
              </label>
            </Section>

            <Section
              index="02"
              icon={<LockKeyhole size={17} />}
              title="上游认证"
              description="凭据经 AES-256-GCM 加密后写入 D1；管理 API 只返回是否存在，不返回明文。"
            >
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="上游认证类型">
                {AUTH_OPTIONS.map((option) => {
                  const selected = authType === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setAuthType(option.value);
                        setDirty(true);
                        setError(null);
                      }}
                      className={`rounded-lg border px-3.5 py-3 text-left transition ${
                        selected
                          ? "border-accent/35 bg-accent/[0.075] text-ink ring-1 ring-inset ring-accent/10"
                          : "border-line bg-black/[0.12] text-muted hover:border-line-strong hover:bg-white/[0.02]"
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2 text-[11px] font-bold">
                        {option.label}
                        <span className={`grid h-3.5 w-3.5 place-items-center rounded-full border ${selected ? "border-accent bg-accent text-[#151b0d]" : "border-line-strong"}`}>
                          {selected && <Check size={9} strokeWidth={3} />}
                        </span>
                      </span>
                      <span className={`mt-1.5 block font-mono text-[9px] leading-4 ${selected ? "text-accent/65" : "text-faint"}`}>{option.hint}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-5">
                {authType === "bearer" && (
                  <div>
                    <label htmlFor="bearer-token" className="label">
                      <span>Bearer Token</span>
                      {hasCredentials && !authChanged && editing && <span className="font-mono text-[9px] font-normal normal-case tracking-normal text-mint">已存储 · 留空保持不变</span>}
                    </label>
                    <div className="relative">
                      <KeyRound size={15} className="pointer-events-none absolute left-3.5 top-3.5 text-faint" />
                      <input
                        id="bearer-token"
                        type={showToken ? "text" : "password"}
                        className="input input-mono pl-10 pr-11"
                        value={token}
                        onChange={(event) => setToken(event.target.value)}
                        placeholder={hasCredentials && !authChanged ? "••••••••••••••••（留空保留）" : "输入上游 API Token"}
                        autoComplete="new-password"
                        spellCheck={false}
                        required={credentialsRequired}
                      />
                      <button
                        type="button"
                        className="absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center rounded-md text-faint hover:bg-white/[0.04] hover:text-ink"
                        onClick={() => setShowToken((value) => !value)}
                        aria-label={showToken ? "隐藏 Token" : "显示 Token"}
                      >
                        {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                    <p className="field-hint">不要在 URL 中传递 Token。建议为网关创建最小权限、可独立吊销的上游凭据。</p>
                  </div>
                )}

                {authType === "headers" && (
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="label mb-0">自定义请求头集</span>
                      <span className="font-mono text-[9px] text-faint">{headers.length}/20</span>
                    </div>
                    <div className="space-y-2.5">
                      {headers.map((row, index) => (
                        <div key={row.key} className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.35fr)_36px] items-start gap-2">
                          <div>
                            <label htmlFor={`header-name-${row.key}`} className="sr-only">第 {index + 1} 个请求头名称</label>
                            <input
                              id={`header-name-${row.key}`}
                              className="input input-mono"
                              value={row.name}
                              onChange={(event) => updateHeader(row.key, "name", event.target.value)}
                              placeholder="X-API-Key"
                              autoComplete="off"
                              spellCheck={false}
                            />
                          </div>
                          <div>
                            <label htmlFor={`header-value-${row.key}`} className="sr-only">第 {index + 1} 个请求头密钥值</label>
                            <input
                              id={`header-value-${row.key}`}
                              type={showToken ? "text" : "password"}
                              className="input input-mono"
                              value={row.value}
                              onChange={(event) => updateHeader(row.key, "value", event.target.value)}
                              placeholder={hasCredentials && !authChanged ? "留空不会修改已存头部" : "密钥值"}
                              autoComplete="new-password"
                              spellCheck={false}
                            />
                          </div>
                          <button
                            type="button"
                            className="icon-button h-10 w-9 hover:!text-danger"
                            onClick={() => setHeaders((rows) => rows.length === 1 ? [newRow(row.key)] : rows.filter((item) => item.key !== row.key))}
                            aria-label={`移除第 ${index + 1} 个请求头`}
                            title="移除请求头"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const key = nextRowKey.current++;
                          setHeaders((rows) => [...rows, newRow(key)]);
                        }}
                        disabled={headers.length >= 20}
                        icon={<Plus size={13} />}
                      >
                        添加请求头
                      </Button>
                      <button type="button" className="inline-flex items-center gap-1 text-[10px] text-faint hover:text-muted" onClick={() => setShowToken((value) => !value)}>
                        {showToken ? <EyeOff size={12} /> : <Eye size={12} />}
                        {showToken ? "隐藏所有值" : "显示所有值"}
                      </button>
                    </div>
                    <p className="field-hint text-warning/65">
                      {hasCredentials && !authChanged
                        ? "全部留空表示保留旧头部。填写任意内容即视为提交完整的新头部集，并替换所有旧头部；未填写的旧头部不会自动保留。"
                        : "请提交完整头部集。Authorization、Cookie、Host、CF-* 与 X-Forwarded-* 等保留头部不能配置。"}
                    </p>
                  </div>
                )}

                {authType === "none" && (
                  <WarningNotice>
                    网关不会向上游注入凭据，但公开的 <code className="font-mono">/{slug || "slug"}/mcp</code> 仍由 OAuth 保护。
                    {editing && initialAuthType !== "none" && " 保存后将清除当前已存凭据，并使现有授权与会话失效。"}
                  </WarningNotice>
                )}

                <div className="mt-4 flex items-start gap-2 border-t border-line/70 pt-4 text-[10px] leading-5 text-faint">
                  <ShieldCheck size={13} className="mt-0.5 shrink-0 text-mint/70" />
                  <span>{authHint}</span>
                </div>
              </div>
            </Section>

            <div className="flex flex-col-reverse gap-3 pb-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                {editing && (
                  <Button
                    variant="secondary"
                    onClick={() => void testSaved()}
                    loading={testing}
                    loadingText="正在测试连接…"
                    disabled={saving || dirty}
                    title={dirty ? "请先保存未提交的更改，再测试已保存配置" : "对当前已保存配置执行 initialize 与 tools/list"}
                    icon={<PlugZap size={15} />}
                  >
                    测试已保存连接
                  </Button>
                )}
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Link to="/servers" className="btn-secondary">取消</Link>
                <Button type="submit" variant="primary" loading={saving} loadingText={editing ? "保存中…" : "创建中…"} icon={<Save size={15} />}>
                  {editing ? "保存更改" : "创建并接入"}
                </Button>
              </div>
            </div>
            {dirty && editing && <p className="-mt-1 text-right text-[10px] text-warning/70">有尚未保存的更改；连接测试仅针对上次保存的配置。</p>}
          </div>

          <aside className="space-y-4 xl:sticky xl:top-[93px]">
            <div className="panel p-5">
              <div className="flex items-center justify-between">
                <span className="eyebrow">ENDPOINT PREVIEW</span>
                <ServerCog size={14} className="text-faint" />
              </div>
              <div className="mt-4 rounded-lg border border-line bg-[#090c0a] p-3">
                <div className="mb-2 font-mono text-[8px] uppercase tracking-[0.16em] text-faint">Public MCP URL</div>
                <code className="block break-all font-mono text-[10px] leading-5 text-mint/85">{previewUrl}</code>
              </div>
              <dl className="mt-4 space-y-3 text-[10px]">
                <div className="flex items-center justify-between gap-3"><dt className="text-faint">认证</dt><dd className="font-mono text-muted">{authType.toUpperCase()}</dd></div>
                <div className="flex items-center justify-between gap-3"><dt className="text-faint">状态</dt><dd className={enabled ? "text-mint" : "text-faint"}>{enabled ? "ENABLED" : "DISABLED"}</dd></div>
                <div className="flex items-center justify-between gap-3"><dt className="text-faint">OAuth scope</dt><dd className="font-mono text-muted">mcp:access</dd></div>
                <div className="flex items-center justify-between gap-3"><dt className="text-faint">传输协议</dt><dd className="text-right text-muted">Streamable HTTP</dd></div>
              </dl>
            </div>

            {testError && (
              <div role="alert" className="rounded-xl border border-danger/20 bg-danger/[0.06] p-4">
                <div className="flex items-center gap-2 text-[11px] font-bold text-danger"><PlugZap size={14} /> 连接测试失败</div>
                <p className="mt-2 break-words text-[10px] leading-5 text-danger/75">{testError}</p>
              </div>
            )}
            {lastTest?.status === "success" && !testError && (
              <div className="rounded-xl border border-mint/15 bg-mint/[0.045] p-4">
                <div className="flex items-center gap-2 text-[11px] font-bold text-mint"><Check size={14} /> 最近握手成功</div>
                <div className="mt-3 grid grid-cols-2 gap-3 font-mono text-[9px] text-faint">
                  <span>LATENCY<br /><strong className="mt-1 block text-[12px] text-ink/80">{formatLatency(lastTest.latencyMs)}</strong></span>
                  <span>TOOLS<br /><strong className="mt-1 block text-[12px] text-ink/80">{lastTest.toolCount ?? "—"}</strong></span>
                </div>
                <p className="mt-3 break-all font-mono text-[9px] leading-4 text-faint">{lastTest.protocol || "协议版本未知"}</p>
                {lastTest.at && <p className="mt-2 text-[9px] text-faint">{formatDate(lastTest.at, true)}</p>}
              </div>
            )}

            <div className="panel p-5">
              <h3 className="text-[11px] font-bold">保存前检查</h3>
              <ul className="mt-3 space-y-3">
                {[
                  { ok: Boolean(name.trim()), text: "已填写显示名称" },
                  { ok: editing || /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug), text: "slug 符合路径规则" },
                  { ok: upstreamUrl.startsWith("https://"), text: "上游使用 HTTPS" },
                  { ok: authType === "none" || hasCredentials || Boolean(token) || headers.some((row) => row.name && row.value), text: authType === "none" ? "无需上游凭据" : "新认证凭据已准备" },
                ].map((item) => (
                  <li key={item.text} className={`flex items-center gap-2 text-[10px] leading-4 ${item.ok ? "text-muted" : "text-faint"}`}>
                    <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${item.ok ? "border-mint/25 bg-mint/10 text-mint" : "border-line text-faint"}`}>
                      {item.ok ? <Check size={9} /> : <span className="h-1 w-1 rounded-full bg-current" />}
                    </span>
                    {item.text}
                  </li>
                ))}
              </ul>
            </div>

            <InfoNotice tone="accent">
              修改上游 URL、认证方式、凭据或启停状态会递增授权纪元并撤销旧会话与授权；仅修改显示名称不会产生这些影响。
            </InfoNotice>
          </aside>
        </div>
      </form>
    </div>
  );
}
