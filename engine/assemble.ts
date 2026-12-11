// engine 组装引擎：World Info 触发 / 递归 / token 预算的确定性实现。
// 纯逻辑：不读文件、不调模型、不改用户消息，只贡献设定槽位与检视报告。
// 预算溢出显式进 dropped 并写明原因，禁止静默丢弃（见 AGENTS.md 陷阱清单）。

import type { WorldBook, WorldEntry } from "../compat/types.ts";

export interface AssembleOptions {
  /** 绝对 token 预算；优先于 budgetPercent 与 book.tokenBudget。 */
  budgetTokens?: number;
  /** 预算占 contextTokens 的比例（如 0.25 = 25%），需与 contextTokens 同给。 */
  budgetPercent?: number;
  contextTokens?: number;
  tokenEstimator?: (text: string) => number;
  /** 全局 scan depth：扫最近 N 条消息。条目 scanDepth 覆盖之。 */
  scanDepth?: number;
  /** 递归轮次上限（直接命中为 depth 0），默认 3。 */
  maxRecursionSteps?: number;
  /** maxRecursionSteps 的别名。 */
  maxRecursionDepth?: number;
  /** 是否递归扫描已激活条目的 content。默认取 book.recursiveScanning，再默认开。 */
  recursive?: boolean;
}

export interface AssembleSlot {
  position: string | number;
  content: string;
  /** 来源条目 id。 */
  source: string;
  name?: string;
}

export interface AssembleHit {
  entryId: string;
  name?: string;
  reason: string;
  tokens: number;
  position: string | number;
  insertionOrder: number;
  /** 0 = 直接命中，>=1 = 第几轮递归命中。 */
  depth: number;
}

export interface AssembleDropped {
  entryId: string;
  name?: string;
  reason: string;
  tokens: number;
}

export interface AssembleResult {
  slots: AssembleSlot[];
  report: {
    hits: AssembleHit[];
    dropped: AssembleDropped[];
    totalTokens: number;
    /** 无预算上限时为 Infinity。 */
    budgetTokens: number;
    scannedMessages: number;
  };
}

// ---------------------------------------------------------------------------
// token 估算
// ---------------------------------------------------------------------------

function isCjk(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) || // CJK 扩展 A
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK 基本区
    (codePoint >= 0xf900 && codePoint <= 0xfaff) || // CJK 兼容表意
    (codePoint >= 0x20000 && codePoint <= 0x2fa1f) || // CJK 扩展 B+ / 兼容补充
    (codePoint >= 0x3040 && codePoint <= 0x30ff) || // 平假名 / 片假名
    (codePoint >= 0xac00 && codePoint <= 0xd7af) || // 谚文音节
    (codePoint >= 0x3000 && codePoint <= 0x303f) || // CJK 标点
    (codePoint >= 0xff00 && codePoint <= 0xff60) // 全角形式
  );
}

/** 默认估算：CJK 字符约 1 token，其余约 chars/4，向上取整。 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (isCjk(ch.codePointAt(0) ?? 0)) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk + other / 4);
}

// ---------------------------------------------------------------------------
// 条目字段读取（容忍 compat 未填的缺省值，extensions 未知键只读不改）
// ---------------------------------------------------------------------------

type RecordLike = Record<string, unknown>;

function asRecord(value: unknown): RecordLike | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RecordLike)
    : null;
}

/** 在条目本体、extensions 及 extensions 一层嵌套对象里找标记（camelCase / snake_case 均认）。 */
function entryFlag(entry: WorldEntry, names: string[]): boolean {
  const roots: RecordLike[] = [];
  const self = asRecord(entry);
  if (self) roots.push(self);
  const ext = asRecord(entry.extensions);
  if (ext) {
    roots.push(ext);
    for (const value of Object.values(ext)) {
      const nested = asRecord(value);
      if (nested) roots.push(nested);
    }
  }
  for (const root of roots) {
    for (const name of names) {
      const value = root[name];
      if (value === true || value === 1 || value === "true") return true;
    }
  }
  return false;
}

function entryPriority(entry: WorldEntry): number {
  if (typeof entry.priority === "number" && Number.isFinite(entry.priority)) {
    return entry.priority;
  }
  const ext = asRecord(entry.extensions);
  const fromExt = ext?.["priority"];
  return typeof fromExt === "number" && Number.isFinite(fromExt) ? fromExt : 0;
}

function insertionOrderOf(entry: WorldEntry): number {
  return typeof entry.insertionOrder === "number" && Number.isFinite(entry.insertionOrder)
    ? entry.insertionOrder
    : 100; // 酒馆默认 insertion_order
}

function positionOf(entry: WorldEntry): string | number {
  return entry.position ?? "before_char";
}

// ---------------------------------------------------------------------------
// key 匹配
// ---------------------------------------------------------------------------

const REGEX_KEY = /^\/([\s\S]+)\/([a-z]*)$/;
const SINGLE_WORD = /^[A-Za-z0-9_]+$/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 单个 key 是否命中语料。
 * - /pattern/flags 按正则（默认补 i，除非条目 caseSensitive；显式 flags 保留）；
 * - 英文单字整词匹配（cat 不命中 cats / concatenate）；
 * - 中文、多词及其余 key 子串匹配（中文整词匹配基本失效，见 AGENTS.md）。
 * 默认大小写不敏感，caseSensitive 时敏感。
 */
function matchKey(key: string, corpus: string, caseSensitive: boolean): boolean {
  const trimmed = key.trim();
  if (!trimmed || !corpus) return false;

  const regexMatch = REGEX_KEY.exec(trimmed);
  if (regexMatch && /^[dgimsuvy]*$/.test(regexMatch[2] ?? "")) {
    let flags = regexMatch[2] ?? "";
    if (!caseSensitive && !flags.includes("i")) flags += "i";
    // 去掉 g/y：只做存在性判断，避免 lastIndex 状态污染。
    flags = flags.replace(/[gy]/g, "");
    try {
      return new RegExp(regexMatch[1] ?? "", flags).test(corpus);
    } catch {
      // 非法正则退回字面子串匹配，不让一条坏 key 炸掉整次组装。
    }
  }

  if (SINGLE_WORD.test(trimmed)) {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])${escapeRegExp(trimmed)}(?![A-Za-z0-9_])`,
      caseSensitive ? "" : "i",
    );
    return pattern.test(corpus);
  }

  return caseSensitive
    ? corpus.includes(trimmed)
    : corpus.toLowerCase().includes(trimmed.toLowerCase());
}

// selectiveLogic：0=AND_ANY, 1=NOT_ALL, 2=NOT_ANY, 3=AND_ALL，也接受字符串名。
type SelectiveLogic = 0 | 1 | 2 | 3;

function normalizeLogic(value: unknown): SelectiveLogic {
  if (typeof value === "number" && value >= 0 && value <= 3) {
    return Math.floor(value) as SelectiveLogic;
  }
  if (typeof value === "string") {
    const name = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (name === "AND_ANY" || name === "0") return 0;
    if (name === "NOT_ALL" || name === "1") return 1;
    if (name === "NOT_ANY" || name === "2") return 2;
    if (name === "AND_ALL" || name === "3") return 3;
  }
  return 0;
}

const LOGIC_NAMES: Record<SelectiveLogic, string> = {
  0: "AND_ANY",
  1: "NOT_ALL",
  2: "NOT_ANY",
  3: "AND_ALL",
};

interface KeyMatch {
  primaryKey: string;
  /** 命中的副键（selective 时才有意义）。 */
  secondaryMatched: string[];
  logic: SelectiveLogic | null;
}

/** keyed 触发判断：主键任一命中；selective 且有副键时再过副键逻辑。 */
function matchEntry(entry: WorldEntry, corpus: string): KeyMatch | null {
  const caseSensitive = entry.caseSensitive === true;
  const keys = (entry.keys ?? []).filter((k) => typeof k === "string" && k.trim());
  const primaryKey = keys.find((k) => matchKey(k, corpus, caseSensitive));
  if (primaryKey === undefined) return null;

  const secondary = (entry.secondaryKeys ?? []).filter(
    (k) => typeof k === "string" && k.trim(),
  );
  if (!entry.selective || secondary.length === 0) {
    return { primaryKey, secondaryMatched: [], logic: null };
  }

  const matched = secondary.filter((k) => matchKey(k, corpus, caseSensitive));
  const logic = normalizeLogic(entry.selectiveLogic);
  const pass =
    logic === 0
      ? matched.length > 0 // AND_ANY
      : logic === 1
        ? matched.length < secondary.length // NOT_ALL
        : logic === 2
          ? matched.length === 0 // NOT_ANY
          : matched.length === secondary.length; // AND_ALL
  return pass ? { primaryKey, secondaryMatched: matched, logic } : null;
}

function describeMatch(match: KeyMatch): string {
  let text = `主键 "${match.primaryKey}" 命中`;
  if (match.logic !== null) {
    const name = LOGIC_NAMES[match.logic];
    text +=
      match.secondaryMatched.length > 0
        ? `，副键 ${name} 通过（命中 ${match.secondaryMatched
            .map((k) => `"${k}"`)
            .join("、")}）`
        : `，副键 ${name} 通过（无副键命中）`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// position 排序：命名槽位序与酒馆数字 position（0..7）同序，可混排
// ---------------------------------------------------------------------------

const POSITION_RANK: Record<string, number> = {
  before_char: 0,
  after_char: 1,
  before_examples: 2,
  after_examples: 3,
  top_an: 4,
  bottom_an: 5,
  at_depth: 6,
  outlet: 7,
  // 常见别名只影响排序，slot 里保留原值。
  before_char_defs: 0,
  after_char_defs: 1,
  before_example_messages: 2,
  after_example_messages: 3,
  top_of_an: 4,
  bottom_of_an: 5,
  depth: 6,
};

function positionRank(position: string | number): number {
  if (typeof position === "number") return position;
  return POSITION_RANK[position] ?? 100; // 未知命名位置排在 outlet 之后
}

function comparePosition(a: string | number, b: string | number): number {
  const rankDiff = positionRank(a) - positionRank(b);
  if (rankDiff !== 0) return rankDiff;
  // 同 rank 的未知命名位置按名字分组，避免同组条目被 insertionOrder 打散。
  if (typeof a === "string" && typeof b === "string" && a !== b) {
    return a < b ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// 组装主流程：激活（含递归）→ 预算准入 → slots 排序
// ---------------------------------------------------------------------------

interface Candidate {
  entry: WorldEntry;
  index: number;
  entryId: string;
  reason: string;
  tokens: number;
  depth: number;
}

function resolveBudget(book: WorldBook, options: AssembleOptions): number {
  if (typeof options.budgetTokens === "number" && Number.isFinite(options.budgetTokens)) {
    return Math.max(0, Math.floor(options.budgetTokens));
  }
  if (
    typeof options.budgetPercent === "number" &&
    Number.isFinite(options.budgetPercent) &&
    typeof options.contextTokens === "number" &&
    Number.isFinite(options.contextTokens)
  ) {
    return Math.max(0, Math.floor(options.budgetPercent * options.contextTokens));
  }
  if (typeof book.tokenBudget === "number" && Number.isFinite(book.tokenBudget)) {
    return Math.max(0, Math.floor(book.tokenBudget));
  }
  return Infinity;
}

export function assemble(
  book: WorldBook,
  inputMessages: (string | { content: string })[],
  options: AssembleOptions = {},
): AssembleResult {
  const messages = inputMessages.map((m) =>
    typeof m === "string" ? m : String(m?.content ?? ""),
  );
  const estimator = options.tokenEstimator ?? estimateTokens;
  const entries = book.entries ?? [];
  const globalScanDepth = Math.max(
    0,
    Math.floor(options.scanDepth ?? book.scanDepth ?? 2),
  );
  const recursive = options.recursive ?? book.recursiveScanning ?? true;
  const maxRecursionSteps = Math.max(
    0,
    Math.floor(options.maxRecursionSteps ?? options.maxRecursionDepth ?? 3),
  );

  const scanDepthOf = (entry: WorldEntry): number =>
    typeof entry.scanDepth === "number" && Number.isFinite(entry.scanDepth)
      ? Math.max(0, Math.floor(entry.scanDepth))
      : globalScanDepth;

  // 每条条目自己的消息语料（最近 scanDepth 条），递归轮次再并入已激活 content。
  const messageCorpusOf = (entry: WorldEntry): string => {
    const depth = scanDepthOf(entry);
    return depth === 0 ? "" : messages.slice(-depth).join("\n");
  };

  let scannedMessages = Math.min(messages.length, globalScanDepth);
  for (const entry of entries) {
    if (entry.enabled === false || entry.constant) continue;
    scannedMessages = Math.max(
      scannedMessages,
      Math.min(messages.length, scanDepthOf(entry)),
    );
  }

  const activated = new Map<string, Candidate>();
  // 可贡献递归语料的已激活条目（preventRecursion 的 content 不触发别人）。
  const corpusSources: Candidate[] = [];

  const activate = (candidate: Candidate): void => {
    activated.set(candidate.entryId, candidate);
    if (
      !entryFlag(candidate.entry, [
        "preventRecursion",
        "prevent_recursion",
      ])
    ) {
      corpusSources.push(candidate);
    }
  };

  const makeCandidate = (
    entry: WorldEntry,
    index: number,
    reason: string,
    depth: number,
  ): Candidate => {
    const rawTokens = estimator(entry.content ?? "");
    return {
      entry,
      index,
      entryId: entry.id ?? String(index),
      reason,
      tokens: Number.isFinite(rawTokens) ? Math.max(0, Math.ceil(rawTokens)) : 0,
      depth,
    };
  };

  // 逐轮激活：depth 0 直接扫描消息；depth>=1 语料并入已激活 content。
  // delayUntilRecursion 只在递归轮次可触发；excludeRecursion / non_recursable
  // 不被递归触发（直接命中与 constant 不受影响）。
  for (let depth = 0; ; depth += 1) {
    if (depth > 0 && (!recursive || depth > maxRecursionSteps)) break;
    const sourcesBeforeRound = [...corpusSources];
    let activatedThisRound = 0;

    entries.forEach((entry, index) => {
      const entryId = entry.id ?? String(index);
      if (entry.enabled === false) return; // disabled：不触发，也不进 dropped
      if (activated.has(entryId)) return;

      const delayed = entryFlag(entry, [
        "delayUntilRecursion",
        "delay_until_recursion",
      ]);
      if (depth === 0 && delayed) return;
      if (
        depth > 0 &&
        entryFlag(entry, [
          "excludeRecursion",
          "exclude_recursion",
          "non_recursable",
          "nonRecursable",
        ])
      ) {
        return;
      }

      if (entry.constant) {
        activate(
          makeCandidate(
            entry,
            index,
            depth === 0
              ? "常开 constant"
              : "常开 constant（delayUntilRecursion，递归轮次触发）",
            depth,
          ),
        );
        activatedThisRound += 1;
        return;
      }

      const messageCorpus = messageCorpusOf(entry);
      if (depth === 0) {
        const match = matchEntry(entry, messageCorpus);
        if (!match) return;
        activate(makeCandidate(entry, index, describeMatch(match), depth));
        activatedThisRound += 1;
        return;
      }

      const recursiveCorpus = sourcesBeforeRound
        .map((c) => c.entry.content ?? "")
        .join("\n");
      const combined = [messageCorpus, recursiveCorpus]
        .filter(Boolean)
        .join("\n");
      const match = matchEntry(entry, combined);
      if (!match) return;

      // 归因：消息 alone 就能命中 => 是 delayUntilRecursion 拖到本轮；
      // 否则找第一条「消息 + 其 content」即可命中的来源条目。
      let reason: string;
      if (matchEntry(entry, messageCorpus)) {
        reason = `递归轮次触发（delayUntilRecursion）：${describeMatch(match)}（命中于扫描消息）`;
      } else {
        const source = sourcesBeforeRound.find((c) =>
          matchEntry(
            entry,
            [messageCorpus, c.entry.content ?? ""].filter(Boolean).join("\n"),
          ),
        );
        reason = source
          ? `递归触发：${describeMatch(match)}（命中于条目 ${
              source.entry.name ? `"${source.entry.name}"` : source.entryId
            } 的 content）`
          : `递归触发：${describeMatch(match)}（命中于已激活条目的合并 content）`;
      }
      activate(makeCandidate(entry, index, reason, depth));
      activatedThisRound += 1;
    });

    if (activatedThisRound === 0) break;
  }

  // 预算准入优先级：constant 先 > insertionOrder 大者先 > 直接命中先于递归
  // 命中 > priority 大者先；同级保持书内原序。装不下的进 dropped 并写明
  // 需要与剩余，继续尝试更小的条目填预算。
  const budgetTokens = resolveBudget(book, options);
  const ordered = [...activated.values()].sort((a, b) => {
    const constantDiff =
      Number(b.entry.constant === true) - Number(a.entry.constant === true);
    if (constantDiff !== 0) return constantDiff;
    const orderDiff = insertionOrderOf(b.entry) - insertionOrderOf(a.entry);
    if (orderDiff !== 0) return orderDiff;
    if (a.depth !== b.depth) return a.depth - b.depth;
    const priorityDiff = entryPriority(b.entry) - entryPriority(a.entry);
    if (priorityDiff !== 0) return priorityDiff;
    return a.index - b.index;
  });

  const admitted: Candidate[] = [];
  const dropped: AssembleDropped[] = [];
  let totalTokens = 0;
  for (const candidate of ordered) {
    const remaining = budgetTokens - totalTokens;
    if (candidate.tokens <= remaining) {
      admitted.push(candidate);
      totalTokens += candidate.tokens;
    } else {
      dropped.push({
        entryId: candidate.entryId,
        ...(candidate.entry.name !== undefined
          ? { name: candidate.entry.name }
          : {}),
        reason: `预算不足：需要 ${candidate.tokens} tokens，剩余 ${remaining} tokens（预算 ${budgetTokens}，已用 ${totalTokens}）；触发原因：${candidate.reason}`,
        tokens: candidate.tokens,
      });
    }
  }

  // slots：position 分组序，再 insertionOrder 升序。
  const slotOrdered = [...admitted].sort((a, b) => {
    const posDiff = comparePosition(positionOf(a.entry), positionOf(b.entry));
    if (posDiff !== 0) return posDiff;
    const orderDiff = insertionOrderOf(a.entry) - insertionOrderOf(b.entry);
    if (orderDiff !== 0) return orderDiff;
    return a.index - b.index;
  });

  return {
    slots: slotOrdered.map((c) => ({
      position: positionOf(c.entry),
      content: c.entry.content ?? "",
      source: c.entryId,
      ...(c.entry.name !== undefined ? { name: c.entry.name } : {}),
    })),
    report: {
      hits: slotOrdered.map((c) => ({
        entryId: c.entryId,
        ...(c.entry.name !== undefined ? { name: c.entry.name } : {}),
        reason: c.reason,
        tokens: c.tokens,
        position: positionOf(c.entry),
        insertionOrder: insertionOrderOf(c.entry),
        depth: c.depth,
      })),
      dropped,
      totalTokens,
      budgetTokens,
      scannedMessages,
    },
  };
}

// ---------------------------------------------------------------------------
// 人类可读预览
// ---------------------------------------------------------------------------

export function formatPreview(result: AssembleResult): string {
  const { report } = result;
  const budgetText =
    report.budgetTokens === Infinity ? "不限" : String(report.budgetTokens);
  const lines: string[] = [
    `组装预览：命中 ${report.hits.length} 条，丢弃 ${report.dropped.length} 条，` +
      `共 ${report.totalTokens} / ${budgetText} tokens，扫描最近 ${report.scannedMessages} 条消息`,
  ];

  // 同 id 多条时按序配对 hits 与 slots。
  const hitQueues = new Map<string, AssembleHit[]>();
  for (const hit of report.hits) {
    const queue = hitQueues.get(hit.entryId) ?? [];
    queue.push(hit);
    hitQueues.set(hit.entryId, queue);
  }

  if (result.slots.length === 0) {
    lines.push("", "（无命中条目）");
  }
  result.slots.forEach((slot, i) => {
    const hit = hitQueues.get(slot.source)?.shift();
    const title = slot.name ? `"${slot.name}" (${slot.source})` : slot.source;
    lines.push(
      "",
      `[${i + 1}] ${title} @ ${slot.position}` +
        (hit
          ? ` · ${hit.tokens} tokens · insertionOrder ${hit.insertionOrder} · depth ${hit.depth}`
          : ""),
    );
    if (hit) lines.push(`    触发：${hit.reason}`);
    for (const line of slot.content.split("\n")) {
      lines.push(`    ${line}`);
    }
  });

  if (report.dropped.length > 0) {
    lines.push("", "丢弃清单（预算溢出）：");
    for (const item of report.dropped) {
      const title = item.name ? `"${item.name}" (${item.entryId})` : item.entryId;
      lines.push(`- ${title} · ${item.tokens} tokens · ${item.reason}`);
    }
  }

  return lines.join("\n");
}
