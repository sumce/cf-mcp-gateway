import { useEffect, useState, type FormEvent } from "react";
import { Waypoints, KeyRound, ArrowRight } from "lucide-react";
import { api, type InstallationStatus } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";
import { useI18n } from "../i18n";

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<InstallationStatus | null>(null);
  const [siteName, setSiteName] = useState("CF MCP Gateway");

  useEffect(() => {
    void api.status().then((data) => { setStatus(data.status); setSiteName(data.preferences.siteName); }).catch(() => undefined);
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true); setError(null);
    try { await api.login(password); onSuccess(); }
    catch (err) { setError(err instanceof Error ? err.message : "Sign in failed"); }
    finally { setLoading(false); }
  };

  return <div className="grid min-h-screen place-items-center bg-[var(--ui-canvas)] p-5">
    <div className="w-full max-w-[400px]">
      <div className="mb-8">
        <div className="mb-5 flex items-center gap-3"><div className="app-brand-mark grid h-9 w-9 place-items-center rounded-lg"><Waypoints size={19} strokeWidth={2} /></div><h1 className="text-xl font-semibold tracking-tight">{siteName}</h1></div>
        <p className="text-sm text-slate-500">{t("Sign in to manage private MCP connections.")}</p>
      </div>
      <div className="card p-5 sm:p-6">
        <ErrorNotice message={error} />
        <form onSubmit={submit}>
          <label className="label" htmlFor="password">{t("Administrator password")}</label>
          <div className="relative"><KeyRound size={16} className="absolute left-3.5 top-3.5 text-slate-500" /><input id="password" className="input !pl-10" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus placeholder={t("Enter admin password")} /></div>
          <button className="btn-primary mt-5 w-full" disabled={loading}>{loading ? <Spinner /> : <ArrowRight size={16} />}{loading ? t("Signing in…") : t("Sign in")}</button>
        </form>
        {status?.setupRequired && <a href="/admin/setup" className="btn-secondary mt-4 w-full text-sm">{status.mode === "legacy" ? t("Migrate legacy administrator") : t("Start first-run setup")}</a>}
        <p className="mt-5 text-sm leading-6 text-slate-500">{t("Cloudflare Access identities are accepted automatically when configured. MCP clients use OAuth, not this admin password.")}</p>
      </div>
      <p className="mt-5 text-xs text-slate-500">{t("Cloudflare Workers · D1 · KV")}</p>
    </div>
  </div>;
}
