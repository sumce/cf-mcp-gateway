import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Copy, Check, X, LoaderCircle } from "lucide-react";

export function StatusBadge({ enabled }: { enabled: boolean }) {
  return enabled
    ? <span className="badge border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Enabled</span>
    : <span className="badge border-slate-500/20 bg-slate-500/[0.08] text-slate-400"><span className="h-1.5 w-1.5 rounded-full bg-slate-500" /> Disabled</span>;
}

export function TestBadge({ app }: { app: { lastTest: AppTest | null } }) {
  const test = app.lastTest;
  if (!test) return <span className="text-xs text-slate-600">Not tested</span>;
  return test.status === "success"
    ? <span className="badge border-sky-400/20 bg-sky-400/[0.07] text-sky-300" title={`${test.toolCount ?? 0} tools · ${test.protocol || "protocol unknown"}`}><CheckCircle2 size={12} /> {test.latencyMs ?? "—"} ms</span>
    : <span className="badge border-rose-400/20 bg-rose-400/[0.07] text-rose-300" title={test.error || "Connection failed"}><AlertCircle size={12} /> Failed</span>;
}

export type AppTest = {
  status: "success" | "error";
  at: string;
  latencyMs: number | null;
  protocol: string | null;
  toolCount: number | null;
  error: string | null;
};

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copy = async () => {
    setCopyError(false);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error("Clipboard API unavailable");
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      try {
        const input = document.createElement("textarea");
        input.value = value;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        let success = false;
        try {
          input.select();
          success = document.execCommand("copy");
        } finally {
          input.remove();
        }
        if (!success) throw new Error("Copy command failed");
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } catch {
        setCopied(false);
        setCopyError(true);
        window.setTimeout(() => setCopyError(false), 3000);
      }
    }
  };
  return <button className="btn-secondary !px-3 !py-2 text-xs" onClick={() => void copy()} type="button" aria-label={copyError ? "Copy failed" : copied ? "Copied" : label || "Copy value"} title={copyError ? "Copy failed. Select and copy the value manually." : undefined}>
    {copyError ? <AlertCircle size={14} className="text-rose-400" /> : copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
    {copyError ? "Copy failed" : copied ? "Copied" : label}
  </button>;
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle size={size} className="animate-spin" />;
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="card flex flex-col items-center px-6 py-16 text-center">
    <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-[#29394a] bg-[#15202b] text-[#7f9bb4]">{icon}</div>
    <h3 className="text-base font-bold">{title}</h3>
    <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">{description}</p>
    {action && <div className="mt-6">{action}</div>}
  </div>;
}

export function Modal({ open, title, children, onClose, danger = false }: { open: boolean; title: string; children: ReactNode; onClose: () => void; danger?: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.querySelector<HTMLElement>("button, input, select, textarea, a[href], [tabindex]:not([tabindex='-1'])")?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])");
      if (!focusable?.length) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handler);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return <div className="fixed inset-0 z-[70] grid place-items-center p-4">
    <button className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} aria-label="Close dialog" />
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`card relative z-10 w-full max-w-md p-6 ${danger ? "border-rose-500/25" : ""}`}>
      <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">{title}</h2><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      {children}
    </div>
  </div>;
}

export function ErrorNotice({ message }: { message: string | null }) {
  if (!message) return null;
  return <div role="alert" className="mb-5 flex items-start gap-3 rounded-xl border border-rose-400/20 bg-rose-400/[0.07] px-4 py-3 text-sm text-rose-200"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span className="break-words">{message}</span></div>;
}

export function timeAgo(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return date.toLocaleDateString();
}
