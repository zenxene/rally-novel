// surface 宿主无关接口期望形状 + 最小原型。
// 双宿主：Rally（三接口待本体实现）与 deepseek-harness（adapters/dsh 已对接
// 工具/skills/context/批准流，surface tab 待做）。命名不绑定任一宿主。
import type { NovelProject } from "../tools/project.ts";

export interface Disposable { dispose(): void }
/** 宿主提供：主题 token、流式渲染、工作面/tab 生命周期。 */
export interface HostSurfaceContext { /* 宿主注入，形状由各适配层收窄 */ }
export interface SurfaceHandle { dispose(): void }
export interface HostSurfaceRegistry {
  registerSurface(def: { id: string; title: string; icon?: string;
    mount: (host: HostSurfaceContext) => SurfaceHandle }): Disposable;
}
export interface HostToolRegistry {
  registerTool(def: { name: string; description: string;
    inputSchema: Record<string, unknown>;
    handler: (input: unknown) => Promise<unknown> }): Disposable;
}
export interface HostContextAssemblerRegistry {
  registerAssembler(def: { id: string;
    assemble: (req: { chapter: number }) => Promise<{ text: string; report: unknown }> }): Disposable;
}
/** @deprecated 旧 Rally 专名，保留别名兼容；新代码用 Host* 命名。 */
export type SurfaceHost = HostSurfaceContext;
/** @deprecated 见 HostSurfaceRegistry。 */
export type SurfaceRegistry = HostSurfaceRegistry;
/** @deprecated 见 HostToolRegistry。 */
export type ToolRegistry = HostToolRegistry;
/** @deprecated 见 HostContextAssemblerRegistry。 */
export type ContextAssemblerRegistry = HostContextAssemblerRegistry;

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
