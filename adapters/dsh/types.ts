// deepseek-harness（dsh）适配层最小结构化类型。
// 依据 2026-12-12 线上旧版 fork 的公开文档（ctx.tools.register(defineTool)、
// skill-filesystem 发现 SKILL.md、system-prompt/assemble、interaction 批准流）。
// 待维护者本地最新版推送后逐项复核：Cordis API 只允许出现在此目录，
// 逻辑层（compat/engine/tools/skills）禁止 import 本文件或任何宿主类型。

export interface DshToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (input: Record<string, unknown>) => Promise<unknown>;
}

/** 批准流：canon 提议必须经人批准。宿主无批准流时适配层拒绝自动批准。 */
export interface DshApproval {
  request(input: { title: string; detail: string }): Promise<boolean>;
}

export interface DshContext {
  tools: { register(def: DshToolDefinition): unknown };
  defineTool?: (def: DshToolDefinition) => DshToolDefinition;
  skills?: { register(def: { name: string; path: string }): unknown };
  systemPrompt?: { section?: (def: { id: string; content: () => string }) => unknown };
  on?: (event: string, handler: (payload: unknown) => unknown) => unknown;
  approval?: DshApproval;
  interaction?: { approval?: DshApproval };
}
