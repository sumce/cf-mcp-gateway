import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { Setup } from "./pages/Setup";
import { Dashboard } from "./pages/Dashboard";
import { Servers } from "./pages/Servers";
import { ServerForm } from "./pages/ServerForm";
import { Authorizations } from "./pages/Authorizations";
import { Logs } from "./pages/Logs";
import { Settings } from "./pages/Settings";
import { ApiClientError, api } from "./lib/api";
import { ErrorNotice, Spinner } from "./components/ui";
import { useI18n } from "./i18n";

type Identity = { subject: string; email?: string; via: string };

export function App() {
  const { t } = useI18n();
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [checking, setChecking] = useState(true);
  const [installationReady, setInstallationReady] = useState<boolean | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const check = useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const { status, preferences } = await api.status();
      const language = preferences?.language || "en";
      const theme = preferences?.theme || "system";
      const siteName = preferences?.siteName || "CF MCP Gateway";
      document.documentElement.lang = language;
      document.documentElement.dataset.theme = theme;
      document.title = siteName;
      window.dispatchEvent(new CustomEvent("cfmg:settings-updated", { detail: { language, theme, siteName } }));
      setInstallationReady(status.initialized);
      if (!status.initialized) {
        setIdentity(null);
        setUnauthorized(false);
        return;
      }
      const data = await api.session();
      setIdentity(data.identity);
      setUnauthorized(false);
    } catch (error) {
      setIdentity(null);
      if (!(error instanceof ApiClientError && error.status === 401)) {
        setCheckError(error instanceof Error ? error.message : "Could not verify the administrator session");
      }
    } finally { setChecking(false); }
  }, []);

  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    if (!identity) return;
    void api.settings().then(({ settings }) => {
      const theme = String(settings.theme || "system");
      const language = String(settings.language || "en");
      const siteName = String(settings.siteName || "CF MCP Gateway");
      document.documentElement.dataset.theme = theme;
      document.documentElement.lang = language;
      document.title = siteName;
      window.dispatchEvent(new CustomEvent("cfmg:settings-updated", { detail: { siteName, language, theme } }));
    }).catch(() => undefined);
  }, [identity]);
  useEffect(() => {
    const expire = () => { setIdentity(null); setUnauthorized(true); navigate("/login"); };
    window.addEventListener("cfmg:unauthorized", expire);
    return () => window.removeEventListener("cfmg:unauthorized", expire);
  }, [navigate]);

  if (checking) return <div className="grid min-h-screen place-items-center"><Spinner size={26} /></div>;
  if (location.pathname === "/setup") return <Setup onSuccess={() => { setUnauthorized(false); void check().then(() => navigate("/")); }} />;
  if (installationReady === false) return <Navigate to="/setup" replace />;
  if (checkError && !identity) return <main className="mx-auto grid min-h-screen max-w-lg content-center p-6">
    <h1 className="text-xl font-semibold">{t("Could not verify the gateway")}</h1>
    <p className="mt-2 text-sm text-slate-500">{t("The gateway status could not be read. Check the connection and try again.")}</p>
    <div className="mt-5"><ErrorNotice message={checkError ? t(checkError) : null} /></div>
    <button className="btn-secondary w-fit" onClick={() => void check()}>{t("Retry")}</button>
  </main>;
  if (!identity || location.pathname === "/login") {
    if (identity && location.pathname === "/login") return <Navigate to="/" replace />;
    return <Login onSuccess={() => { setUnauthorized(false); void check().then(() => navigate("/")); }} />;
  }
  if (unauthorized) return <Navigate to="/login" replace />;

  return <Routes>
    <Route element={<Layout identity={identity} onLogout={() => setIdentity(null)} />}>
      <Route index element={<Dashboard />} />
      <Route path="servers" element={<Servers />} />
      <Route path="servers/new" element={<ServerForm />} />
      <Route path="servers/:id/edit" element={<ServerForm />} />
      <Route path="authorizations" element={<Authorizations />} />
      <Route path="logs" element={<Logs />} />
      <Route path="settings" element={<Settings />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>
  </Routes>;
}
