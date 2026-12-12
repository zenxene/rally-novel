// Minimal structural types for the deepseek-harness (dsh) adapter layer.
// Re-verified 2026-12-12 against zenxene/deepseek-harness master acf9e35753
// (docs/cookbook/adding-a-tool.md, contributing-system-messages.md,
// packages/core/tools/src/{schema,contracts,registry}.ts,
// packages/interaction/user-approval/src/{index,types}.ts,
// packages/skill/skill/src/index.ts, packages/core/system-prompt/src/index.ts).
// Structural mirrors only: no @deepseek-ai/* dependency is taken, so the
// logic layer stays host-agnostic and host types appear only in this directory.

/** One model-facing content block (dsh-llm ContentBlock, text arm). */
export interface DshContentBlock { type: "text"; text: string }

/**
 * Registry-ready tool definition (dsh-tools ToolDefinition): what
 * `defineTool()` returns and what `ctx.tools.register()` also accepts raw
 * (the MCP path). `defineTool` itself is imported from
 * `@deepseek-ai/dsh-tools`, it is NOT `ctx.defineTool`; this adapter emits
 * the raw shape to avoid a host dependency, so argument validation is ours.
 */
export interface DshToolDefinition {
  name: string;
  description: string;
  /** JSON Schema object for the parameters (implicit open object root). */
  parameters: Record<string, unknown>;
  output: {
    /** JSON Schema enforced against the canonical return value. */
    schema: Record<string, unknown>;
    render: (args: unknown, value: unknown) => DshContentBlock[];
  };
  execute: (args: Record<string, unknown>, exec: DshToolExec) => Promise<unknown>;
}

/** Execution identity handed to a tool body (dsh-tools ToolRunContext, subset). */
export interface DshToolExec {
  /** The agent on whose behalf the call runs; absent outside the agent loop. */
  agent?: unknown;
  signal?: AbortSignal;
  callId?: string;
}

export type DshApprovalOutcome = "allowed-once" | "rejected" | "cancelled" | "unavailable";

/**
 * Approval seam (ctx.approval, dsh-user-approval ApprovalService.request).
 * Requires the calling agent and an open turn; only `allowed-once` grants,
 * every other outcome fails closed. There is no ctx.interaction.approval.
 */
export interface DshApproval {
  request(req: {
    agent: unknown;
    toolName: string;
    callId?: string;
    reason?: string;
    displayReason?: { en: string; [locale: string]: string };
    signal?: AbortSignal;
  }): Promise<DshApprovalOutcome>;
}

/**
 * Runtime skill contribution (ctx.skills.register, SkillRegistration):
 * the full definition including body content — not a {name, path} pointer.
 * Filesystem discovery is a separate provider (dsh-skill-filesystem,
 * config.customSkillDirs) composed by the profile, not by this adapter.
 */
export interface DshSkillRegistration {
  name: string;
  description: string;
  content: string;
  source: string;
  path?: string;
  whenToUse?: string;
}

/** Dynamic context contribution (ctx.systemPrompt.context, PromptContext). */
export interface DshPromptContext {
  name: string;
  order: number;
  text: string | (() => string);
  interpolate?: boolean;
}

export interface DshContext {
  tools: { register(def: DshToolDefinition): () => void };
  skills?: { register(def: DshSkillRegistration): () => void };
  systemPrompt?: { context(def: DshPromptContext): () => void };
  approval?: DshApproval;
}
