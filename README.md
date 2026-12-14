# CF MCP Gateway

自托管、单 Worker 的 Cloudflare MCP 反向代理。通过 Web 后台动态维护远程 MCP 应用，为每个应用生成独立的 `https://你的域名/<slug>/mcp`，并由 Cloudflare 官方 OAuth Provider 库提供 OAuth 2.1 授权。

- 原生 Cloudflare Workers + Hono + TypeScript strict，无 VPS、Docker 或外部数据库。
- D1 保存应用、AES-256-GCM 凭据密文、session 绑定、grant 索引和审计。
- KV 保存官方 OAuth 库所需 client/code/token/grant 数据。
- React + Vite + Tailwind 响应式管理后台。
- Streamable HTTP JSON 与 SSE 透传；上游 session 映射、用户/客户端/应用隔离。
- 动态增删应用无需重新部署 Worker。
- 支持 Bearer Token、自定义 Headers、无认证上游。
- 管理 API 支持 Cloudflare Access JWT 或持久化管理员密码会话。

v0.2 adds a first-run control plane: the administrator account, session
revocation version, site preferences and upstream allowlist are stored in D1.
The `0002_admin_and_settings.sql` migration is additive and never rebuilds the
tables from `0001_init.sql`.

> **当前验证状态**：本地 Workers 运行时、真实 D1/KV 模拟和上游 mock 的 25 个自动化测试通过；浏览器实测后台登录、仪表盘、服务器列表和新增表单通过。**尚未连接真实 Cloudflare 账号部署，也尚未实测 Coolify、MCP Inspector、ChatGPT、Claude 或 Codex。** 详见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。

## 1. 安全边界与已知限制

1. `mcp:access` 表示允许客户端使用该应用配置的**全部上游权限**，不是只读 scope，也不做工具级 read/write 过滤。Coolify 初次接入应使用最小权限只读 Token。
2. 首版只代理远程 Streamable HTTP；支持其 JSON 与 SSE 响应，不提供旧式独立 SSE/POST 双端点转换，不支持 stdio。
3. 上游 URL 必须是 HTTPS、默认 443 端口、非 IP/本地主机，且主机名必须在 `ALLOWED_UPSTREAM_HOSTS` 中。重定向一律拒绝。该 allowlist 是首版防 SSRF 的主要边界；不要填入可被他人控制的共享域名。
4. 停用、删除、撤销或修改上游 URL/认证/凭据会递增 `auth_epoch`、删除 session 并撤销已索引 grant。每个 MCP 请求、连接测试和 refresh 都会检查 D1 状态及当前动态白名单。已经开始的 SSE 流会在取消/空闲或上游断开时结束，不能像 Durable Objects 广播那样瞬时终止所有现存连接。
5. 单管理员模型。D1 固定窗口限流适用于个人部署；如需严格的全局限流或即时连接取消，应引入 Durable Objects。
6. ChatGPT 工具级认证兼容层、工具级策略、配置导入导出、多租户和上游 OAuth 自动登录**未实现**。纯透明代理不承诺满足 ChatGPT 所有工具级认证要求。

## 2. 本地开发

要求 Node.js 22.23+（推荐 24）和 pnpm 10。

```bash
pnpm install
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，至少设置 CREDENTIAL_MASTER_KEY 和 ADMIN_SESSION_SECRET。
# 首次初始化可使用 SETUP_TOKEN、ADMIN_PASSWORD 或 Cloudflare Access。
pnpm build:web

# 仅首次：对本地 Wrangler 测试配置应用迁移。
WR=$(find node_modules/.pnpm -path '*/node_modules/wrangler/bin/wrangler.js' | head -1)
node "$WR" d1 migrations apply DB --local

# 终端 1：Worker（使用 wrangler.jsonc 的本地开发绑定）
node "$WR" dev --port 8787

# 终端 2（可选）：前端热更新，使用 Vite 代理到 8787
pnpm exec vite --config vite.web.config.ts
```

打开 `http://localhost:8787/admin/`。新实例会显示初始化向导：输入一次性
`SETUP_TOKEN`、管理员用户名和至少 12 字符的密码。令牌只在请求中使用，
不会写入 URL、日志、localStorage 或 D1。本地 HTTP 使用名为 `cfmg_admin`
的非 Secure 开发 Cookie；生产 HTTPS 使用 `__Host-cfmg_admin` + `Secure`。

生成密钥：

```bash
openssl rand -base64 32   # CREDENTIAL_MASTER_KEY
openssl rand -hex 48      # ADMIN_SESSION_SECRET
openssl rand -hex 32      # SETUP_TOKEN
```

本地 `wrangler.jsonc` 仅用于开发/测试，包含占位数据库 ID 和测试密码，**不要用于生产部署**。生产使用 `cloudflare.config.ts` + `cf`。

## 3. 测试与类型检查

```bash
pnpm test          # 25 个单元/Workers 集成测试
pnpm typecheck     # cf workers types + tsc --noEmit
pnpm build         # 管理前端 + Worker 生产构建
```

测试通过 `@cloudflare/vitest-plugin` 在 workerd 中运行，使用真实 D1/KV 模拟和官方 OAuth Provider；上游 fetch 被测试替身替换，不访问真实 Coolify。覆盖：

- 未认证管理 API、CSRF、SSRF、自定义头注入限制、AES-GCM AAD 隔离。
- CRUD、重复 slug、删除墓碑、凭据不回读、初始化 + tools/list 连接测试（不调用工具）。
- DCR、授权码 + PKCE、错误 redirect URI、错误 PKCE、code 重放路径、refresh。
- 跨 app audience、跨客户端 session、停用/删除/换凭据/撤销后的访问与刷新。
- JSON/SSE、GET/DELETE、stateless POST、上游 401/403/429/5xx/重定向、响应头过滤、审计脱敏。

## 4. Cloudflare 生产部署

### 4.1 创建资源并登录

```bash
npx cf auth login
npx cf d1 create cf-mcp-gateway
npx cf kv namespaces create --title cf-mcp-gateway-oauth
```

记录 D1 UUID 和 KV namespace ID。生产与测试应使用不同 D1、KV、域名和主密钥。

### 4.2 配置非秘密变量

```bash
export PUBLIC_BASE_URL="https://mcp.example.com"
export ALLOWED_UPSTREAM_HOSTS="coolify.example.com,homeassistant.example.com"
export ADMIN_EMAILS="admin@example.com"
export D1_ID="<D1 UUID>"
export KV_ID="<KV ID>"
```

`PUBLIC_BASE_URL` 必须是无路径、无 query 的 canonical HTTPS origin。OAuth issuer、resource audience、发现文档和 `WWW-Authenticate` 均由它生成，不信任客户端 Host。

### 4.3 首次初始化与升级

先应用迁移，再部署 Worker：

```bash
npx cf d1 migrations apply "$D1_ID" --remote
pnpm build
npx cf deploy --secrets-file /secure/path/secrets.env
```

首次初始化必须提供所有权证明：高熵 `SETUP_TOKEN`、现有 `ADMIN_PASSWORD`，
或 Cloudflare Access 管理员身份。使用 `SETUP_TOKEN` 时，在 Cloudflare Builds
的构建环境设置 `ENABLE_SETUP_TOKEN=true`，并在 Worker Secrets 中配置该值；
不使用该方式时不要设置此开关，避免部署要求一个未配置的 Secret。首次
初始化成功后，令牌入口永久关闭，
并发请求只有一个能领取 `admin_config` 单例记录。旧版本只有
`ADMIN_PASSWORD` 时，迁移后的登录页会提供迁移流程；完成后数据库哈希优先，
旧 Secret 不再是持久化绕过入口。

管理员可在 Settings 中修改密码和精确的上游主机白名单。白名单存储在 D1，
优先级高于 `ALLOWED_UPSTREAM_HOSTS`；环境变量仅作为尚未完成初始化或尚未写入
D1 设置的兼容回退。删除主机后，新的连接测试和 MCP 代理请求会立即被阻断。

### 4.4 配置 Secrets

创建一个权限为 `600` 的临时 secrets 文件（不要提交）：

```dotenv
CREDENTIAL_MASTER_KEY=<base64 32 bytes>
ADMIN_SESSION_SECRET=<hex 48 bytes>
ADMIN_PASSWORD=<long unique password>
```

`SETUP_TOKEN` 是可选项。如果将 `ENABLE_SETUP_TOKEN=true` 加到 Cloudflare Builds
的构建环境，还需在 Secrets 文件中加入 `SETUP_TOKEN=<high-entropy one-time token>`；
否则使用 Access 身份或已有 `ADMIN_PASSWORD` 完成首次设置/迁移。

如果只使用 Cloudflare Access，设置 `ENABLE_ADMIN_PASSWORD=false` 后部署即可不上传 `ADMIN_PASSWORD` 和 `ADMIN_SESSION_SECRET`。`ADMIN_SESSION_SECRET` 只用于管理员密码会话签名；OAuth 授权/同意事务由官方 Provider 独立处理。若保留密码 secret，密码登录仍可作为 break-glass 入口。

可选 Access 校验变量：

```bash
export ACCESS_TEAM_DOMAIN="https://your-team.cloudflareaccess.com"
export ACCESS_AUD="<Access application AUD>"
```

`ADMIN_EMAILS` 是 Access 登录的必填白名单；Access JWT 会验证签名、issuer、audience 和邮箱。配置 Access 后，密码登录仍作为 break-glass 方式存在；如需禁用，不设置 `ADMIN_PASSWORD`。

### 4.5 迁移与部署

```bash
npx cf d1 migrations apply "$D1_ID" --remote
pnpm build
npx cf deploy --secrets-file /secure/path/secrets.env
curl -fsS https://mcp.example.com/health
```

也可使用：

```bash
D1_ID=... KV_ID=... PUBLIC_BASE_URL=... ALLOWED_UPSTREAM_HOSTS=... \
SECRETS_FILE=/secure/path/secrets.env scripts/deploy.sh
```

部署后在 Cloudflare 给 Worker 绑定自定义域名 `mcp.example.com`。不要把 OAuth、`/token`、`/register`、`/.well-known/*` 或 `/:slug/mcp` 放到会触发浏览器 Access 登录重定向的策略后面。建议：

- `/admin/*` 和 `/authorize`：Cloudflare Access + 管理员邮箱策略。
- 其他 OAuth/MCP 端点：绕过 Access，但由 OAuth Provider 鉴权；不要关闭 Worker 自身鉴权。
- 如暂不使用 Access，使用强 `ADMIN_PASSWORD`；管理 API 仍要求同源写请求和限流。

### 4.6 迁移版本与备份

迁移位于 `migrations/`，由 D1 `d1_migrations` 记录。每次结构变更新增编号文件，不要修改已应用的迁移。部署前：

```bash
npx cf d1 backup create "$D1_ID"   # 若当前账号/CLI 支持；否则使用 D1 导出流程
npx cf d1 migrations list "$D1_ID"
```

生产备份与恢复步骤以当前 `cf d1` 帮助为准；不要把备份下载到公开目录。

## 5. 密钥轮换

凭据密文格式：`gcm-v1.<key-version>.<base64(iv || ciphertext || tag)>`，IV 为每次随机 96 bit，AAD 为 `cf-mcp-gateway:gcm-v1:<app-id>:upstream-credentials`（session 使用独立 purpose）。

1. 生成新的 32 字节 base64 密钥。
2. 保留旧密钥，设置：
   - `CREDENTIAL_KEY_VERSION=v2`
   - `CREDENTIAL_MASTER_KEY=<new key>`
   - `CREDENTIAL_MASTER_KEYS={"v1":"<old key>"}`
3. 部署。读取旧密文时会自动用旧密钥解密，并在代理/测试连接时以 v2 重新加密。
4. 确认所有活跃应用都已重新加密（可查询 `credential_key_version`，不要导出密文）后，再移除旧密钥。
5. 若疑似泄露，直接在管理后台轮换该应用凭据并撤销授权；仅轮换主密钥不会自动撤销 OAuth grant。

## 6. 接入 Coolify 与 MCP 客户端

### Coolify

1. 在 Coolify 创建最小权限 API Token；首版验证建议只读。
2. 确认 Coolify MCP URL（例如 `https://coolify.example.com/mcp`）和传输版本。
3. 将 `coolify.example.com` 加入 `ALLOWED_UPSTREAM_HOSTS` 并重新部署 Worker（这是基础设施 allowlist 变更；应用自身配置变更无需部署）。
4. 后台 Add MCP server：填写 URL、Bearer Token，保存后点击 Test。
5. Test 只执行 `initialize`、`notifications/initialized` 和 `tools/list`，不会调用工具。
6. 复制 `https://mcp.example.com/coolify/mcp` 到 MCP Inspector 或客户端，完成 OAuth 同意。

### 客户端回调

- 已启用 DCR 与 CIMD（可用 `ENABLE_DCR=false`、`ENABLE_CIMD=false` 关闭）。
- 支持授权码 + PKCE S256、refresh、RFC 9207 issuer、RFC 9728 资源元数据和 RFC 8414 授权服务器元数据。
- 每个 app resource 的完整 canonical URL 就是 audience。不要为不同 app 复用 token。
- 客户端若不发 `resource`，多资源授权服务器会拒绝；这是防止资源混淆的必要行为。
- `mcp:access` 不是只读权限；ChatGPT 工具级认证（`securitySchemes`、`_meta["mcp/www_authenticate"]`）兼容层未实现。

## 7. 审计与运维

- 记录 app 变更、连接测试、OAuth 同意/撤销和 MCP 方法、状态、耗时、request ID。
- 不记录请求/响应正文、工具名或参数、Authorization、Cookie、OAuth code、access/refresh token、上游 session ID。
- 默认保留 30 天，由每小时 cron 清理；`LOG_RETENTION_DAYS` 可设 1–365。
- `/health` 只返回 `{ "status": "ok" }`，数据库不可用时 503。
- 管理 API 默认每管理员/IP 120 req/min；登录 10/min、DCR 30/min、token 120/min，可通过 `RATE_LIMIT_PER_MINUTE` 调整管理限流。

## 8. 项目结构

```text
src/
  index.ts                    # 路由、安全头、健康检查、cron
  routes/{admin,apps,mcp,oauth}.ts
  services/{crypto,db,oauth,proxy,test-connection,validation,http}.ts
  middleware/{admin-auth,rate-limit,ssrf}.ts
web/src/                      # React 管理后台
migrations/0001_init.sql
tests/{unit,integration,helpers}/
scripts/deploy.sh
cloudflare.config.ts          # 生产 cf 配置
wrangler.jsonc                # 本地开发，不是生产配置
wrangler.test.jsonc           # 测试绑定
```

## 9. 许可证

MIT。见 [LICENSE](LICENSE)。
