import { useEffect, useState } from "react";
import { ExternalLink, LockKeyhole, Save } from "lucide-react";
import { api } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";
import { useI18n } from "../i18n";

type SettingsState = Record<string, unknown>;

export function Settings() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<SettingsState | null>(null);
  const [hosts, setHosts] = useState("");
  const [siteName, setSiteName] = useState("");
  const [language, setLanguage] = useState("en");
  const [theme, setTheme] = useState("system");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const load = () => api.settings().then(({ settings: next }) => {
    setSettings(next);
    setHosts((next.allowedUpstreamHosts as string[] | undefined)?.join("\n") || "");
    setSiteName(String(next.siteName || "CF MCP Gateway"));
    setLanguage(String(next.language || "en"));
    setTheme(String(next.theme || "system"));
  });

  useEffect(() => { void load().catch((err) => setError(err instanceof Error ? err.message : "Failed to load settings")); }, []);

  const saveSettings = async () => {
    setSaving(true); setError(null); setMessage(null);
    try {
      await api.updateSettings({ allowedUpstreamHosts: hosts.split(/[\n,]/).map((host) => host.trim()).filter(Boolean), siteName, language, theme });
      await load();
      document.documentElement.dataset.theme = theme;
      document.documentElement.lang = language;
      document.title = siteName;
      window.dispatchEvent(new CustomEvent("cfmg:settings-updated", { detail: { siteName, language, theme } }));
      setMessage("Settings saved. The upstream policy is active immediately.");
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to save settings"); }
    finally { setSaving(false); }
  };

  const savePassword = async () => {
    setChangingPassword(true); setError(null); setMessage(null);
    try {
      await api.changePassword({ currentPassword, password: newPassword, confirmPassword });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      setMessage("Password changed. Sign in again with the new password.");
      window.setTimeout(() => { window.location.assign("/admin/login"); }, 900);
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to change password"); }
    finally { setChangingPassword(false); }
  };

  if (!settings) return <div className="grid min-h-[40vh] place-items-center">{error ? <ErrorNotice message={error} /> : <Spinner size={24} />}</div>;
  const rows: Array<[string, string]> = [
    [t("Canonical public origin"), String(settings.publicBaseUrl)],
    [t("Cloudflare Access"), settings.accessConfigured ? t("Configured and verified on each request") : t("Not configured — password session required")],
    [t("Dynamic client registration"), settings.dcrEnabled ? t("Enabled (rate limited)") : t("Disabled")],
    [t("Client ID Metadata Documents"), settings.cimdEnabled ? t("Enabled") : t("Disabled")],
    [t("Credential key version"), String(settings.credentialKeyVersion)],
    [t("Credential master key"), settings.credentialMasterKeyConfigured ? t("Configured as Worker Secret") : t("Missing")],
    [t("Audit retention"), t("{count} days", { count: Number(settings.logRetentionDays) })],
    [t("MCP protocol"), String(settings.protocol)],
  ];

  return <div className="max-w-3xl">
    <ErrorNotice message={error} />
    {message && <div role="status" className="status-success mb-6 rounded-lg border px-4 py-3 text-sm">{t(message)}</div>}

    <section className="settings-section border-b border-[var(--ui-border)] pb-8">
      <div className="mb-6"><h2 className="text-base font-semibold">{t("General")}</h2><p className="mt-1 text-sm text-slate-500">{t("Set the name shown in the admin console and control which upstream hosts can be reached.")}</p></div>
      <div className="grid gap-5">
        <div><label className="label" htmlFor="site-name">{t("Site name")}</label><input id="site-name" className="input max-w-xl" maxLength={80} value={siteName} onChange={(e) => setSiteName(e.target.value)} /></div>
        <div><label className="label" htmlFor="hosts">{t("Allowed upstream hostnames")}</label><textarea id="hosts" className="input min-h-28 max-w-xl resize-y font-mono text-sm" value={hosts} onChange={(e) => setHosts(e.target.value)} placeholder="mcp.example.com" /><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{t("One exact public DNS hostname per line. Wildcards, private hosts, IP literals and non-HTTPS upstreams are rejected. Removing a host blocks future tests and proxy requests immediately.")}</p></div>
      </div>
    </section>

    <section className="settings-section border-b border-[var(--ui-border)] py-8">
      <div className="mb-6"><h2 className="text-base font-semibold">{t("Appearance")}</h2><p className="mt-1 text-sm text-slate-500">{t("Choose the language and color scheme for this console.")}</p></div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div><label className="label" htmlFor="language">{t("Default language")}</label><select id="language" className="input max-w-sm" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="en">English</option><option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option></select></div>
        <div><label className="label" htmlFor="theme">{t("Theme")}</label><select id="theme" className="input max-w-sm" value={theme} onChange={(e) => setTheme(e.target.value)}><option value="system">{t("Follow system")}</option><option value="light">{t("Light")}</option><option value="dark">{t("Dark")}</option></select></div>
      </div>
      <button className="btn-primary mt-6" onClick={() => void saveSettings()} disabled={saving}>{saving ? <Spinner /> : <Save size={15} />}{saving ? t("Saving…") : t("Save settings")}</button>
    </section>

    <section className="settings-section border-b border-[var(--ui-border)] py-8">
      <div className="mb-6 flex items-start gap-3"><LockKeyhole size={18} className="mt-0.5 text-slate-500" /><div><h2 className="text-base font-semibold">{t("Administrator password")}</h2><p className="mt-1 text-sm text-slate-500">{t("Changing it invalidates all password sessions immediately.")}</p></div></div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="current-password">{t("Current password")}</label><input id="current-password" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></div>
        <div><label className="label" htmlFor="new-password">{t("New password")}</label><input id="new-password" className="input" type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div>
        <div><label className="label" htmlFor="confirm-password">{t("Confirm password")}</label><input id="confirm-password" className="input" type="password" autoComplete="new-password" minLength={12} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></div>
      </div>
      <button className="btn-secondary mt-5" onClick={() => void savePassword()} disabled={changingPassword || !currentPassword || !newPassword || !confirmPassword}>{changingPassword ? <Spinner /> : <LockKeyhole size={15} />}{changingPassword ? t("Updating…") : t("Change password")}</button>
    </section>

    <section className="settings-section border-b border-[var(--ui-border)] py-8">
      <div className="mb-4"><h2 className="text-base font-semibold">{t("Runtime security state")}</h2><p className="mt-1 text-sm text-slate-500">{t("Deployment-controlled values are intentionally read-only.")}</p></div>
      <dl>{rows.map(([label, value]) => <div key={label} className="settings-row grid gap-1 py-3 sm:grid-cols-[220px_minmax(0,1fr)] sm:gap-5"><dt className="text-sm text-slate-500">{label}</dt><dd className="break-words font-mono text-sm text-slate-300">{value}</dd></div>)}</dl>
    </section>

    <section className="py-8">
      <h2 className="text-base font-semibold">{t("Data boundaries")}</h2>
      <ul className="mt-4 space-y-2 text-sm leading-6 text-slate-500">
        <li>{t("D1 stores app configuration, encrypted credentials, session bindings, grants and sanitized audit logs.")}</li>
        <li>{t("OAuth KV stores the provider's client, authorization and token state.")}</li>
        <li>{t("Secrets and passwords are never returned by the API or written to browser storage.")}</li>
        <li>{t("Every test and proxy request evaluates the current upstream allowlist.")}</li>
      </ul>
      <div className="status-warning mt-6 rounded-lg border px-4 py-3 text-sm">
        <p className="font-medium">{t("Before exposing publicly")}</p>
        <p className="mt-1 leading-6">{t("Apply both D1 migrations, set a canonical HTTPS origin, configure a one-time setup token or Access, restrict upstream hosts, and test OAuth with MCP Inspector.")}</p>
        <a href="/health" className="mt-2 inline-flex items-center gap-1 font-medium underline underline-offset-2">{t("Check health")} <ExternalLink size={13} /></a>
      </div>
      <p className="mt-6 text-xs text-slate-500">CF MCP Gateway v0.2.0 · {t("no telemetry")}</p>
    </section>
  </div>;
}
