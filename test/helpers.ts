// 测试共享 helper。compat/engine 并行开发中，本文件同时记录测试所依据的约定 API 假设；
// 实现合入后若签名不同，先改这里与各测试文件头，再改断言，不要悄悄放宽断言。
//
// 约定 API（父级给定）：
//   compat/index.ts: parseCharacterCard(input) -> { card, sourceFormat, dynamicContent }
//                    exportCharacterCardJson(card)
//                    exportCharacterCardPng(card, basePng?)
//                    normalizeWorldBook(input) -> WorldBook { entries: [{ id, keys, secondaryKeys,
//                      content, constant, enabled, insertionOrder, position, ... }] }
//                    exportWorldBook(book)
//   engine/index.ts: assemble(book, messages, options?) -> { slots, report: { hits, dropped,
//                      totalTokens, budgetTokens } }
//                    estimateTokens(text), formatPreview(result)
//
// 本测试额外假设（实现方请确认，冲突时以实现为准并回改测试）：
//   1. parseCharacterCard 接受：已解析对象 / JSON 字符串 / PNG 字节（Uint8Array|Buffer）。
//      card 为 canonical V2 信封 { spec: 'chara_card_v2', spec_version, data: {...} }。
//      sourceFormat 为含版本标识的字符串，如 'v1' / 'v2' / 'png-v2'（断言只查子串）。
//      dynamicContent 为数组，元素描述被登记的动态内容（regex/MVU/EJS 等），只登记不执行；
//      且 extensions.regex_scripts 本身仍无损保留在 card.data.extensions 中。
//   2. exportCharacterCardJson / exportWorldBook 可返回字符串或对象（helper 统一解析）；
//      exportCharacterCardPng 返回 PNG 字节（Uint8Array|Buffer），无 basePng 时生成最小 PNG。
//   3. normalizeWorldBook 接受 ST 字典形态 { entries: { "<uid>": {...} } }、ST 数组形态
//      { entries: [...] }，以及角色卡 character_book 形态（entries 数组，keys/secondary_keys/
//      insertion_order/enabled/position 为字符串）。ST 字段映射：key->keys、
//      keysecondary->secondaryKeys、disable->enabled 取反、order->insertionOrder。
//      selectiveLogic 沿用 ST 数值：0=AND_ANY、1=NOT_ALL、2=NOT_ANY、3=AND_ALL。
//      条目 id 保留原 uid（number 或其字符串形式均可，断言统一 String() 比较）。
//   4. assemble 的 messages 为 { role, content }[]；options 认 budgetTokens / scanDepth /
//      maxRecursionDepth（测试同时传入别名字段 tokenBudget、recursionDepth 等以容错，
//      canonical 名以 budgetTokens/scanDepth/maxRecursionDepth 为准）。
//      slots 元素含 { position, content, source }（architecture.md §3.3）；
//      report.hits 元素含 { entryId, reason, tokens }，dropped 含 { entryId, reason }。
//   5. 预算溢出时 insertionOrder 高者优先保留（ST 语义：order 高 = 更靠后插入、影响更大）；
//      被丢弃条目必须出现在 report.dropped 且带 reason，禁止静默丢弃。
//   6. 中文 key 为子串匹配（AGENTS.md 陷阱清单）；正则键用 ST 形态 "/pattern/flags"。

import { readFileSync } from 'node:fs';

export function readFixtureJson(name: string): any {
  const url = new URL(`../compat/fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

export function readFixtureText(name: string): string {
  const url = new URL(`../compat/fixtures/${name}`, import.meta.url);
  return readFileSync(url, 'utf8');
}

/** export* 可能返回 JSON 字符串或对象，统一成对象。 */
export function asJson(value: any): any {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

/** 世界书条目的核心字段投影，用于往返无损比较（忽略实现附加字段与 id 类型差异）。 */
export function coreEntries(book: any): any[] {
  const entries = Array.isArray(book?.entries) ? book.entries : [];
  return entries
    .map((e: any) => ({
      keys: [...(e.keys ?? [])],
      secondaryKeys: [...(e.secondaryKeys ?? [])],
      content: e.content,
      constant: Boolean(e.constant),
      enabled: e.enabled !== false,
      insertionOrder: e.insertionOrder,
      position: e.position,
    }))
    .sort((a: any, b: any) => String(a.content).localeCompare(String(b.content)));
}

/** 按 content 子串找规范化条目（不依赖 comment/name 是否被保留）。 */
export function entryByContent(book: any, substr: string): any {
  const found = (book.entries as any[]).find((e) => String(e.content).includes(substr));
  if (!found) throw new Error(`normalized book 中找不到 content 含「${substr}」的条目`);
  return found;
}

export function hitIds(result: any): Set<string> {
  return new Set((result.report.hits as any[]).map((h) => String(h.entryId)));
}

export function droppedIds(result: any): Set<string> {
  return new Set((result.report.dropped as any[]).map((d) => String(d.entryId)));
}

export function slotsText(result: any): string {
  return (result.slots as any[]).map((s) => String(s.content)).join('\n');
}

export function msg(content: string, role: string = 'user'): { role: string; content: string } {
  return { role, content };
}

/** 构造一条 ST 形态世界书条目，只写关心的字段，其余给 ST 风格默认值。 */
export function stEntry(partial: Record<string, any>): Record<string, any> {
  return {
    uid: 0,
    key: [],
    keysecondary: [],
    comment: '',
    content: '',
    constant: false,
    selective: false,
    selectiveLogic: 0,
    order: 100,
    position: 1,
    disable: false,
    excludeRecursion: false,
    preventRecursion: false,
    probability: 100,
    useProbability: true,
    scanDepth: null,
    extensions: {},
    ...partial,
  };
}

/** 由 ST 条目数组构造字典形态世界书输入（与 fixture 同形态）。 */
export function stBook(entries: Record<string, any>[]): any {
  const dict: Record<string, any> = {};
  for (const e of entries) dict[String(e.uid)] = e;
  return { entries: dict };
}
