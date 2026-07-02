# PC 桌面应用与一体机连接设计

更新日期：2026-06-09

## 目标

让用户在 Windows / macOS / Linux 上安装一个“玄知助理”桌面应用，通过这个应用直接连接团队的一体机产品，登录后使用自己的 OpenClaw agent。

桌面应用不是重新实现一套 agent runtime，而是现有 WebUI 的桌面壳：

```text
桌面 App
  -> 连接一体机上的玄知后端
  -> 用户登录玄知账号
  -> 后端按账号找到自己的 OpenClaw agent
  -> 后端连接本机/一体机 OpenClaw Gateway
  -> 用户使用聊天、任务、文件、设置
```

OpenClaw Gateway 仍然只由一体机上的玄知后端连接。普通用户的桌面 App 不直接拿 OpenClaw token，也不直接访问 OpenClaw Gateway。

## 推荐产品形态

### 一体机端

一体机运行：

- OpenClaw Gateway：`127.0.0.1:18789`
- 玄知 API：例如 `0.0.0.0:3000`
- 玄知 Web 静态资源
- 用户账户文件：`/home/lin123/.openclaw/xuanzhi/accounts.json`
- 每个用户对应一个 OpenClaw agent/workspace

### 用户电脑端

PC App 提供：

- 一体机发现/连接
- 登录/注册
- 保存最近连接的一体机
- 加载玄知 WebUI
- 系统托盘
- 本地通知
- 文件拖拽上传
- 自动更新

## 技术选型

### 推荐：Tauri

优点：

- 体积小，适合一体机产品配套客户端。
- 安全边界更严，默认不带完整 Chromium。
- 可以复用现有 Vite React WebUI。
- Rust 后端适合做本机能力：发现设备、托盘、通知、自动更新。

缺点：

- Windows WebView2 依赖。
- 团队需要接受 Rust/Tauri 工具链。

### 备选：Electron

优点：

- Web 技术最熟悉。
- 生态成熟，自动更新、托盘、通知、深链接都成熟。
- 对复杂 WebUI 兼容最好。

缺点：

- 安装包大，内存占用高。
- 安全配置要更小心。

### 不推荐第一阶段：完全原生客户端

不建议用 Qt/.NET/Swift/Kotlin 重写 UI。当前核心价值在 OpenClaw 多用户 agent 工作流，应该复用已经存在的 React WebUI，先把连接和分发跑通。

## 推荐路线

第一版用 Tauri，Electron 作为兼容兜底。

```text
apps/desktop
  -> Tauri shell
  -> 打包 apps/web build
  -> 或加载远程一体机 URL
```

桌面 App 支持两种模式：

| 模式 | 用途 |
|---|---|
| 远程模式 | App 打开一体机上的 `https://box.local`，更新最快 |
| 内置前端模式 | App 内置 WebUI 静态资源，只把 `/api` 指向一体机 |

第一版推荐远程模式，部署和更新都简单。

## 连接一体机设计

### 连接方式

用户打开 PC App 后看到连接页：

```text
连接玄知一体机

[自动发现到的设备]
  玄知一体机 - 办公室
  192.168.3.49

[手动输入]
  https://assistant.local
  http://192.168.3.49:3000

[连接]
```

连接成功后进入登录页。

### 设备发现

优先级：

1. mDNS / Bonjour：`_xuanzhi._tcp.local`
2. 局域网历史地址探测
3. 手动输入 URL
4. Tailscale MagicDNS
5. 企业部署固定域名

一体机后端提供发现信息：

```text
GET /.well-known/xuanzhi-device
```

返回：

```json
{
  "name": "玄知一体机",
  "deviceId": "box_xxx",
  "version": "0.1.0",
  "apiBaseUrl": "https://assistant.local",
  "gateway": {
    "status": "connected",
    "openclawVersion": "2026.6.1"
  }
}
```

### 首次信任

如果用户连接的是局域网 HTTP 地址，应明确提示：

- 这是未加密连接。
- 只建议在可信局域网使用。
- 正式部署建议 HTTPS/Tailscale/Cloudflare Tunnel。

PC App 保存用户信任过的设备：

```text
deviceId
baseUrl
displayName
lastConnectedAt
tlsFingerprint 可选
```

## 登录与 Agent 访问

登录仍走玄知账号：

```text
PC App
  -> POST {baseUrl}/api/auth/login
  -> 获取玄知 token/cookie
  -> GET /api/auth/me
  -> 返回当前用户 + 当前用户 agent
  -> 进入工作台
```

普通用户只能看到自己的 agent：

- Alice 登录只看到 Alice 的 agent。
- Bob 登录只看到 Bob 的 agent。
- `main` 登录看到自己的 agent，并额外看到团队管理。

桌面 App 不允许用户在登录页选择 OpenClaw agent。

## 桌面 App 信息架构

### 启动流程

```text
启动 App
  -> 如果有最近设备
      -> 探测 /api/gateway/status
      -> 在线则加载工作台
      -> 离线则进入连接页
  -> 如果没有最近设备
      -> 进入连接页
```

### 顶层页面

1. 连接页
2. 登录页
3. 我的助理工作台
4. 设置
5. 管理员团队页

### 桌面专属能力

- 系统托盘：显示连接状态、打开主窗口、退出。
- 桌面通知：任务完成、需要审批、执行失败。
- 文件拖拽：拖到聊天框作为上下文文件。
- 深链接：`xuanzhi://open?task=...`
- 下载目录：保存 agent 生成文件。
- 自动更新：检查新版本桌面壳。

## 安全边界

### 不做什么

- 不在 PC App 中保存 OpenClaw Gateway token。
- 不让 PC App 直接调用 `ws://127.0.0.1:18789`，除非是管理员调试模式。
- 不把用户输入的 `gatewayAgentId` 传给后端。
- 不在 App 本地长期保存聊天内容。

### 必做什么

- App 只保存玄知登录态。
- 登录态优先使用 httpOnly secure cookie；如果远程模式受限，可使用系统 keychain 保存 token。
- 所有 API 都由玄知后端按当前用户校验资源所有权。
- 自动更新必须校验签名。
- 文件上传限制大小和类型。
- 外部链接默认用系统浏览器打开。

## 与 PWA / 手机 Web 的关系

三端共用同一套架构：

```text
React WebUI
  -> 手机浏览器
  -> PWA
  -> PC Desktop WebView
```

差异只在壳层能力：

| 能力 | 手机 Web | PWA | PC App |
|---|---|---|---|
| 登录访问自己的 agent | 支持 | 支持 | 支持 |
| 添加到桌面 | 部分支持 | 支持 | 原生安装 |
| 本地通知 | 受限 | 支持 Web Push | 支持系统通知 |
| 文件拖拽 | 部分支持 | 部分支持 | 强支持 |
| 自动发现一体机 | 弱 | 弱 | 强 |
| 系统托盘 | 不支持 | 不支持 | 支持 |
| 自动更新 | Web 发布 | Web 发布 | App 壳更新 |

## 实施方案

### P0：远程桌面壳

目标：最快得到可安装 PC App。

实现：

- 新增 `apps/desktop`。
- 使用 Tauri 创建桌面壳。
- 启动时打开连接页。
- 连接页保存 `baseUrl`。
- WebView 加载 `${baseUrl}`。
- 复用现有 WebUI 登录和工作台。

优点：

- 改动小。
- WebUI 更新无需 App 发版。

限制：

- 离线不可用。
- WebUI 依赖一体机服务在线。

### P1：内置前端 + 远程 API

目标：App 启动更稳定，页面资源不依赖网络。

实现：

- `pnpm --filter @xuanzhi/web build`
- Tauri 打包 `apps/web/dist`
- App 设置 API base URL 指向一体机。
- 前端 `apiClient` 支持运行时 base URL。

需要新增：

```text
window.__XUANZHI_API_BASE_URL__
```

或在桌面壳注入配置。

### P2：桌面能力增强

- 系统托盘。
- 通知。
- 拖拽上传。
- 深链接。
- 自动更新。
- 多一体机切换。

## 后端需要支持

### 设备信息接口

```text
GET /.well-known/xuanzhi-device
GET /api/device/info
```

返回：

- 一体机名称
- deviceId
- 玄知版本
- OpenClaw 连接状态
- 是否允许注册
- 是否需要 HTTPS

### CORS / 同源

远程桌面壳加载 `https://box.local` 时不需要 CORS。

内置前端访问远程 API 时需要：

- 允许 App origin。
- 或使用 Tauri IPC 代理请求，避免浏览器 CORS。

推荐 P1 使用 Tauri 本地代理：

```text
WebUI fetch('/api/...')
  -> Tauri custom protocol / local proxy
  -> https://box.local/api/...
```

### 登录态

若使用远程 WebUI，cookie 属于一体机域名。

若使用内置前端，推荐：

- 后端继续支持 Bearer token。
- 桌面壳把 token 存系统 keychain。
- 前端运行时从桌面壳读取 token。

第一版可以继续 localStorage，生产版迁移 keychain/cookie。

## 项目结构建议

```text
apps/
  api/
  web/
  desktop/
    package.json
    src-tauri/
      tauri.conf.json
      src/main.rs
    src/
      desktopBridge.ts
      connectionStore.ts
```

根脚本：

```json
{
  "desktop:dev": "pnpm --filter @xuanzhi/desktop dev",
  "desktop:build": "pnpm --filter @xuanzhi/desktop build"
}
```

## UI 设计

### 连接页

桌面 App 第一个原生感页面应该是“连接一体机”，不是 OpenClaw 配置页。

组件：

- 产品 Logo
- 自动发现列表
- 手动地址输入
- 最近连接
- 连接状态
- 高级设置折叠区

高级设置：

- 忽略 TLS 证书错误：仅开发模式
- 使用代理
- 清除本地登录态

### App 顶栏

桌面端可增加原生感顶栏：

- 当前一体机名称
- 连接状态
- 当前用户
- 打开开发日志
- 退出登录

### 管理员视图

`main` 用户在 PC App 中最适合做运维：

- 一体机状态
- OpenClaw Gateway 状态
- 用户/agent 绑定
- 正在运行任务
- 重建/同步 agent

## 生产打包

### Windows

- `.msi` 或 `.exe`
- 代码签名
- 安装 WebView2 runtime 检查
- 自动更新通道

### macOS

- `.dmg`
- notarization
- universal build

### Linux

- AppImage / deb
- 局域网部署可先只支持 AppImage

## 验收标准

1. 用户安装 PC App 后能打开连接页。
2. App 能自动发现或手动连接一体机。
3. 连接成功后能显示登录页。
4. Alice 登录后只看到 Alice 的 agent。
5. Bob 登录后只看到 Bob 的 agent。
6. `main` 登录后能进入团队管理。
7. Alice 可以从 PC App 发起任务，后端派发到 Alice 的 OpenClaw agent。
8. App 断开一体机时显示明确的重连状态。
9. App 不保存 OpenClaw Gateway token。
10. 退出登录后，本机不能通过返回/刷新看到上一位用户内容。

## 建议优先级

第一步做 **Tauri 远程壳**：

- 实现成本最低。
- 直接复用现在 WebUI。
- 一体机端更新 WebUI 后所有 PC App 自动使用新版本。
- 能快速验证“下载安装到电脑 -> 连接一体机 -> 登录自己的 agent”这个产品闭环。

等移动端/PWA和多人 agent 工作流稳定后，再做内置前端、系统通知、拖拽上传和自动更新。
