// SillyTavern preset compatibility: the prompts + prompt_order slot pipeline -> assembly slot configuration.
// The preset ecosystem is essentially distribution of prompt-fragment libraries; sampling parameters are only passed through and annotated, and take no part in assembly decisions.
// Export is lossless: the raw deep copy is the base, slot changes are written back to the corresponding prompt/order, and unknown fields are not destroyed.
// Dynamic content (EJS / variable macros, etc.) is only registered and annotated, never executed -- the same principle as for character cards.

export interface PresetSlot {
  identifier: string;
  name: string;
  role: string;
  content: string;
  enabled: boolean;
  /** Position in prompt_order (0-based); slots not in the order sort last and are flagged. */
  order: number;
  inOrder: boolean;
  /** A marker slot is a placeholder (worldInfo/chatHistory, etc.); its content is filled in by the assembly engine. */
  marker: boolean;
  systemPrompt: boolean;
  injectionPosition?: number;
  injectionDepth?: number;
  injectionOrder?: number;
  /** Deep copy of the raw prompt; unknown fields are merged back losslessly from it. */
  raw: Record<string, any>;
}
export interface Preset {
  name?: string;
  slots: PresetSlot[];
  /** Sampling parameters passed through (temperature/top_p, etc.); annotated only, never rewritten. */
  sampling: Record<string, any>;
  /** Registered dynamic content (annotated only, never executed): identifier + kind. */
  dynamicContent: { identifier: string; kind: string }[];
  raw: Record<string, any>;
}

/** Top-level sampling/behaviour parameter keys of an ST preset; other top-level keys pass through via raw. */
const SAMPLING_KEYS = [
  "temperature", "frequency_penalty", "presence_penalty", "top_p", "top_k", "top_a",
  "min_p", "repetition_penalty", "openai_max_context", "openai_max_tokens",
  "wrap_in_quotes", "names_behavior", "send_if_empty", "impersonation_prompt",
  "new_chat_prompt", "new_group_chat_prompt", "new_example_chat_prompt",
  "continue_nudge_prompt", "bias_preset_selected", "max_context_unlocked",
  "wi_format", "scenario_format", "personality_format", "group_nudge_prompt",
  "stream_openai", "seed", "n",
];
/** Known marker/system slots -> Rally assembly slot semantics. */
const SLOT_POSITIONS: Record<string, string> = {
  main: "system",
  nsfw: "system",
  jailbreak: "post_history",
  dialogueExamples: "examples",
  chatHistory: "history",
  worldInfoBefore: "world_before",
  worldInfoAfter: "world_after",
  charDescription: "character",
  charPersonality: "character",
  scenario: "scenario",
  personaDescription: "persona",
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

function detectDynamic(identifier: string, content: string): { identifier: string; kind: string }[] {
  const out: { identifier: string; kind: string }[] = [];
  if (/<%[=_-]?/.test(content)) out.push({ identifier, kind: "ejs_template" });
  if (/\{\{(getvar|setvar|addvar|incvar|decvar)::/.test(content)) out.push({ identifier, kind: "variable_macro" });
  if (/\{\{[^}]+\}\}/.test(content) && !out.length) out.push({ identifier, kind: "macro" });
  return out;
}

/** Import an ST preset (object or JSON string). For prompt_order, character_id=100001 (global) is preferred, otherwise the first group. */
export function parsePreset(input: string | object): Preset {
  const rawIn = typeof input === "string" ? JSON.parse(input) : input;
  if (!isObj(rawIn) || !Array.isArray(rawIn.prompts))
    throw new Error("parsePreset: not an ST preset (missing prompts array)");
  const raw = clone(rawIn);
  const orderGroups: any[] = Array.isArray(raw.prompt_order) ? raw.prompt_order : [];
  const group = orderGroups.find(g => g?.character_id === 100001) ?? orderGroups[0];
  const orderList: { identifier: string; enabled: boolean }[] = Array.isArray(group?.order) ? group.order : [];
  const orderIndex = new Map(orderList.map((o, i) => [String(o.identifier), { i, enabled: o.enabled !== false }]));

  const slots: PresetSlot[] = raw.prompts.map((pr: any, idx: number) => {
    const identifier = String(pr.identifier ?? `prompt-${idx}`);
    const ord = orderIndex.get(identifier);
    return {
      identifier,
      name: String(pr.name ?? identifier),
      role: String(pr.role ?? "system"),
      content: String(pr.content ?? ""),
      enabled: ord ? ord.enabled : true,
      order: ord ? ord.i : orderList.length + idx,
      inOrder: Boolean(ord),
      marker: pr.marker === true || identifier in SLOT_POSITIONS && pr.content === undefined,
      systemPrompt: pr.system_prompt === true,
      injectionPosition: typeof pr.injection_position === "number" ? pr.injection_position : undefined,
      injectionDepth: typeof pr.injection_depth === "number" ? pr.injection_depth : undefined,
      injectionOrder: typeof pr.injection_order === "number" ? pr.injection_order : undefined,
      raw: clone(pr),
    };
  }).sort((a: PresetSlot, b: PresetSlot) => a.order - b.order);

  const sampling: Record<string, any> = {};
  for (const k of SAMPLING_KEYS) if (raw[k] !== undefined) sampling[k] = clone(raw[k]);
  return {
    name: typeof raw.name === "string" ? raw.name : undefined,
    slots, sampling,
    dynamicContent: slots.flatMap(s => detectDynamic(s.identifier, s.content)),
    raw,
  };
}

export interface AssemblySlot {
  position: string;
  role: string;
  content: string;
  source: string;
  marker: boolean;
  injectionDepth?: number;
}
/** Map to assembly slot configuration: enabled slots only, sorted by order; markers keep their placeholder for the engine to fill. */
export function presetToAssemblySlots(preset: Preset): AssemblySlot[] {
  return preset.slots.filter(s => s.enabled).map(s => ({
    position: SLOT_POSITIONS[s.identifier] ?? (s.injectionPosition === 1 ? "in_chat" : "system"),
    role: s.role,
    content: s.content,
    source: s.identifier,
    marker: s.marker,
    injectionDepth: s.injectionDepth,
  }));
}

/** Export back to an ST preset: raw is the base, slot content/enabled/order changes are written back, unknown fields and sampling parameters stay as-is. */
export function exportPreset(preset: Preset): Record<string, any> {
  const out = clone(preset.raw);
  const byId = new Map(preset.slots.map(s => [s.identifier, s]));
  out.prompts = (Array.isArray(out.prompts) ? out.prompts : []).map((pr: any) => {
    const slot = byId.get(String(pr.identifier));
    if (!slot) return pr;
    const merged = { ...clone(slot.raw), ...pr };
    merged.content = slot.content;
    merged.role = slot.role;
    merged.name = slot.name;
    return merged;
  });
  // Append slots that are new (not present in raw)
  const existing = new Set(out.prompts.map((p: any) => String(p.identifier)));
  for (const s of preset.slots) if (!existing.has(s.identifier))
    out.prompts.push({ ...clone(s.raw), identifier: s.identifier, name: s.name, role: s.role, content: s.content });
  const order = [...preset.slots].sort((a, b) => a.order - b.order)
    .filter(s => s.inOrder).map(s => ({ identifier: s.identifier, enabled: s.enabled }));
  if (Array.isArray(out.prompt_order) && out.prompt_order.length) {
    const gi = out.prompt_order.findIndex((g: any) => g?.character_id === 100001);
    out.prompt_order[gi >= 0 ? gi : 0] = { ...out.prompt_order[gi >= 0 ? gi : 0], order };
  } else if (order.length) {
    out.prompt_order = [{ character_id: 100001, order }];
  }
  for (const [k, v] of Object.entries(preset.sampling)) out[k] = clone(v);
  return out;
}
