import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Language = "en" | "zh-CN" | "zh-TW";

const zhCN: Record<string, string> = {
  "Overview": "概览", "MCP Servers": "MCP 服务", "Authorizations": "授权", "Audit Logs": "审计日志", "Settings": "设置",
  "Private gateway": "私有网关", "Workspace": "工作区", "Sign out": "退出登录", "Health endpoint": "健康检查",
  "Skip to content": "跳转到主要内容", "Open navigation": "打开导航", "Close navigation": "关闭导航", "Close navigation overlay": "关闭导航菜单",
  "Gateway overview": "网关概览", "Traffic, applications and authorization health.": "流量、服务和授权状态。",
  "MCP servers": "MCP 服务", "Private upstreams, each with an isolated public endpoint.": "私有上游服务及其独立网关地址。",
  "Add MCP server": "添加 MCP 服务", "Connect a remote Streamable HTTP MCP endpoint.": "连接远程 Streamable HTTP MCP 端点。",
  "Active OAuth grants. Revocation is checked on every request.": "当前 OAuth 授权；每次请求都会检查撤销状态。",
  "Administrative changes and sanitized MCP request metadata.": "管理员操作与脱敏后的 MCP 请求记录。",
  "Deployment state and security boundaries.": "部署状态与安全配置。", "Edit MCP server": "编辑 MCP 服务",
  "Edit {name}": "编辑 {name}", "MCP server": "MCP 服务", "Admin session": "管理员会话", "Administrator": "管理员", "Main navigation": "主导航",
  "Review the upstream connection and authorization settings.": "检查上游连接与授权设置。",
  "Database reachable": "数据库可连接", "Database unavailable": "数据库不可用", "Checking database": "正在检查数据库",
  "Health check is responding": "健康检查正常", "Health check failed": "健康检查失败", "Checking health": "正在检查健康状态",
  "Gateway status": "网关状态", "Current services, recorded requests and recent changes.": "服务、已记录的请求和近期变更。",
  "Gateway metrics": "网关指标", "{count} enabled": "已启用 {count} 个", "Updated {time}": "更新于 {time}",
  "Add an MCP server": "添加 MCP 服务", "Requests · 24h": "请求 · 24 小时",
  "HTTP errors · 24h": "HTTP 错误 · 24 小时", "Grant records": "授权记录", "Recorded MCP requests": "已记录的 MCP 请求",
  "Recorded 4xx and 5xx responses": "已记录的 4xx 与 5xx 响应", "OAuth grants indexed in D1": "D1 中的 OAuth 授权索引",
  "Unavailable": "不可用", "Recent servers": "最近更新的服务", "View all": "查看全部", "Server data could not be loaded.": "无法加载服务数据。",
  "No MCP servers yet": "还没有 MCP 服务", "Add an allowed HTTPS upstream, test its connection, then share its gateway URL with an MCP client.": "添加允许访问的 HTTPS 上游并完成连接测试，然后将网关地址提供给 MCP 客户端。",
  "Needs attention": "需要处理", "No failed connection tests recorded.": "没有失败的连接测试。", "Status is unavailable.": "状态暂不可用。",
  "Recent activity": "最近活动", "View logs": "查看日志", "Activity is unavailable.": "活动记录暂不可用。", "No recent audit records.": "暂无审计记录。", "System": "系统",
  "Search name or slug": "搜索名称或路径", "Search servers": "搜索服务", "Search": "搜索", "All statuses": "全部状态",
  "Enabled": "已启用", "Disabled": "已停用", "Test succeeded": "测试成功", "Test failed": "测试失败", "Not tested": "未测试",
  "Recently updated": "最近更新", "Recently added": "最近添加", "Name A to Z": "名称升序", "Test status": "测试状态",
  "Retry loading servers": "重试加载服务", "Servers unavailable": "服务列表不可用", "The server list could not be loaded. Retry after the control plane is reachable.": "无法加载服务列表。控制平面恢复后请重试。",
  "No matching servers": "没有匹配的服务", "Try another search or status filter.": "请更换搜索词或状态筛选条件。", "Each server has its own gateway URL and authorization boundary.": "每个服务都有独立的网关地址和授权边界。",
  "server": "个服务", "{count} servers": "共 {count} 个服务", "Loading servers…": "正在加载服务…", "Server": "服务", "App": "服务", "Upstream": "上游", "Gateway endpoint": "网关地址",
  "Filter servers by status": "按状态筛选服务", "Sort servers": "排序服务", "retired": "已停用",
  "Connection test": "连接测试", "Updated": "更新时间", "Actions": "操作", "authentication": "认证", "Edit": "编辑", "More": "更多",
  "More actions for {name}": "{name} 的更多操作", "Test {name}": "测试 {name}", "Test": "测试", "Enable": "启用", "Disable": "停用",
  "Revoke this {app} authorization for {client}?": "撤销客户端 {client} 对服务 {app} 的授权？", "Header {index} name": "请求头 {index} 名称", "Header {index} value": "请求头 {index} 值",
  "Revoke access": "撤销访问", "Revoke": "撤销", "Delete": "删除", "Previous": "上一页", "Next": "下一页",
  "Page {page} of {count}": "第 {page} 页，共 {count} 页", "Delete MCP server?": "删除 MCP 服务？", "Cancel": "取消",
  "Delete permanently": "永久删除", "will stop serving immediately. Its gateway sessions are invalidated and its URL slug is retired. OAuth provider cleanup can take a separate retry if the provider is temporarily unavailable.": "将立即停止提供服务。其网关会话会失效，URL 路径也会停用。如果 OAuth 提供方暂时不可用，清理操作可以稍后重试。",
  "Revoke all current OAuth grants and sessions for {name}? Clients must authorize again.": "撤销 {name} 的所有 OAuth 授权和会话？客户端需要重新授权。",
  "Upstream details": "上游信息", "HTTPS Streamable HTTP endpoint already reachable from Cloudflare.": "Cloudflare 必须能够访问此 HTTPS Streamable HTTP 端点。",
  "Display name": "显示名称", "Slug": "路径", "immutable": "不可修改", "Upstream MCP URL": "上游 MCP 地址",
  "The hostname must be explicitly listed in ALLOWED_UPSTREAM_HOSTS. IP addresses, private hosts, userinfo and redirects are rejected.": "主机名必须列在 ALLOWED_UPSTREAM_HOSTS 中。IP 地址、私有主机、URL 用户信息和重定向均会被拒绝。",
  "Enable this application": "启用此服务", "Disabled endpoints and OAuth refreshes are rejected immediately.": "停用后，端点请求和 OAuth 刷新会立即被拒绝。",
  "Upstream authentication": "上游认证", "Credentials are AES-256-GCM encrypted and write-only through the API.": "凭据使用 AES-256-GCM 加密，API 只允许写入，不会返回明文。",
  "Bearer token": "Bearer 令牌", "Custom headers": "自定义请求头", "No auth": "无认证", "API token": "API 令牌",
  "stored — leave blank to keep": "已保存；留空表示不更改", "Upstream bearer token": "上游 Bearer 令牌", "Remove header": "删除请求头",
  "Add header": "添加请求头", "Stored value — blank keeps existing": "已保存的值；留空保留现有值", "Secret value": "密钥值",
  "Existing custom header values remain if all value fields are left blank. To replace them, enter the complete new header set.": "如果所有值都留空，将保留现有请求头。要替换凭据，请填写完整的新请求头。",
  "The gateway will not inject upstream credentials. Clients still authenticate to the gateway through OAuth; this does not make the public endpoint open.": "网关不会向上游注入凭据。客户端仍需通过 OAuth 登录网关，因此公开端点不会因此变成匿名访问。",
  "Stored secrets are never returned by the API.": "API 不会返回已保存的密钥。", "Cancel clearing": "取消清除", "Clear credentials": "清除凭据",
  "For Coolify, prefer a least-privilege read-only token for initial validation. mcp:access itself is not a read-only scope.": "首次验证 Coolify 时建议使用最小权限的只读令牌。mcp:access 本身并非只读权限。",
  "Back to servers": "返回服务列表", "Test saved connection": "测试已保存的连接", "Save changes": "保存更改", "Create server": "创建服务",
  "Saving…": "正在保存…", "Save settings": "保存设置", "Settings saved. The upstream policy is active immediately.": "设置已保存，上游访问策略已立即生效。",
  "General": "常规", "Set the name shown in the admin console and control which upstream hosts can be reached.": "设置管理控制台名称，并管理可访问的上游主机。",
  "Appearance": "外观", "Choose the language and color scheme for this console.": "选择控制台语言和配色主题。",
  "Gateway settings": "网关设置", "Changes are validated and stored in D1; no redeploy is needed.": "更改会验证后保存到 D1，无需重新部署。",
  "Site name": "站点名称", "Allowed upstream hostnames": "允许的上游主机名", "One exact public DNS hostname per line. Wildcards, private hosts, IP literals and non-HTTPS upstreams are rejected. Removing a host blocks future tests and proxy requests immediately.": "每行填写一个精确的公网 DNS 主机名。通配符、私有主机、IP 地址和非 HTTPS 上游均不允许。移除主机后，新的测试和代理请求会立即被阻止。",
  "Default language": "默认语言", "Theme": "主题", "Follow system": "跟随系统", "Light": "浅色", "Dark": "深色",
  "Administrator password": "管理员密码", "Changing it invalidates all password sessions immediately.": "更改后，所有密码会话都会立即失效。",
  "Current password": "当前密码", "New password": "新密码", "Confirm password": "确认密码", "Updating…": "正在更新…", "Change password": "更改密码",
  "Password changed. Sign in again with the new password.": "密码已更改，请使用新密码重新登录。", "Runtime security state": "运行时安全状态",
  "Deployment-controlled values are intentionally read-only.": "由部署配置控制的值仅供查看。", "Canonical public origin": "规范公开来源地址",
  "Cloudflare Access": "Cloudflare Access", "Configured and verified on each request": "已配置，每次请求都会验证", "Not configured — password session required": "未配置，需要使用密码会话",
  "Dynamic client registration": "动态客户端注册", "Enabled (rate limited)": "已启用（受速率限制）", "Client ID Metadata Documents": "客户端 ID 元数据文档",
  "Credential key version": "凭据密钥版本", "Credential master key": "凭据主密钥", "Configured as Worker Secret": "已配置为 Worker 密钥", "Missing": "缺失",
  "Audit retention": "审计日志保留期", "{count} days": "{count} 天", "MCP protocol": "MCP 协议", "Data boundaries": "数据边界",
  "D1 stores app configuration, encrypted credentials, session bindings, grants and sanitized audit logs.": "D1 保存服务配置、加密凭据、会话映射、授权索引和脱敏审计日志。",
  "OAuth KV stores the provider's client, authorization and token state.": "OAuth KV 保存客户端、授权和令牌状态。",
  "Secrets and passwords are never returned by the API or written to browser storage.": "API 不会返回密钥或密码，浏览器也不会持久化这些信息。",
  "Every test and proxy request evaluates the current upstream allowlist.": "每次连接测试和代理请求都会检查当前上游白名单。",
  "Before exposing publicly": "公开服务前请检查", "Apply both D1 migrations, set a canonical HTTPS origin, configure a one-time setup token or Access, restrict upstream hosts, and test OAuth with MCP Inspector.": "请应用两项 D1 迁移、配置规范 HTTPS 来源、设置一次性初始化令牌或 Access、限制上游主机，并使用 MCP Inspector 测试 OAuth。",
  "Check health": "检查健康状态", "no telemetry": "不收集遥测数据",
  "Tokens are audience-bound to one app. Disabling, deleting, revoking or changing upstream credentials increments the app authorization epoch and invalidates old tokens, sessions and refresh grants.": "令牌仅对单个服务有效。停用、删除、撤销或更改上游凭据时，旧令牌、会话和刷新授权都会失效。",
  "No active application grants": "没有有效的服务授权", "When an MCP client completes OAuth consent, its grant appears here. Dynamic client registration alone never grants access to an upstream application.": "MCP 客户端完成 OAuth 授权后，记录会显示在这里。仅注册客户端不会自动授予上游服务访问权限。",
  "Application": "服务", "Client": "客户端", "Subject": "主体", "Scope": "权限范围", "Authorized": "授权时间", "Action": "操作",
  "Logs": "日志", "Filter by app": "按服务筛选", "All applications": "全部服务", "records · retention configured in Worker": "条记录 · 保留期限由 Worker 配置",
  "No audit records": "没有审计记录", "Administrative changes, connection tests and MCP request statuses will appear here. Bodies, credentials, OAuth codes and session IDs are never recorded.": "管理员操作、连接测试和 MCP 请求状态会显示在这里。请求正文、凭据、OAuth code 和会话 ID 不会记录。",
  "Time": "时间", "Actor": "操作者", "Status": "状态", "Duration": "耗时", "Request ID": "请求 ID", "system": "系统", "Never": "从未", "just now": "刚刚",
  "Sign in to manage private MCP connections.": "登录以管理私有 MCP 连接。", "Enter admin password": "输入管理员密码",
  "Connected in {latency} ms · {tools} · protocol {protocol}": "已连接，耗时 {latency} 毫秒 · {tools} · 协议 {protocol}", "{count} tools": "{count} 个工具",
  "tools not advertised": "上游未公布工具列表", "protocol unknown": "协议未知", "The server configuration changed during this test. Run the test again.": "测试期间服务配置发生变化，请重新测试。",
  "Signing in…": "正在登录…", "Sign in": "登录", "Cloudflare Access identities are accepted automatically when configured. MCP clients use OAuth, not this admin password.": "配置 Cloudflare Access 后会自动验证管理员身份。MCP 客户端使用 OAuth，不使用此管理员密码。",
  "Cloudflare Workers · D1 · KV": "Cloudflare Workers · D1 · KV", "Migrate legacy administrator": "迁移旧版管理员", "Start first-run setup": "开始首次设置",
  "First-run setup": "首次设置", "Secure your gateway": "保护你的网关", "Create the administrator account before adding an MCP server.": "添加 MCP 服务前，请先创建管理员账户。",
  "Already initialized": "已完成初始化", "This gateway already has an administrator. Return to the sign-in page.": "此网关已有管理员，请返回登录页面。", "Go to sign in": "前往登录",
  "Setup is not available yet. Configure a one-time SETUP_TOKEN or Cloudflare Access administrator, then reload this page.": "初始化暂不可用。请配置一次性 SETUP_TOKEN 或 Cloudflare Access 管理员，然后重新加载页面。",
  "Existing administrator password": "旧管理员密码", "Used only to migrate the legacy secret": "仅用于迁移旧版密钥", "One-time setup token": "一次性初始化令牌",
  "· optional with Access": "· 配置 Access 后可不填", "This token is checked only by the server and is never stored in the browser, URL or logs.": "令牌只在服务器端验证，不会保存在浏览器、URL 或日志中。",
  "Administrator username": "管理员用户名", "Allowed upstream hosts": "允许的上游主机", "Use the deployment allowlist": "使用部署白名单",
  "Leave blank to use ALLOWED_UPSTREAM_HOSTS from the deployment.": "留空则使用部署配置中的 ALLOWED_UPSTREAM_HOSTS。", "At least 12 characters.": "至少 12 个字符。",
  "Only exact public hostnames are accepted. Private IPs, localhost, wildcard entries and non-HTTPS upstreams remain blocked.": "仅接受精确的公网主机名。私有 IP、localhost、通配符和非 HTTPS 上游仍会被阻止。",
  "Saving securely…": "正在安全保存…", "Create administrator": "创建管理员", "Could not verify the gateway": "无法验证网关",
  "The gateway status could not be read. Check the connection and try again.": "无法读取网关状态。请检查连接后重试。", "Retry": "重试",
  "Cross-origin write rejected": "写入请求的来源校验失败。请从当前网关地址重新打开管理页面后重试。",
  "Failed to load settings": "加载设置失败", "Failed to save settings": "保存设置失败", "Failed to load servers": "加载服务失败",
  "Failed to load logs": "加载日志失败", "Failed to load grants": "加载授权失败", "Revocation failed": "撤销失败",
  "Sign out failed. Try again.": "退出失败，请重试。", "{count} records · retention configured in Worker": "共 {count} 条记录 · 保留期限由 Worker 配置",
  "Connection failed": "连接失败", "Copy": "复制", "Copied": "已复制", "Copy failed": "复制失败",
  "Copy failed. Select and copy the value manually.": "复制失败，请手动选择并复制内容。", "Copy value": "复制内容", "Close dialog": "关闭对话框", "Close": "关闭",
  "Sign in failed": "登录失败", "D1 is reachable": "D1 可连接", "D1 is unavailable": "D1 不可用", "Canonical origin is valid": "规范来源地址有效",
  "Configure a canonical HTTPS origin": "请配置规范 HTTPS 来源地址", "Credential encryption is configured": "凭据加密已配置", "Configure CREDENTIAL_MASTER_KEY": "请配置 CREDENTIAL_MASTER_KEY",
  "Admin password sessions are configured": "管理员密码会话已配置", "Configure ADMIN_SESSION_SECRET or use Access-only administration": "请配置 ADMIN_SESSION_SECRET 或仅使用 Access 管理",
  "Administrator is initialized": "管理员已初始化", "An ownership check is available": "所有权验证可用", "Configure SETUP_TOKEN or Cloudflare Access": "请配置 SETUP_TOKEN 或 Cloudflare Access",
  "Failed": "失败",
};

const simplifiedToTraditional: Record<string, string> = {
  览: "覽", 务: "務", 权: "權", 审: "審", 计: "計", 记: "記", 录: "錄", 设: "設", 网: "網", 关: "關",
  状: "狀", 态: "態", 变: "變", 间: "間", 时: "時", 这: "這", 个: "個", 还: "還", 启: "啟", 认: "認", 证: "證",
  撤: "撤", 销: "銷", 访: "訪", 问: "問", 终: "終", 过: "過", 旧: "舊", 线: "線", 连: "連", 接: "接", 传: "傳",
  询: "詢", 搜: "搜", 索: "索", 页: "頁", 管: "管", 理: "理", 员: "員", 账: "帳", 号: "號", 头: "頭", 让: "讓",
  该: "該", 处: "處", 错: "錯", 请: "請", 发: "發", 达: "達", 点: "點", 击: "擊", 复: "復", 制: "製", 败: "敗",
  闭: "閉", 门: "門", 读: "讀", 写: "寫", 保存: "保存", 时长: "時長", 状态: "狀態", 授权: "授權", 网关: "網關",
};
const zhTW: Record<string, string> = Object.fromEntries(Object.entries(zhCN).map(([key, value]) => [
  key,
  value.replace(/[\u3400-\u9fff]+/g, (part) => [...part].map((character) => simplifiedToTraditional[character] || character).join("")),
]));

function normalizeLanguage(value: string | null | undefined): Language {
  return value === "zh-CN" || value === "zh-TW" ? value : "en";
}

function translate(key: string, language: Language, values?: Record<string, string | number>): string {
  const dictionary = language === "zh-CN" ? zhCN : language === "zh-TW" ? zhTW : undefined;
  let result = dictionary?.[key] || key;
  for (const [name, value] of Object.entries(values || {})) result = result.replaceAll(`{${name}}`, String(value));
  return result;
}

const I18nContext = createContext<{ language: Language; t: (key: string, values?: Record<string, string | number>) => string }>({
  language: "en",
  t: (key) => key,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => normalizeLanguage(document.documentElement.lang));
  useEffect(() => {
    const update = (event: Event) => {
      const value = (event as CustomEvent<{ language?: string }>).detail?.language;
      if (!value) return;
      const next = normalizeLanguage(value);
      document.documentElement.lang = next;
      setLanguage(next);
    };
    window.addEventListener("cfmg:settings-updated", update);
    return () => window.removeEventListener("cfmg:settings-updated", update);
  }, []);
  const value = useMemo(() => ({ language, t: (key: string, values?: Record<string, string | number>) => translate(key, language, values) }), [language]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function translateText(key: string, values?: Record<string, string | number>): string {
  return translate(key, normalizeLanguage(document.documentElement.lang), values);
}
