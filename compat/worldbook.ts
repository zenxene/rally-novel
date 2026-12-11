// 世界书导入导出：entries 数组（character_book 形态）、entries 对象字典（ST 导出）统一规范化；
// 导出还原 ST 形态 entries 数组，raw 未知字段合并回，往返无损。零运行时依赖。

import type { WorldBook, WorldEntry } from "./types.ts";

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as T;
  if (isPlainObject(value)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepClone(v);
    return out as T;
  }
  return value;
}

function fail(reason: string): Error {
  return new Error(`normalizeWorldBook: ${reason}`);
}

/** 按别名顺序取第一个非 undefined 值。 */
function pick(source: Record<string, any>, aliases: string[]): any {
  for (const alias of aliases) {
    if (source[alias] !== undefined) return source[alias];
  }
  return undefined;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v) => typeof v === "string");
  if (typeof value === "string" && value !== "") return [value];
  return [];
}

function toBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    if (value.toLowerCase() === "true") return true;
    if (value.toLowerCase() === "false") return false;
  }
  return fallback;
}

function toNumberOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function normalizeEntry(rawEntry: unknown, index: number): WorldEntry {
  if (!isPlainObject(rawEntry)) throw fail(`entries[${index}] 不是对象`);
  const raw = deepClone(rawEntry);

  const idValue = pick(raw, ["id", "uid"]);
  const nameValue = pick(raw, ["name", "comment"]);
  const disableValue = pick(raw, ["disable", "disabled"]);
  const enabledValue = raw.enabled;
  const scanDepth = toNumberOrUndefined(pick(raw, ["scanDepth", "scan_depth"]));
  const priority = toNumberOrUndefined(raw.priority);
  const insertionOrder = toNumberOrUndefined(pick(raw, ["insertion_order", "order", "insertionOrder"]));
  const selectiveLogic = pick(raw, ["selectiveLogic", "selective_logic"]);
  const position = pick(raw, ["position"]);

  const entry: WorldEntry = {
    id: idValue !== undefined && idValue !== null ? String(idValue) : String(index),
    keys: toStringArray(pick(raw, ["keys", "key"])),
    secondaryKeys: toStringArray(pick(raw, ["secondary_keys", "secondaryKeys", "keysecondary", "keySecondary"])),
    selective: toBoolean(raw.selective, false),
    selectiveLogic: typeof selectiveLogic === "number" || typeof selectiveLogic === "string" ? selectiveLogic : 0,
    content: typeof raw.content === "string" ? raw.content : "",
    constant: toBoolean(raw.constant, false),
    enabled: enabledValue !== undefined ? toBoolean(enabledValue, true) : disableValue !== undefined ? !toBoolean(disableValue, false) : true,
    insertionOrder: insertionOrder ?? 100,
    position: typeof position === "string" || typeof position === "number" ? position : 0,
    caseSensitive: toBoolean(pick(raw, ["caseSensitive", "case_sensitive"]), false),
    extensions: isPlainObject(raw.extensions) ? deepClone(raw.extensions) : {},
    raw,
  };
  if (typeof nameValue === "string") entry.name = nameValue; // 空串也保留，导出往返无损
  if (scanDepth !== undefined) entry.scanDepth = scanDepth;
  if (priority !== undefined) entry.priority = priority;
  return entry;
}

/**
 * 规范化世界书。支持：
 * - character_book 形态：{ name, scan_depth, token_budget, recursive_scanning, extensions, entries: [...] }
 * - ST 导出形态：{ entries: { "0": {...}, "1": {...} } }（字典按数值键排序）
 * - { character_book: {...} } 包裹、entries 数组的 ST 条目、条目数组本身
 * 字段别名 key/keys、keysecondary/secondary_keys、disable/enabled、order/insertion_order、
 * selectiveLogic/selective_logic、caseSensitive/case_sensitive、scanDepth/scan_depth 统一；
 * 未知字段保留在 raw 中。
 */
export function normalizeWorldBook(input: object): WorldBook {
  let source: unknown = input;
  if (isPlainObject(source) && source.entries === undefined && isPlainObject(source.character_book)) {
    source = source.character_book;
  }
  if (Array.isArray(source)) source = { entries: source };
  if (!isPlainObject(source)) throw fail("世界书不是对象");

  const rawEntries = source.entries;
  let entryList: unknown[];
  if (Array.isArray(rawEntries)) {
    entryList = rawEntries;
  } else if (isPlainObject(rawEntries)) {
    const keys = Object.keys(rawEntries).sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    entryList = keys.map((k) => rawEntries[k]);
  } else {
    throw fail("entries 缺失或既不是数组也不是对象字典");
  }

  const book: WorldBook = {
    entries: entryList.map((entry, i) => normalizeEntry(entry, i)),
    extensions: isPlainObject(source.extensions) ? deepClone(source.extensions) : {},
    raw: deepClone(source),
  };
  if (typeof source.name === "string") book.name = source.name;
  const scanDepth = toNumberOrUndefined(pick(source, ["scanDepth", "scan_depth"]));
  if (scanDepth !== undefined) book.scanDepth = scanDepth;
  const tokenBudget = toNumberOrUndefined(pick(source, ["tokenBudget", "token_budget"]));
  if (tokenBudget !== undefined) book.tokenBudget = tokenBudget;
  const recursive = pick(source, ["recursiveScanning", "recursive_scanning"]);
  if (recursive !== undefined) book.recursiveScanning = toBoolean(recursive, false);
  return book;
}

/**
 * 把规范化值写回目标对象：raw 里已有的别名键全部同步更新（保持原形态往返无损），
 * 一个别名都不存在时写 canonical 键。value 为 undefined 时不写新键（已有键则删除以反映清除）。
 */
function writeBack(target: Record<string, any>, aliases: string[], canonical: string, value: any, defaultValue?: any): void {
  const present = aliases.filter((alias) => alias in target);
  if (present.length === 0) {
    if (value !== undefined) target[canonical] = deepClone(value);
    return;
  }
  // raw 为 null 且规范化值就是默认值（如 ST 的 scanDepth/caseSensitive: null）时保留 null，往返无损；
  // raw 为具体值而规范化值被清除（undefined）时才删除。
  if (value === undefined || value === defaultValue) {
    if (present.every((alias) => target[alias] === null || target[alias] === undefined)) return;
    if (value === undefined) {
      for (const alias of present) delete target[alias];
      return;
    }
  }
  for (const alias of present) target[alias] = deepClone(value);
}

function exportEntry(entry: WorldEntry): Record<string, any> {
  const out: Record<string, any> = isPlainObject(entry.raw) ? deepClone(entry.raw) : {};

  // id：raw 有 uid 写 uid（数值 id 还原为数值），有 id 写 id；都没有时数值 id 写 uid，否则写 id
  if ("uid" in out || "id" in out) {
    if ("uid" in out) out.uid = /^-?\d+$/.test(entry.id) ? Number(entry.id) : entry.id;
    if ("id" in out) out.id = /^-?\d+$/.test(entry.id) && typeof out.id === "number" ? Number(entry.id) : entry.id;
  } else if (/^-?\d+$/.test(entry.id)) {
    out.uid = Number(entry.id);
  } else {
    out.id = entry.id;
  }

  writeBack(out, ["name", "comment"], "comment", entry.name);
  writeBack(out, ["keys", "key"], "key", entry.keys);
  writeBack(out, ["secondary_keys", "secondaryKeys", "keysecondary", "keySecondary"], "keysecondary", entry.secondaryKeys);
  writeBack(out, ["selective"], "selective", entry.selective, false);
  writeBack(out, ["selectiveLogic", "selective_logic"], "selectiveLogic", entry.selectiveLogic, 0);
  writeBack(out, ["content"], "content", entry.content, "");
  writeBack(out, ["constant"], "constant", entry.constant, false);
  // enabled 与 disable 互为反义：raw 有哪个同步哪个（null 且为默认启用时保留 null）；都没有写 ST 的 disable
  if ("enabled" in out && !(out.enabled === null && entry.enabled)) out.enabled = entry.enabled;
  if ("disable" in out && !(out.disable === null && entry.enabled)) out.disable = !entry.enabled;
  if ("disabled" in out && !(out.disabled === null && entry.enabled)) out.disabled = !entry.enabled;
  if (!("enabled" in out) && !("disable" in out) && !("disabled" in out)) out.disable = !entry.enabled;
  writeBack(out, ["insertion_order", "order", "insertionOrder"], "order", entry.insertionOrder, 100);
  writeBack(out, ["position"], "position", entry.position, 0);
  writeBack(out, ["caseSensitive", "case_sensitive"], "caseSensitive", entry.caseSensitive, false);
  writeBack(out, ["scanDepth", "scan_depth"], "scanDepth", entry.scanDepth);
  writeBack(out, ["priority"], "priority", entry.priority);
  if (isPlainObject(entry.extensions) && (Object.keys(entry.extensions).length > 0 || ("extensions" in out && out.extensions !== null))) {
    out.extensions = deepClone(entry.extensions);
  }
  return out;
}

/**
 * 导出 ST 形态世界书：entries 为数组，raw 未知字段合并回，
 * 规范化字段按 raw 原有别名形态写回，保证导入→导出往返无损。
 */
export function exportWorldBook(book: WorldBook): object {
  if (!isPlainObject(book) || !Array.isArray(book.entries)) {
    throw new Error("exportWorldBook: book.entries 缺失或不是数组");
  }
  const out: Record<string, any> = isPlainObject(book.raw) ? deepClone(book.raw) : {};
  delete out.character_book;
  writeBack(out, ["name"], "name", book.name);
  writeBack(out, ["scanDepth", "scan_depth"], "scanDepth", book.scanDepth);
  writeBack(out, ["tokenBudget", "token_budget"], "tokenBudget", book.tokenBudget);
  writeBack(out, ["recursiveScanning", "recursive_scanning"], "recursiveScanning", book.recursiveScanning);
  if (isPlainObject(book.extensions) && (Object.keys(book.extensions).length > 0 || ("extensions" in out && out.extensions !== null))) {
    out.extensions = deepClone(book.extensions);
  }
  out.entries = book.entries.map((entry) => exportEntry(entry));
  return out;
}
