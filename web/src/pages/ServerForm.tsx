import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, EyeOff, KeyRound, Plus, Trash2, PlugZap, ShieldCheck } from "lucide-react";
import { api, type AppItem } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";
import { useI18n } from "../i18n";

type AuthType = "none" | "bearer" | "headers";
type HeaderRow = { name: string; value: string };

export function ServerForm() {
  const { t } = useI18n();
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [upstreamUrl, setUpstreamUrl] = useState("");
  const [authType, setAuthType] = useState<AuthType>("bearer");
  const [token, setToken] = useState("");
  const [headers, setHeaders] = useState<HeaderRow[]>([{ name: "", value: "" }]);
  const [enabled, setEnabled] = useState(true);
  const [hasCredentials, setHasCredentials] = useState(false);
  const [initialAuthType, setInitialAuthType] = useState<AuthType>("bearer");
  const [clearCredentials, setClearCredentials] = useState(false);
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [testSucceeded, setTestSucceeded] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.app(id).then(({ app }) => {
      setName(app.name); setSlug(app.slug); setUpstreamUrl(app.upstreamUrl);
      setAuthType(app.authType); setInitialAuthType(app.authType); setEnabled(app.enabled); setHasCredentials(app.hasCredentials);
    }).catch((err) => setError(err instanceof Error ? err.message : "Failed to load app"))
      .finally(() => setLoading(false));
  }, [id]);

  const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);
  const onName = (value: string) => { setName(value); if (!editing) setSlug(slugify(value)); };

  const credentialsPayload = () => {
    if (clearCredentials) return undefined;
    if (authType === "bearer") return token ? { token } : undefined;
    if (authType === "headers") {
      const map: Record<string, string> = {};
      for (const row of headers) if (row.name.trim() && row.value) map[row.name.trim()] = row.value;
      return Object.keys(map).length ? { headers: map } : undefined;
    }
    return undefined;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(null);
    try {
      const switchingAuth = editing && authType !== initialAuthType;
      const body: Record<string, unknown> = {
        name, upstreamUrl, authType, enabled,
        ...(credentialsPayload() ? { credentials: credentialsPayload() } : {}),
        ...((clearCredentials || switchingAuth) && !credentialsPayload() ? { clearCredentials: true } : {}),
      };
      if (!editing) body.slug = slug;
      let saved: AppItem;
      if (editing) saved = (await api.updateApp(id!, body)).app;
      else saved = (await api.createApp(body)).app;
      navigate("/servers", { replace: true, state: { savedId: saved.id } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally { setSaving(false); }
  };

  const testSaved = async () => {
    if (!id) return;
    setTesting(true); setError(null); setTestMessage(null); setTestSucceeded(false);
    try {
      const { result, stale } = await api.testApp(id);
      const succeeded = !stale && result?.status === "success";
      setTestSucceeded(succeeded);
      setTestMessage(stale
        ? t("The server configuration changed during this test. Run the test again.")
        : succeeded
          ? t("Connected in {latency} ms · {tools} · protocol {protocol}", {
              latency: result.latencyMs ?? "—",
              tools: result.toolCount === null ? t("tools not advertised") : t("{count} tools", { count: result.toolCount }),
              protocol: result.protocol || t("protocol unknown"),
            })
          : result?.error ? t(result.error) : t("Connection failed"));
    } catch (err) { setError(err instanceof Error ? err.message : "Test failed"); }
    finally { setTesting(false); }
  };

  if (loading) return <div className="grid min-h-[40vh] place-items-center"><Spinner size={24} /></div>;

  return <div className="mx-auto max-w-3xl">
    <Link to="/servers" className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-slate-200"><ArrowLeft size={14} /> {t("Back to servers")}</Link>
    <ErrorNotice message={error} />
    {testMessage && <div className={`mb-5 rounded-lg border px-4 py-3 text-sm ${testSucceeded ? "status-success" : "status-error"}`}>{testMessage}</div>}
    <form onSubmit={submit} className="space-y-5">
      <section className="border-b border-[var(--ui-border)] pb-8">
        <div className="mb-6"><h2 className="text-base font-semibold">{t("Upstream details")}</h2><p className="mt-1 text-sm text-slate-500">{t("HTTPS Streamable HTTP endpoint already reachable from Cloudflare.")}</p></div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div><label className="label" htmlFor="name">{t("Display name")}</label><input id="name" className="input" value={name} onChange={(e) => onName(e.target.value)} placeholder="Coolify" maxLength={80} required /></div>
          <div><label className="label" htmlFor="slug">{t("Slug")} {editing && <span className="font-normal text-slate-500">· {t("immutable")}</span>}</label><div className="flex items-center"><span className="rounded-l-lg border border-r-0 border-[var(--ui-border-strong)] bg-[var(--ui-surface-subtle)] px-3 py-2.5 font-mono text-sm text-slate-500">/</span><input id="slug" className="input rounded-l-none font-mono" value={slug} onChange={(e) => setSlug(slugify(e.target.value))} disabled={editing} placeholder="coolify" required pattern="[a-z0-9][a-z0-9-]{0,62}" /></div></div>
        </div>
        <div className="mt-5"><label className="label" htmlFor="url">{t("Upstream MCP URL")}</label><input id="url" className="input font-mono text-sm" type="url" value={upstreamUrl} onChange={(e) => setUpstreamUrl(e.target.value)} placeholder="https://coolify.example.com/mcp" required /><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{t("The hostname must be explicitly listed in ALLOWED_UPSTREAM_HOSTS. IP addresses, private hosts, userinfo and redirects are rejected.")}</p></div>
        <label className="mt-5 flex cursor-pointer items-center justify-between gap-4 border-y border-[var(--ui-border)] py-4">
          <span><span className="block text-sm font-medium">{t("Enable this application")}</span><span className="mt-1 block text-sm text-slate-500">{t("Disabled endpoints and OAuth refreshes are rejected immediately.")}</span></span>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 accent-neutral-800" />
        </label>
      </section>

      <section className="border-b border-[var(--ui-border)] pb-8">
        <div className="mb-6"><h2 className="text-base font-semibold">{t("Upstream authentication")}</h2><p className="mt-1 text-sm text-slate-500">{t("Credentials are AES-256-GCM encrypted and write-only through the API.")}</p></div>
        <div className="grid grid-cols-3 gap-2">
          {([["bearer", "Bearer token"], ["headers", "Custom headers"], ["none", "No auth"]] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={authType === value} onClick={() => { setAuthType(value); setClearCredentials(false); }} className="auth-method-option px-3 py-2.5 text-sm font-medium">{t(label)}</button>)}
        </div>

        {authType === "bearer" && <div className="mt-5">
          <label className="label" htmlFor="token">{t("API token")} {hasCredentials && !clearCredentials && <span className="font-normal text-slate-500">· {t("stored — leave blank to keep")}</span>}</label>
          <div className="relative"><KeyRound size={16} className="absolute left-3.5 top-3.5 text-slate-500" /><input id="token" className="input !pl-10 font-mono" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={hasCredentials ? "•••••••••••••••• (unchanged)" : t("Upstream bearer token")} required={!editing && !hasCredentials} disabled={clearCredentials} /></div>
          <p className="mt-2 text-sm leading-6 text-slate-500">{t("For Coolify, prefer a least-privilege read-only token for initial validation. mcp:access itself is not a read-only scope.")}</p>
        </div>}

        {authType === "headers" && <div className="mt-5 space-y-3">
          {headers.map((row, index) => <div key={index} className="grid grid-cols-[1fr_1.5fr_auto] items-center gap-2">
            <input className="input font-mono text-xs" value={row.name} onChange={(e) => setHeaders((rows) => rows.map((r, i) => i === index ? { ...r, name: e.target.value } : r))} placeholder="X-API-Key" disabled={clearCredentials} aria-label={t("Header {index} name", { index: index + 1 })} />
            <input className="input font-mono text-xs" type="password" value={row.value} onChange={(e) => setHeaders((rows) => rows.map((r, i) => i === index ? { ...r, value: e.target.value } : r))} placeholder={hasCredentials ? t("Stored value — blank keeps existing") : t("Secret value")} disabled={clearCredentials} aria-label={t("Header {index} value", { index: index + 1 })} />
            <button type="button" className="icon-button hover-danger" onClick={() => setHeaders((rows) => rows.length === 1 ? [{ name: "", value: "" }] : rows.filter((_, i) => i !== index))} aria-label={t("Remove header")}><Trash2 size={15} /></button>
          </div>)}
          <button type="button" className="btn-secondary !py-2 text-sm" onClick={() => setHeaders((rows) => [...rows, { name: "", value: "" }])} disabled={headers.length >= 20 || clearCredentials}><Plus size={14} /> {t("Add header")}</button>
          {hasCredentials && !clearCredentials && <p className="text-sm leading-6 text-slate-500">{t("Existing custom header values remain if all value fields are left blank. To replace them, enter the complete new header set.")}</p>}
        </div>}

        {authType === "none" && <p className="status-warning mt-5 rounded-lg border px-4 py-3 text-sm leading-6">{t("The gateway will not inject upstream credentials. Clients still authenticate to the gateway through OAuth; this does not make the public endpoint open.")}</p>}

        {editing && hasCredentials && authType !== "none" && <div className="mt-5 flex items-center justify-between gap-4 border-t border-[var(--ui-border)] pt-4">
          <div className="flex items-center gap-2 text-sm text-slate-500"><EyeOff size={14} /> {t("Stored secrets are never returned by the API.")}</div>
          <button type="button" className="danger-text text-sm font-medium" onClick={() => setClearCredentials((value) => !value)}>{t(clearCredentials ? "Cancel clearing" : "Clear credentials")}</button>
        </div>}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <div>{editing && <button type="button" className="btn-secondary" onClick={testSaved} disabled={testing || saving}>{testing ? <Spinner /> : <ShieldCheck size={16} />} {t("Test saved connection")}</button>}</div>
        <div className="flex gap-2"><Link to="/servers" className="btn-secondary">{t("Cancel")}</Link><button className="btn-primary" disabled={saving || testing}>{saving ? <Spinner /> : null}{saving ? t("Saving…") : editing ? t("Save changes") : t("Create server")}</button></div>
      </div>
    </form>
  </div>;
}
