# 能力开发规范

这个目录存放玄知能力中心的内置能力定义，面向开发者维护，不直接展示为前端页面内容。前端能力中心只通过后端 catalog API 读取 `skills/`、`tools/`、`plugins/`、`bundles/` 下的能力条目。

当前架构语义是：每个 Agent 拥有独立容器、独立 sidecar、独立 workspace volume。安装或注册能力时，只影响当前 Agent，不存在共享 sidecar。

## 目录约定

```text
capabilities/
  skills/<slug>/SKILL.md
  skills/<slug>/skill.json
  tools/<slug>/tool.json
  tools/<slug>/README.md
  plugins/<slug>/plugin.json
  plugins/<slug>/README.md
  bundles/<slug>/bundle.json
  bundles/<slug>/README.md
```

`<slug>` 使用小写字母、数字和短横线，例如 `pdf-document-digest`。如果 manifest 没有显式 `slug`，系统会用目录名归一化生成；为了可迁移和可引用，新增能力必须显式写 `slug`。

## 能力类型

### Skill

Skill 是写入 Agent 上下文的行为说明、工作方法或判断规则。适合定义「Agent 应该如何做一类任务」，例如代码审查、论文阅读、合同风险审阅。

必需文件：

```text
capabilities/skills/<slug>/SKILL.md
capabilities/skills/<slug>/skill.json
```

`skill.json` 示例：

```json
{
  "slug": "example-review-assistant",
  "name": "示例审查助手",
  "version": "1.0.0",
  "category": "development",
  "summary": "用于审查某类输入并输出结构化结论。",
  "description": "当用户需要检查需求、代码、文档或风险点时使用。",
  "tags": ["开发", "审查", "质量"],
  "riskLevel": "medium",
  "allowedRoles": ["user", "admin"]
}
```

`SKILL.md` 写实际行为规范。它应该说明触发场景、工作步骤、输出格式、限制条件和需要用户确认的动作。不要在 `SKILL.md` 里写和当前架构冲突的旧线内容，例如共享 sidecar、全局安装路径或跨 Agent 共享状态。

当前 Skill 分类只接受这些值：

```text
bundle
crypto
research
email
productivity
document
data
development
system
```

未知分类会被后端兜底为 `productivity`。新增分类前，要先同步后端类型、前端标签和筛选逻辑。

### Tool

Tool 是 Agent 运行时可调用的具体能力入口，适合定义明确输入、输出和权限边界的操作，例如读取表格、搜索网页、处理日程。

必需文件：

```text
capabilities/tools/<slug>/tool.json
```

建议同时提供：

```text
capabilities/tools/<slug>/README.md
```

`tool.json` 示例：

```json
{
  "slug": "example-table-tool",
  "name": "示例表格工具",
  "version": "0.1.0",
  "summary": "读取用户授权的表格并返回质量摘要。",
  "description": "用于字段识别、缺失值统计和基础分布分析。",
  "tags": ["表格", "CSV", "数据"],
  "entry": "table.example",
  "inputSchema": {
    "type": "object",
    "properties": {
      "path": { "type": "string" }
    },
    "required": ["path"]
  },
  "outputSchema": {
    "type": "object",
    "properties": {
      "ok": { "type": "boolean" },
      "summary": { "type": "string" }
    },
    "required": ["ok"]
  },
  "permissions": [
    {
      "scope": "files.read",
      "reason": "Read user-authorized files.",
      "required": true
    }
  ],
  "confirmation": {
    "required": false,
    "riskLevel": "low",
    "reason": "Read-only analysis.",
    "actions": ["table.example"]
  },
  "runtime": {
    "executor": "sidecar",
    "implemented": true,
    "entrypoint": "table.example"
  }
}
```

Tool 必须把权限写清楚。凡是会读写文件、访问网络、发送消息、调用外部服务、写入工作区或修改远端状态的能力，都要在 `permissions` 和 `confirmation` 里说明。没有真实 runtime 实现时，`runtime.implemented` 必须是 `false`，避免前端和 Agent 误以为可直接调用。

### Plugin

Plugin 是更大的运行时扩展或集成入口，适合封装连接器、产物系统、同步器或外部平台适配。它和 Tool 使用相同的 manifest 结构，但放在 `plugins/` 下，文件名为 `plugin.json`。

必需文件：

```text
capabilities/plugins/<slug>/plugin.json
```

建议同时提供：

```text
capabilities/plugins/<slug>/README.md
```

`plugin.json` 示例：

```json
{
  "slug": "example-sync-plugin",
  "name": "示例同步插件",
  "version": "1.0.0",
  "summary": "把 Agent 生成的产物同步到指定系统。",
  "description": "用于产物登记、预览和版本追踪。",
  "tags": ["产物", "同步", "文件空间"],
  "entry": "plugins/example-sync",
  "permissions": [
    {
      "scope": "workspace.read",
      "reason": "Read generated files from the current Agent workspace.",
      "required": true
    },
    {
      "scope": "file-space.write",
      "reason": "Register files into the platform file space.",
      "required": true
    }
  ],
  "confirmation": {
    "required": false,
    "riskLevel": "medium",
    "reason": "Generated files may be copied into another platform area.",
    "actions": ["artifact.register"]
  },
  "runtime": {
    "executor": "planned",
    "implemented": false,
    "entrypoint": "plugins/example-sync"
  }
}
```

Plugin 不应该绕过当前 Agent 的隔离边界。涉及宿主机服务、Docker、systemd、全局 npm 包或外部凭据时，必须设计为显式配置和显式授权，不允许默认修改宿主机已有服务。

### Bundle

Bundle 是能力包模板，用来把多个 skills、tools 和 plugins 组合成一个任务场景。它不替代单个能力的 manifest；安装能力包时，系统会把模板登记到当前 Agent，并尽量同步它声明的依赖。

必需文件：

```text
capabilities/bundles/<slug>/bundle.json
```

`bundle.json` 示例：

```json
{
  "slug": "example-delivery-suite",
  "name": "示例交付能力包",
  "version": "1.0.0",
  "category": "development",
  "summary": "面向开发交付的组合模板。",
  "description": "适合需求拆解、代码审查、测试计划和交付说明。",
  "tags": ["开发", "交付", "测试"],
  "useWhen": [
    "用户要求实现、修复或评审代码。",
    "用户需要把需求拆成可执行计划。"
  ],
  "dependencies": {
    "skills": ["complex-task-orchestrator", "code-review-companion"],
    "tools": ["table-profiler"],
    "plugins": ["workspace-artifacts"]
  },
  "workflow": [
    "先确认目标、边界和输入材料。",
    "再按风险优先拆解任务。",
    "最后输出变更摘要和验证方式。"
  ],
  "outputs": [
    "开发计划或审查结论。",
    "测试与验收清单。",
    "交付摘要。"
  ]
}
```

Bundle 的 `dependencies` 必须引用真实存在的 slug。不要把 bundle 当成权限放大器；依赖的 Tool 和 Plugin 仍然要在各自 manifest 中声明权限、确认和 runtime 状态。

当前安装语义：

- 写入当前 Agent 的 `config/bundles.json`，安装一个 `bundle-<slug>` 模板 Skill。
- 对 `dependencies.skills`、`dependencies.tools`、`dependencies.plugins` 中的每一项调用能力中心安装接口。
- 缺失或已停用的 Skill 会写入当前 Agent 的 `/workspace/skills/<slug>/SKILL.md` 和 `/workspace/config/skills.json`，并恢复为启用状态。
- Tool/Plugin 会写入当前 Agent 的 `config/extensions.json`；已停用的扩展会被重新注册为启用状态。
- 已安装且启用、已注册且启用的依赖会跳过，不视为错误。
- 不存在或同步失败的依赖会让能力包安装失败，前端直接提示失败原因。能力包界面不保留“待处理”半状态。

因此，新增 Bundle 时要把 `dependencies` 写准。能力包会把声明的 Tool/Plugin 注册到当前 Agent，但注册不等于真实执行时可以绕过权限；Tool/Plugin 的 `permissions`、`confirmation` 和 `runtime.implemented` 仍然决定运行时能否调用、是否需要用户确认、以及执行器是否真实可用。

## 分类与筛选

能力中心前端目前这样处理分类：

- Skill 使用 `skill.json.category`。
- Bundle 使用 `bundle.json.category`。
- Tool 和 Plugin 当前没有正式 `category` 字段，前端会根据 `kind`、`tags`、`name`、`summary`、`description`、`entry` 做保守推断。

因此新增 Tool 或 Plugin 时，必须在 `tags`、`summary`、`description` 中写出清晰领域词，例如 `邮件`、`表格`、`PDF`、`搜索`、`安全`、`会议`、`知识库`。如果后续要让 Tool/Plugin 支持正式分类，需要同步修改：

```text
apps/api/src/extensions/extensionCatalog.ts
apps/web/src/services/agentApi.ts
apps/web/src/components/assistant/SkillWorkspacePage.tsx
```

“仅显示未加入”的含义：

- Skill：当前 Agent 未安装。
- Tool/Plugin：当前 Agent 未注册。
- Bundle：当前 Agent 未安装该能力包模板。

安装 Bundle 后，前端优先使用 sidecar 返回的完整 `skills`、`extensions` 和 `bundles` 最终状态刷新页面；如果 sidecar 只返回增量，则合并 `installedSkills` 和 `registeredExtensions`。能力包按钮只表达“未启用 / 配置中 / 已启用”：用户点击一次即完成依赖同步，无法同步时安装请求失败并显示具体原因。`runtime.implemented=false` 的扩展属于已注册的预留接口，不阻塞能力包完成状态。

## 移除与卸载

能力中心必须同时支持加入和移除，四类能力的卸载边界不同：

- Skill 停用会把当前 Agent 的 `/workspace/skills/<slug>` 移到 `/workspace/.xuanzhi/disabled-skills/<slug>`，同时在 `/workspace/config/skills.json` 中保留 `enabled: false`。停用后的 Skill 不应继续出现在 OpenClaw 可扫描的活动技能目录里。
- Skill 重新启用会把 `/workspace/.xuanzhi/disabled-skills/<slug>` 移回 `/workspace/skills/<slug>`，并更新 `enabled: true`。
- Skill 卸载会从当前 Agent 的 `/workspace/config/skills.json` 中移除记录，并同时删除 `/workspace/skills/<slug>` 与 `/workspace/.xuanzhi/disabled-skills/<slug>`。
- Tool 和 Plugin 的移除只会从当前 Agent 的 `config/extensions.json` 中删除注册记录，不删除仓库内 `capabilities/tools` 或 `capabilities/plugins` 的源文件。
- Bundle 卸载只会从当前 Agent 的 `config/bundles.json` 中移除能力包记录，并卸载它生成的模板技能 `bundle-<slug>`。
- Bundle 卸载不会自动删除它曾经同步安装或注册的依赖 Skill、Tool、Plugin，因为这些依赖可能被其他能力包或用户手动配置复用。需要清理依赖时，由用户在“我的能力”中逐项卸载或移除。

实现上，启用、停用和删除入口都应走当前 Agent 的 sidecar 接口，而不是直接修改仓库能力目录。仓库里的 `capabilities/**` 是能力目录源，Agent workspace 里的 `config/*.json`、`skills/*` 和 `.xuanzhi/disabled-skills/*` 才是单个 Agent 的启用状态。

## 设计原则

新增能力前，先判断它属于哪种类型：

- 只是指导 Agent 如何工作：用 Skill。
- 有明确输入输出、可被调用执行：用 Tool。
- 是一组运行时集成或平台连接器：用 Plugin。
- 是多个能力的场景组合：用 Bundle。

能力描述必须面向用户任务，而不是内部实现细节。`summary` 用一句话说明价值，`description` 说明适用场景，`tags` 用来帮助搜索和分类。

风险和权限必须保守：

- 只读、无外部副作用通常是 `low`。
- 会写入工作区、复制文件、调用外部服务通常是 `medium`。
- 会发送消息、删除数据、修改远端状态、处理凭据或敏感材料通常是 `high`，并应要求用户确认。

未实现的 runtime 不能包装成已可用能力。可以进入目录作为规划条目，但要设置 `runtime.implemented: false`，并在 README 中说明当前状态。

## 加入能力的流程

1. 选择能力类型，创建对应目录。
2. 编写 manifest，并确保 `slug` 唯一、稳定、可读。
3. Skill 必须补 `SKILL.md`；Tool/Plugin/Bundle 建议补 `README.md`。
4. 如果是 Tool 或 Plugin，写清 `entry`、schema、permissions、confirmation 和 runtime。
5. 如果是 Bundle，检查 `dependencies` 引用的 slug 都存在。
6. 如果 Bundle 依赖 Tool/Plugin，确认其 manifest 中的 permissions、confirmation 和 runtime 状态写清楚，因为能力包配置会把它们注册到当前 Agent。
7. 启动或刷新后端 catalog 后，通过接口确认能力可见。
8. 在前端能力中心确认搜索、分类、安装/注册状态符合预期。
9. 提交前运行检查。

常用检查：

```powershell
corepack pnpm --filter @xuanzhi/web build
corepack pnpm --filter @xuanzhi/web run test:ui-contract
corepack pnpm test:mojibake
```

能力目录被后端扫描，新增条目一般不需要修改前端。只有新增字段、分类、安装语义或状态展示时，才需要同步调整 API 类型和前端组件。

## 外部目录

除了仓库内置目录，后端也会读取这些环境变量指定的外部能力目录：

```text
XUANZHI_SKILL_DIRS
XUANZHI_TOOL_DIRS
XUANZHI_PLUGIN_DIRS
XUANZHI_BUNDLE_DIRS
```

多个目录用逗号分隔。外部目录中的 slug 会覆盖同名内置能力，因此生产环境使用外部目录时要特别注意命名冲突。

## 不要做的事

- 不要把开发者说明写进前端可见文案里。
- 不要在能力说明中记录密码、token、私钥或宿主机登录信息。
- 不要写共享 sidecar、全局 workspace、跨 Agent 共享状态等旧架构描述。
- 不要让未实现的 Tool/Plugin 看起来已经可执行。
- 不要在 Bundle 中引用不存在的能力 slug。
- 不要用宽泛权限代替具体权限说明。
