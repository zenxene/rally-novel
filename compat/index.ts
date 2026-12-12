// compat 兼容层汇总导出：角色卡与世界书的纯数据转换，零运行时依赖。

export type { CharacterCard, CharxFile, DynamicFinding, ParseCardResult, ParseCharxResult, WorldBook, WorldEntry } from "./types.ts";
export { parseCharx, exportCharx, isCharx } from "./charx.ts";
export type { CharxLimits, ExportCharxOptions } from "./charx.ts";
export { parseCharacterCard, exportCharacterCardJson, exportCharacterCardPng, detectDynamicContent } from "./card.ts";
export { normalizeWorldBook, exportWorldBook } from "./worldbook.ts";
export { parsePreset, presetToAssemblySlots, exportPreset } from "./preset.ts";
export type { Preset, PresetSlot, AssemblySlot } from "./preset.ts";
