import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowUpRight,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  ServerCog,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, errorMessage, type Identity } from "../lib/api";
import { initials } from "../lib/format";
import { Button, Spinner } from "./ui";
import { useToast } from "./Toast";

const navigation = [
  { to: "/", label: "总览", code: "01", icon: LayoutDashboard, end: true },
  { to: "/servers", label: "MCP 服务", code: "02", icon: ServerCog, end: false },
  { to: "/authorizations", label: "访问授权", code: "03", icon: ShieldCheck, end: false },
  { to: "/logs", label: "审计日志", code: "04", icon: ScrollText, end: false },
  { to: "/settings", label: "运行设置", code: "05", icon: Settings, end: false },
];

const routeMeta: Record<string, { section: string; title: string }> = {
  "/": { section: "OVERVIEW", title: "网关总览" },
  "/servers": { section: "REGISTRY", title: "MCP 服务" },
  "/servers/new": { section: "REGISTRY / CREATE", title: "接入 MCP 服务" },
  "/authorizations": { section: "ACCESS", title: "访问授权" },
  "/logs": { section: "AUDIT", title: "审计日志" },
  "/settings": { section: "CONFIGURATION", title: "运行设置" },
};

function GatewayMark({ small = false }: { small?: boolean }) {
  return (
    <svg
      viewBox="0 0 36 36"
      className={small ? "h-8 w-8" : "h-9 w-9"}
      fill="none"
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="8" fill="#c9f277" />
      <path d="M9 12h18M9 18h11M9 24h15" stroke="#151b0d" strokeWidth="2.6" strokeLinecap="square" />
      <circle cx="25.5" cy="18" r="2" fill="#151b0d" />
    </svg>
  );
}

export function Layout({ identity }: { identity: Identity }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();

  const isEditor = /^\/servers\/[^/]+\/edit$/.test(location.pathname);
  const meta = isEditor
    ? { section: "REGISTRY / EDIT", title: "编辑 MCP 服务" }
    : routeMeta[location.pathname] ?? routeMeta["/"]!;

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileOpen]);

  const logout = async () => {
    setLoggingOut(true);
    try {
      await api.logout();
    } catch (error) {
      toast(errorMessage(error, "退出请求失败，本地会话仍会清除。"), "error");
    } finally {
      setLoggingOut(false);
      navigate("/login", { replace: true });
      window.dispatchEvent(new Event("cfmg:logged-out"));
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-[73px] items-center gap-3 border-b border-line px-5">
        <GatewayMark />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-extrabold tracking-[-0.02em]">CF MCP GATEWAY</div>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.17em] text-accent/80">
            <span className="h-1 w-1 bg-accent" />
            Admin console
          </div>
        </div>
        <button type="button" className="icon-button h-8 w-8 lg:hidden" onClick={() => setMobileOpen(false)} aria-label="关闭导航">
          <X size={18} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-5" aria-label="主导航">
        <div className="mb-3 flex items-center justify-between px-3">
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-faint">Workspace</span>
          <span className="font-mono text-[9px] text-faint/60">05</span>
        </div>
        <div className="space-y-1">
          {navigation.map(({ to, label, code, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link ${isActive ? "nav-link-active" : ""}`}
            >
              {({ isActive }) => (
                <>
                  <Icon size={17} strokeWidth={isActive ? 2.1 : 1.7} />
                  <span className="flex-1">{label}</span>
                  <span className={`font-mono text-[9px] ${isActive ? "text-accent/45" : "text-faint/35"}`}>{code}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>

        <div className="mx-3 my-5 h-px bg-line/80" />
        <div className="rounded-lg border border-line/80 bg-black/[0.12] p-3">
          <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-faint">
            <Activity size={12} className="text-mint" />
            Edge boundary
          </div>
          <p className="mt-2 text-[10px] leading-4 text-faint">
            每个上游拥有独立端点、OAuth 受众与加密凭据。
          </p>
          <a
            href="/health"
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex items-center gap-1 text-[10px] font-semibold text-muted transition hover:text-accent"
          >
            查看健康检查 <ArrowUpRight size={11} />
          </a>
        </div>
      </nav>

      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-line-strong bg-panel-3 font-mono text-[10px] font-medium text-accent">
            {initials(identity.email || identity.subject || "A")}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-semibold text-ink/90" title={identity.email || identity.subject}>
              {identity.email || identity.subject || "Administrator"}
            </div>
            <div className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-wider text-faint">
              {identity.via} session
            </div>
          </div>
          <button
            type="button"
            className="icon-button h-8 w-8 hover:!text-danger"
            onClick={() => void logout()}
            disabled={loggingOut}
            title="退出登录"
            aria-label="退出登录"
          >
            {loggingOut ? <Spinner size={15} /> : <LogOut size={15} />}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[238px_minmax(0,1fr)] xl:grid-cols-[252px_minmax(0,1fr)]">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[238px] border-r border-line bg-[#0c100d]/95 lg:block xl:w-[252px]">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <button
            type="button"
            className="animate-fade absolute inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-label="关闭导航遮罩"
          />
          <aside className="animate-fade relative h-full w-[282px] max-w-[86vw] border-r border-line-strong bg-[#0c100d] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-line/90 bg-base/85 backdrop-blur-xl">
          <div className="flex h-[61px] items-center gap-3 px-4 sm:px-6 lg:h-[73px] lg:px-8 xl:px-10">
            <button type="button" className="icon-button lg:hidden" onClick={() => setMobileOpen(true)} aria-label="打开导航">
              <Menu size={20} />
            </button>
            <div className="min-w-0">
              <div className="hidden font-mono text-[9px] uppercase tracking-[0.17em] text-faint sm:block">{meta.section}</div>
              <h1 className="truncate text-[14px] font-bold tracking-tight sm:mt-1 sm:text-[15px]">{meta.title}</h1>
            </div>
            <div className="ml-auto flex items-center gap-3">
              <span className="hidden items-center gap-2 rounded-md border border-line bg-panel/70 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-faint md:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_8px_rgba(201,242,119,0.45)]" />
                Same-origin API
              </span>
              <Button variant="ghost" size="sm" className="lg:hidden" onClick={() => void logout()} aria-label="退出登录" icon={<LogOut size={15} />}>
                <span className="sr-only">退出</span>
              </Button>
            </div>
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[1540px] p-4 sm:p-6 lg:p-8 xl:p-10">
          <div key={location.pathname} className="animate-rise">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
