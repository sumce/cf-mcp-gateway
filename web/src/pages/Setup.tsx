import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, KeyRound, ShieldCheck, Waypoints } from "lucide-react";
import { api, type InstallationCheck, type InstallationStatus } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";
import { useI18n } from "../i18n";

export function Setup({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<InstallationStatus | null>(null);
  const [checks, setChecks] = useState<InstallationCheck[]>([]);
  const [setupToken, setSetupToken] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [allowedUpstreamHosts, setAllowedUpstreamHosts] = useState("");
  const [siteName, setSiteName] = useState("CF MCP Gateway");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.status().then((data) => { setStatus(data.status); setChecks(data.checks); setSiteName(data.preferences.siteName); }).catch((err) => setError(err instanceof Error ? err.message : "Unable to read installation state")).finally(() => setLoading(false));
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(null);
    const configuredHosts = allowedUpstreamHosts.split(/[\n,]/).map((host) => host.trim()).filter(Boolean);
    try {
      await api.setup({
        setupToken: setupToken || undefined,
        currentPassword: currentPassword || undefined,
        username, password, confirmPassword,
        // An untouched/blank field means inherit the deployment allowlist.
        // Explicitly clearing it can be done later from Settings.
        allowedUpstreamHosts: configuredHosts.length ? configuredHosts : undefined,
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally { setSaving(false); }
  };

  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner size={26} /></div>;
  if (status?.initialized) return <div className="grid min-h-screen place-items-center p-5"><div className="card max-w-md p-7"><CheckCircle2 className="mb-3 text-[var(--ui-success)]" size={24} /><h1 className="text-xl font-semibold">{t("Already initialized")}</h1><p className="mt-2 text-sm leading-6 text-slate-500">{t("This gateway already has an administrator. Return to the sign-in page.")}</p><a className="btn-primary mt-5" href="/admin/login">{t("Go to sign in")}</a></div></div>;

  const legacy = status?.mode === "legacy";
  return <div className="grid min-h-screen place-items-center bg-[var(--ui-canvas)] p-5">
    <main className="w-full max-w-[620px]">
      <div className="mb-6">
        <div className="mb-5 flex items-center gap-3"><div className="app-brand-mark grid h-9 w-9 place-items-center rounded-lg"><Waypoints size={19} /></div><span className="text-sm font-medium text-slate-500">{siteName} · {t("First-run setup")}</span></div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Secure your gateway")}</h1>
        <p className="mt-2 text-sm text-slate-500">{t("Create the administrator account before adding an MCP server.")}</p>
      </div>
      <div className="card p-5 sm:p-7">
        <ErrorNotice message={error} />
        {!status?.setupAvailable && <div className="status-warning mb-5 rounded-lg border px-4 py-3 text-sm leading-6">{t("Setup is not available yet. Configure a one-time SETUP_TOKEN or Cloudflare Access administrator, then reload this page.")}</div>}
        {checks.length > 0 && <div className="mb-5 grid gap-2 sm:grid-cols-2">{checks.map((check) => <div key={check.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${check.status === "ok" ? "status-success" : check.status === "warning" ? "status-warning" : "status-error"}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{t(check.message)}</div>)}</div>}
        <form onSubmit={submit} className="space-y-5">
          {legacy ? <div><label className="label" htmlFor="current-password">{t("Existing administrator password")}</label><input id="current-password" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required placeholder={t("Used only to migrate the legacy secret")} /></div> : <div><label className="label" htmlFor="setup-token">{t("One-time setup token")} <span className="font-normal text-slate-500">{t("· optional with Access")}</span></label><input id="setup-token" className="input font-mono" type="password" autoComplete="off" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} placeholder="SETUP_TOKEN" /><p className="mt-2 text-sm leading-6 text-slate-500">{t("This token is checked only by the server and is never stored in the browser, URL or logs.")}</p></div>}
          <div className="grid gap-5 sm:grid-cols-2">
            <div><label className="label" htmlFor="username">{t("Administrator username")}</label><input id="username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></div>
            <div><label className="label" htmlFor="hosts">{t("Allowed upstream hosts")}</label><textarea id="hosts" className="input min-h-11 resize-y font-mono text-sm" value={allowedUpstreamHosts} onChange={(e) => setAllowedUpstreamHosts(e.target.value)} placeholder={t("Use the deployment allowlist")} /><p className="mt-2 text-sm text-slate-500">{t("Leave blank to use ALLOWED_UPSTREAM_HOSTS from the deployment.")}</p></div>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div><label className="label" htmlFor="password">{t("New password")}</label><div className="relative"><KeyRound size={15} className="absolute left-3.5 top-3.5 text-slate-500" /><input id="password" className="input !pl-10" type="password" autoComplete="new-password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required /></div><p className="mt-2 text-sm text-slate-500">{t("At least 12 characters.")}</p></div>
            <div><label className="label" htmlFor="confirm-password">{t("Confirm password")}</label><input id="confirm-password" className="input" type="password" autoComplete="new-password" minLength={12} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></div>
          </div>
          <div className="status-info flex items-start gap-3 rounded-lg border px-4 py-3 text-sm leading-6"><ShieldCheck size={16} className="mt-0.5 shrink-0" /><span>{t("Only exact public hostnames are accepted. Private IPs, localhost, wildcard entries and non-HTTPS upstreams remain blocked.")}</span></div>
          <button className="btn-primary w-full" disabled={saving || !status?.setupAvailable}>{saving ? <Spinner /> : <ArrowRight size={16} />}{saving ? t("Saving securely…") : t("Create administrator")}</button>
        </form>
      </div>
    </main>
  </div>;
}
