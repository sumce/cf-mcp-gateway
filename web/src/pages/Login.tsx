import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck } from "lucide-react";
import { api, errorMessage, type Identity } from "../lib/api";
import { Button, ErrorNotice } from "../components/ui";

export function Login({ onSuccess }: { onSuccess: (identity: Identity) => void }) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) {
      setError("请输入管理员密码。");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api.login(password);
      onSuccess(data.identity);
    } catch (err) {
      setError(errorMessage(err, "登录失败，请检查密码后重试。"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.08fr_minmax(440px,0.92fr)]">
      <section className="relative hidden overflow-hidden border-r border-line lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div className="pointer-events-none absolute -left-24 top-1/3 h-[460px] w-[460px] rounded-full bg-accent/[0.045] blur-[110px]" />
        <div className="pointer-events-none absolute inset-0 opacity-[0.35]" style={{
          backgroundImage: "linear-gradient(rgba(201,242,119,.055) 1px, transparent 1px), linear-gradient(90deg, rgba(201,242,119,.055) 1px, transparent 1px)",
          backgroundSize: "64px 64px",
          maskImage: "linear-gradient(135deg, black, transparent 70%)",
        }} />

        <div className="relative flex items-center gap-3">
          <svg viewBox="0 0 36 36" className="h-10 w-10" fill="none" aria-hidden="true">
            <rect width="36" height="36" rx="8" fill="#c9f277" />
            <path d="M9 12h18M9 18h11M9 24h15" stroke="#151b0d" strokeWidth="2.6" strokeLinecap="square" />
            <circle cx="25.5" cy="18" r="2" fill="#151b0d" />
          </svg>
          <div>
            <div className="text-[14px] font-extrabold tracking-[-0.02em]">CF MCP GATEWAY</div>
            <div className="eyebrow mt-1">Private edge / control plane</div>
          </div>
        </div>

        <div className="relative max-w-xl">
          <div className="mb-6 inline-flex items-center gap-2 rounded-md border border-accent/20 bg-accent/[0.06] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-accent">
            <ShieldCheck size={13} /> One endpoint. Isolated upstreams.
          </div>
          <h1 className="text-balance text-[44px] font-extrabold leading-[1.08] tracking-[-0.05em] xl:text-[56px]">
            把分散的 MCP 工具，<br />
            收拢到<span className="text-accent">可信边界</span>。
          </h1>
          <p className="mt-6 max-w-lg text-pretty text-[14px] leading-7 text-muted">
            统一管理上游连接、OAuth 授权和审计记录。凭据在 Worker 侧加密存储，MCP 客户端无需接触上游密钥。
          </p>

          <div className="mt-10 space-y-px rounded-xl border border-line bg-panel/60 p-2 font-mono text-[11px]">
            {[
              ["CLIENT", "OAuth 2.1 / MCP"],
              ["EDGE", "Cloudflare Workers"],
              ["UPSTREAM", "Encrypted credentials"],
            ].map(([label, value], index) => (
              <div key={label} className="flex items-center gap-4 rounded-lg px-4 py-3">
                <span className="w-16 text-[9px] tracking-[0.16em] text-faint">{label}</span>
                <span className="h-px flex-1 bg-line" />
                <span className="text-muted">{value}</span>
                <Check size={13} className={index === 2 ? "text-faint" : "text-accent"} />
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-5 font-mono text-[9px] uppercase tracking-[0.16em] text-faint">
          <span>Cloudflare Workers</span>
          <span className="h-3 w-px bg-line-strong" />
          <span>D1 + KV</span>
          <span className="h-3 w-px bg-line-strong" />
          <span>No telemetry</span>
        </div>
      </section>

      <section className="relative grid place-items-center px-5 py-10 sm:px-10">
        <div className="absolute right-6 top-6 font-mono text-[9px] uppercase tracking-[0.16em] text-faint sm:right-10 sm:top-8">
          Admin / Restricted
        </div>
        <div className="w-full max-w-[390px]">
          <div className="mb-9 lg:hidden">
            <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-lg bg-accent text-[#151b0d]">
              <LockKeyhole size={21} />
            </div>
            <div className="text-[15px] font-extrabold tracking-tight">CF MCP Gateway</div>
          </div>

          <div className="eyebrow mb-3">AUTHENTICATION REQUIRED</div>
          <h2 className="text-[28px] font-extrabold tracking-[-0.04em]">进入管理控制台</h2>
          <p className="mt-3 text-[12px] leading-6 text-muted">
            使用管理员密码登录。若已配置 Cloudflare Access，浏览器会自动使用现有身份。
          </p>

          <div className="mt-8">
            <ErrorNotice message={error} id="login-error" />
            <form onSubmit={(event) => void submit(event)} noValidate>
              <label htmlFor="password" className="label">
                <span>管理员密码</span>
                <span className="font-mono text-[9px] font-normal uppercase tracking-[0.12em] text-faint">Secret</span>
              </label>
              <div className="relative">
                <KeyRound size={16} className="pointer-events-none absolute left-3.5 top-[13px] text-faint" />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  className="input h-12 pl-10 pr-11"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="输入 ADMIN_PASSWORD"
                  autoFocus
                  required
                  maxLength={1024}
                  aria-invalid={!!error}
                  aria-describedby={error ? "login-error" : undefined}
                />
                <button
                  type="button"
                  className="absolute right-1.5 top-1.5 grid h-9 w-9 place-items-center rounded-md text-faint transition hover:bg-white/[0.04] hover:text-ink"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  title={showPassword ? "隐藏密码" : "显示密码"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>

              <Button
                type="submit"
                variant="primary"
                className="mt-5 h-12 w-full"
                loading={loading}
                loadingText="正在验证…"
              >
                登录控制台 <ArrowRight size={16} />
              </Button>
            </form>
          </div>

          <div className="mt-7 rounded-lg border border-line/80 bg-white/[0.018] p-4 text-[11px] leading-5 text-faint">
            MCP 客户端通过 OAuth 授权访问，不使用此管理员密码。登录会话有效期由网关设置，所有管理操作均会写入审计日志。
          </div>

          <div className="mt-8 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.14em] text-faint/70">
            <span>X-CF-MGP / 1</span>
            <span>Same-origin only</span>
          </div>
        </div>
      </section>
    </div>
  );
}
