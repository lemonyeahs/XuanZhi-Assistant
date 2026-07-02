# OpenClaw 标准 Plugin 开发与调用规范

更新时间：2026-06-09

适用版本：本文按 OpenClaw 官方文档与本机 OpenClaw `2026.6.1` 校准。

本文只讨论如何开发一个标准、通用、可被 OpenClaw 正确发现、校验、加载、暴露并调用的 plugin。

## 1. 插件的正确心智模型

一个 OpenClaw plugin 不是“随便放一个 JS 文件”。它至少有三层契约：

```text
openclaw.plugin.json
  -> 冷元数据
  -> OpenClaw 不执行插件代码也能发现、校验、归因能力

package.json#openclaw
  -> 运行入口
  -> 告诉 OpenClaw 去哪里加载 runtime entry

plugin runtime
  -> 实际注册能力
  -> register tools / hooks / providers / channels / commands
```

最重要的原则：

- manifest 声明“我拥有哪些能力”。
- runtime 实现“这些能力怎么执行”。
- manifest 和 runtime 必须一致。
- 不能依赖 OpenClaw 执行 runtime 来补齐缺失 manifest。

## 2. OpenClaw 如何调用一个工具插件

标准调用链：

```text
安装插件
  -> OpenClaw 读取 package.json
  -> OpenClaw 读取 openclaw.plugin.json
  -> 校验 configSchema / contracts / metadata
  -> 插件启用
  -> Gateway 加载 runtime entry
  -> runtime 注册 tool
  -> OpenClaw 根据策略决定 tool 是否暴露给模型
  -> 模型选择 tool
  -> OpenClaw 校验参数 schema
  -> 调用 tool execute / factory tool
  -> 工具返回 AgentToolResult 或 JSON/string
  -> OpenClaw 把结果写入本轮上下文与工具轨迹
```

工具能被调用，通常必须同时满足：

1. 插件已安装。
2. 插件已启用。
3. manifest 存在且合法。
4. `contracts.tools` 包含工具名。
5. runtime entry 存在且可加载。
6. runtime 注册同名工具。
7. 工具未被策略禁止。
8. optional 工具已被 allowlist。
9. 参数 schema 合法。
10. Gateway 已重启或刷新插件注册表。

## 3. 选择插件形态

| 形态 | 用途 | 推荐入口 |
|---|---|---|
| Tool Plugin | 固定工具集合 | `defineToolPlugin` |
| Advanced Plugin | 工具 + hook / provider / command / RPC 等混合能力 | `definePluginEntry` |
| Channel Plugin | 消息渠道 | `defineChannelPluginEntry` |
| Setup Entry | 轻量 setup/runtime setup | `defineSetupPluginEntry` |

如果只是让 agent 调用一组固定工具，优先使用 `defineToolPlugin`。

只有以下情况才使用 `definePluginEntry`：

- 工具名动态生成。
- 同时注册多类能力。
- 需要 hook。
- 需要 Gateway HTTP route 或 Gateway RPC method。
- 需要 provider/channel/service。
- 需要根据 registration mode 做不同注册。

## 4. 标准目录结构

```text
openclaw-plugin-example/
  package.json
  openclaw.plugin.json
  README.md
  tsconfig.json
  src/
    index.ts
    index.test.ts
  dist/
    index.js
    index.d.ts
```

发布包至少包含：

```text
dist/
openclaw.plugin.json
package.json
README.md
```

发布包不要依赖 TypeScript runtime。正式安装时 runtime entry 应指向构建后的 JS。

## 5. 推荐创建方式

本机 OpenClaw `2026.6.1` 支持：

```bash
openclaw plugins init <id> --directory ./openclaw-plugin-example --name "Example Tools"
```

生成后再按插件需求修改：

- `src/index.ts`
- `package.json`
- `openclaw.plugin.json`
- `README.md`
- tests

如果不用脚手架，也可以手写，但必须满足本文后续契约。

## 6. package.json 标准

推荐格式：

```json
{
  "name": "openclaw-plugin-example",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "files": [
    "dist",
    "openclaw.plugin.json",
    "README.md",
    "package.json"
  ],
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "plugin:build": "openclaw plugins build --root . --entry ./dist/index.js",
    "plugin:validate": "openclaw plugins validate --root . --entry ./dist/index.js",
    "plugin:check": "openclaw plugins build --root . --entry ./dist/index.js --check",
    "test": "vitest run"
  },
  "dependencies": {
    "typebox": "^1.1.39"
  },
  "peerDependencies": {
    "openclaw": ">=2026.5.17"
  },
  "openclaw": {
    "extensions": [
      "./src/index.ts"
    ],
    "runtimeExtensions": [
      "./dist/index.js"
    ],
    "compat": {
      "pluginApi": ">=2026.5.17",
      "minGatewayVersion": "2026.5.17"
    }
  }
}
```

说明：

- `extensions` 可用于源码开发或 git checkout 开发。
- `runtimeExtensions` 用于已安装包的构建后 JS，正式包优先使用它。
- 如果只保留一个入口，至少保证 `openclaw.extensions` 指向可加载的构建后 JS。
- 所有 entry path 必须留在插件包目录内，不能逃逸到包外。
- `typebox` 是 runtime 依赖，因为工具 schema 会在 runtime 被 import。

简化发布版也可使用：

```json
{
  "openclaw": {
    "extensions": [
      "./dist/index.js"
    ]
  }
}
```

但更推荐显式声明 `runtimeExtensions`。

## 7. openclaw.plugin.json 标准

每个原生 OpenClaw plugin 必须有：

```text
openclaw.plugin.json
```

manifest 是冷元数据，用于插件发现、配置校验、UI 提示、能力归因和工具发现。

最小工具插件示例：

```json
{
  "id": "example-tools",
  "name": "Example Tools",
  "description": "Example OpenClaw tool plugin.",
  "version": "0.1.0",
  "activation": {
    "onStartup": true
  },
  "configSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {}
  },
  "contracts": {
    "tools": [
      "example_echo"
    ]
  }
}
```

带配置和 optional tool 示例：

```json
{
  "id": "example-api-tools",
  "name": "Example API Tools",
  "description": "Tools that call an external API.",
  "version": "0.1.0",
  "activation": {
    "onStartup": true
  },
  "configSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "baseUrl": {
        "type": "string",
        "description": "API base URL"
      },
      "apiKey": {
        "type": "string",
        "description": "API key"
      }
    },
    "required": [
      "baseUrl"
    ]
  },
  "uiHints": {
    "apiKey": {
      "label": "API key",
      "sensitive": true
    }
  },
  "contracts": {
    "tools": [
      "example_api_lookup"
    ]
  },
  "toolMetadata": {
    "example_api_lookup": {
      "optional": true
    }
  }
}
```

硬性要求：

- `id` 稳定。
- `configSchema` 必须存在。
- 无配置时也使用严格空对象 schema。
- 配置 schema 推荐 `additionalProperties: false`。
- 所有 runtime 注册的工具必须出现在 `contracts.tools`。
- optional 工具必须在 `toolMetadata` 中保持一致。
- 敏感配置字段必须在 `uiHints` 中标注 `sensitive: true`。

不要把这些放进 manifest：

- runtime entry。
- npm 安装逻辑。
- 密钥明文。
- 复杂动态逻辑。
- 需要执行代码才能得到的信息。

## 8. 用 build 生成和校准 metadata

对于 `defineToolPlugin`，推荐让 OpenClaw 生成/校准 metadata：

```bash
npm run build
openclaw plugins build --root . --entry ./dist/index.js
```

CI 中检查 metadata 是否过期：

```bash
openclaw plugins build --root . --entry ./dist/index.js --check
```

这样可以避免：

- runtime 注册了工具，但 manifest 没声明。
- manifest 声明了工具，但 runtime 不存在。
- optional metadata 和 runtime 不一致。
- `package.json#openclaw.extensions` 指向错误 entry。

## 9. Tool Plugin Runtime 标准

固定工具集合使用：

```ts
import { Type } from "typebox";
import { defineToolPlugin } from "openclaw/plugin-sdk/tool-plugin";

const configSchema = Type.Object(
  {
    apiKey: Type.Optional(Type.String({ description: "Optional API key." }))
  },
  {
    additionalProperties: false
  }
);

export default defineToolPlugin({
  id: "example-tools",
  name: "Example Tools",
  description: "Example OpenClaw tool plugin.",
  configSchema,
  tools: (tool) => [
    tool({
      name: "example_echo",
      label: "Echo",
      description: "Echo a short user-provided string. Use this only when the user asks to echo text.",
      parameters: Type.Object(
        {
          input: Type.String({
            description: "Text to echo."
          })
        },
        {
          additionalProperties: false
        }
      ),
      async execute({ input }, config, context) {
        context.signal?.throwIfAborted();

        return {
          echoed: input,
          configured: Boolean(config.apiKey),
          toolCallId: context.toolCallId
        };
      }
    })
  ]
});
```

本机 `2026.6.1` 的 `defineToolPlugin` 执行签名为：

```ts
execute(params, config, context)
```

其中 context 包含：

```ts
{
  api,
  signal,
  toolCallId,
  onUpdate
}
```

建议：

- 长任务监听 `context.signal`。
- 需要进度时使用 `context.onUpdate`。
- 返回 string 或 JSON-compatible object。
- 不需要手动包装成 `content`，`defineToolPlugin` 会处理。

## 10. Factory Tool 标准

当工具需要运行时上下文决定是否可用时，使用 factory。

适合场景：

- sandboxed 环境中禁用本地工具。
- 根据 runtime toolContext 判断依赖是否存在。
- 工具需要绑定 runtime helper。

示例：

```ts
tool({
  name: "example_local_workflow",
  description: "Run a local workflow when local execution is available.",
  optional: true,
  parameters: Type.Object({
    goal: Type.String()
  }),
  factory({ api, config, toolContext }) {
    if (toolContext.sandboxed) {
      return null;
    }

    return {
      name: "example_local_workflow",
      description: "Run a local workflow.",
      parameters: Type.Object({
        goal: Type.String()
      }),
      async execute(_id, params) {
        return {
          content: [
            {
              type: "text",
              text: `queued: ${params.goal}`
            }
          ]
        };
      }
    };
  }
});
```

注意：

- factory 仍然对应固定工具名。
- manifest 仍要声明该工具。
- factory 返回 `null` 表示当前运行环境不提供该工具。

## 11. Advanced Plugin Runtime 标准

混合能力使用：

```ts
import { Type } from "typebox";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

export default definePluginEntry({
  id: "advanced-plugin",
  name: "Advanced Plugin",
  description: "Registers custom runtime capabilities.",
  register(api) {
    api.registerTool({
      name: "advanced_lookup",
      description: "Run an advanced lookup.",
      parameters: Type.Object(
        {
          query: Type.String()
        },
        {
          additionalProperties: false
        }
      ),
      async execute(_callId, params) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ query: params.query })
            }
          ]
        };
      }
    });
  }
});
```

手动 `api.registerTool` 时：

- 返回 OpenClaw tool-result 形状。
- 常见格式是 `content: [{ type: "text", text: "..." }]`。
- 可附带 `details`，但不要放敏感数据。

## 12. Registration Mode 与顶层副作用

OpenClaw 插件入口可能在不同 registration mode 下被加载。

常见 mode：

| mode | 场景 | 应注册什么 |
|---|---|---|
| `full` | Gateway 正常启动 | 全部 runtime 能力 |
| `discovery` | 能力发现、registry snapshot | 静态能力，避免重运行时副作用 |
| `setup-only` | 未配置或禁用 channel | setup 相关能力 |
| `setup-runtime` | setup flow 需要轻量 runtime | setup-safe HTTP/RPC |
| `cli-metadata` | CLI root help / command metadata | CLI 描述符 |

重要要求：

- 顶层 import 必须无副作用。
- 顶层不要创建网络连接。
- 顶层不要启动 worker。
- 顶层不要读取密钥。
- 顶层不要打开数据库。
- 重运行时初始化只放在 `full` 路径中。

即使 discovery 是非激活的，也可能评估受信任的 entry module，因此顶层必须轻。

## 13. Tool 命名规范

推荐格式：

```text
<plugin-prefix>_<domain>_<verb>
```

示例：

```text
example_file_read
example_report_create
example_crypto_detect
example_task_update_status
```

要求：

- 全小写。
- 用下划线。
- 带插件或组织前缀。
- 语义具体。
- 一经发布尽量不改。
- 不与 core tools 或其他插件冲突。

避免：

```text
run
tool
search
analyze
create
do_task
```

## 14. Tool 描述规范

描述要服务于模型调用决策。

应说明：

- 工具做什么。
- 何时使用。
- 何时不要使用。
- 输入值从哪里来。
- 是否有副作用。

好例子：

```text
Create a report artifact for an existing task. Use this only after a meaningful report has been produced. Do not use it for ordinary chat messages. Do not invent taskId.
```

差例子：

```text
Create artifact.
```

有副作用的工具必须在描述里写明。

## 15. 参数 Schema 规范

推荐使用 TypeBox：

```ts
const params = Type.Object(
  {
    taskId: Type.String({
      description: "Existing task id from the current task context. Do not invent this value."
    }),
    title: Type.String({
      description: "Human-readable title."
    }),
    format: Type.Union([
      Type.Literal("markdown"),
      Type.Literal("json"),
      Type.Literal("text")
    ]),
    content: Type.Any()
  },
  {
    additionalProperties: false
  }
);
```

要求：

- object schema。
- 必填字段明确。
- enum/literal 明确。
- 字段描述具体。
- `additionalProperties: false`。
- 不允许可伪造权限字段。

不要接受：

```text
userId
ownerId
admin
token
rawConfig
```

权限、归属、身份应由 OpenClaw runtime、插件配置或后端上下文决定，不由模型传入。

## 16. Optional Tool、Plugin Approval、Exec Approval 的区别

| Gate | 控制点 | 用途 |
|---|---|---|
| Optional tools | 模型是否能看见工具 | 敏感工具默认不暴露 |
| Plugin permission requests | 工具或 hook 执行前逐次批准 | 某次动作需要用户确认 |
| Exec approvals | host shell/exec 类操作 | 本机命令执行审批 |

建议：

- 有副作用工具设为 optional。
- 高影响单次操作再加 plugin approval。
- 执行本机命令必须遵守 exec approval。

optional tool 示例：

```ts
tool({
  name: "example_workflow_run",
  description: "Run an external workflow.",
  optional: true,
  parameters: Type.Object({
    goal: Type.String()
  }),
  execute: async ({ goal }) => ({ queued: true, goal })
});
```

manifest 应包含：

```json
{
  "toolMetadata": {
    "example_workflow_run": {
      "optional": true
    }
  }
}
```

plugin approval 适合在 `before_tool_call` hook 或插件自有操作中使用。它是逐次批准，不代替 optional allowlist。

## 17. 配置与密钥规范

配置来源推荐：

```text
plugin config
  -> environment variables
  -> safe defaults
```

要求：

- 不硬编码密钥。
- 不把密钥写入 README 示例。
- 不把密钥返回给模型。
- 不在日志打印密钥。
- `configSchema` 描述字段用途。
- `uiHints` 标注敏感字段。

示例：

```ts
function resolveConfig(config: {
  baseUrl?: string;
  apiKey?: string;
}) {
  return {
    baseUrl: config.baseUrl ?? process.env.EXAMPLE_BASE_URL ?? "http://127.0.0.1:3000",
    apiKey: config.apiKey ?? process.env.EXAMPLE_API_KEY
  };
}
```

## 18. 执行函数规范

执行函数应做到：

- 参数先验证。
- 支持 abort。
- 网络请求设置超时或传入 signal。
- 对副作用操作做幂等设计。
- 错误简短清楚。
- 返回结构化结果。
- 不泄漏敏感信息。

示例：

```ts
async execute(params, config, context) {
  context.signal?.throwIfAborted();

  const response = await fetch(`${config.baseUrl}/api/example`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify(params),
    signal: context.signal
  });

  if (!response.ok) {
    throw new Error(`Example API failed: ${response.status}`);
  }

  return await response.json();
}
```

## 19. 返回值规范

`defineToolPlugin` 可返回：

- string
- JSON-compatible object

推荐：

```ts
return {
  ok: true,
  id: result.id,
  status: result.status,
  summary: result.summary
};
```

避免：

- 巨大文件。
- token。
- API key。
- 私钥。
- 明文密码。
- 完整堆栈。
- 未脱敏敏感样本。

手动 `api.registerTool` 返回：

```ts
return {
  content: [
    {
      type: "text",
      text: "Done"
    }
  ],
  details: {
    ok: true
  }
};
```

## 20. 日志与错误规范

可以记录：

- 插件启动。
- 工具注册。
- 工具调用开始/结束。
- 非敏感 request id。
- 耗时。
- 状态码。

不要记录：

- token。
- API key。
- 明文密码。
- 私钥。
- 用户隐私全文。
- 未脱敏样本。

错误信息推荐：

```text
External API failed: 401
Required field taskId is missing
Tool timed out after 30s
```

不要：

```text
Authorization: Bearer sk-...
Full request headers...
Full stack trace with secrets...
```

## 21. 安全设计规范

默认 fail closed。

要求：

- 副作用工具 optional。
- 高风险动作加 approval。
- 不接受模型传入权限字段。
- 不允许任意路径读写。
- 不执行任意 shell 字符串。
- 网络目标可配置且可限制。
- 文件路径必须限制在允许 workspace。
- 输入长度和文件大小设上限。
- 对外部 API 加超时。
- 对重试和重复调用做幂等处理。

## 22. 测试策略

外部插件推荐三层测试：

### 22.1 Unit Test

直接测试纯函数、参数处理、HTTP client、错误处理。

可以自己写轻量 mock，不要依赖 OpenClaw repo-local test helper。

原因：本机 `2026.6.1` package 中 `plugin-test-api` 等 test-helper 文件被排除出发布包，官方也说明这些 test helper 偏 OpenClaw repo-local。

### 22.2 Metadata Test

验证：

- manifest 存在。
- `contracts.tools` 与工具名一致。
- optional metadata 一致。
- config schema 存在。

### 22.3 Loader-backed Smoke Test

必须跑：

```bash
npm run build
openclaw plugins build --root . --entry ./dist/index.js --check
openclaw plugins validate --root . --entry ./dist/index.js
openclaw plugins inspect <plugin-id> --runtime --json
```

这比手写 mock 更能证明 OpenClaw loader 接受该插件。

## 23. 构建、校验、安装

开发：

```bash
npm install
npm run build
openclaw plugins build --root . --entry ./dist/index.js
openclaw plugins validate --root . --entry ./dist/index.js
npm test
```

CI：

```bash
npm run build
openclaw plugins build --root . --entry ./dist/index.js --check
openclaw plugins validate --root . --entry ./dist/index.js
npm test
```

本地安装：

```bash
openclaw plugins install ./openclaw-plugin-example --link --force
```

打包安装：

```bash
npm pack
openclaw plugins install ./openclaw-plugin-example-0.1.0.tgz --force
```

查看：

```bash
openclaw plugins list --verbose
openclaw plugins inspect example-tools --runtime --json
openclaw plugins doctor
```

注册表刷新：

```bash
openclaw plugins registry --refresh
openclaw plugins registry --json
```

## 24. 工具不出现时的排查顺序

按顺序检查：

1. `dist/index.js` 是否存在。
2. `package.json#openclaw.extensions` 或 `runtimeExtensions` 是否指向正确文件。
3. `openclaw.plugin.json` 是否存在。
4. `configSchema` 是否合法。
5. `contracts.tools` 是否包含工具名。
6. runtime 是否注册同名工具。
7. optional 工具是否 allowlist。
8. `openclaw plugins validate` 是否通过。
9. `openclaw plugins inspect <id> --runtime --json` 是否加载 runtime。
10. `openclaw plugins doctor` 是否报告错误。
11. 是否需要 `openclaw plugins registry --refresh`。
12. Gateway 是否已重启。

## 25. 发布前检查清单

- `package.json` 使用 ESM。
- runtime entry 指向构建后 JS。
- `openclaw.plugin.json` 存在。
- `configSchema` 存在且严格。
- `contracts.tools` 完整。
- runtime 工具名与 contracts 一致。
- optional metadata 与 runtime 一致。
- TypeBox schema 清晰。
- 工具描述能指导模型正确调用。
- 顶层 import 无副作用。
- discovery mode 不启动重 runtime。
- 不硬编码密钥。
- 不泄漏敏感日志。
- 副作用工具有 optional/approval/allowlist 策略。
- `npm run build` 通过。
- `plugins build --check` 通过。
- `plugins validate` 通过。
- `plugins inspect --runtime --json` 通过。
- Gateway 重启后 agent 能看到并调用工具。

## 26. 最小可用模板

```text
example-tools/
  package.json
  openclaw.plugin.json
  tsconfig.json
  README.md
  src/
    index.ts
```

`src/index.ts`：

```ts
import { Type } from "typebox";
import { defineToolPlugin } from "openclaw/plugin-sdk/tool-plugin";

export default defineToolPlugin({
  id: "example-tools",
  name: "Example Tools",
  description: "Minimal OpenClaw tool plugin.",
  tools: (tool) => [
    tool({
      name: "example_echo",
      label: "Echo",
      description: "Echo a short string. Use this only when the user asks to echo text.",
      parameters: Type.Object(
        {
          input: Type.String({
            description: "Text to echo."
          })
        },
        {
          additionalProperties: false
        }
      ),
      execute: async ({ input }, _config, context) => {
        context.signal?.throwIfAborted();
        return {
          echoed: input
        };
      }
    })
  ]
});
```

构建与校验：

```bash
npm run build
openclaw plugins build --root . --entry ./dist/index.js
openclaw plugins validate --root . --entry ./dist/index.js
```

安装与检查：

```bash
openclaw plugins install . --link --force
openclaw plugins registry --refresh
openclaw plugins inspect example-tools --runtime --json
```

## 27. 结论

一个标准 OpenClaw plugin 的质量，不看它是否“能跑一次”，而看：

- manifest 是否可发现。
- config 是否可校验。
- package entry 是否可加载。
- contracts 是否可归因。
- runtime 是否只在正确模式做正确事情。
- schema 是否约束模型输入。
- 描述是否能引导模型调用。
- optional/approval/allowlist 是否控制副作用。
- validate/inspect/doctor 是否通过。

满足这些条件，OpenClaw 才能稳定、完整、正确地调用 plugin。

