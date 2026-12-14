import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { ServerCog } from "lucide-react";
import { Layout } from "./components/Layout";
import { Button, ErrorNotice, Spinner } from "./components/ui";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Servers } from "./pages/Servers";
import { ServerForm } from "./pages/ServerForm";
import { Authorizations } from "./pages/Authorizations";
import { Logs } from "./pages/Logs";
import { Settings } from "./pages/Settings";
import { ApiClientError, api, errorMessage, type Identity } from "./lib/api";

export function App() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [checking, setChecking] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const navigate = useNavigate();

  const checkSession = useCallback(async () => {
    setChecking(true);
    setBootError(null);
    try {
      const data = await api.session();
      setIdentity(data.identity);
    } catch (error) {
      setIdentity(null);
      if (!(error instanceof ApiClientError) || error.status !== 401) {
        setBootError(errorMessage(error, "无法验证管理员会话。"));
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    const expire = () => {
      setIdentity(null);
      setBootError(null);
      navigate("/login", { replace: true });
    };
    const loggedOut = () => setIdentity(null);
    window.addEventListener("cfmg:unauthorized", expire);
    window.addEventListener("cfmg:logged-out", loggedOut);
    return () => {
      window.removeEventListener("cfmg:unauthorized", expire);
      window.removeEventListener("cfmg:logged-out", loggedOut);
    };
  }, [navigate]);

  if (checking) {
    return (
      <div className="grid min-h-screen place-items-center p-6" role="status" aria-label="正在验证会话">
        <div className="text-center">
          <div className="mx-auto mb-5 grid h-12 w-12 place-items-center rounded-xl border border-accent/20 bg-accent/[0.07] text-accent">
            <ServerCog size={23} />
          </div>
          <div className="flex items-center justify-center gap-2 text-[12px] text-muted">
            <Spinner size={14} /> 正在验证管理员会话
          </div>
          <div className="eyebrow mt-4">CF MCP GATEWAY / SECURE CONSOLE</div>
        </div>
      </div>
    );
  }

  if (bootError && !identity) {
    return (
      <div className="grid min-h-screen place-items-center p-5">
        <div className="w-full max-w-md">
          <ErrorNotice message={bootError} />
          <div className="panel p-6 text-center">
            <h1 className="text-base font-bold">管理 API 暂时不可用</h1>
            <p className="mt-2 text-[12px] leading-6 text-muted">
              请确认当前地址为网关的 <code className="font-mono text-accent">/admin/</code> 路径，且 Worker 与数据库已完成部署。
            </p>
            <Button variant="primary" className="mt-5 w-full" onClick={() => void checkSession()}>
              重新连接
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!identity) {
    return <Login onSuccess={setIdentity} />;
  }

  return (
    <Routes>
      <Route element={<Layout identity={identity} />}>
        <Route index element={<Dashboard />} />
        <Route path="servers" element={<Servers />} />
        <Route path="servers/new" element={<ServerForm />} />
        <Route path="servers/:id/edit" element={<ServerForm />} />
        <Route path="authorizations" element={<Authorizations />} />
        <Route path="logs" element={<Logs />} />
        <Route path="settings" element={<Settings />} />
        <Route path="login" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
