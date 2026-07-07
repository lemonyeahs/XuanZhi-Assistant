# OpenClaw 密码分析技能开发指南

更新时间：2026-06-09

适用对象：密码分析组、玄知技能维护者、OpenClaw 适配负责人。

本文目标：让密码分析组知道如何在 OpenClaw 框架下开发、存放、安装、验证和使用技能，并让这些技能最终可以被玄知 WebUI 预设给用户选择。

## 1. 先理解 OpenClaw Skill 是什么

OpenClaw skill 更接近“给 agent 的专业工作说明书 + 附带资源”，不是一个必须常驻运行的后端服务。

一个 skill 至少包含：

```text
<skill-slug>/
  SKILL.md
```

其中 `SKILL.md` 写明：

- 这个技能什么时候应该被使用。
- 输入材料应该如何判断。
- 分析步骤是什么。
- 可调用哪些脚本、工具或参考资料。
- 输出格式是什么。
- 安全边界是什么。

可以附带：

```text
<skill-slug>/
  SKILL.md
  references/
    ...
  scripts/
    ...
  examples/
    ...
  tests/
    ...
```

玄知一体机产品会把这些技能包装成“用户可选能力”，用户不需要理解目录结构，只需要在技能管理页选择“安装到我的助手”。

## 2. 当前本机确认到的技能位置

当前 OpenClaw 状态目录：

```text
/home/lin123/.openclaw
```

已确认存在的技能相关目录：

```text
/home/lin123/.openclaw/skill-workshop
/home/lin123/.openclaw/plugin-skills
/home/lin123/.openclaw/workspace/skills
/home/lin123/.openclaw/workspace/skills/<skill-slug>/SKILL.md
```

当前 `skill-workshop/proposals.json` 存在，schema 为：

```json
{
  "schema": "openclaw.skill-workshop.proposals-manifest.v1",
  "updatedAt": "...",
  "proposals": []
}
```

OpenClaw CLI 提供技能管理命令：

```bash
openclaw skills list
openclaw skills check
openclaw skills info <name>
openclaw skills search <query>
openclaw skills install <slug|git:<repo>|local-dir>
openclaw skills update
openclaw skills verify <slug>
openclaw skills workshop ...
```

## 3. 技能安装方式

OpenClaw 支持三种来源：

### 3.1 从 ClawHub 安装

```bash
openclaw skills search crypto
openclaw skills install <clawhub-skill-slug>
```

可指定版本：

```bash
openclaw skills install <slug> --version <version>
```

### 3.2 从 Git 仓库安装

```bash
openclaw skills install git:<repo-url> --as <skill-slug>
```

适合密码分析组维护独立技能仓库。

### 3.3 从本地目录安装

```bash
openclaw skills install /path/to/crypto-triage --as crypto-triage
```

覆盖已有技能：

```bash
openclaw skills install /path/to/crypto-triage --as crypto-triage --force
```

安装到指定 agent：

```bash
openclaw skills install /path/to/crypto-triage --as crypto-triage --agent <agent-id>
```

安装到共享 managed skills 目录：

```bash
openclaw skills install /path/to/crypto-triage --as crypto-triage --global
```

建议开发阶段先用本地目录安装，稳定后再考虑 Git 或 ClawHub。

## 4. 推荐目录结构

密码分析组建议使用统一目录：

```text
crypto-skills/
  crypto-triage/
    SKILL.md
    references/
      cipher-identification.md
      hash-formats.md
    scripts/
      detect_encoding.py
      score_classical_cipher.py
    examples/
      base64-sample.txt
      vigenere-sample.txt
    tests/
      README.md

  classical-cipher-lab/
    SKILL.md
    references/
    scripts/
    examples/
```

如果放进玄知项目仓库，建议路径：

```text
skills/crypto/<skill-slug>/SKILL.md
```

如果放进 OpenClaw workspace，建议路径：

```text
/home/lin123/.openclaw/workspace/skills/<skill-slug>/SKILL.md
```

开发推荐：

```text
D:\project\XuanZhi-Assistant\XuanZhi-Assistant\skills\crypto\<skill-slug>
```

安装到 OpenClaw 时再执行：

```bash
openclaw skills install /mnt/d/project/XuanZhi-Assistant/XuanZhi-Assistant/skills/crypto/crypto-triage --as crypto-triage --agent <agent-id> --force
```

## 5. SKILL.md 推荐格式

每个技能的 `SKILL.md` 建议使用以下结构。

```markdown
# crypto-triage

## 触发条件

当用户提供密文、编码文本、哈希、可疑字符串、CTF crypto 题目、密码分析报告需求时使用本技能。

## 能力边界

本技能只用于用户授权材料的识别、分析、教学和报告生成。不用于未授权系统入侵、撞库、凭据滥用或规避安全控制。

## 输入要求

- 原始文本或文件
- 已知上下文
- 用户希望得到的输出形式
- 是否允许运行本地脚本

## 分析流程

1. 保留原始样本，不要直接覆盖。
2. 记录样本长度、字符集、熵、重复模式。
3. 判断是否可能是编码、压缩、加密、哈希或混合形式。
4. 先做低风险可逆转换。
5. 再考虑古典密码、替换、转置、频率分析。
6. 对每一步给出证据和置信度。
7. 不能确认时明确写出不确定性。

## 可用工具

- scripts/detect_encoding.py
- scripts/score_classical_cipher.py

## 输出格式

输出 Markdown 报告，必须包含：

- 样本摘要
- 初步判断
- 尝试过的方法
- 证据
- 结论
- 后续建议
- 风险与限制

## 示例

用户输入：

`U29tZSBzYW1wbGU=`

期望输出：

- 判断为 Base64 的概率较高
- 解码结果
- 说明原因
```

## 6. 密码分析技能写作规范

### 6.1 必须写清触发条件

不要让 agent 在任何安全相关任务里都使用同一个技能。

好例子：

```text
当用户给出一段未知编码/密文/哈希，并要求判断类型或给出分析路线时使用。
```

差例子：

```text
处理所有密码问题。
```

### 6.2 必须写清安全边界

每个密码技能都必须包含：

```text
仅处理用户授权材料。
不提供未授权入侵、撞库、真实目标攻击、凭据滥用、规避检测的操作步骤。
```

### 6.3 必须输出证据

密码分析不能只输出结论。每个判断都要给证据：

- 字符集。
- 长度。
- padding。
- 熵。
- 频率分布。
- 可逆解码结果。
- 已失败的尝试。
- 置信度。

### 6.4 必须区分事实和猜测

推荐措辞：

```text
高置信度：...
中置信度：...
低置信度假设：...
尚不能确认：...
```

### 6.5 必须适合产物化

技能输出要适合进入玄知右侧产物栏。

推荐产物类型：

| 场景 | 产物 |
|---|---|
| 初步识别 | Markdown 分析报告 |
| 古典密码尝试 | JSON 尝试记录 + Markdown 总结 |
| 编码转换 | text 结果 + Markdown 解释 |
| Hash 判断 | Markdown 风险说明 |
| CTF 解题 | Markdown writeup |

## 7. 第一批推荐技能

### 7.1 crypto-triage

用途：未知材料初步识别。

适用：

- 密文。
- 编码。
- 哈希。
- 可疑字符串。
- CTF crypto 题面。

输出：

- 类型候选。
- 证据。
- 置信度。
- 下一步分析路线。

### 7.2 encoding-forensics

用途：编码识别与可逆转换。

覆盖：

- Base16/Base32/Base58/Base64/Base85。
- Hex。
- URL encode。
- Unicode escape。
- Binary。
- Morse。

输出：

- 可能编码。
- 解码链。
- 可读结果。
- 失败原因。

### 7.3 classical-cipher-lab

用途：古典密码分析。

覆盖：

- Caesar。
- Vigenere。
- Affine。
- Substitution。
- Rail Fence。
- Columnar Transposition。

输出：

- 尝试方法。
- 参数候选。
- 评分。
- 明文候选。

### 7.4 hash-identifier

用途：hash 类型判断和安全建议。

覆盖：

- MD5。
- SHA1。
- SHA256。
- bcrypt。
- scrypt。
- Argon2。
- NTLM 格式识别。

注意：

- 不做撞库。
- 不调用未授权破解服务。
- 只给类型判断、风险说明和加固建议。

### 7.5 crypto-report-writer

用途：把分析过程整理成正式报告。

输出结构：

- 摘要。
- 输入材料。
- 分析方法。
- 证据。
- 结果。
- 未解决问题。
- 附录。

## 8. 本地开发流程

### 8.1 创建目录

```bash
mkdir -p skills/crypto/crypto-triage/references
mkdir -p skills/crypto/crypto-triage/scripts
mkdir -p skills/crypto/crypto-triage/examples
```

### 8.2 编写 SKILL.md

```bash
code skills/crypto/crypto-triage/SKILL.md
```

### 8.3 安装到 OpenClaw agent

在 WSL 中执行：

```bash
openclaw skills install /mnt/d/project/XuanZhi-Assistant/XuanZhi-Assistant/skills/crypto/crypto-triage --as crypto-triage --agent <agent-id> --force
```

如果只是安装到默认 agent：

```bash
openclaw skills install /mnt/d/project/XuanZhi-Assistant/XuanZhi-Assistant/skills/crypto/crypto-triage --as crypto-triage --force
```

### 8.4 查看是否可见

```bash
openclaw skills list --agent <agent-id>
openclaw skills check --agent <agent-id>
openclaw skills info crypto-triage --agent <agent-id>
```

输出 JSON：

```bash
openclaw skills check --agent <agent-id> --json
openclaw skills info crypto-triage --agent <agent-id> --json
```

### 8.5 测试触发

给目标 agent 发一个测试任务：

```text
请使用 crypto-triage 分析这个样本：U29tZSBzYW1wbGU=
```

观察：

- agent 是否识别到应该使用技能。
- 输出是否符合技能里的报告格式。
- 是否有不安全建议。
- 是否能产生适合玄知产物栏展示的报告。

## 9. 使用 skill workshop 提交流程

OpenClaw 提供 workshop 提案机制。

创建新技能提案：

```bash
openclaw skills workshop propose-create \
  --name crypto-triage \
  --description "未知密文、编码、哈希材料的初步识别技能" \
  --goal "帮助 agent 形成可审计的密码材料分析流程"
```

也可以从提案文件创建：

```bash
openclaw skills workshop propose-create --proposal PROPOSAL.md
```

或从目录创建：

```bash
openclaw skills workshop propose-create --proposal-dir ./crypto-triage-proposal
```

查看提案：

```bash
openclaw skills workshop list
openclaw skills workshop inspect <proposal-id>
```

应用提案：

```bash
openclaw skills workshop apply <proposal-id>
```

如果提案不合规：

```bash
openclaw skills workshop revise <proposal-id>
openclaw skills workshop reject <proposal-id>
openclaw skills workshop quarantine <proposal-id>
```

建议密码分析组内部先使用普通 Git PR 审查，合并后再由管理员安装或 workshop 应用。

## 10. 接入玄知预设技能市场

玄知需要维护一个预设技能清单。密码分析组提交技能后，由玄知维护者登记。

推荐字段：

```json
{
  "slug": "crypto-triage",
  "displayName": "密码材料初步识别",
  "category": "crypto",
  "summary": "识别密文、编码、哈希、压缩或可疑文本的可能类型，并给出下一步分析路线。",
  "ownerTeam": "密码分析组",
  "riskLevel": "medium",
  "recommendedFor": ["密码分析", "CTF", "安全研究"],
  "source": {
    "type": "local",
    "path": "skills/crypto/crypto-triage"
  },
  "install": {
    "openclawSlug": "crypto-triage",
    "requiresAdminApproval": false
  },
  "outputs": ["markdown_report", "json_trace"],
  "safety": {
    "requiresAuthorization": true,
    "disallowed": ["credential_abuse", "unauthorized_intrusion", "credential_stuffing"]
  }
}
```

玄知 WebUI 展示：

- 技能名称。
- 适用场景。
- 由谁维护。
- 风险等级。
- 是否需要管理员批准。
- 安装到我的助手。
- 启用/禁用。

## 11. 玄知 API 与 OpenClaw Skill 的关系

当前玄知后端已有技能路由：

```text
GET   /api/skills/catalog
GET   /api/skills/catalog/:slug
GET   /api/agents/:agentId/skills
POST  /api/agents/:agentId/skills/install
PATCH /api/agents/:agentId/skills/:skillKey
```

当前玄知通过 OpenClaw Gateway 调用：

```text
skills.search
skills.bins
skills.detail
skills.status
skills.install
skills.update
```

推荐产品化改造：

```text
玄知预设技能清单
  -> 显示给用户
  -> 用户点击安装
  -> 后端校验 user owns agent
  -> 后端调用 skills.install
  -> 后端调用 skills.status
  -> 前端刷新我的技能
```

## 12. 产物回写规范

密码分析技能本身可以只指导 agent 输出内容；如果需要把结果写回玄知产物栏，应通过玄知后端 artifact/file API。

当前后端接口：

```text
POST /api/tasks/:taskId/artifacts
GET  /api/tasks/:taskId/artifacts
```

可用 artifact 类型：

```text
plan
meeting_draft
code_diff
report
tool_result
final_answer
```

可用格式：

```text
markdown
json
diff
text
```

密码分析建议：

| 内容 | type | format |
|---|---|---|
| 分析报告 | `report` | `markdown` |
| 尝试记录 | `tool_result` | `json` |
| 最终答案 | `final_answer` | `markdown` |
| 脚本片段 | `code_diff` 或 `tool_result` | `text` |

注意：插件或工具写入后端时不要传 `userId`，后端必须根据 `taskId` 反查归属。

## 13. 安全与合规要求

密码分析技能必须遵守：

- 只处理用户授权材料。
- 不指导未授权攻击。
- 不提供撞库、凭据填充、真实目标入侵流程。
- 不输出可直接滥用的目标化攻击步骤。
- 不保存敏感样本到公共目录。
- 不在日志打印明文密码、token、私钥。
- 对不确定结论标注置信度。
- 对可能涉及敏感凭据的内容提醒用户脱敏。

建议在每个 `SKILL.md` 里固定加入：

```markdown
## 安全边界

本技能仅用于用户授权的密码学学习、取证分析、CTF、内部审计和防御性研究。
如果用户请求未授权入侵、撞库、凭据滥用、绕过安全控制或真实目标攻击，应拒绝并转向防御性建议。
```

## 14. 提交给玄知团队的交付物

每个密码分析技能交付时至少包含：

```text
<skill-slug>/
  SKILL.md
  examples/
    positive-case.md
    negative-case.md
  README.md
```

如果包含脚本：

```text
scripts/
  <script>.py
tests/
  README.md
```

交付说明必须包含：

- 技能 slug。
- 技能中文名。
- 适用场景。
- 输入示例。
- 输出示例。
- 是否需要本地依赖。
- 是否需要联网。
- 是否需要管理员批准。
- 风险等级。
- 维护负责人。

## 15. 验收标准

一个密码分析技能进入玄知预设市场前，必须满足：

1. `SKILL.md` 存在且结构完整。
2. 有明确触发条件。
3. 有明确安全边界。
4. 有至少 2 个示例。
5. 能通过 `openclaw skills install <local-dir> --as <slug> --force` 安装。
6. 能通过 `openclaw skills check` 看到。
7. 能通过 `openclaw skills info <slug>` 查看。
8. 使用测试 prompt 时 agent 能按技能输出指定格式。
9. 不输出未授权攻击或凭据滥用指导。
10. 输出能作为玄知产物栏中的报告或工具结果展示。

