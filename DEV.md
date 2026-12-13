# CF MCP Gateway — 开发文档

版本：v0.1 · 状态：待实现 · 2026-12-14

## 1. 项目目标

开发一个运行于 Cloudflare Workers 的开源、自托管 MCP 反向代理网关，通过 Web 后台动态添加、编辑、删除、启停远程 MCP，无需重新部署。将上游静态 Bearer Token / 自定义请求头认证转换为客户端可用的 OAuth 认证，同时尽可能保留原生 MCP 工具与流式响应。

示例：后台添加 Coolify，填写 `https://coolify.example.com/mcp` 与 API Token，即生成 `https://mcp.example.com/coolify/mcp`。GitHub、Home Assistant 等使用独立路径，不混合工具或授权。

首版面向个人单管理员、可信上游、HTTPS Streamable HTTP；不包含 stdio、本地进程、旧 HTTP+SSE 独立端点转换、工具聚合、多租户、上游 OAuth 自动登录或 OpenAPI 转 MCP。原生 Streamable HTTP 的 SSE 响应仍需支持。

## 2. 技术架构

```mermaid
flowchart TD
  A[管理员浏览器] --> B[Admin UI / API]
  C[ChatGPT / Claude / Codex] --> D[OAuth Authorization Server]
  C --> E[动态 MCP Resource Server]
  B --> F[(D1)]
  E --> F
  D --> F
  D --> G[(OAuth KV)]
  E --> D
  E --> H[Coolify MCP]
  E --> I[其他远程 MCP]
```

- Cloudflare Workers：单 Worker，Hono 路由，TypeScript 严格模式。
- Workers Static Assets：React + Vite + Tailwind CSS 管理页面。
- D1：应用、凭据密文、授权撤销版本、会话绑定及审计记录。安全相关读取使用主库，不缓存启停状态。
- KV：`@cloudflare/workers-oauth-provider` 所需 OAuth 存储；不作为即时撤销的唯一依据。
- Workers Secrets：AES-256-GCM 主密钥、身份认证配置等。
- Cloudflare Access：建议只保护管理和人工授权页面，Worker 仍需验证 Access JWT 的签名、issuer、audience 和管理员身份。
- Durable Objects：暂不强制；有会话并发、严格原子操作或集中限流需要时引入。
- 新项目采用 Cloudflare CLI (`cf`) 与 `cloudflare.config.ts`，使用官方脚手架生成配置；锁定依赖版本，不混用 CLI 配置。

## 3. 功能需求

| 编号 | 功能 | 验收要求 |
|---|---|---|
| F01 | 管理员登录 | 未授权无法访问管理 API |
| F02 | 添加 MCP | 填写名称、slug、上游 URL、认证方式和凭据；自动生成 URL |
| F03 | 编辑 MCP | 支持更新 URL、显示名称、凭据；slug 创建后固定 |
| F04 | 启停、删除 | 后续新请求即时生效；撤销旧授权及会话；不影响其他应用 |
| F05 | 连接测试 | MCP 握手、工具发现，显示状态、延迟、错误及协议版本；不执行工具 |
| F06 | 动态代理 | 不重新部署；支持 JSON 与 SSE；保持原生 JSON-RPC |
| F07 | 客户端授权 | OAuth 授权码 + PKCE、刷新、撤销；按资源隔离 |
| F08 | 审计 | 记录管理变更、调用状态、耗时，不记录密钥或工具正文 |
| F09 | 复制地址 | 一键复制独立 MCP URL |

后台包括 Dashboard、MCP Servers、Add/Edit Server、Authorization、Logs、Settings。应用列表显示名称、slug、代理地址、认证类型、启用状态和最近一次连接测试结果。凭据只写不读；编辑时空值代表保持原凭据，显式清除需单独操作。

## 4. 路由及管理 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/admin/*` | 管理页面 |
| GET / POST | `/api/apps` | 列表 / 创建 |
| GET / PATCH / DELETE | `/api/apps/:id` | 详情 / 更新 / 删除 |
| POST | `/api/apps/:id/test` | 连接测试 |
| POST | `/api/apps/:id/revoke` | 撤销该应用授权 |
| GET | `/api/logs` | 分页审计日志 |
| POST / GET / DELETE | `/:slug/mcp` | 按协商协议代理，非所有版本均使用 GET/DELETE |
| GET | `/.well-known/oauth-protected-resource/:slug/mcp` | 资源元数据 |
| GET | `/.well-known/oauth-authorization-server` | 授权服务器元数据 |
| GET / POST | `/authorize` | 人工授权与同意 |
| POST | `/token` | 授权码交换与刷新 |
| POST | `/register` | DCR（如启用） |
| GET | `/health` | 最小健康状态，无敏感信息 |

slug 规则：`^[a-z0-9][a-z0-9-]{0,62}$`；禁止 admin、api、oauth、authorize、token、register、health 等保留名。生产 canonical origin 固定为 `PUBLIC_BASE_URL`，禁止使用用户提供的 Host 构造 OAuth issuer。删除后的 slug 保留墓碑，防止旧授权被误用于新应用。

创建请求示例（仅占位符）：

```json
{
  "name": "Coolify",
  "slug": "coolify",
  "upstreamUrl": "https://coolify.example.com/mcp",
  "authType": "bearer",
  "credentials": {"token": "<COOLIFY_TOKEN>"},
  "enabled": true
}
```

响应只返回 `id`、名称、slug、代理 URL、认证类型、启用状态、时间戳和 `hasCredentials`；严禁返回明文或密文凭据。管理 API 使用 400、401、403、404、409、429、502 等合适状态码；统一错误结构 `{ "error": { "code": "...", "message": "..." } }`。

## 5. 数据库与凭据

```sql
CREATE TABLE apps (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  upstream_url TEXT NOT NULL,
  auth_type TEXT NOT NULL CHECK(auth_type IN ('none','bearer','headers')),
  credentials_encrypted TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  auth_epoch INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT
);
CREATE TABLE mcp_sessions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id),
  subject_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  auth_epoch INTEGER NOT NULL,
  upstream_session_encrypted TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_app ON mcp_sessions(app_id);
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  app_id TEXT,
  actor_id TEXT,
  action TEXT NOT NULL,
  status INTEGER,
  duration_ms INTEGER,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_logs_time ON audit_logs(created_at);
```

凭据用 Web Crypto AES-256-GCM 加密，每次生成独立随机 96-bit IV；密文格式包含 key version、IV、密文及认证标签；AAD 绑定 app ID 和凭据用途。主密钥只存 Worker Secret；支持密钥轮换与旧密文迁移。更新上游地址、认证方式或凭据时递增 `auth_epoch`，清除旧会话；停用、删除、撤销同样递增。迁移文件纳入 Git，密钥不纳入 Git。

## 6. OAuth 设计（核心）

使用 Cloudflare 官方 `workers-oauth-provider` 的多资源架构：同一个 `OAuthAuthorizationServer` 管理不同 app resource，按路径创建 `OAuthResourceServer`。注册资源列表由 D1 的有效应用动态构造，必须在固定依赖版本上验证运行时更新；不允许动态新增任意未注册 audience。每个应用的资源标识为完整 canonical URL，例如 `https://mcp.example.com/coolify/mcp`。

- 未登录客户端访问受保护 MCP，返回 HTTP 401 和 `WWW-Authenticate: Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/coolify/mcp"`。
- 发布 RFC 9728 资源元数据及 RFC 8414 授权服务器元数据，支持资源参数、授权码流程、PKCE S256 和客户端登记（按目标客户端支持 DCR、CIMD 或预注册）。启用 RFC 9207 issuer 标识并严格验证 redirect URI、state、授权码单次使用。
- `/authorize` 必须先验证管理员身份，再显示客户端、目标应用和授权范围，明确同意后签发授权码。动态注册不等于自动获得权限。
- OAuth grant 的应用属性包含 app ID、subject、auth_epoch；每次代理都验证签发方、token 有效性、资源 audience、scope、当前 app 状态与 auth_epoch。刷新也需检查状态或确保旧 grant 不能恢复访问。旧 Token 即使 KV 仍可见，也不能通过 D1 检查。
- MVP scope 采用 `mcp:access`，代表获准使用该应用配置的上游凭据能力，绝不假称为只读。Coolify 初始使用只读 Token；如需部署，管理员显式更换或建立独立资源。工具级 read/write 隔离需要实际工具策略，后续版本实现。
- 网关签发的 Token 不可传给上游；上游静态 Token 不可回给客户端。HTTP 层认证与 ChatGPT 工具级认证分开。

ChatGPT 兼容层：先验证标准 HTTP OAuth 接入；如目标客户端需要工具级认证，则在独立兼容模式中处理 `tools/list` 的 `securitySchemes`（及 OpenAI 所需镜像元数据）和工具调用错误中的 `_meta["mcp/www_authenticate"]`。该模式必须保证未授权发现不会泄露上游敏感资源，禁止未经授权的调用；涉及 SSE 的改写需要增量解析，不得直接缓存整条流。纯透明代理不承诺满足所有 ChatGPT 工具级要求。

## 7. MCP 代理实现

处理顺序：精确匹配路由 → 主库加载启用应用 → 校验客户端授权及会话 → 解密上游凭据 → 构造受控请求头 → fetch 上游 → 透传响应流及协议头 → 写脱敏审计。

- 支持 POST、GET、DELETE 的协议版本适用子集；保留 `Accept`、`Content-Type`、`MCP-Protocol-Version`、适用时的 `Mcp-Session-Id` 和 `Last-Event-ID`；保留 JSON-RPC ID、通知、错误、状态码（认证错误除外）、流式事件和取消语义。不将 202/204 的空响应强制转 JSON。
- 只转发允许的请求头。移除客户端 Authorization、Cookie、Host、hop-by-hop headers 等；按应用配置注入上游 Authorization 或经过校验的自定义 Headers。上游响应同样过滤 Cookie、认证挑战等不应外泄的头。
- 上游请求 `redirect: 'manual'`，默认拒绝所有重定向；不自动重试 `tools/call` 或其他可能产生副作用的 POST。上游 401/403 转为可诊断的上游认证/权限错误，不直接返回其 OAuth challenge。
- 普通代理直接使用 `Response(upstream.body, ...)` 或等效流式方式；不对 SSE 调用 `response.text()`，不缓冲完整响应。客户端断开尽量取消上游请求。设置合理的连接、请求体和流式空闲限制；不以固定短超时截断正常长流。
- 对使用 session 的旧版 Streamable HTTP：将上游 session ID 映射成网关随机 ID，绑定 app ID、subject、client ID、auth_epoch，后续 GET/POST/DELETE 校验并还原；过期或上游 404 时按协议重新初始化，不允许跨用户复用。新版无会话时不强行创建 session。
- 不改写 MCP 协议版本以伪装兼容。分别验证 2025-11-25 等有会话的实现与目标客户端实际协商的新版协议（如 2026-07-28）。不支持时明确失败。V1 不代理旧式独立 SSE/POST 双端点。

## 8. 安全与运维

- 管理 API、测试接口和授权同意操作均验证身份，Cookie 使用 Secure/HttpOnly/SameSite，防 CSRF；管理 API 限流，DCR/token 接口防滥用。
- SSRF：首版只允许管理员预先批准的 HTTPS 上游域名（固定 allowlist），禁止 URL 用户信息、IP 字面量、回环、链路本地、私有地址及元数据地址；重定向拒绝，避免 DNS 重绑定，必要时增加可控出口或专用受限 Tunnel。未建立可靠校验前不开放任意用户 URL。
- 禁止缓存 MCP 认证响应及管理数据。日志不记录请求正文、Authorization、Cookie、凭据、OAuth code、session ID、带秘密的 URL 查询串；设置保留期限（默认 30 天）。
- 按应用/用户/客户端限流，凭据使用上游最小权限；停用阻止后续请求，但已执行的操作或进行中的 SSE 不能保证立即终止，需主动取消机制才能提供更强保证。
- 生产与测试使用独立 D1、KV、域名及密钥。备份 D1、记录迁移版本、制定密钥轮换和撤销恢复流程。

## 9. 项目结构与部署

```text
cf-mcp-gateway/
  src/
    index.ts
    routes/{admin,apps,mcp,oauth}.ts
    services/{proxy,crypto,db,sessions,audit}.ts
    middleware/{admin-auth,rate-limit,ssrf}.ts
  web/
    src/{pages,components}/
  migrations/0001_init.sql
  tests/{unit,integration,e2e}/
  cloudflare.config.ts
  vite.config.ts
  package.json
  README.md
  DEV.md
  LICENSE
```

Bindings：`DB` (D1)、`OAUTH_KV` (KV)、`ASSETS` (Static Assets)；配置 `PUBLIC_BASE_URL`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`、管理员身份、允许的上游域名；Secret `CREDENTIAL_MASTER_KEY`。使用 `cf` 官方脚手架、绑定及 Secret 管理命令完成资源创建、D1 迁移、构建和部署；域名启用 HTTPS 后配置 Access，确保 MCP 和 OAuth discovery 不被浏览器登录重定向拦截。发布前完善一键部署及环境检查。

## 10. 测试与验收

| 测试 | 通过标准 |
|---|---|
| CRUD | 创建、编辑、停用、删除无需重新部署；无重复 slug |
| 权限隔离 | Coolify Token 无法访问其他 app；旧授权不能用于重建 app |
| OAuth | PKCE、错误 redirect URI、重复 code、过期/撤销/刷新、资源混淆均有测试 |
| 流式 | JSON 与 SSE 首包及时，长流不缓冲，断开可取消；保留协议头 |
| Session | 不同主体、客户端及应用不可串用；会话过期可重新初始化 |
| 上游异常 | 401/403、429、5xx、断网、重定向均安全处理，无重复写操作 |
| 安全 | 无未认证管理 API、CSRF、凭据泄露、开放代理或 SSRF |
| 真实服务 | Coolify 只读工具发现、调用成功；用 MCP Inspector 测试 |
| 客户端 | Codex、Claude、具备自定义 MCP 权限的 ChatGPT Web 实测；记录版本与结果 |

## 11. 开发顺序

1. P0：脚手架、D1、后台身份认证、CRUD、密文存储、受保护的透明代理与测试上游。
2. P0：OAuth 多资源验证、授权撤销、会话隔离及 MCP Inspector 端到端测试；未完成前不开放公网管理型 MCP。
3. P0：Coolify 与 ChatGPT / Claude / Codex 实测，按需实现 ChatGPT 兼容模式；完善错误提示和安全测试。
4. P1：审计、工具级策略、配置导入导出（默认无密钥）、部署按钮、开源文档。建议 MIT 许可证，由项目所有者确认。

## 12. 参考与已知限制

- [Workers OAuth Provider](https://github.com/cloudflare/workers-oauth-provider)
- [多资源授权服务器](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/authorization-server.md)
- [Resource Server](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/resource-servers.md)
- [Workers Streams](https://developers.cloudflare.com/workers/runtime-apis/streams/)
- [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 一致性与读副本](https://developers.cloudflare.com/d1/best-practices/read-replication/)
- [Cloudflare CLI](https://developers.cloudflare.com/cf/get-started/)
- [MCP 协议](https://modelcontextprotocol.io/specification/)
- [OpenAI OAuth 指南](https://developers.openai.com/plugins/build/auth)
- [ChatGPT 自定义 MCP 套餐与权限](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

本文件是开发规范，非已实现代码。单 Worker + D1 + KV 是建议架构；真实 OAuth 客户端兼容性、动态资源注册、MCP 版本差异和 Workers 免费额度须通过实际部署与测试验证。网关不能改变 ChatGPT 本身的套餐权限；OpenAI 当前文档将完整自定义 MCP 接入列为 Business、Enterprise/Edu 网页端能力。
