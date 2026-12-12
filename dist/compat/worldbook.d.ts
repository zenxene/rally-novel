import type { WorldBook } from "./types.ts";
/**
 * Normalize a world book. Supports:
 * - character_book form: { name, scan_depth, token_budget, recursive_scanning, extensions, entries: [...] }
 * - ST export form: { entries: { "0": {...}, "1": {...} } } (dictionary sorted by numeric key)
 * - a { character_book: {...} } wrapper, ST entries in an entries array, or the entry array itself
 * Field aliases key/keys, keysecondary/secondary_keys, disable/enabled, order/insertion_order,
 * selectiveLogic/selective_logic, caseSensitive/case_sensitive, and scanDepth/scan_depth are unified;
 * unknown fields are kept in raw.
 */
export declare function normalizeWorldBook(input: object): WorldBook;
/**
 * Export an ST-form world book: entries as an array, raw unknown fields merged back,
 * normalized fields written back in raw's original alias form, so import -> export round-trips losslessly.
 */
export declare function exportWorldBook(book: WorldBook): object;
