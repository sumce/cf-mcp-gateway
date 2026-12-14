import { useEffect, useState } from "react";
import { CircleHelp, Database, ExternalLink, Globe2, KeyRound, LockKeyhole, Save, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";

type SettingsState = Record<string, unknown>;

export function Settings() {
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
    ["Canonical public origin", String(settings.publicBaseUrl)],
    ["Cloudflare Access", settings.accessConfigured ? "Configured and verified on each request" : "Not configured — password session required"],
    ["Dynamic client registration", settings.dcrEnabled ? "Enabled (rate limited)" : "Disabled"],
    ["Client ID Metadata Documents", settings.cimdEnabled ? "Enabled" : "Disabled"],
    ["Credential key version", String(settings.credentialKeyVersion)],
    ["Credential master key", settings.credentialMasterKeyConfigured ? "Configured as Worker Secret" : "Missing"],
    ["Audit retention", `${settings.logRetentionDays} days`],
    ["MCP protocol", String(settings.protocol)],
  ];

  return <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)]">
    <div className="space-y-5">
      <ErrorNotice message={error} />
      {message && <div role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] px-4 py-3 text-sm text-emerald-200">{message}</div>}
      <section className="card p-5 sm:p-7">
        <div className="mb-5 flex items-center gap-3"><ShieldCheck className="text-[#45e0a8]" size={20} /><div><h2 className="text-sm font-bold">Gateway settings</h2><p className="text-xs text-slate-500">Changes are validated and stored in D1; no redeploy is needed.</p></div></div>
        <div className="space-y-5">
          <div><label className="label" htmlFor="site-name">Site name</label><input id="site-name" className="input" maxLength={80} value={siteName} onChange={(e) => setSiteName(e.target.value)} /></div>
          <div><label className="label" htmlFor="hosts">Allowed upstream hostnames</label><textarea id="hosts" className="input min-h-28 resize-y font-mono text-xs" value={hosts} onChange={(e) => setHosts(e.target.value)} placeholder="mcp.example.com" /><p className="mt-2 text-[11px] leading-5 text-slate-600">One exact public DNS hostname per line. Wildcards, private hosts, IP literals and non-HTTPS upstreams are rejected. Removing a host blocks future tests and proxy requests immediately.</p></div>
          <div className="grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="language">Default language</label><select id="language" className="input" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="en">English</option><option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option></select></div><div><label className="label" htmlFor="theme">Theme</label><select id="theme" className="input" value={theme} onChange={(e) => setTheme(e.target.value)}><option value="system">Follow system</option><option value="light">Light</option><option value="dark">Dark</option></select></div></div>
          <button className="btn-primary" onClick={() => void saveSettings()} disabled={saving}>{saving ? <Spinner /> : <Save size={15} />}{saving ? "Saving…" : "Save settings"}</button>
        </div>
      </section>
      <section className="card p-5 sm:p-7">
        <div className="mb-5 flex items-center gap-3"><KeyRound className="text-amber-300" size={20} /><div><h2 className="text-sm font-bold">Administrator password</h2><p className="text-xs text-slate-500">Changing it invalidates all password sessions immediately.</p></div></div>
        <div className="grid gap-4 sm:grid-cols-3"><div><label className="label" htmlFor="current-password">Current password</label><input id="current-password" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></div><div><label className="label" htmlFor="new-password">New password</label><input id="new-password" className="input" type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div><div><label className="label" htmlFor="confirm-password">Confirm password</label><input id="confirm-password" className="input" type="password" autoComplete="new-password" minLength={12} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></div></div>
        <button className="btn-secondary mt-5" onClick={() => void savePassword()} disabled={changingPassword || !currentPassword || !newPassword || !confirmPassword}>{changingPassword ? <Spinner /> : <LockKeyhole size={15} />}{changingPassword ? "Updating…" : "Change password"}</button>
      </section>
      <section className="card p-5 sm:p-7"><div className="mb-5 flex items-center gap-3"><Globe2 className="text-sky-300" size={20} /><div><h2 className="text-sm font-bold">Runtime security state</h2><p className="text-xs text-slate-500">Deployment-controlled values are intentionally read-only.</p></div></div><dl className="divide-y divide-[#1c2833]">{rows.map(([label, value]) => <div key={label} className="grid gap-1 py-3.5 sm:grid-cols-[210px_minmax(0,1fr)] sm:gap-5"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="break-words font-mono text-[11px] leading-5 text-slate-300">{value}</dd></div>)}</dl></section>
    </div>
    <div className="space-y-5">
      <section className="card p-5"><div className="mb-4 flex items-center gap-2"><Database size={17} className="text-violet-300" /><h2 className="text-sm font-bold">Data boundaries</h2></div><ul className="space-y-3 text-xs leading-5 text-slate-500"><li>D1 stores app configuration, encrypted credentials, session bindings, grants and sanitized audit logs.</li><li>OAuth KV stores the provider's client, authorization and token state.</li><li>Secrets and passwords are never returned by the API or written to browser storage.</li><li>Every test and proxy request evaluates the current upstream allowlist.</li></ul></section>
      <section className="rounded-2xl border border-amber-400/15 bg-amber-400/[0.05] p-5"><div className="flex items-center gap-2 text-sm font-bold text-amber-200"><CircleHelp size={17} /> Before exposing publicly</div><p className="mt-2 text-xs leading-5 text-amber-100/60">Apply both D1 migrations, set a canonical HTTPS origin, configure a one-time setup token or Access, restrict upstream hosts, and test OAuth with MCP Inspector.</p><a href="/health" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-amber-200">Check health <ExternalLink size={12} /></a></section>
      <div className="flex items-center gap-2 px-2 text-[11px] text-slate-600"><LockKeyhole size={13} /> CF MCP Gateway v0.2.0 · no telemetry</div>
    </div>
  </div>;
}
