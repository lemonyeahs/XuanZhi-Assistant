# 能力中心

用途：记录技能、工具、插件、能力中心技能、manifest 契约和执行器路线。

## 阅读优先级

1. `能力中心与工具插件运行路线图.md`：当前主线和后续执行器路线。
2. `能力中心与能力开发指南.md`：如何新增技能、工具、插件。
3. `能力扩展与技能加载机制.md`：技能扫描、安装、加载机制。
4. `技能商店与模型配置维护手册.md`：技能商店和模型配置的维护细节。

## 当前原则

- `capability-center` 是系统 skill，用来让 Agent 知道能力中心存在。
- Skill 安装到 `/workspace/skills`。
- Tool/Plugin 注册到 `/workspace/config/extensions.json`。
- `runtime.implemented=false` 的工具/插件只能称为已注册契约，不能宣称可执行。
- 真实执行必须走 `/agent/extensions/invoke`，并受 schema、权限和确认策略约束。
