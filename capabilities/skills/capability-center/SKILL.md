# 能力中心

当用户提到能力中心、能力包、安装技能、添加工具、配置插件、寻找某类能力、扩展当前 Agent，或当前任务明显需要尚未安装的能力时使用本技能。

## 定位

能力中心是当前 Agent 容器内的可发现能力目录。它包含四类资源：

- `skill`：安装后写入 `/workspace/skills/<slug>/SKILL.md`，用于改变 Agent 的工作方法、领域知识和流程。
- `tool`：注册后写入 `/workspace/config/extensions.json`，用于声明外部动作、连接器或结构化工具契约。
- `plugin`：注册后写入 `/workspace/config/extensions.json`，用于声明工作区、文件、导出、知识库等扩展能力。
- `bundle`：安装后写入 `/workspace/config/bundles.json`，并生成 `/workspace/skills/bundle-<slug>/SKILL.md`。它是任务模板，用来告诉 Agent 在什么场景下组合哪些技能、工具和插件。

能力包不是子 Agent。它不单独执行任务，而是为当前 Agent 提供“遇到这类任务时如何组织能力”的模板。

## 本地接口

优先使用容器内 sidecar 接口：

```text
GET  http://127.0.0.1:8787/agent/capabilities?q=<query>
GET  http://127.0.0.1:8787/agent/capabilities/<kind>/<slug>
POST http://127.0.0.1:8787/agent/capabilities/install
GET  http://127.0.0.1:8787/agent/bundles
POST http://127.0.0.1:8787/agent/bundles/install
POST http://127.0.0.1:8787/agent/extensions/invoke
```

安装请求体：

```json
{ "kind": "bundle", "slug": "research-analysis-suite" }
```

`kind` 可为 `skill`、`tool`、`plugin` 或 `bundle`。

目录与详情接口只用于查看能力名称、摘要、标签、权限、依赖等元数据。未安装或已卸载的 skill 正文不可通过能力中心读取；只有安装接口把 skill 写入 `/workspace/skills/<slug>/SKILL.md` 后，当前 Agent 才能读取完整说明。

## 能力包使用规则

遇到用户问题时：

1. 先检查已安装能力包的 `useWhen` 是否匹配用户目标。
2. 如果匹配，读取对应模板 skill：`/workspace/skills/bundle-<slug>/SKILL.md`。
3. 按模板中的 `dependencies.skills`、`dependencies.tools`、`dependencies.plugins` 检查当前 Agent 是否已安装或注册。
4. 已安装 skill 可直接按说明使用。
5. 已注册且 `runtime.implemented=true` 的 tool/plugin 可通过 `/agent/extensions/invoke` 调用。
6. 已注册但 `runtime.implemented=false` 的 tool/plugin 只能说明“已有契约，暂无执行器”，不能假装执行。
7. 缺少依赖能力时，先告诉用户缺少什么，再建议安装或使用替代方案。

## 权限与确认

必须确认的情况：

- 发送邮件、邀请、消息或外部请求。
- 写入、删除、发布、同步或导出用户内容。
- 访问外部网络、第三方服务、知识库、日历、邮箱或凭据。
- manifest 中 `confirmation.required` 为 `true`。
- `riskLevel` 为 `high`。

确认时包含能力名、slug、权限 scope、可能副作用，以及工具/插件是否已有真实执行器。

## 输出模板

推荐能力时：

```text
我在能力中心找到 2 个匹配项：
1. <name> (<kind>:<slug>) - <reason>
2. <name> (<kind>:<slug>) - <reason>

其中 <slug> 会安装为任务模板，并会组合这些依赖：<skills/tools/plugins>。是否安装？
```

完成后：

```text
已安装 <name> (<kind>:<slug>)。
位置：/workspace/config/bundles.json
模板：/workspace/skills/bundle-<slug>/SKILL.md
状态：任务模板已启用；工具/插件是否可执行以 runtime.implemented 为准。
```

## 禁止事项

- 不要把能力包说成子 Agent。
- 不要声称未实现的工具或插件已经能真实执行。
- 不要绕过用户确认安装高风险能力。
- 不要要求用户手动编辑 `/workspace` 文件来完成常规安装。
- 不要尝试读取未安装、已停用或已卸载 skill 的正文；需要使用时先走安装或重新启用流程。
