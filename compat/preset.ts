// SillyTavern 预设兼容：prompts + prompt_order 槽位管线 → 组装槽位配置。
// 预设生态实质是提示词片段库分发；采样参数只透传标注，不参与组装决策。
// 导出无损：raw 深拷贝为底，槽位改动写回对应 prompt/order，未知字段不销毁。
// 动态内容（EJS/变量宏等）只登记标注不执行，与角色卡同一原则。

export interface PresetSlot {
  identifier: string;
  name: string;
  role: string;
  content: string;
  enabled: boolean;
  /** prompt_order 中的顺序（0 起）；不在 order 中的槽位排在末尾并标注。 */
  order: number;
  inOrder: boolean;
  /** marker 槽位是占位符（worldInfo/chatHistory 等），内容由组装引擎填充。 */
  marker: boolean;
  systemPrompt: boolean;
  injectionPosition?: number;
  injectionDepth?: number;
  injectionOrder?: number;
  /** 原始 prompt 深拷贝，未知字段靠它无损合并回。 */
  raw: Record<string, any>;
}
export interface Preset {
  name?: string;
  slots: PresetSlot[];
  /** 采样参数透传（temperature/top_p 等），仅标注，不改写。 */
  sampling: Record<string, any>;
  /** 动态内容登记（只标注不执行）：identifier + 类别。 */
  dynamicContent: { identifier: string; kind: string }[];
  raw: Record<string, any>;
}

/** ST 预设顶层采样/行为参数键；其余顶层键经 raw 透传。 */
const SAMPLING_KEYS = [
  "temperature", "frequency_penalty", "presence_penalty", "top_p", "top_k", "top_a",
  "min_p", "repetition_penalty", "openai_max_context", "openai_max_tokens",
  "wrap_in_quotes", "names_behavior", "send_if_empty", "impersonation_prompt",
  "new_chat_prompt", "new_group_chat_prompt", "new_example_chat_prompt",
  "continue_nudge_prompt", "bias_preset_selected", "max_context_unlocked",
  "wi_format", "scenario_format", "personality_format", "group_nudge_prompt",
  "stream_openai", "seed", "n",
];
/** 已知 marker/系统槽位 → Rally 组装槽位语义。 */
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

/** 导入 ST 预设（对象或 JSON 字符串）。prompt_order 取 character_id=100001（全局）优先，否则第一组。 */
export function parsePreset(input: string | object): Preset {
  const rawIn = typeof input === "string" ? JSON.parse(input) : input;
  if (!isObj(rawIn) || !Array.isArray(rawIn.prompts))
    throw new Error("parsePreset: 不是 ST 预设（缺 prompts 数组）");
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
/** 映射为组装槽位配置：只含启用槽位、按 order 排序；marker 保留占位待引擎填充。 */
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

/** 导出回 ST 预设：raw 为底，槽位 content/enabled/order 改动写回，未知字段与采样参数原样。 */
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
  // 槽位新增（raw 中不存在）追加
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
