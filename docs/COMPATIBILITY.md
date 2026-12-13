# 验证与兼容性记录

更新时间：2026-12-14

本文严格区分“本地自动化验证”“真实浏览器验证”和“外部服务实测”。没有实际执行的项目不得标记为通过。

## 已执行

| 项目 | 结果 | 证据/范围 |
|---|---|---|
| TypeScript strict 类型检查 | 通过 | `pnpm typecheck`，包含 `src`、`web/src`、`tests` |
| 管理前端生产构建 | 通过 | Vite 8，CSS/JS 构建成功 |
| Worker 生产构建 | 通过 | `cf build`，约 538 KiB / gzip 130 KiB |
| `cf deploy --dry-run` | 通过 | 配置解析、D1/KV/Assets/Secrets bindings、构建上传检查；未实际上传 |
| 单元与 Workers 集成测试 | **25/25 通过** | `pnpm test`，4 个测试文件；workerd + D1 + KV + 官方 OAuth 1.4.2 |
| 管理后台登录与页面 | **浏览器实测通过** | `http://localhost:8787/admin/`；密码登录、Dashboard 真实统计、MCP Servers 真实数据、新增表单三种认证模式；控制台无错误 |
| OAuth 授权码 + PKCE | 本地集成测试通过 | DCR、consent handle/cookie、code 交换、错误 redirect URI、错误 verifier、有效 code 重复交换拒绝、refresh |
| 多资源 audience 隔离 | 本地集成测试通过 | Coolify token 不能访问 Home Assistant，反之亦然 |
| 撤销/epoch | 本地集成测试通过 | 停用、换凭据、撤销 grant 后旧 access token 拒绝，refresh 返回 invalid_grant；删除写 slug 墓碑 |
| MCP 代理 | 本地 mock 上游通过 | initialize、notifications/initialized、tools/list、JSON、SSE、GET、DELETE、stateless POST、session 映射和跨客户端拒绝 |
| 上游异常 | 本地 mock 通过 | 401/403 → 502 脱敏；429/5xx 保留状态；3xx → 502；不泄漏上游 challenge/set-cookie |
| 审计脱敏 | 本地集成测试通过 | 日志不含 token、工具名、参数正文、上游 session 标识 |

## 未执行 / 未验收

| 项目 | 状态 | 上线前需要记录 |
|---|---|---|
| Cloudflare 账号资源创建与远程 D1 迁移 | **未实测** | 账号、D1/KV ID、迁移版本；不得把 dry-run 当作部署 |
| `https://mcp.example.com` 公网部署与自定义域名 | **未实测** | 实际域名、HTTPS、`/health`、Access 策略 |
| Cloudflare Access JWT 验证 | **未实测** | 真实 Access AUD/Team domain、允许/拒绝邮箱、MCP 路径不被登录重定向 |
| 真实 Coolify MCP 只读发现/工具调用 | **未实测** | Coolify 版本、MCP protocol version、Token 权限、工具数量、只读工具调用结果 |
| MCP Inspector | **未实测** | Inspector 版本、传输类型、OAuth 流程、tools/list 与调用截图/日志 |
| ChatGPT Web 自定义 MCP | **未实测** | 套餐权限、客户端版本/日期、OAuth/DCR/CIMD、工具发现与调用；工具级认证兼容层未实现 |
| Claude（Web/Desktop/Code 具体版本需注明） | **未实测** | 产品与版本、connector 配置、OAuth 回调、tools/list 与调用 |
| Codex | **未实测** | Codex 版本、配置方式、OAuth 回调、协议版本、tools/list 与调用 |
| 2026-07-28 等更新协议实现 | **未实测** | 实际上游与客户端协商版本；不得通过改写协议版本伪装兼容 |
| 长时间 SSE、断网/客户端取消 | **部分实现，未做公网长流实测** | 公网持续时间、首包延迟、空闲超时、取消时上游连接行为 |
| 密钥轮换旧密文自动迁移 | 单元测试覆盖解密；真实 D1 未实测 | 旧/新版本号、迁移后的应用读取与 `credential_key_version` |

## 真实服务验收流程

部署后按以下顺序执行，并把实际版本与结果追加到本表：

1. `curl -i https://你的域名/health`。
2. MCP Inspector 使用完整 app URL，完成 OAuth，确认 `initialize` 协议版本和 `tools/list`。
3. Coolify 使用只读 Token，先确认工具发现，再调用一个明确只读工具；不要用部署、重启、写配置类工具做验收。
4. 分别在 ChatGPT、Claude、Codex 的目标版本上测试授权、发现和一次无副作用调用。记录套餐限制与客户端错误原文。
5. 若 ChatGPT 要求工具级认证而透明代理不满足，再单独实现兼容模式；不要把 HTTP OAuth 通过等同于 ChatGPT 工具级认证通过。

## 测试边界

- 本地测试中的 `https://mcp-example.com` 由测试 fetch 拦截，不发生真实 DNS/TLS 连接。
- 浏览器验证使用本地 D1 中的测试应用，不代表真实 Coolify 连接成功。
- 测试密码与固定主密钥只存在于本地测试配置，不能用于生产。
