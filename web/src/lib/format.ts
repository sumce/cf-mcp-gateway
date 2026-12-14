const numberFormatter = new Intl.NumberFormat("zh-CN");

export function formatNumber(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? numberFormatter.format(value) : "—";
}

export function parseApiDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: string | null | undefined, withSeconds = false): string {
  const date = parseApiDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(date);
}

export function timeAgo(value: string | null | undefined): string {
  const date = parseApiDate(value);
  if (!date) return "从未";
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 30) return "刚刚";
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 2592000) return `${Math.floor(seconds / 86400)} 天前`;
  return formatDate(value);
}

export function formatLatency(value: number | null | undefined): string {
  if (typeof value !== "number") return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

export function shortRequestId(value: string | null | undefined): string {
  if (!value) return "system";
  return value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

export function initials(value: string): string {
  const local = value.split("@")[0] || value;
  return local.slice(0, 2).toUpperCase();
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    "app.create": "创建应用",
    "app.update": "更新应用",
    "app.delete": "删除应用",
    "app.test": "连接测试",
    "app.revoke": "撤销应用授权",
    "grant.revoke": "撤销 OAuth 授权",
    "admin.login": "管理员登录",
    "mcp.request": "MCP 请求",
    "maintenance.cleanup": "维护清理",
  };
  return labels[action] ?? action;
}

export function statusTone(status: number | null): "success" | "danger" | "neutral" {
  if (status === null) return "neutral";
  if (status >= 500) return "danger";
  if (status >= 400) return "danger";
  if (status >= 300) return "neutral";
  return "success";
}
