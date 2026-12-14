import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Copy, Check, X, LoaderCircle } from "lucide-react";
import { translateText, useI18n } from "../i18n";

export function StatusBadge({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  return enabled
    ? <span className="badge status-success"><span className="h-1.5 w-1.5 rounded-full bg-current" /> {t("Enabled")}</span>
    : <span className="badge status-muted"><span className="h-1.5 w-1.5 rounded-full bg-current" /> {t("Disabled")}</span>;
}

export function TestBadge({ app }: { app: { lastTest: AppTest | null } }) {
  const { t } = useI18n();
  const test = app.lastTest;
  if (!test) return <span className="text-xs text-slate-500">{t("Not tested")}</span>;
  return test.status === "success"
    ? <span className="badge status-info" title={`${test.toolCount ?? 0} tools · ${test.protocol || "protocol unknown"}`}><CheckCircle2 size={12} /> {test.latencyMs ?? "—"} ms</span>
    : <span className="badge status-error" title={test.error || t("Connection failed")}><AlertCircle size={12} /> {t("Failed")}</span>;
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
  const { t } = useI18n();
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
  return <button className="btn-secondary !px-3 !py-2 text-xs" onClick={() => void copy()} type="button" aria-label={copyError ? t("Copy failed") : copied ? t("Copied") : label ? t(label) : t("Copy value")} title={copyError ? t("Copy failed. Select and copy the value manually.") : undefined}>
    {copyError ? <AlertCircle size={14} className="copy-error" /> : copied ? <Check size={14} className="copy-success" /> : <Copy size={14} />}
    {copyError ? t("Copy failed") : copied ? t("Copied") : label ? t(label) : null}
  </button>;
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle size={size} className="animate-spin" />;
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="card flex flex-col items-center px-6 py-16 text-center">
    <div className="mb-4 grid h-11 w-11 place-items-center rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] text-slate-500">{icon}</div>
    <h3 className="text-base font-bold">{title}</h3>
    <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">{description}</p>
    {action && <div className="mt-6">{action}</div>}
  </div>;
}

export function Modal({ open, title, children, onClose, danger = false }: { open: boolean; title: string; children: ReactNode; onClose: () => void; danger?: boolean }) {
  const { t } = useI18n();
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
    <button className="absolute inset-0 bg-black/35 backdrop-blur-sm" onClick={onClose} aria-label={t("Close dialog")} />
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`card relative z-10 w-full max-w-md p-6 ${danger ? "dialog-danger" : ""}`}>
      <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">{title}</h2><button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={18} /></button></div>
      {children}
    </div>
  </div>;
}

export function ErrorNotice({ message }: { message: string | null }) {
  const { t } = useI18n();
  if (!message) return null;
  return <div role="alert" className="mb-5 flex items-start gap-3 rounded-lg border px-4 py-3 text-sm status-error"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span className="break-words">{t(message)}</span></div>;
}

export function timeAgo(value: string | null): string {
  if (!value) return translateText("Never");
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return translateText("just now");
  const locale = document.documentElement.lang || "en";
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86400) return relative.format(-Math.floor(seconds / 3600), "hour");
  return date.toLocaleDateString(locale);
}
