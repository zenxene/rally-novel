// engine (assembly engine): a deterministic implementation of World Info triggering / recursion / token budget.
// Pure logic: reads no files, calls no model, and does not modify user messages; it only contributes setting slots and an inspection report.
// Budget overflow goes explicitly into dropped with the reason stated; silent dropping is forbidden (see the trap list in AGENTS.md).

import type { WorldBook, WorldEntry } from "../compat/types.ts";

export interface AssembleOptions {
  /** Absolute token budget; takes precedence over budgetPercent and book.tokenBudget. */
  budgetTokens?: number;
  /** Budget as a fraction of contextTokens (e.g. 0.25 = 25%); must be given together with contextTokens. */
  budgetPercent?: number;
  contextTokens?: number;
  tokenEstimator?: (text: string) => number;
  /** Global scan depth: scan the most recent N messages. An entry's scanDepth overrides it. */
  scanDepth?: number;
  /** Maximum recursion rounds (a direct hit is depth 0); default 3. */
  maxRecursionSteps?: number;
  /** Alias of maxRecursionSteps. */
  maxRecursionDepth?: number;
  /** Whether to recursively scan activated entries' content. Defaults to book.recursiveScanning, then to on. */
  recursive?: boolean;
}

export interface AssembleSlot {
  position: string | number;
  content: string;
  /** Source entry id. */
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
  /** 0 = direct hit; >=1 = which recursion round hit it. */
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
    /** Infinity when there is no budget cap. */
    budgetTokens: number;
    scannedMessages: number;
  };
}

// ---------------------------------------------------------------------------
// token estimation
// ---------------------------------------------------------------------------

function isCjk(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) || // CJK Extension A
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK Unified Ideographs
    (codePoint >= 0xf900 && codePoint <= 0xfaff) || // CJK Compatibility Ideographs
    (codePoint >= 0x20000 && codePoint <= 0x2fa1f) || // CJK Extension B+ / compatibility supplement
    (codePoint >= 0x3040 && codePoint <= 0x30ff) || // Hiragana / Katakana
    (codePoint >= 0xac00 && codePoint <= 0xd7af) || // Hangul syllables
    (codePoint >= 0x3000 && codePoint <= 0x303f) || // CJK punctuation
    (codePoint >= 0xff00 && codePoint <= 0xff60) // fullwidth forms
  );
}

/** Default estimate: a CJK character is about 1 token, the rest about chars/4, rounded up. */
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
// entry field reading (tolerates defaults compat did not fill; unknown extensions keys are read-only)
// ---------------------------------------------------------------------------

type RecordLike = Record<string, unknown>;

function asRecord(value: unknown): RecordLike | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RecordLike)
    : null;
}

/** Look for a flag on the entry itself, in extensions, and in objects nested one level inside extensions (camelCase and snake_case both recognized). */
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
    : 100; // tavern default insertion_order
}

function positionOf(entry: WorldEntry): string | number {
  return entry.position ?? "before_char";
}

// ---------------------------------------------------------------------------
// key matching
// ---------------------------------------------------------------------------

const REGEX_KEY = /^\/([\s\S]+)\/([a-z]*)$/;
const SINGLE_WORD = /^[A-Za-z0-9_]+$/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whether a single key hits the corpus.
 * - /pattern/flags is treated as a regex (i is added by default unless the entry is caseSensitive; explicit flags are kept);
 * - an English single word matches as a whole word (cat does not hit cats / concatenate);
 * - Chinese, multi-word, and all other keys match as substrings (whole-word matching basically fails for Chinese; see AGENTS.md).
 * Case-insensitive by default; sensitive when caseSensitive.
 */
function matchKey(key: string, corpus: string, caseSensitive: boolean): boolean {
  const trimmed = key.trim();
  if (!trimmed || !corpus) return false;

  const regexMatch = REGEX_KEY.exec(trimmed);
  if (regexMatch && /^[dgimsuvy]*$/.test(regexMatch[2] ?? "")) {
    let flags = regexMatch[2] ?? "";
    if (!caseSensitive && !flags.includes("i")) flags += "i";
    // Strip g/y: this is an existence check only, avoiding lastIndex state pollution.
    flags = flags.replace(/[gy]/g, "");
    try {
      return new RegExp(regexMatch[1] ?? "", flags).test(corpus);
    } catch {
      // An invalid regex falls back to literal substring matching, so one bad key cannot blow up the whole assembly.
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

// selectiveLogic: 0=AND_ANY, 1=NOT_ALL, 2=NOT_ANY, 3=AND_ALL; string names are also accepted.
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
  /** Secondary keys that hit (only meaningful when selective). */
  secondaryMatched: string[];
  logic: SelectiveLogic | null;
}

/** Keyed trigger check: any primary key hits; when selective with secondary keys, the secondary-key logic must also pass. */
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
  let text = `primary key "${match.primaryKey}" matched`;
  if (match.logic !== null) {
    const name = LOGIC_NAMES[match.logic];
    text +=
      match.secondaryMatched.length > 0
        ? `, secondary keys ${name} passed (matched ${match.secondaryMatched
            .map((k) => `"${k}"`)
            .join(", ")})`
        : `, secondary keys ${name} passed (no secondary key matched)`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// position ordering: named slots and tavern numeric positions (0..7) share one order and can be mixed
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
  // Common aliases affect ordering only; the slot keeps the original value.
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
  return POSITION_RANK[position] ?? 100; // unknown named positions sort after outlet
}

function comparePosition(a: string | number, b: string | number): number {
  const rankDiff = positionRank(a) - positionRank(b);
  if (rankDiff !== 0) return rankDiff;
  // Unknown named positions of equal rank group by name, so entries in one group are not scattered by insertionOrder.
  if (typeof a === "string" && typeof b === "string" && a !== b) {
    return a < b ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// main assembly flow: activation (including recursion) -> budget admission -> slot ordering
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

  // Each entry's own message corpus (the most recent scanDepth messages); recursion rounds also merge in activated content.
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
  // Activated entries that may contribute recursion corpus (preventRecursion content does not trigger others).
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

  // Activate round by round: depth 0 scans messages directly; at depth>=1 the corpus also includes activated content.
  // delayUntilRecursion can only trigger in a recursion round; excludeRecursion / non_recursable
  // are not triggered by recursion (direct hits and constant are unaffected).
  for (let depth = 0; ; depth += 1) {
    if (depth > 0 && (!recursive || depth > maxRecursionSteps)) break;
    const sourcesBeforeRound = [...corpusSources];
    let activatedThisRound = 0;

    entries.forEach((entry, index) => {
      const entryId = entry.id ?? String(index);
      if (entry.enabled === false) return; // disabled: does not trigger and does not enter dropped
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
              ? "constant (always on)"
              : "constant (always on; delayUntilRecursion, triggered in a recursion round)",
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

      // Attribution: if the messages alone can hit, delayUntilRecursion held it to this round;
      // otherwise find the first source entry whose content, with the messages, is enough to hit.
      let reason: string;
      if (matchEntry(entry, messageCorpus)) {
        reason = `triggered in a recursion round (delayUntilRecursion): ${describeMatch(match)} (matched in the scanned messages)`;
      } else {
        const source = sourcesBeforeRound.find((c) =>
          matchEntry(
            entry,
            [messageCorpus, c.entry.content ?? ""].filter(Boolean).join("\n"),
          ),
        );
        reason = source
          ? `recursively triggered: ${describeMatch(match)} (matched in the content of entry ${
              source.entry.name ? `"${source.entry.name}"` : source.entryId
            })`
          : `recursively triggered: ${describeMatch(match)} (matched in the combined content of activated entries)`;
      }
      activate(makeCandidate(entry, index, reason, depth));
      activatedThisRound += 1;
    });

    if (activatedThisRound === 0) break;
  }

  // Budget admission priority: constant first > larger insertionOrder first > direct hits before recursive
  // hits > larger priority first; ties keep book order. What does not fit goes into dropped stating
  // what it needs and what remains, and smaller entries are still tried to fill the budget.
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
        reason: `insufficient budget (dropped): needs ${candidate.tokens} tokens, ${remaining} tokens remain (budget ${budgetTokens}, used ${totalTokens}); trigger reason: ${candidate.reason}`,
        tokens: candidate.tokens,
      });
    }
  }

  // slots: position group order, then insertionOrder ascending.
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
// human-readable preview
// ---------------------------------------------------------------------------

export function formatPreview(result: AssembleResult): string {
  const { report } = result;
  const budgetText =
    report.budgetTokens === Infinity ? "unlimited" : String(report.budgetTokens);
  const lines: string[] = [
    `Assembly preview: ${report.hits.length} hit(s), ${report.dropped.length} dropped, ` +
      `${report.totalTokens} / ${budgetText} tokens in total, scanned the most recent ${report.scannedMessages} message(s)`,
  ];

  // When several entries share an id, pair hits with slots in order.
  const hitQueues = new Map<string, AssembleHit[]>();
  for (const hit of report.hits) {
    const queue = hitQueues.get(hit.entryId) ?? [];
    queue.push(hit);
    hitQueues.set(hit.entryId, queue);
  }

  if (result.slots.length === 0) {
    lines.push("", "(no entries hit)");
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
    if (hit) lines.push(`    trigger: ${hit.reason}`);
    for (const line of slot.content.split("\n")) {
      lines.push(`    ${line}`);
    }
  });

  if (report.dropped.length > 0) {
    lines.push("", "Dropped list (budget overflow):");
    for (const item of report.dropped) {
      const title = item.name ? `"${item.name}" (${item.entryId})` : item.entryId;
      lines.push(`- ${title} · ${item.tokens} tokens · ${item.reason}`);
    }
  }

  return lines.join("\n");
}
