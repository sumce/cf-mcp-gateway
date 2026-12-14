import { useEffect, useState, type FormEvent } from "react";
import { Waypoints, KeyRound, ArrowRight } from "lucide-react";
import { api, type InstallationStatus } from "../lib/api";
import { ErrorNotice, Spinner } from "../components/ui";

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<InstallationStatus | null>(null);

  useEffect(() => {
    void api.status().then((data) => setStatus(data.status)).catch(() => undefined);
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true); setError(null);
    try { await api.login(password); onSuccess(); }
    catch (err) { setError(err instanceof Error ? err.message : "Sign in failed"); }
    finally { setLoading(false); }
  };

  return <div className="relative grid min-h-screen place-items-center overflow-hidden p-5">
    <div className="absolute left-1/2 top-0 h-[420px] w-[620px] -translate-x-1/2 rounded-full bg-[#45e0a8]/[0.07] blur-[120px]" />
    <div className="relative w-full max-w-[420px]">
      <div className="mb-7 text-center">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-[#45e0a8] text-[#06251b] shadow-[0_0_50px_#45e0a825]"><Waypoints size={28} strokeWidth={2.3} /></div>
        <h1 className="text-2xl font-bold tracking-tight">CF MCP Gateway</h1>
        <p className="mt-2 text-sm text-slate-500">Sign in to manage private MCP connections.</p>
      </div>
      <div className="card p-6 sm:p-7">
        <ErrorNotice message={error} />
        <form onSubmit={submit}>
          <label className="label" htmlFor="password">Administrator password</label>
          <div className="relative"><KeyRound size={16} className="absolute left-3.5 top-3.5 text-slate-600" /><input id="password" className="input !py-3 !pl-10" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus placeholder="Enter admin password" /></div>
          <button className="btn-primary mt-5 w-full !py-3" disabled={loading}>{loading ? <Spinner /> : <ArrowRight size={16} />}{loading ? "Signing in…" : "Sign in"}</button>
        </form>
        {status?.setupRequired && <a href="/admin/setup" className="mt-4 flex items-center justify-center rounded-xl border border-sky-400/20 bg-sky-400/[0.05] px-4 py-3 text-xs font-semibold text-sky-200 hover:bg-sky-400/[0.1]">{status.mode === "legacy" ? "Migrate legacy administrator" : "Start first-run setup"}</a>}
        <p className="mt-5 text-center text-[11px] leading-5 text-slate-600">Cloudflare Access identities are accepted automatically when configured. MCP clients use OAuth, not this admin password.</p>
      </div>
      <p className="mt-6 text-center font-mono text-[10px] uppercase tracking-[0.18em] text-slate-700">Cloudflare Workers · D1 · KV</p>
    </div>
  </div>;
}
