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
import { api } from "./lib/api";
import { Spinner } from "./components/ui";

type Identity = { subject: string; email?: string; via: string };

export function App() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [checking, setChecking] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const check = useCallback(async () => {
    try {
      const data = await api.session();
      setIdentity(data.identity);
      setUnauthorized(false);
    } catch {
      setIdentity(null);
    } finally { setChecking(false); }
  }, []);

  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    if (!identity) return;
    void api.settings().then(({ settings }) => {
      const theme = String(settings.theme || "system");
      document.documentElement.dataset.theme = theme;
      document.documentElement.lang = String(settings.language || "en");
      document.title = String(settings.siteName || "CF MCP Gateway");
    }).catch(() => undefined);
  }, [identity]);
  useEffect(() => {
    const expire = () => { setIdentity(null); setUnauthorized(true); navigate("/login"); };
    window.addEventListener("cfmg:unauthorized", expire);
    return () => window.removeEventListener("cfmg:unauthorized", expire);
  }, [navigate]);

  if (checking) return <div className="grid min-h-screen place-items-center"><Spinner size={26} /></div>;
  if (location.pathname === "/setup") return <Setup onSuccess={() => { setUnauthorized(false); void check().then(() => navigate("/")); }} />;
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
