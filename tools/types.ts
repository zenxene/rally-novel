// tools 数据模型：台账 / 大纲 / 章节 / proposal。纯数据，git 友好可 diff。
export type CharacterStatus = "alive" | "dead" | "missing" | "unknown";
export interface Relation { to: string; kind: string; note?: string }
export interface StateRecord { chapter: number; field: string; from?: string; to: string; evidence?: string }
export interface Character {
  id: string; name: string; aliases: string[]; traits: string[];
  status: CharacterStatus;
  state: Record<string, string>; // location / health / mood 等随章字段
  knowledge: string[]; // 知情集合（事实 id 或短句）
  relations: Relation[];
  history: StateRecord[];
}
export type ForeshadowStatus = "open" | "paid" | "dropped";
export interface Foreshadow {
  id: string; description: string; plantedChapter: number;
  plannedPayoffChapter?: number; paidChapter?: number; status: ForeshadowStatus;
}
export interface TimelineEvent {
  id: string; description: string;
  /** 故事内时间序（数字越大越晚）；与 revealedChapter 分开记。 */
  storyOrder: number; storyTimeLabel?: string;
  revealedChapter: number; participants: string[];
}
export interface Place { id: string; name: string; description: string; state: Record<string,string> }
export interface Item { id: string; name: string; description: string; holderId?: string; locationId?: string; state: Record<string,string> }
export interface Ledger {
  characters: Character[]; foreshadows: Foreshadow[];
  timeline: TimelineEvent[]; places: Place[]; items: Item[];
}
export const emptyLedger = (): Ledger => ({ characters: [], foreshadows: [], timeline: [], places: [], items: [] });

export type OutlineLevel = "volume" | "chapter" | "beat";
export interface OutlineNode {
  id: string; level: OutlineLevel; title: string; summary: string;
  chapterNumber?: number; forbiddenReveals: string[];
  status: "planned" | "writing" | "done";
  children: OutlineNode[];
}
export interface Chapter {
  number: number; title: string; status: "draft" | "final";
  body: string; summaryRef?: string;
}
export interface ChapterSummary { chapter: number; summary: string; tokens: number }
export interface Summaries { global: string; chapters: ChapterSummary[] }

export type FactChange =
  | { kind: "character.status"; characterId: string; to: CharacterStatus; evidence: string }
  | { kind: "character.state"; characterId: string; field: string; to: string; evidence: string }
  | { kind: "character.knowledge"; characterId: string; fact: string; evidence: string }
  | { kind: "character.relation"; characterId: string; relation: Relation; evidence: string }
  | { kind: "character.add"; character: Character; evidence: string }
  | { kind: "foreshadow.plant"; foreshadow: Foreshadow; evidence: string }
  | { kind: "foreshadow.payoff"; foreshadowId: string; evidence: string }
  | { kind: "timeline.add"; event: TimelineEvent; evidence: string }
  | { kind: "item.holder"; itemId: string; holderId?: string; locationId?: string; evidence: string }
  | { kind: "place.state"; placeId: string; field: string; to: string; evidence: string };

export interface Proposal {
  id: string; chapter: number; changes: FactChange[];
  status: "pending" | "approved" | "rejected";
  createdAt: string; decidedAt?: string;
}
/** 事实提取由外部模型注入；工具只校验提议结构与证据，不生成。 */
export interface FactExtractor {
  extract(input: { chapter: number; text: string; ledger: Ledger }): Promise<FactChange[]> | FactChange[];
}
export interface Issue { level: "error" | "warning"; code: string; message: string; refs: string[] }
