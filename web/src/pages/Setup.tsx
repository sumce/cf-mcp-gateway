import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, KeyRound, ShieldCheck, Waypoints } from "lucide-react";
import { api, type InstallationCheck, type InstallationStatus } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";

export function Setup({ onSuccess }: { onSuccess: () => void }) {
  const [status, setStatus] = useState<InstallationStatus | null>(null);
  const [checks, setChecks] = useState<InstallationCheck[]>([]);
  const [setupToken, setSetupToken] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [allowedUpstreamHosts, setAllowedUpstreamHosts] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.status().then((data) => { setStatus(data.status); setChecks(data.checks); }).catch((err) => setError(err instanceof Error ? err.message : "Unable to read installation state")).finally(() => setLoading(false));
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
  if (status?.initialized) return <div className="grid min-h-screen place-items-center p-5"><div className="card max-w-md p-7 text-center"><CheckCircle2 className="mx-auto mb-3 text-emerald-400" size={30} /><h1 className="text-xl font-bold">Already initialized</h1><p className="mt-2 text-sm text-slate-500">This gateway already has an administrator. Return to the sign-in page.</p><a className="btn-primary mt-5" href="/admin/login">Go to sign in</a></div></div>;

  const legacy = status?.mode === "legacy";
  return <div className="relative grid min-h-screen place-items-center overflow-hidden p-5">
    <div className="absolute left-1/2 top-0 h-[420px] w-[620px] -translate-x-1/2 rounded-full bg-[#45e0a8]/[0.07] blur-[120px]" />
    <main className="relative w-full max-w-[560px]">
      <div className="mb-7 text-center">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-[#45e0a8] text-[#06251b]"><Waypoints size={28} /></div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#6ee7b7]">First-run setup</p>
        <h1 className="text-2xl font-bold tracking-tight">Secure your gateway</h1>
        <p className="mt-2 text-sm text-slate-500">Create the administrator account before adding an MCP server.</p>
      </div>
      <div className="card p-6 sm:p-8">
        <ErrorNotice message={error} />
        {!status?.setupAvailable && <div className="mb-5 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-xs leading-5 text-amber-100/80">Setup is not available yet. Configure a one-time <code>SETUP_TOKEN</code> or Cloudflare Access administrator, then reload this page.</div>}
        {checks.length > 0 && <div className="mb-5 grid gap-2 sm:grid-cols-2">{checks.map((check) => <div key={check.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] ${check.status === "ok" ? "border-emerald-400/15 bg-emerald-400/[0.04] text-emerald-200" : check.status === "warning" ? "border-amber-400/15 bg-amber-400/[0.04] text-amber-200" : "border-rose-400/15 bg-rose-400/[0.04] text-rose-200"}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{check.message}</div>)}</div>}
        <form onSubmit={submit} className="space-y-5">
          {legacy ? <div><label className="label" htmlFor="current-password">Existing administrator password</label><input id="current-password" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required placeholder="Used only to migrate the legacy secret" /></div> : <div><label className="label" htmlFor="setup-token">One-time setup token <span className="normal-case tracking-normal text-slate-600">· optional with Access</span></label><input id="setup-token" className="input font-mono" type="password" autoComplete="off" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} placeholder="SETUP_TOKEN" /><p className="mt-2 text-[11px] leading-5 text-slate-600">This token is checked only by the server and is never stored in the browser, URL or logs.</p></div>}
          <div className="grid gap-5 sm:grid-cols-2">
            <div><label className="label" htmlFor="username">Administrator username</label><input id="username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></div>
            <div><label className="label" htmlFor="hosts">Allowed upstream hosts</label><textarea id="hosts" className="input min-h-11 resize-y font-mono text-xs" value={allowedUpstreamHosts} onChange={(e) => setAllowedUpstreamHosts(e.target.value)} placeholder="Use the deployment allowlist" /><p className="mt-2 text-[11px] text-slate-600">Leave blank to use ALLOWED_UPSTREAM_HOSTS from the deployment.</p></div>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div><label className="label" htmlFor="password">New password</label><div className="relative"><KeyRound size={15} className="absolute left-3.5 top-3.5 text-slate-600" /><input id="password" className="input !pl-10" type="password" autoComplete="new-password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required /></div><p className="mt-2 text-[11px] text-slate-600">At least 12 characters.</p></div>
            <div><label className="label" htmlFor="confirm-password">Confirm password</label><input id="confirm-password" className="input" type="password" autoComplete="new-password" minLength={12} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></div>
          </div>
          <div className="flex items-start gap-3 rounded-xl border border-sky-400/15 bg-sky-400/[0.05] px-4 py-3 text-xs leading-5 text-sky-100/70"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-sky-300" /><span>Only exact public hostnames are accepted. Private IPs, localhost, wildcard entries and non-HTTPS upstreams remain blocked.</span></div>
          <button className="btn-primary w-full !py-3" disabled={saving || !status?.setupAvailable}>{saving ? <Spinner /> : <ArrowRight size={16} />}{saving ? "Saving securely…" : "Create administrator"}</button>
        </form>
      </div>
    </main>
  </div>;
}
