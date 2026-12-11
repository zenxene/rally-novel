// surface 接口与最小原型说明。
// Rally 三接口尚不存在：这里只定义本包期望的接口形状，不假装已接入 Rally。
// 接入时由 Rally 本体提供实现，本包 surface 只消费。
import type { NovelProject } from "../tools/project.ts";

export interface Disposable { dispose(): void }
export interface SurfaceHost { /* Rally 提供：主题 token、流式渲染、tab 生命周期 */ }
export interface SurfaceHandle { dispose(): void }
export interface SurfaceRegistry {
  registerSurface(def: { id: string; title: string; icon?: string;
    mount: (host: SurfaceHost) => SurfaceHandle }): Disposable;
}
export interface ToolRegistry {
  registerTool(def: { name: string; description: string;
    inputSchema: Record<string, unknown>;
    handler: (input: unknown) => Promise<unknown> }): Disposable;
}
export interface ContextAssemblerRegistry {
  registerAssembler(def: { id: string;
    assemble: (req: { chapter: number }) => Promise<{ text: string; report: unknown }> }): Disposable;
}
/** 最小原型：把项目投影成工作面可渲染的模型（章节树/台账计数/待审 proposal）。纯函数，无 UI。 */
export function buildSurfaceModel(p: NovelProject) {
  return {
    title: p.meta.title,
    chapters: p.chapters.map(c=>({ number: c.number, title: c.title, status: c.status })),
    outline: p.outline,
    ledgerCounts: {
      characters: p.ledger.characters.length,
      openForeshadows: p.ledger.foreshadows.filter(f=>f.status==="open").length,
      timeline: p.ledger.timeline.length,
    },
    pendingProposals: p.proposals.filter(x=>x.status==="pending").map(x=>x.id),
  };
}
