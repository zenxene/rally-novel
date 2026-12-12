import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDshAdapter, DSH_SKILLS, type DshContext, type DshSkillRegistration, type DshToolDefinition } from "../adapters/dsh/index.ts";
import { initProject, saveProject, upsertChapter } from "../tools/project.ts";

function fixture(approval?: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "rally-novel-dsh-"));
  const p = initProject(dir, "雾港长明");
  p.ledger.characters.push({ id: "shen", name: "沈砚", aliases: [], traits: [], status: "alive",
    state: {}, knowledge: [], relations: [], history: [] });
  upsertChapter(p, { number: 1, title: "雾起", status: "draft", body: "沈砚望着雾灯，忽然明白长明灯不可熄。" });
  saveProject(p);
  const registered: DshToolDefinition[] = [];
  const skills: DshSkillRegistration[] = [];
  const contexts: string[] = [];
  const approvalRequests: unknown[] = [];
  const ctx: DshContext = {
    tools: { register: (def) => { registered.push(def); return () => {}; } },
    skills: { register: (def) => { skills.push(def); return () => {}; } },
    systemPrompt: { context: (def) => { contexts.push(def.name); return () => {}; } },
    ...(approval === undefined ? {} : { approval: { request: async (req) => {
      approvalRequests.push(req);
      return approval ? "allowed-once" as const : "rejected" as const;
    } } }),
  };
  const adapter = createDshAdapter({ getProject: () => p });
  adapter.apply(ctx);
  const call = (name: string, input: Record<string, unknown> = {}) =>
    registered.find(t => t.name === name)!.execute(input, { agent: { id: "test-agent" } });
  return { p, registered, skills, contexts, approvalRequests, adapter, call };
}

test("dsh 适配：工具/skills/context 注册（最新版形状）", () => {
  const { registered, skills, contexts } = fixture(true);
  assert.deepEqual(registered.map(t => t.name),
    ["novel_ledger", "novel_brief", "novel_review", "novel_commit_propose", "novel_commit_decide"]);
  for (const tool of registered) {
    assert.equal((tool.parameters as { type: string }).type, "object");
    assert.equal(typeof tool.output.render, "function");
    assert.equal(typeof tool.execute, "function");
  }
  assert.deepEqual(skills.map(s => s.name), DSH_SKILLS.map(s => s.name));
  for (const skill of skills) {
    assert.ok(skill.description.length > 0);
    assert.ok(skill.content.length > 0);
    assert.equal(skill.source, "bundled");
  }
  assert.deepEqual(contexts, ["rally-novel:world-book"]);
});

test("dsh 适配：brief/review/台账工具可调用", async () => {
  const { call } = fixture(true);
  const brief = await call("novel_brief", { chapter: 1 }) as { text: string };
  assert.match(brief.text, /写前 brief/);
  const ledger = await call("novel_ledger") as { characters: unknown[] };
  assert.equal(ledger.characters.length, 1);
  const review = await call("novel_review", { chapter: 1 }) as { text: string };
  assert.equal(typeof review.text, "string");
});

test("dsh 适配：commit 提议经批准流入 canon，拒绝/无批准流不入", async () => {
  const change = [{ kind: "character.knowledge", characterId: "shen", fact: "长明灯不可熄", evidence: "长明灯不可熄" }];
  const ok = fixture(true);
  const proposed = await ok.call("novel_commit_propose", { chapter: 1, changes: change }) as { proposalId: string };
  assert.deepEqual(ok.p.ledger.characters[0].knowledge, []); // 提议不入 canon
  const decided = await ok.call("novel_commit_decide", { proposalId: proposed.proposalId, decision: "approve" }) as { status: string };
  assert.equal(decided.status, "approved");
  assert.deepEqual(ok.p.ledger.characters[0].knowledge, ["长明灯不可熄"]);

  const denied = fixture(false);
  const p2 = await denied.call("novel_commit_propose", { chapter: 1, changes: change }) as { proposalId: string };
  const d2 = await denied.call("novel_commit_decide", { proposalId: p2.proposalId, decision: "approve" }) as { status: string };
  assert.equal(d2.status, "rejected");
  assert.deepEqual(denied.p.ledger.characters[0].knowledge, []);

  const noFlow = fixture(undefined);
  const p3 = await noFlow.call("novel_commit_propose", { chapter: 1, changes: change }) as { proposalId: string };
  const d3 = await noFlow.call("novel_commit_decide", { proposalId: p3.proposalId, decision: "approve" }) as { status: string; error?: string };
  assert.equal(d3.status, "pending");
  assert.match(d3.error ?? "", /不得自动批准/);
  assert.deepEqual(noFlow.p.ledger.characters[0].knowledge, []);
});

test("dsh 适配：context 注入仅写作会话", () => {
  const { adapter, p } = fixture(true);
  assert.deepEqual(adapter.assembleContext({ messages: ["雾灯"] }).slots, []);
  p.worldBook = { name: "雾港", entries: [{ id: "e1", keys: ["雾灯"], secondaryKeys: [], content: "雾灯终年不熄。",
    constant: false, enabled: true, insertionOrder: 0, position: "before_char" } as never] } as never;
  const injected = adapter.assembleContext({ messages: ["雾灯亮了"], writing: true });
  assert.equal(injected.slots.length, 1);
  assert.match(injected.slots[0].content, /雾灯终年不熄/);
  assert.ok(injected.report);
});
