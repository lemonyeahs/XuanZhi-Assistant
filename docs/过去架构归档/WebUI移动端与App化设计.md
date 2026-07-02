# WebUI 移动端与 App 化设计

更新日期：2026-06-09

## 目标

让玄知 WebUI 同时满足三种访问方式：

1. **手机浏览器直接访问**：用户打开一个 HTTPS 地址，登录后访问自己的 agent。
2. **PWA 安装到手机桌面**：像 App 一样从桌面图标启动，复用 WebUI。
3. **原生 App 壳**：后续用 Capacitor/Tauri Mobile/React Native WebView 封装，仍然复用现有 React 前端和玄知后端。

第一阶段优先做 PWA，因为它最符合当前技术栈：现有项目是 Vite + React + Fastify API，已经有移动端响应式 CSS 基础，但还没有 manifest、service worker 和安装体验。

## 产品形态

```text
手机用户
  -> HTTPS 域名 / 局域网 HTTPS 地址
  -> 玄知 WebUI
  -> 用户名/密码登录
  -> 玄知后端鉴权
  -> 后端按 userId 找到自己的 agent
  -> 后端调用 OpenClaw Gateway
  -> 用户看到自己的聊天、任务、文件、设置
```

手机端不直接连接 OpenClaw Gateway，不暴露 OpenClaw token，不让用户选择 Gateway agent。所有权限隔离都在玄知后端完成。

## 推荐路线

### 阶段一：移动 Web

目标：任何手机浏览器都可以访问。

要求：

- 部署一个外部可访问的 HTTPS 地址。
- 前端构建后由 API 服务或 Nginx/Caddy 托管。
- API 同源，避免移动端 CORS 和 Cookie/SSE 问题。
- 登录后只加载当前用户 agent。
- SSE 使用当前 token 连接当前 task stream。

适合：

- 内测
- 小团队局域网
- Tailscale/Zero Trust 私有访问

### 阶段二：PWA

目标：手机可以“添加到主屏幕”，打开后像 App。

需要新增：

- `public/manifest.webmanifest`
- App icons：192x192、512x512、maskable icon
- `theme-color`
- `apple-mobile-web-app-capable`
- `apple-touch-icon`
- service worker
- 离线页
- 新版本更新提示

PWA 只缓存前端静态资源，不缓存私密聊天内容。聊天、文件、任务都在线读取。

### 阶段三：原生 App 壳

目标：应用商店分发或企业内部分发。

推荐方案：

- 首选 Capacitor：最少改动，直接封装现有 Vite React。
- iOS/Android 都打开同一套 WebUI。
- App 壳负责深链接、通知、文件选择、相机/相册、分享菜单。
- 鉴权仍走玄知后端。

不建议第一阶段直接重写 React Native。当前产品还在验证 OpenClaw 多用户/agent 工作流，先复用 WebUI 更稳。

## 网络与部署

### 推荐部署结构

```text
手机浏览器 / PWA / App WebView
  -> https://assistant.example.com
  -> Caddy / Nginx / Cloudflare Tunnel / Tailscale Serve
  -> 玄知 Web 静态资源
  -> /api/* 反代到 Fastify API :3000
  -> OpenClaw Gateway ws://127.0.0.1:18789
```

OpenClaw Gateway 只监听本机或内网，玄知 API 是唯一对外入口。

### 局域网部署

适合家庭/办公室：

```text
http://192.168.x.x:3000
```

但移动端强烈建议 HTTPS，否则：

- PWA 安装能力受限。
- service worker 不能启用。
- 未来语音、通知、剪贴板能力受限。

### 私有 HTTPS 方案

优先级：

1. Tailscale Serve：小团队最省事。
2. Cloudflare Tunnel：适合外网访问。
3. Caddy 自动证书：适合有域名和公网 IP。
4. Nginx + Let's Encrypt：传统生产方案。

## 鉴权设计

### 当前状态

前端把 token 存在 `localStorage`：

```text
xuanzhi.auth.token
```

SSE 因原生 EventSource 不能设置 Authorization header，当前通过 query token：

```text
/api/tasks/:taskId/stream?token=<token>
```

这对 MVP 可用，但手机端和外网访问时要加强。

### 推荐 P0

- token 增加过期时间。
- 后端重启后允许用户重新登录恢复。
- SSE token 只允许访问自己 task。
- 登出时关闭 SSE，清理本地状态。
- `localStorage` 中只存玄知 token，不存 OpenClaw token。

### 推荐 P1

改成 httpOnly secure cookie：

- 登录后后端设置 `Set-Cookie: xuanzhi_session=...; HttpOnly; Secure; SameSite=Lax`
- API 自动带 cookie。
- SSE 不再需要 query token。
- PWA/WebView 更安全。

如果仍需要 query token，应使用短期 stream token：

```text
POST /api/tasks/:taskId/stream-token
GET /api/tasks/:taskId/stream?streamToken=...
```

stream token 只对单个 task 有效，短时间过期。

## 手机端信息架构

桌面端可以保留侧栏 + 主工作区；手机端应变成底部导航。

### 手机底部导航

```text
聊天
任务
文件
我的
```

管理员 `main` 额外显示：

```text
团队
```

### 页面设计

#### 登录页

手机首屏：

- 玄知 Logo
- Gateway 状态
- 用户名
- 密码
- 登录按钮
- 新用户入口

不展示 agent、workspace、OpenClaw 配置。

#### 首次配置页

移动端使用单列步骤：

1. 你的助理叫什么
2. 你是谁
3. 它该怎么帮你
4. 创建完成

每一步最多 3 个输入项，避免手机表单过长。

#### 聊天页

手机优先体验：

- 顶部显示当前 agent 名称和在线状态。
- 消息区全屏。
- Composer 固定底部，避开键盘和 safe area。
- 工具执行步骤默认折叠。
- 文件、审批、代码块使用底部抽屉。
- 长消息支持“收起/展开”。

#### 任务页

任务页是 session 列表的产品化视图：

- 运行中
- 最近
- 已完成
- 失败/需处理

每个任务显示状态、最后回复摘要、更新时间。

#### 文件页

移动端先做轻量能力：

- 查看文件
- 搜索文件
- 发送给当前对话作为上下文
- 下载

上传、重命名、移动文件可以第二阶段做。

#### 我的页

包含：

- 当前账号
- 当前 agent
- agent profile 设置
- 连接状态
- 通知设置
- 退出登录

## PWA 实现清单

### 文件结构

```text
apps/web/public/
  manifest.webmanifest
  icons/
    icon-192.png
    icon-512.png
    icon-maskable-512.png
  offline.html

apps/web/src/
  pwa/
    registerServiceWorker.ts
```

### manifest

建议字段：

```json
{
  "name": "玄知助理",
  "short_name": "玄知",
  "description": "小团队 OpenClaw 助手工作台",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "portrait",
  "theme_color": "#f7f4ee",
  "background_color": "#f7f4ee",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

### index.html

需要增加：

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#f7f4ee" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="default" />
<meta name="apple-mobile-web-app-title" content="玄知" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/icons/icon-192.png" />
```

### Service Worker 策略

缓存：

- HTML shell
- JS/CSS/assets
- icon
- offline page

不缓存：

- `/api/*`
- SSE stream
- 用户聊天内容
- 文件内容

网络策略：

| 资源 | 策略 |
---|---|
| 静态资源 | cache-first |
| HTML shell | network-first fallback cache |
| `/api/*` | network-only |
| `/api/tasks/:id/stream` | network-only |
| 文件下载 | network-only，后续可按用户主动离线保存 |

## App 壳设计

### Capacitor 路线

新增：

```text
apps/mobile/
  capacitor.config.ts
  android/
  ios/
```

构建流程：

```text
pnpm --filter @xuanzhi/web build
capacitor sync
open android studio / xcode
```

App WebView 加载方式有两种：

1. 加载远程地址：`https://assistant.example.com`
2. 打包静态前端，本地 WebView 访问远程 API

推荐第一版使用远程地址，更新最快，不需要每次发版。

### App 能力分阶段

P0：

- 登录
- 聊天
- 任务
- 文件查看

P1：

- 推送通知
- 文件上传
- 分享到玄知
- 相册/相机

P2：

- 离线草稿
- 生物识别解锁
- 多团队切换

## 后端需要补的能力

### 静态资源托管

生产环境建议 Fastify 同时托管 Web build：

```text
GET /
GET /assets/*
GET /manifest.webmanifest
GET /icons/*
GET /offline.html
```

也可以交给 Caddy/Nginx。

### 移动端会话

新增字段：

```text
AuthSession
  userAgent
  createdAt
  expiresAt
  lastSeenAt
  deviceName
```

新增接口：

```text
GET /api/auth/sessions
DELETE /api/auth/sessions/:id
```

用户可以在“我的 -> 已登录设备”里踢掉旧手机。

### 推送通知

PWA Web Push 或 App Push 都需要后端保存订阅：

```text
POST /api/notifications/subscribe
DELETE /api/notifications/subscribe
```

触发场景：

- agent 完成长任务
- 需要审批
- 任务失败
- 管理员通知

## 移动端安全边界

- OpenClaw Gateway 不直接暴露给手机。
- 手机只访问玄知 API。
- 普通用户永远不能传 `userId` 访问资源。
- 普通用户永远不能传任意 `gatewayAgentId`。
- 所有文件、任务、消息、审批都按 token 所属用户过滤。
- App/PWA 不保存 OpenClaw token。
- query token 只作为 MVP，后续改 httpOnly cookie 或短期 stream token。
- HTTPS 是正式移动访问的硬要求。

## 当前项目状态

已有基础：

- Vite + React，适合 PWA。
- `index.html` 已有 viewport。
- 已有 `responsive.css` 和 assistant 移动端样式。
- 登录页已经按用户名登录，不让用户选 agent。
- 登录后按当前用户加载 agent。
- SSE 已支持移动浏览器能用的 EventSource。

缺口：

- 没有 manifest。
- 没有 service worker。
- 没有 App icon 资源。
- 没有离线页。
- token 仍在 `localStorage`，外网移动端安全性一般。
- SSE 仍通过 query token。
- 手机端底部导航还不够明确，现有桌面侧栏需要进一步移动化。
- 没有推送通知。
- 没有已登录设备管理。

## 实施优先级

### P0：手机浏览器可用

- 部署 HTTPS。
- 确保 `/api` 与前端同源。
- 完成登录、注册、首次配置、聊天、任务列表的手机布局验收。
- 修复移动键盘遮挡 composer、safe area、长消息溢出。

### P1：PWA

- 增加 manifest、icons、theme color。
- 增加 service worker。
- 增加离线页。
- 增加“安装到主屏幕”提示。
- 增加新版本刷新提示。

### P2：安全增强

- token 改 httpOnly secure cookie。
- SSE 改 cookie 或短期 stream token。
- 增加登录设备管理。
- 增加用户禁用后强制 token 失效。

### P3：App 壳

- 引入 Capacitor。
- 封装 Android/iOS。
- 支持推送通知。
- 支持系统分享、文件选择、相机相册。

## 验收标准

1. 手机浏览器打开 HTTPS 地址能看到登录页。
2. Alice 登录后只看到 Alice 的 agent。
3. Bob 登录后只看到 Bob 的 agent。
4. Alice 和 Bob 可同时在手机端发消息，分别进入各自 OpenClaw agent。
5. iPhone Safari 和 Android Chrome 可添加到主屏幕。
6. PWA 启动后显示独立窗口，不像普通网页标签。
7. 断网时显示离线页，不显示白屏。
8. API 和 SSE 不缓存用户隐私内容。
9. 登出后返回登录页，浏览器后退不能看到上一位用户聊天内容。
10. 管理员 `main` 在手机端可以进入团队管理页查看用户和 agent 状态。
