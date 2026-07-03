export type PresetSkill = {
  slug: string;
  name: string;
  version: string;
  category: 'crypto' | 'research' | 'email' | 'productivity';
  summary: string;
  description: string;
  tags: string[];
  riskLevel: 'low' | 'medium' | 'high';
  allowedRoles: Array<'user' | 'admin'>;
  skillMarkdown: string;
};

export const presetSkills: PresetSkill[] = [
  {
    slug: 'crypto-material-triage',
    name: '密码材料初筛',
    version: '1.0.0',
    category: 'crypto',
    summary: '识别密文、编码、哈希、密钥材料和 CTF crypto 题目的初步分析路径。',
    description: '适合用户提交未知字符串、密文、编码片段、哈希样本或密码学题目时使用，输出可复查的判断依据和下一步分析建议。',
    tags: ['密码学', 'CTF', '编码识别', '哈希分析'],
    riskLevel: 'medium',
    allowedRoles: ['user', 'admin'],
    skillMarkdown: [
      '# 密码材料初筛',
      '',
      '当用户提供密文、编码文本、哈希、密钥片段、CTF crypto 题目或密码分析报告需求时使用本技能。',
      '',
      '## 工作原则',
      '',
      '- 只处理用户授权提供的材料。',
      '- 先判断材料类型，再给出验证依据，避免直接下结论。',
      '- 不协助撞库、凭据滥用、未授权破解或规避安全控制。',
      '- 输出中文，保持步骤可复查。',
      '',
      '## 输出格式',
      '',
      '1. 材料观察：长度、字符集、结构特征。',
      '2. 候选类型：编码、哈希、密文、密钥、协议数据等。',
      '3. 验证方法：建议使用的安全检查步骤。',
      '4. 下一步：需要用户补充的信息或可执行的分析路线。',
    ].join('\n'),
  },
  {
    slug: 'paper-reading-assistant',
    name: '论文阅读助手',
    version: '1.0.0',
    category: 'research',
    summary: '把论文、技术报告或标准文档拆成问题、方法、实验和可复现结论。',
    description: '面向科研和工程阅读，帮助用户快速建立论文结构化笔记，并提取可用于后续实验或实现的要点。',
    tags: ['论文', '科研', '技术报告', '阅读笔记'],
    riskLevel: 'low',
    allowedRoles: ['user', 'admin'],
    skillMarkdown: [
      '# 论文阅读助手',
      '',
      '当用户上传论文、技术报告、标准文档或要求解读研究工作时使用本技能。',
      '',
      '## 阅读框架',
      '',
      '- 背景问题：作者想解决什么问题。',
      '- 核心方法：关键假设、模型、算法或系统设计。',
      '- 实验与证据：数据集、指标、对照组和限制。',
      '- 可复现要点：实现依赖、参数、伪代码、风险。',
      '- 对用户的价值：和用户当前研究/工程任务的关系。',
      '',
      '## 输出要求',
      '',
      '优先给结构化中文摘要。若信息不足，明确指出需要继续阅读的章节或需要用户补充的文件。',
    ].join('\n'),
  },
  {
    slug: 'email-drafting-assistant',
    name: '邮件处理助手',
    version: '1.0.0',
    category: 'email',
    summary: '根据邮件内容提取待办、风险、回复草稿和跟进节奏。',
    description: '用于读取用户授权提供的邮件正文或后续邮箱连接器返回的邮件摘要，帮助分类、总结、草拟回复。',
    tags: ['邮箱', '回复草稿', '待办', '沟通'],
    riskLevel: 'low',
    allowedRoles: ['user', 'admin'],
    skillMarkdown: [
      '# 邮件处理助手',
      '',
      '当用户提供邮件正文、邮件线程、会议邀请或要求草拟邮件回复时使用本技能。',
      '',
      '## 工作边界',
      '',
      '- 只处理用户授权访问的邮件内容。',
      '- 发送邮件前必须让用户确认收件人、主题和正文。',
      '- 不自动泄露隐私、密钥、附件内容或内部信息。',
      '',
      '## 输出格式',
      '',
      '1. 邮件摘要：一句话说明来意。',
      '2. 待办事项：需要用户处理的动作。',
      '3. 风险提醒：时间、承诺、隐私、附件等。',
      '4. 回复草稿：给出可直接编辑的中文或英文草稿。',
    ].join('\n'),
  },
];

export function listPresetSkills(query?: string) {
  const normalized = query?.trim().toLowerCase();
  if (!normalized) return presetSkills;
  return presetSkills.filter((skill) => {
    const haystack = [
      skill.slug,
      skill.name,
      skill.summary,
      skill.description,
      skill.category,
      ...skill.tags,
    ].join('\n').toLowerCase();
    return haystack.includes(normalized);
  });
}

export function getPresetSkill(slug: string) {
  return presetSkills.find((skill) => skill.slug === slug);
}
