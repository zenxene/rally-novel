# tools 状态工具

一致性状态的受控读写面，注册为 Rally 工具供 agent 调用。

职责：台账（人物/伏笔/时间线/知情）、大纲锚点、滚动摘要；写前 brief、写后 commit 事实增量提议、审查门禁（信息隔离/伏笔超期/时间线矛盾）。

边界：agent 只能经工具改状态；canon 变更先 proposal 附证据、人批准后落盘，未批准不生效。工具输出限长，禁止无上限倾倒上下文。

## 二期实现

- `project.ts` 项目模型：`project.json` + `chapters/NNNN-标题.md` + `bible/` + `ledger.json`/`outline.json`/`summaries.json`/`proposals.json`，纯文本 git 友好。
- `ledger.ts` 台账校验：引用完整性、状态机、伏笔超期、时间线倒置。
- `brief.ts` 写前 brief：大纲锚点 + 相关台账 + 世界书组装（复用 engine）+ 滚动摘要 + 上章结尾。
- `commit.ts` 写后提议与门禁：证据须逐字出自本章原文，批准才入 canon 落盘，拒绝/未批准台账不变。
- `summary.ts` 滚动摘要存取与预算裁剪，生成由外部模型注入。
- `review.ts` 审校门禁：知情泄漏/禁止揭晓/伏笔超期/时间线/专名/重复段落，结构化报告（级别/位置/证据/建议），并入 commit 门禁。
- `bundle.ts` 全量导出包：章节+bible+台账+大纲+摘要+角色卡/世界书（ST 形态），再导入往返。
