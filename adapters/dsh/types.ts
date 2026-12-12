// Minimal structural types for the deepseek-harness (dsh) adapter layer.
// Based on the public docs of the older online fork as of 2026-12-12 (ctx.tools.register(defineTool),
// skill-filesystem discovery of SKILL.md, system-prompt/assemble, interaction approval flow).
// To be re-verified item by item once the maintainer pushes the latest local version: the Cordis API may only appear in this directory,
// and the logic layer (compat/engine/tools/skills) must not import this file or any host types.

export interface DshToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (input: Record<string, unknown>) => Promise<unknown>;
}

/** Approval flow: canon proposals must be approved by a human. When the host has no approval flow, the adapter refuses auto-approval. */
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
