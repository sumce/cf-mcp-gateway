import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, ServerCog, ScrollText, ShieldCheck, Settings, LogOut,
  Menu, X, Waypoints, ExternalLink, CircleDot,
} from "lucide-react";
import { api } from "../lib/api";
import { ErrorNotice } from "./ui";

const navigation = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/servers", label: "MCP Servers", icon: ServerCog },
  { to: "/authorizations", label: "Authorizations", icon: ShieldCheck },
  { to: "/logs", label: "Audit Logs", icon: ScrollText },
  { to: "/settings", label: "Settings", icon: Settings },
];

const titles: Record<string, { title: string; subtitle: string }> = {
  "/": { title: "Gateway overview", subtitle: "Traffic, applications and authorization health." },
  "/servers": { title: "MCP servers", subtitle: "Private upstreams, each with an isolated public endpoint." },
  "/servers/new": { title: "Add MCP server", subtitle: "Connect a remote Streamable HTTP MCP endpoint." },
  "/authorizations": { title: "Authorizations", subtitle: "Active OAuth grants. Revocation is checked on every request." },
  "/logs": { title: "Audit logs", subtitle: "Administrative changes and sanitized MCP request metadata." },
  "/settings": { title: "Settings", subtitle: "Deployment state and security boundaries." },
};

export function Layout({ identity, onLogout }: { identity: { email?: string; via: string }; onLogout: () => void }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [health, setHealth] = useState<"online" | "degraded" | "unknown">("unknown");
  const [siteName, setSiteName] = useState("CF MCP Gateway");
  const [actionError, setActionError] = useState<string | null>(null);
  const openMenuButton = useRef<HTMLButtonElement>(null);
  const closeMenuButton = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const editMatch = location.pathname.match(/^\/servers\/([^/]+)\/edit$/);
  const key = editMatch ? "/servers/new" : location.pathname;
  const [editedServerName, setEditedServerName] = useState<string | null>(null);
  const heading = editMatch
    ? { title: `Edit ${editedServerName || "MCP server"}`, subtitle: "Review the upstream connection and authorization settings." }
    : titles[key] || titles["/servers"]!;

  useEffect(() => {
    let active = true;
    if (!editMatch) { setEditedServerName(null); return; }
    void api.app(editMatch[1]!).then(({ app }) => { if (active) setEditedServerName(app.name); }).catch(() => undefined);
    return () => { active = false; };
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    void api.settings().then(({ settings }) => {
      if (active) setSiteName(String(settings.siteName || "CF MCP Gateway"));
    }).catch(() => undefined);
    const update = (event: Event) => {
      const value = (event as CustomEvent<{ siteName?: string }>).detail?.siteName;
      if (typeof value === "string" && value.trim()) setSiteName(value.trim());
    };
    window.addEventListener("cfmg:settings-updated", update);
    return () => { active = false; window.removeEventListener("cfmg:settings-updated", update); };
  }, []);

  useEffect(() => {
    let active = true;
    const check = () => fetch("/health", { cache: "no-store" }).then(async (response) => {
      const body = await response.json().catch(() => null) as { status?: string } | null;
      if (active) setHealth(response.ok && body?.status === "ok" ? "online" : "degraded");
    }).catch(() => { if (active) setHealth("degraded"); });
    void check();
    const timer = window.setInterval(check, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    closeMenuButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (event.key === "Tab") {
        const panel = closeMenuButton.current?.closest("aside");
        const focusable = panel?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])");
        if (!focusable?.length) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [mobileOpen]);

  const logout = async () => {
    setActionError(null);
    try {
      await api.logout();
      onLogout();
      navigate("/login");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Sign out failed. Try again.");
    }
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-[76px] items-center gap-3 border-b border-[#1c2833] px-5">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#45e0a8] text-[#06251b] shadow-[0_0_28px_#45e0a822]">
          <Waypoints size={22} strokeWidth={2.4} />
        </div>
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold tracking-tight">{siteName}</div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Private gateway</div>
        </div>
        <button ref={closeMenuButton} className="icon-button ml-auto lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X size={19} /></button>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto p-3">
        <div className="px-3 pb-2 pt-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-600">Workspace</div>
        {navigation.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) => `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? "bg-[#45e0a8]/10 text-[#74efc3] ring-1 ring-inset ring-[#45e0a8]/10" : "text-slate-400 hover:bg-white/[0.035] hover:text-slate-100"}`}
          >
            <Icon size={18} strokeWidth={1.9} />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-[#1c2833] p-4">
        <div className="mb-3 flex items-center gap-2.5 rounded-xl bg-white/[0.025] px-3 py-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#20332f] text-xs font-bold text-[#7ce8c4]">
            {(identity.email || "A").slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-slate-200">{identity.email || "Administrator"}</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">{identity.via} session</div>
          </div>
          <button className="icon-button h-8 w-8" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={15} /></button>
        </div>
        <a href="/health" target="_blank" rel="noreferrer" className="flex items-center gap-2 px-2 text-[11px] text-slate-500 hover:text-slate-300">
          <CircleDot size={12} className="text-[#45e0a8]" /> Health endpoint <ExternalLink size={11} className="ml-auto" />
        </a>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[252px_minmax(0,1fr)]">
      <a className="sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:inline-flex focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-black" href="#main-content">Skip to content</a>
      <aside className="sticky top-0 z-40 hidden h-screen w-[252px] border-r border-[#1c2833] bg-[#0b1118]/95 lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Main navigation">
          <button className="absolute inset-0 bg-black/70" onClick={() => setMobileOpen(false)} aria-label="Close navigation overlay" />
          <aside className="relative h-full w-[280px] border-r border-[#243141] bg-[#0b1118]">{sidebar}</aside>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-[#1b2631]/90 bg-[#080c11]/85 backdrop-blur-xl">
          <div className="flex h-[76px] items-center gap-4 px-4 sm:px-7 lg:px-9">
            <button ref={openMenuButton} className="icon-button lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={21} /></button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight sm:text-xl">{heading.title}</h1>
              <p className="mt-0.5 hidden truncate text-xs text-slate-500 sm:block">{heading.subtitle}</p>
            </div>
            <div aria-live="polite" className={`ml-auto hidden items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold md:flex ${health === "online" ? "border-slate-700 bg-slate-800 text-slate-300" : health === "degraded" ? "border-amber-400/20 bg-amber-400/[0.06] text-amber-200" : "border-slate-400/20 bg-slate-400/[0.06] text-slate-400"}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${health === "online" ? "bg-slate-400" : health === "degraded" ? "bg-amber-300" : "bg-slate-500"}`} /> {health === "online" ? "Database reachable" : health === "degraded" ? "Database unavailable" : "Checking database"}
            </div>
          </div>
        </header>
        <main id="main-content" className="mx-auto w-full max-w-[1500px] p-4 sm:p-7 lg:p-9">
          <ErrorNotice message={actionError} />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
