# ocToCcGo

**OpenCode to Claude Code Go** — 轻量代理服务器，让 Anthropic 协议客户端（Claude Code、AI SDK 等）消费 OpenCode Go 订阅的 API 模型。

## 原理

```
┌──────────────┐     Anthropic API      ┌──────────────┐     OpenAI API       ┌──────────────┐
│  Claude Code  │ ──── /v1/messages ────>│  ocToCcGo    │ ──── /chat/        │  OpenCode Go │
│  (或任何      │                        │  (代理转换)   │     completions ──>│  (上游API)    │
│  Anthropic    │<──── SSE/JSON ──────── │  格式翻译     │<──── SSE ──────── │              │
│  客户端)      │                        │              │                    │              │
└──────────────┘                        └──────────────┘                    └──────────────┘
```

ocToCcGo 在中间做协议翻译：客户端说 Anthropic Messages API，上游说 OpenAI Chat Completions API，代理双向转换请求和响应（含流式 SSE、工具调用、thinking 块）。

## 快速开始

### 前置条件

- [Bun](https://bun.sh) 运行时（`curl -fsSL https://bun.sh/install | bash`）
- 有效的 OpenCode Go API Key

> 注意：Key 只需配置在客户端侧（`ANTHROPIC_AUTH_TOKEN`），代理本身无需预设。

### 1. 安装

```bash
git clone <repo-url>
cd ocToCcGo
bun install
```

### 2. 启动代理

```bash
bun ./src/server.ts

```

代理默认监听 `http://127.0.0.1:9090`，无需预先配置任何 API Key。

### 3. 配置客户端

将 Anthropic 客户端的 `base_url` 指向代理地址。**`ANTHROPIC_AUTH_TOKEN` 即 OpenCode Go 的 API Key**，代理会自动提取并转发到上游：

```bash

# Claude Code  参照deepseek 官方api 的配置
export ANTHROPIC_BASE_URL="http://127.0.0.1:9090"
export ANTHROPIC_AUTH_TOKEN="your opencode go key"
export ANTHROPIC_MODEL="deepseek-v4-pro[1m]"
export ANTHROPIC_DEFAULT_OPUS_MODEL="deepseek-v4-pro[1m]"
export ANTHROPIC_DEFAULT_SONNET_MODEL="deepseek-v4-pro[1m]"
export ANTHROPIC_DEFAULT_HAIKU_MODEL="deepseek-v4-flash[1m]"
export CLAUDE_CODE_SUBAGENT_MODEL="deepseek-v4-flash[1m]"
export CLAUDE_CODE_EFFORT_LEVEL="max"

```bash


## 配置项

| 环境变量 | CLI 参数 | 默认值 | 说明 |
|---|---|---|---|
| `OCTT_PORT` | `--port` | `9090` | 代理监听端口 |
| `OCTT_SERVER_API_KEY` | `--server-api-key` | *(无)* | 客户端访问代理所需的 API Key；不设置则无需鉴权 |
| `OCTT_TIMEOUT_MS` | `--timeout` | `120000` | 上游请求超时（毫秒） |
| `OCTT_MAX_RETRIES` | `--max-retries` | `1` | 非流式请求最大重试次数 |
| `OCTT_MAX_BODY_SIZE` | *(仅环境变量)* | `10485760` (10MB) | 请求体最大大小（字节） |

## API 端点

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/`, `/health`, `/api/config/health` | 无 | 健康检查 |
| `GET` | `/health/deep` | 无 | 深度健康检查（探活上游 API） |
| `HEAD` | `/health` | 无 | 轻量健康检查 |
| `GET` | `/v1/models` | 无 | 列出所有支持的模型 |
| `GET` | `/v1/models/:id` | 无 | 查询单个模型详情 |
| `POST` | `/v1/messages` | 是 | **核心端点** — Anthropic Messages API 代理 |
| `POST` | `/v1/messages/count_tokens` | 是 | Token 计数（字符估算） |

## 模型映射

所有 Anthropic 模型名自动映射到后端模型：

| 客户端请求模型 | 实际调用模型 |
|---|---|
| `claude-sonnet-4-6`, `claude-opus-4-8`, `claude-haiku-4-5-*` 等 | `deepseek-v4-pro` |
| `deepseek-v4-pro` | `deepseek-v4-pro` |
| `deepseek-v4-flash` | `deepseek-v4-flash` |

完整映射列表见 `src/server.ts` 中的 `MODEL_MAPPING`。

## 功能特性

- **流式支持** — 完整的 SSE 流式响应，逐 token 推送
- **工具调用** — 双向翻译 function calling / tool_use，支持流式增量
- **Thinking 块** — OpenAI `reasoning_content` 自动转换为 Anthropic `thinking` 内容块
- **速率限制** — 每 IP 每分钟 60 次请求
- **自动重试** — 非流式请求失败自动重试（指数退避）
- **结构化日志** — JSON 格式日志输出到 stderr
- **CORS** — 全开放跨域，浏览器客户端可直接调用
- **零依赖** — 仅使用 Bun 内置 API，无第三方运行时依赖

## 开发

```bash
# 运行测试
bun test

# 监听模式
bun test --watch

# 运行集成测试（需要代理先启动）
RUN_INTEGRATION=1 bun test
```

## 项目结构

```
src/
├── types.ts       # Anthropic / OpenAI API 类型定义
├── translate.ts   # 请求/响应格式双向翻译
├── client.ts      # OpenCode Go API HTTP 客户端（重试、超时、健康检查）
├── stream.ts      # SSE 流式翻译：OpenAI 增量 → Anthropic 事件
└── server.ts      # HTTP 服务入口（路由、鉴权、速率限制）
test/
├── translate.test.ts   # 翻译逻辑单元测试
├── stream.test.ts      # 流式解析单元测试
└── server.test.ts      # 集成测试
docs/superpowers/
├── specs/   # 设计规格文档
└── plans/   # 实现计划
```

## License

MIT
