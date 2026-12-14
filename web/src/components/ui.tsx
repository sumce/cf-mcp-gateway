import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Inbox,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import type { AppItem, ConnectionTest } from "../lib/api";
import { formatLatency, timeAgo } from "../lib/format";

export function Spinner({ size = 16, className = "" }: { size?: number; className?: string }) {
  return <LoaderCircle size={size} className={`animate-spin ${className}`} aria-hidden="true" />;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  loadingText?: string;
  variant?: "primary" | "secondary" | "ghost" | "danger" | "danger-solid";
  size?: "default" | "sm";
  icon?: ReactNode;
}

export function Button({
  loading = false,
  loadingText,
  variant = "secondary",
  size = "default",
  icon,
  className = "",
  children,
  disabled,
  type = "button",
  ...props
}: ButtonProps) {
  const variantClass = {
    primary: "btn-primary",
    secondary: "btn-secondary",
    ghost: "btn-ghost",
    danger: "btn-danger",
    "danger-solid": "btn-danger-solid",
  }[variant];

  return (
    <button
      type={type}
      className={`${variantClass} ${size === "sm" ? "btn-sm" : ""} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner size={size === "sm" ? 13 : 15} /> : icon}
      {loading && loadingText ? loadingText : children}
    </button>
  );
}

export function StatusBadge({ enabled }: { enabled: boolean }) {
  return enabled ? (
    <span className="badge-success">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-mint opacity-40" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-mint" />
      </span>
      已启用
    </span>
  ) : (
    <span className="badge-neutral">
      <span className="h-1.5 w-1.5 rounded-full bg-faint" />
      已停用
    </span>
  );
}

export function TestBadge({ test, compact = false }: { test: ConnectionTest | null; compact?: boolean }) {
  if (!test) return <span className="font-mono text-[10px] text-faint">未测试</span>;

  if (test.status === "success") {
    return (
      <span className="badge-success" title={`${test.toolCount ?? 0} 个工具 · ${test.protocol || "协议未知"} · ${timeAgo(test.at)}`}>
        <CheckCircle2 size={11} />
        {formatLatency(test.latencyMs)}
        {!compact && typeof test.toolCount === "number" ? ` · ${test.toolCount} tools` : ""}
      </span>
    );
  }

  return (
    <span className="badge-danger" title={test.error || "连接失败"}>
      <AlertCircle size={11} />
      测试失败
    </span>
  );
}

export function CopyButton({
  value,
  label = "复制",
  copiedLabel = "已复制",
  compact = false,
  className = "",
  onCopied,
  onError,
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  compact?: boolean;
  className?: string;
  onCopied?: () => void;
  onError?: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = value;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const successful = document.execCommand("copy");
        textarea.remove();
        if (!successful) throw new Error("copy failed");
      }
      setCopied(true);
      onCopied?.();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      onError?.("复制失败，请手动选择并复制地址。");
    }
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void copy()}
      className={compact ? "h-8 min-h-8 w-8 px-0" : `border-line bg-white/[0.02] ${className}`}
      aria-label={label}
      title={label}
      icon={copied ? <Check size={13} className="text-accent" /> : <Copy size={13} />}
    >
      {compact ? <span className="sr-only">{label}</span> : copied ? copiedLabel : label}
    </Button>
  );
}

export function ErrorNotice({
  message,
  onRetry,
  retryLabel = "重试",
  className = "",
  id,
}: {
  message: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
  id?: string;
}) {
  if (!message) return null;
  return (
    <div id={id} role="alert" className={`mb-5 flex items-start gap-3 rounded-lg border border-danger/20 bg-danger/[0.06] px-4 py-3 text-[12px] leading-5 text-danger ${className}`}>
      <AlertCircle size={17} className="mt-0.5 shrink-0" />
      <p className="min-w-0 flex-1 break-words text-danger/90">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-0.5 flex shrink-0 items-center gap-1 text-[11px] font-semibold text-danger hover:text-white">
          <RefreshCw size={12} /> {retryLabel}
        </button>
      )}
    </div>
  );
}

export function WarningNotice({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.055] px-4 py-3 text-[12px] leading-5 text-warning/90 ${className}`}>
      <TriangleAlert size={16} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function InfoNotice({ children, tone = "info", className = "" }: { children: ReactNode; tone?: "info" | "accent"; className?: string }) {
  return (
    <div className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-[12px] leading-5 ${
      tone === "accent"
        ? "border-accent/15 bg-accent/[0.045] text-accent/80"
        : "border-info/15 bg-info/[0.045] text-info/80"
    } ${className}`}>
      <InfoIcon />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function InfoIcon() {
  return <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />;
}

export function PageLoading({ label = "正在加载数据…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="space-y-4" role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: Math.min(rows, 4) }, (_, index) => (
          <div key={index} className="panel p-5">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton mt-5 h-8 w-20" />
            <div className="skeleton mt-4 h-2.5 w-32" />
          </div>
        ))}
      </div>
      <div className="panel overflow-hidden">
        <div className="border-b border-line p-5"><div className="skeleton h-4 w-40" /></div>
        <div className="space-y-4 p-5">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex items-center gap-4">
              <div className="skeleton h-10 w-10 shrink-0" />
              <div className="flex-1 space-y-2"><div className="skeleton h-3.5 w-1/3" /><div className="skeleton h-2.5 w-2/3" /></div>
              <div className="skeleton hidden h-7 w-20 sm:block" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`panel flex flex-col items-center px-6 text-center ${compact ? "py-10" : "py-16 sm:py-20"}`}>
      <div className="relative mb-5 grid h-14 w-14 place-items-center rounded-xl border border-line-strong bg-panel-2 text-accent">
        <span className="absolute inset-2 rounded-lg border border-accent/10" />
        {icon ?? <Inbox size={24} strokeWidth={1.6} />}
      </div>
      <h3 className="text-[15px] font-bold tracking-tight">{title}</h3>
      <p className="mt-2 max-w-lg text-pretty text-[12px] leading-6 text-muted">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  description,
  children,
  onClose,
  danger = false,
  width = "max-w-md",
}: {
  open: boolean;
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  danger?: boolean;
  width?: string;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = setTimeout(() => {
      const target = panelRef.current?.querySelector<HTMLElement>("[data-autofocus], button, input, select");
      target?.focus();
    }, 20);

    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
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
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", handler);
      document.body.style.overflow = originalOverflow;
      previousFocus.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center overflow-y-auto p-4">
      <button
        type="button"
        className="animate-fade fixed inset-0 bg-black/75 backdrop-blur-[3px]"
        onClick={onClose}
        aria-label="关闭对话框"
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`animate-scale-in relative z-10 my-auto w-full ${width} rounded-xl border bg-[#121713] p-6 shadow-[0_30px_100px_rgba(0,0,0,0.65)] ${danger ? "border-danger/25" : "border-line-strong"}`}
      >
        <div className="flex items-start gap-4">
          {danger && (
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-danger/20 bg-danger/[0.08] text-danger">
              <TriangleAlert size={19} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[16px] font-bold tracking-tight">{title}</h2>
            {description && <p id={descriptionId} className="mt-2 text-[12px] leading-6 text-muted">{description}</p>}
          </div>
          <button type="button" className="icon-button -mr-2 -mt-2 h-8 w-8" onClick={onClose} aria-label="关闭">
            <X size={17} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal open={open} title={title} description={description} onClose={onClose} danger>
      {children && <div className="mt-4">{children}</div>}
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={busy}>取消</Button>
        <Button variant="danger-solid" onClick={onConfirm} loading={busy} loadingText="正在执行…">
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
        <h2 className="text-balance text-[24px] font-extrabold tracking-[-0.035em] sm:text-[28px]">{title}</h2>
        {description && <p className="mt-2 max-w-2xl text-pretty text-[12px] leading-6 text-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function DetailRow({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="grid gap-1.5 py-3.5 sm:grid-cols-[190px_minmax(0,1fr)] sm:gap-5">
      <dt className="text-[11px] font-medium text-faint">{label}</dt>
      <dd className={`min-w-0 break-words text-[12px] leading-5 text-ink/80 ${mono ? "font-mono text-[11px]" : ""}`}>{children}</dd>
    </div>
  );
}

export function AppGlyph({ app, size = "md" }: { app: Pick<AppItem, "name" | "slug" | "enabled">; size?: "sm" | "md" }) {
  return (
    <div
      className={`relative grid shrink-0 place-items-center rounded-lg border font-mono font-medium ${
        size === "sm" ? "h-9 w-9 text-[11px]" : "h-11 w-11 text-[13px]"
      } ${app.enabled ? "border-accent/20 bg-accent/[0.07] text-accent" : "border-line bg-white/[0.025] text-faint"}`}
      aria-hidden="true"
    >
      {(app.name.trim()[0] || app.slug[0] || "M").toUpperCase()}
      <span className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border-2 border-panel ${app.enabled ? "bg-accent" : "bg-faint"}`} />
    </div>
  );
}

export function BreadcrumbBack({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group mb-5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-faint transition hover:text-accent">
      <ChevronRight size={13} className="rotate-180 transition-transform group-hover:-translate-x-0.5" />
      {children}
    </button>
  );
}

export function useCopyFeedback() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 2500);
    return () => clearTimeout(timer);
  }, [message]);
  return { copyError: message, onCopyError: setMessage };
}
