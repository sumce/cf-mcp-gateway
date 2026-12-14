import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  Filter,
  ScrollText,
} from "lucide-react";
import { api, errorMessage, type AppItem, type LogItem } from "../lib/api";
import { actionLabel, formatDate, shortRequestId, statusTone, timeAgo } from "../lib/format";
import {
  Button,
  CopyButton,
  EmptyState,
  ErrorNotice,
  Modal,
  PageHeader,
  PageLoading,
} from "../components/ui";
import { useToast } from "../components/Toast";

const REQUESTED_PAGE_SIZE = 25;

export function Logs() {
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(REQUESTED_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [appId, setAppId] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<LogItem | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { toast } = useToast();

  useEffect(() => {
    let active = true;
    void api.apps().then((data) => {
      if (active) {
        setApps(data.apps);
        setAppsError(null);
      }
    }).catch((err) => {
      if (active) setAppsError(errorMessage(err, "应用筛选列表加载失败。"));
    });
    return () => { active = false; };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    void api.logs(page, appId || undefined, pageSize).then((data) => {
      if (!active) return;
      setLogs(data.logs);
      setTotal(data.pagination.total);
      setPageSize(data.pagination.pageSize);
      const totalPages = Math.max(1, Math.ceil(data.pagination.total / data.pagination.pageSize));
      if (page > totalPages) setPage(totalPages);
    }).catch((err) => {
      if (active) setError(errorMessage(err, "无法加载审计日志。"));
    }).finally(() => {
      if (active) {
        setLoading(false);
        setRefreshing(false);
      }
    });

    return () => {
      active = false;
      sequence += 1;
    };
  }, [page, appId, reloadKey]); // pageSize intentionally reflects server response; changing it here would refetch redundantly.

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(total, rangeStart + logs.length - 1);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((value) => value + 1);
  }, []);

  const pageNumbers = useMemo(() => {
    const candidates = new Set([1, pages, page - 1, page, page + 1]);
    return Array.from(candidates)
      .filter((value) => value >= 1 && value <= pages)
      .sort((a, b) => a - b)
      .reduce<Array<number | "ellipsis">>((result, value, index, array) => {
        const previous = array[index - 1];
        if (previous !== undefined && value - previous > 1) result.push("ellipsis");
        result.push(value);
        return result;
      }, []);
  }, [page, pages]);

  return (
    <div>
      <PageHeader
        eyebrow="AUDIT TRAIL"
        title="审计日志"
        description="管理操作、连接测试与已脱敏的 MCP 请求记录。请求体、凭据、OAuth 授权码和会话标识不会写入日志。"
        actions={<Button variant="secondary" size="sm" className="h-9" onClick={refresh} loading={refreshing}>刷新日志</Button>}
      />

      <ErrorNotice message={error} onRetry={refresh} />

      <div className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-panel/75 p-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 pl-1 text-[10px] font-semibold text-faint">
          <Filter size={13} /> 应用筛选
        </div>
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <label htmlFor="log-app-filter" className="sr-only">按应用筛选日志</label>
          <select
            id="log-app-filter"
            className="input h-9 appearance-none py-1.5 pr-8 text-[11px]"
            value={appId}
            onChange={(event) => {
              setAppId(event.target.value);
              setPage(1);
            }}
          >
            <option value="">全部应用</option>
            {apps.map((app) => <option key={app.id} value={app.id}>{app.name} · /{app.slug}</option>)}
          </select>
          <ChevronRight size={13} className="pointer-events-none absolute right-3 top-3 rotate-90 text-faint" />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] text-faint sm:ml-auto">
          {appsError && <span className="text-warning/70" title={appsError}>应用列表不可用</span>}
          <span>{total.toLocaleString("zh-CN")} RECORDS</span>
          <span>PAGE {page} / {pages}</span>
        </div>
      </div>

      {loading && logs.length === 0 ? <PageLoading rows={5} /> : !error && logs.length === 0 ? (
        <EmptyState
          icon={<ScrollText size={25} />}
          title={appId ? "该应用暂无审计记录" : "暂无审计记录"}
          description={appId ? "当前筛选下没有记录。可切换到全部应用，或稍后刷新。" : "管理员登录、配置变更、连接测试和 MCP 请求状态会显示在这里。"}
          action={appId ? <Button variant="secondary" onClick={() => { setAppId(""); setPage(1); }}>清除应用筛选</Button> : undefined}
        />
      ) : logs.length > 0 ? (
        <>
          <div className={`overflow-hidden rounded-xl border border-line transition-opacity ${loading ? "opacity-55" : "opacity-100"}`}>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[960px] border-collapse">
                <thead>
                  <tr>
                    <th className="table-head">时间</th>
                    <th className="table-head">Action</th>
                    <th className="table-head">应用</th>
                    <th className="table-head">Actor</th>
                    <th className="table-head">Status</th>
                    <th className="table-head">耗时</th>
                    <th className="table-head">Request ID</th>
                    <th className="table-head"><span className="sr-only">详情</span></th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => {
                    const tone = statusTone(log.status);
                    return (
                      <tr key={log.id} className="cursor-pointer bg-panel/50 transition-colors hover:bg-white/[0.022]" onClick={() => setSelected(log)}>
                        <td className="table-cell whitespace-nowrap">
                          <div className="text-[10px] text-muted" title={formatDate(log.createdAt, true)}>{timeAgo(log.createdAt)}</div>
                          <div className="mt-1 font-mono text-[8px] text-faint/60">{formatDate(log.createdAt).split(" ")[1]}</div>
                        </td>
                        <td className="table-cell">
                          <code className="rounded border border-line/80 bg-black/20 px-2 py-1 text-[10px] text-ink/75">{log.action}</code>
                          <div className="mt-1.5 text-[9px] text-faint">{actionLabel(log.action)}</div>
                        </td>
                        <td className="table-cell">
                          <div className="max-w-[160px] truncate text-[11px] text-muted" title={log.appName ?? "系统事件"}>{log.appName || "系统"}</div>
                          {log.slug && <div className="mt-1 max-w-[160px] truncate font-mono text-[8px] text-faint">/{log.slug}</div>}
                        </td>
                        <td className="table-cell">
                          <span className="block max-w-[140px] truncate font-mono text-[9px] text-faint" title={log.actorId || "system"}>{log.actorId || "system"}</span>
                        </td>
                        <td className="table-cell">
                          <span className={
                            tone === "success" ? "badge-success" : tone === "danger" ? "badge-danger" : "badge-neutral"
                          }>{log.status ?? "—"}</span>
                        </td>
                        <td className="table-cell whitespace-nowrap font-mono text-[10px] text-muted">
                          {log.durationMs !== null ? `${log.durationMs} ms` : "—"}
                        </td>
                        <td className="table-cell">
                          <code className="text-[9px] text-faint" title={log.requestId}>{shortRequestId(log.requestId)}</code>
                        </td>
                        <td className="table-cell text-right">
                          <button type="button" className="rounded p-1 text-faint hover:text-accent" aria-label={`查看日志 ${log.id} 详情`} onClick={(event) => { event.stopPropagation(); setSelected(log); }}>
                            <ChevronRight size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-line/70 lg:hidden">
              {logs.map((log) => (
                <button key={log.id} type="button" className="block w-full bg-panel/60 p-4 text-left transition active:bg-white/[0.03]" onClick={() => setSelected(log)}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <code className="block truncate text-[11px] font-semibold text-ink/85">{log.action}</code>
                      <div className="mt-1 text-[10px] text-faint">{actionLabel(log.action)} · {log.appName || "系统"}</div>
                    </div>
                    <span className={statusTone(log.status) === "success" ? "badge-success" : statusTone(log.status) === "danger" ? "badge-danger" : "badge-neutral"}>{log.status ?? "—"}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[9px] text-faint">
                    <span className="inline-flex items-center gap-1"><Clock3 size={10} /> {formatDate(log.createdAt)}</span>
                    <span>{log.durationMs !== null ? `${log.durationMs} ms` : "—"}</span>
                    <span className="truncate">{shortRequestId(log.requestId)}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-line bg-panel/60 px-4 py-3 sm:flex-row sm:items-center">
            <span className="font-mono text-[9px] text-faint">
              {rangeStart}–{rangeEnd} / {total.toLocaleString("zh-CN")}
            </span>
            <div className="flex items-center gap-1 sm:ml-auto">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={page <= 1 || loading}
                icon={<ChevronLeft size={13} />}
                aria-label="上一页"
              >
                <span className="hidden sm:inline">上一页</span>
              </Button>
              <div className="flex items-center gap-1 px-1">
                {pageNumbers.map((value, index) => value === "ellipsis" ? (
                  <span key={`ellipsis-${index}`} className="px-1 font-mono text-[10px] text-faint">…</span>
                ) : (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPage(value)}
                    disabled={loading}
                    aria-current={page === value ? "page" : undefined}
                    aria-label={`第 ${value} 页`}
                    className={`h-7 min-w-7 rounded-md px-1.5 font-mono text-[10px] transition ${page === value ? "bg-accent/10 text-accent ring-1 ring-inset ring-accent/15" : "text-faint hover:bg-white/[0.04] hover:text-ink"}`}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPage((value) => Math.min(pages, value + 1))}
                disabled={page >= pages || loading}
                aria-label="下一页"
              >
                <span className="hidden sm:inline">下一页</span><ChevronRight size={13} />
              </Button>
            </div>
          </div>
        </>
      ) : null}

      <Modal
        open={!!selected}
        title="审计事件详情"
        description={selected ? `${actionLabel(selected.action)} · ${formatDate(selected.createdAt, true)}` : undefined}
        onClose={() => setSelected(null)}
        width="max-w-lg"
      >
        {selected && (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-line bg-black/15 p-3">
                <div className="font-mono text-[8px] uppercase tracking-wider text-faint">Status</div>
                <div className={`mt-2 font-mono text-[18px] ${statusTone(selected.status) === "danger" ? "text-danger" : statusTone(selected.status) === "success" ? "text-mint" : "text-muted"}`}>{selected.status ?? "—"}</div>
              </div>
              <div className="rounded-lg border border-line bg-black/15 p-3">
                <div className="font-mono text-[8px] uppercase tracking-wider text-faint">Duration</div>
                <div className="mt-2 font-mono text-[18px] text-ink/85">{selected.durationMs !== null ? `${selected.durationMs}` : "—"}<span className="ml-1 text-[9px] text-faint">ms</span></div>
              </div>
            </div>

            <dl className="space-y-3 text-[11px]">
              <div className="grid grid-cols-[86px_minmax(0,1fr)] gap-3"><dt className="text-faint">Action</dt><dd><code className="text-accent/80">{selected.action}</code></dd></div>
              <div className="grid grid-cols-[86px_minmax(0,1fr)] gap-3"><dt className="text-faint">应用</dt><dd className="break-words text-muted">{selected.appName || "系统事件"}{selected.slug ? ` / ${selected.slug}` : ""}</dd></div>
              <div className="grid grid-cols-[86px_minmax(0,1fr)] gap-3"><dt className="text-faint">Actor</dt><dd className="break-all font-mono text-[10px] text-muted">{selected.actorId || "system"}</dd></div>
              <div className="grid grid-cols-[86px_minmax(0,1fr)] gap-3"><dt className="text-faint">Request ID</dt><dd className="flex min-w-0 items-start gap-2"><code className="min-w-0 flex-1 break-all font-mono text-[10px] text-muted">{selected.requestId}</code><CopyButton value={selected.requestId} compact label="复制 Request ID" onCopied={() => toast("Request ID 已复制。")} onError={(message) => toast(message, "error")} /></dd></div>
              <div className="grid grid-cols-[86px_minmax(0,1fr)] gap-3"><dt className="text-faint">Log ID</dt><dd className="break-all font-mono text-[10px] text-faint">{selected.id}</dd></div>
            </dl>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-faint">Sanitized metadata</span>
                {selected.metadata && <CopyButton value={JSON.stringify(selected.metadata, null, 2)} label="复制 JSON" compact onCopied={() => toast("元数据 JSON 已复制。")} onError={(message) => toast(message, "error")} />}
              </div>
              {selected.metadata && Object.keys(selected.metadata).length ? (
                <pre className="code-block max-h-56 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(selected.metadata, null, 2)}</pre>
              ) : (
                <div className="rounded-lg border border-line/70 bg-black/10 px-3 py-3 text-[10px] text-faint">无附加元数据</div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
