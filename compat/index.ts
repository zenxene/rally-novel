// compat layer barrel export: pure data conversion for character cards and world books, zero runtime dependencies.

export type { CharacterCard, CharxFile, DynamicFinding, ParseCardResult, ParseCharxResult, WorldBook, WorldEntry } from "./types.ts";
export { parseCharx, exportCharx, isCharx } from "./charx.ts";
export type { CharxLimits, ExportCharxOptions } from "./charx.ts";
export { parseCharacterCard, exportCharacterCardJson, exportCharacterCardPng, detectDynamicContent } from "./card.ts";
export { normalizeWorldBook, exportWorldBook } from "./worldbook.ts";
export { parsePreset, presetToAssemblySlots, exportPreset } from "./preset.ts";
export type { Preset, PresetSlot, AssemblySlot } from "./preset.ts";
