import { useEffect, useState } from "react";
import { ShieldCheck, Globe2, Database, KeyRound, LockKeyhole, ExternalLink, CircleHelp } from "lucide-react";
import { api } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";

type Settings = Record<string, unknown>;

export function Settings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.settings().then((data) => setSettings(data.settings)).catch((err) => setError(err instanceof Error ? err.message : "Failed to load settings")); }, []);
  if (!settings) return <div className="grid min-h-[40vh] place-items-center">{error ? <ErrorNotice message={error} /> : <Spinner size={24} />}</div>;

  const rows: Array<[string, string, boolean?]> = [
    ["Canonical public origin", String(settings.publicBaseUrl)],
    ["Upstream allowlist", (settings.allowedUpstreamHosts as string[]).join(", ") || "Empty — adding servers is blocked until configured"],
    ["Cloudflare Access", settings.accessConfigured ? "JWT signature / issuer / audience verified" : "Not configured — password session required"],
    ["Password login", settings.passwordLoginConfigured ? "Configured" : "Not configured"],
    ["Dynamic client registration", settings.dcrEnabled ? "Enabled (rate limited)" : "Disabled"],
    ["Client ID Metadata Documents", settings.cimdEnabled ? "Enabled" : "Disabled"],
    ["Credential key version", String(settings.credentialKeyVersion)],
    ["Credential master key", settings.credentialMasterKeyConfigured ? "Configured as Worker Secret" : "Missing"],
    ["Audit retention", `${settings.logRetentionDays} days`],
    ["MCP scope", String(settings.scope)],
  ];

  return <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)]">
    <div className="space-y-5">
      <section className="card p-5 sm:p-7">
        <div className="mb-5 flex items-center gap-3"><ShieldCheck className="text-[#45e0a8]" size={20} /><div><h2 className="text-sm font-bold">Runtime security state</h2><p className="text-xs text-slate-500">Read-only view. Change variables with cf deploy or Cloudflare Secrets.</p></div></div>
        <dl className="divide-y divide-[#1c2833]">{rows.map(([label, value]) => <div key={label} className="grid gap-1 py-3.5 sm:grid-cols-[210px_minmax(0,1fr)] sm:gap-5"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="break-words font-mono text-[11px] leading-5 text-slate-300">{value}</dd></div>)}</dl>
      </section>
      <section className="card p-5 sm:p-7">
        <div className="mb-4 flex items-center gap-3"><Globe2 className="text-sky-300" size={20} /><h2 className="text-sm font-bold">Client compatibility</h2></div>
        <p className="text-xs leading-6 text-slate-500">No external client test result is inferred from protocol support. Deployment-specific verification must be recorded after testing the exact public domain and client version.</p>
        <div className="mt-4 space-y-2">{["MCP Inspector", "ChatGPT", "Claude", "Codex", "Coolify upstream"].map((name) => <div key={name} className="flex items-center justify-between rounded-xl border border-[#202d39] bg-[#0b1118] px-4 py-3 text-xs"><span>{name}</span><span className="badge border-slate-500/20 bg-slate-500/[0.06] text-slate-500">Not tested here</span></div>)}</div>
        <a className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#6ee7b7]" href="https://modelcontextprotocol.io/specification/" target="_blank" rel="noreferrer">MCP specification <ExternalLink size={12} /></a>
      </section>
    </div>
    <div className="space-y-5">
      <section className="card p-5">
        <div className="mb-4 flex items-center gap-2"><Database size={17} className="text-violet-300" /><h2 className="text-sm font-bold">Data boundaries</h2></div>
        <ul className="space-y-3 text-xs leading-5 text-slate-500">
          <li>D1 stores app configuration, encrypted credentials, session bindings, grant index and sanitized audit logs.</li>
          <li>OAuth KV stores official provider clients, authorization codes, grants and token records.</li>
          <li>Secrets contain the AES master key and admin identity configuration; they are never returned by the API.</li>
          <li>App state is read from primary D1 on every MCP request and token refresh; enable/disable changes are not cached.</li>
        </ul>
      </section>
      <section className="card p-5">
        <div className="mb-3 flex items-center gap-2"><KeyRound size={17} className="text-amber-300" /><h2 className="text-sm font-bold">Required secrets</h2></div>
        <div className="space-y-2 font-mono text-[11px] text-slate-400">{["CREDENTIAL_MASTER_KEY", "ADMIN_SESSION_SECRET", "ADMIN_PASSWORD (optional)", "ACCESS_TEAM_DOMAIN (optional)", "ACCESS_AUD (optional)"].map((key) => <div key={key} className="rounded-lg bg-black/25 px-3 py-2">{key}</div>)}</div>
      </section>
      <section className="rounded-2xl border border-amber-400/15 bg-amber-400/[0.05] p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-amber-200"><CircleHelp size={17} /> Before exposing publicly</div>
        <p className="mt-2 text-xs leading-5 text-amber-100/60">Apply D1 migrations, set a canonical HTTPS origin, configure Access or a strong admin password, restrict upstream hosts, and test OAuth with MCP Inspector. Cloudflare Access must not intercept MCP, token or discovery endpoints.</p>
        <a href="/health" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-amber-200">Check health <ExternalLink size={12} /></a>
      </section>
      <div className="flex items-center gap-2 px-2 text-[11px] text-slate-600"><LockKeyhole size={13} /> CF MCP Gateway v0.1.0 · no telemetry</div>
    </div>
  </div>;
}
