# 过去架构归档

更新时间：2026-07-02

本目录保存历史设计、旧排障记录和 OpenClaw 深集成阶段的资料。它们不删除，是为了保留上下文；但它们不能作为当前开发依据。

当前项目主方向已经从：

```text
玄知 WebUI -> 玄知 API -> 宿主机 OpenClaw Gateway
```

调整为：

```text
玄知 Web/API 平台
  -> AgentOrchestrator
  -> Sidecar Runtime
  -> Docker Agent 容器
```

当前一体机基线：

```text
http://192.168.50.2:8080
  -> nginx
  -> web/api
  -> OpenClaw Docker sidecar :18790
```

## 当前应优先阅读

```text
docs/基础设施与协作开发交接.md
docs/下一代平台设计/00-设计总览.md
docs/下一代平台设计/01-模块划分与连接方式.md
docs/下一代平台设计/03-Docker容器与镜像设计.md
docs/下一代平台设计/05-数据记录与备份恢复.md
docs/下一代平台设计/06-实施路线.md
docs/下一代平台设计/07-单主机与多主机部署方案.md
deploy/README.md
templates/openclaw/README.md
```

## 归档判定标准

以下类型文档进入本目录：

```text
1. 把 OpenClaw Gateway 当成平台中心或主执行路径。
2. 把 5173、3100、宿主机 18789 当成主要演示/部署入口。
3. 以旧 WebUI 套壳、旧多用户 OpenClaw agent 映射为主线。
4. 描述已被 sidecar 基线替代的排障状态。
5. 会让开发人员继续把新功能直接写到 OpenClaw Gateway 适配层。
```

## 文件说明

| 文件 | 归档原因 |
| --- | --- |
| `OpenClaw后端连接配置.md` | 以玄知后端长期直连 OpenClaw Gateway 为核心，当前新功能应走 Sidecar Runtime。 |
| `接入OpenClaw方案.md` | 描述旧的后端直连 Gateway 方案，已不再是主方向。 |
| `OpenClaw原生能力优先设计.md` | 强调 OpenClaw 原生能力优先，容易让平台继续围绕 OpenClaw 扩展。 |
| `OpenClaw工具调用与会话消息修复交接文档.md` | 属于旧 WebUI/Gateway 消息合并阶段的修复资料，仅可参考经验。 |
| `OpenClaw插件设计规范与玄知接入指南.md` | 技能/插件方向仍有参考价值，但平台级 Skill Store 不能继续只转发 OpenClaw。 |
| `OpenClaw密码分析技能开发指南.md` | 具体垂直技能资料，可做业务参考，不能作为平台架构依据。 |
| `一体机AI助手产品总纲.md` | 早期产品总纲仍把一体机定义为 OpenClaw Gateway 中心。 |
| `多人一人一Agent产品设计.md` | 旧的一人一 OpenClaw Agent 映射设计，已被一用户多 Agent 实例/容器模型替代。 |
| `用户名登录与团队Agent设计.md` | 旧登录与团队 Agent 设计，缺少当前 Runtime/容器/Sidecar 边界。 |
| `WebUI移动端与App化设计.md` | 移动端思路可参考，但其中 OpenClaw Gateway 链路已过时。 |
| `PC桌面应用与一体机连接设计.md` | 桌面壳思路可参考，但 Gateway 状态和旧 WebUI 表述已过时。 |
| `前端修改建议.md` | 早期 UI/契约建议，基于旧 Gateway 冒烟状态。 |
| `开发计划表.md` | 旧阶段计划，把 OpenClaw Gateway 和 mock fallback 作为主路径。 |
| `当前版本评估与改进建议.md` | 旧版本评估，已被 sidecar 基线和新交接文档更新。 |
| `当前状态记录与后续方向.md` | 记录了 2026-06-30 的中间状态，其中“下一步切 sidecar”已经完成。 |
| `服务器化前后端改造规划.md` | 服务器化思路可参考，但仍优先宿主机 OpenClaw Gateway。 |
| `服务器化升级与OpenClaw容器化可行性说明.md` | 调研价值保留，但部分阶段性判断已被当前 sidecar 闭环取代。 |

## 使用原则

可以从这些文档中复用：

```text
用户体验想法
OpenClaw 能力经验
故障排查记录
技能设计素材
早期产品场景
```

不要从这些文档中复用：

```text
主架构链路
默认端口和部署入口
新功能调用 OpenClaw Gateway 的做法
用户到 OpenClaw Agent 的直接绑定模型
把内存存储当成可持续方案
```

