# rally-novel 架构

状态：草案 v0.2（2026-12-12）。一至三期逻辑层已实现；定位改为宿主无关逻辑层 + 双宿主适配（Rally / deepseek-harness）。

## 1. 定位与边界

rally-novel 是宿主无关的小说写作插件包（npm 名 @rally/novel），独立 repo、独立版本。宿主（Rally / deepseek-harness）提供 agent 运行时、模型接入、记忆与插件系统；本包提供写作垂直能力：酒馆生态兼容、上下文组装、一致性状态、写作流程、写作工作面。逻辑层零宿主依赖，宿主差异收敛在 adapters/<host>/。

边界原则：

- 本包只依赖宿主公开插件面（第 3 节宿主无关接口期望），不 import 任一宿主内部模块。独立 repo 的意义就是逼接口干净——做进本体容易走后门，插件化名存实亡。
- 酒馆资产只吸收静态设定与触发/预算模型；动态运行时（MVU/EJS/regex）不执行，RP 向文本不入 canon。
- canon 权威归人：AI 提议附证据，人批准入账。

## 2. 五层架构

### 2.1 compat 兼容层

角色卡、世界书、预设的导入导出。纯数据转换，无 UI、无运行时依赖，可独立测试。

- 角色卡：V2 为 canonical（PNG `tEXt` chunk 关键字 `chara`，或 JSON），V3 超集兼容读（`ccv3`/CHARX），导出 V2 + 回填 V3 块。`extensions` 未知键无损透传。
- 世界书：条目模型对齐 World Info（keys/secondary_keys/constant/position/insertion_order/预算/递归/时效），ST 私有字段经 extensions 透传。
- 预设：`prompts + prompt_order` 片段管线兼容导入，采样参数可选。
- 静态/动态分离：导入时分类——设定入设定库，RP 文本归档 reference，动态脚本只登记不执行，低置信条目 pending 待审。

### 2.2 engine 组装引擎

World Info 的 Rally 版，核心资产。纯逻辑、确定性、可单测。输入设定库 + 当前写作上下文，输出组装结果与检视报告。

- 触发：constant 常开 / keyed 关键词（副键 AND/NOT 逻辑、正则、scan depth）/ vectorized 向量辅助（标注命中来源，默认关）。
- 插入位置：对齐酒馆 8 种位置的语义，映射到 Rally 上下文槽位（常驻层/召回层/近程层/末尾 steering）。
- token 预算：百分比或绝对值；溢出**显式报告**丢弃清单与原因，禁止静默丢弃。
- 递归连锁：条目 content 触发其它条目，带深度上限与防环。
- 概率/分组/时效：Trigger %、Inclusion Group、sticky/cooldown/delay，按需实现，语义与酒馆对齐。
- 检视报告：每条命中原因、token 占用、插入位置、被丢弃项——组装预览的数据源。

### 2.3 tools 状态工具

一致性五件套的受控读写面。agent 只能经工具改状态，不直接改文件。

- 台账：人物（状态/伤病/持有物/知情/关系）、伏笔（埋设章/计划回收/状态）、时间线（故事内为真 vs 读者被揭示分开记）、大纲锚点（总纲→卷纲→章纲→beat，含 forbidden_reveals 防提前揭晓）。
- 三段式：写前 brief（限长切片组装）→ 写后 commit（事实增量提议，附逐字证据）→ 审查门禁（确定性校验：信息隔离、伏笔超期、时间线矛盾、文风漂移）。
- canon 门禁：增量先 proposal，人批准后生效；未批准不落盘。
- 滚动摘要：章摘要 + 全局摘要，定稿后更新。

### 2.4 skills 流程

编剧/写手/审校分工、章节流程、文风宪法模板。纯提示词与流程，不含代码逻辑。Skill 管「怎么做」，tools 管「状态在哪、如何受控读写」。

### 2.5 surface 写作工作面

章节树、编辑器、设定库、组装预览。注册进宿主工作面（Rally tab / dsh 右侧栏 slot）；流式渲染、主题 token、安静设计复用宿主基础设施，不自创一套。

## 3. 宿主接口（双适配）

本包对宿主的全部依赖面：工作面注册 / 工具注册 / 上下文组装注入 / canon 批准流。Rally 侧三接口待本体最小实现（期望形状 surface/types.ts，Host* 命名）；deepseek-harness 侧机制现成，适配层 adapters/dsh/ 已对接工具/skills/context/批准流（API 以线上旧版为准，待本地最新版复核），bundle 分发草案 adapters/dsh/bundle/cordis.patch.yml。surface 两宿主不共享代码（Rally tab 工作面 vs dsh React slot），逻辑层共享。

### 3.1 工作面注册

```ts
interface SurfaceRegistry {
  registerSurface(def: {
    id: string;              // "rally-novel"
    title: string;
    icon?: string;
    mount: (host: SurfaceHost) => SurfaceHandle;
  }): Disposable;
}
```

工作面在 Rally tab 中打开/关闭，生命周期由 Rally 管理；本包不感知 Rally 内部布局。

### 3.2 工具注册

```ts
interface ToolRegistry {
  registerTool(def: {
    name: string;            // "novel_brief" / "novel_commit" / ...
    description: string;     // 给 LLM 看的说明：何时用、何时不用
    inputSchema: JSONSchema;
    handler: (input: unknown, ctx: ToolContext) => Promise<ToolResult>;
  }): Disposable;
}
```

工具输出必须限长（摘要或 head + 续读入口），禁止无上限倾倒上下文。写 canon 的工具必须走 proposal 门禁，handler 内不得直接落盘。

### 3.3 上下文组装注入

```ts
interface ContextAssembler {
  registerAssembler(def: {
    id: string;
    assemble: (req: AssembleRequest) => Promise<AssembleResult>;
  }): Disposable;
}

interface AssembleResult {
  slots: { position: SlotPosition; content: string; source: string }[];
  report: {
    hits: { entryId: string; reason: string; tokens: number }[];
    dropped: { entryId: string; reason: string }[];  // 预算溢出显式报告
    totalTokens: number;
    budgetTokens: number;
  };
}
```

Rally 在生成前调用已注册组装器，把 slots 注入上下文对应位置；report 供组装预览检视。组装器不得改写用户消息，只能贡献设定槽位。

## 4. 数据模型

### 4.1 角色卡（canonical V2）

`spec/spec_version` 信封 + `data`：name、description、personality、scenario、first_mes、mes_example、system_prompt、post_history_instructions、alternate_greetings、tags、creator、character_version、character_book、extensions（无损透传）。V3 专有字段（nickname/assets/source 等）读入后存 extensions 命名空间，导出时回填。

### 4.2 世界书条目

keys、secondary_keys、selective_logic、content、constant、enabled、insertion_order、position、scan_depth、token_budget（书级）、recursive 相关标记、trigger_percent、inclusion_group、timed_effects、extensions。content 必须自包含——只有 content 进上下文。

### 4.3 台账

- 人物：id、name、aliases、traits、state（随章变化字段带章节证据）、knowledge（知情集合）、relations。
- 伏笔：id、description、planted_at（章）、planned_payoff、status（open/paid/overdue）。
- 时间线事件：id、story_time、revealed_at（章）、participants、description。
- 大纲节点：level（总纲/卷/章/beat）、summary、forbidden_reveals、allowed_range。
- 事实增量 proposal：changes[]、evidence（逐字引用）、status（pending/approved/rejected）。

### 4.4 章节

一章一 Markdown 文件为正文权威源，frontmatter 带章号/标题/状态（draft/final）/摘要引用。git 友好、可 diff。台账与设定库为结构化文件（JSON），同样可 diff；不用数据库做 canonical——可移植性优先。

## 5. 设计法则

- 安静低侵入低干扰：中性灰阶、层级靠字号/灰度、禁黄色系与过多强调色、禁强调边框/glow/渐变/阴影/装饰符号/亮反色块；唯一强调色低饱和灰蓝，边框极弱中性色。
- 切换克制过渡 120–250ms ease-out，禁止卡切，尊重 prefers-reduced-motion。
- 上下文可检视：组装预览是核心界面，不是附属功能。
- 参考吸收不复制：酒馆/NovelCrafter 的机制吸收进 Rally 风格，不搬 UI。

## 6. 五化映射

| 五化 | 落点 |
|---|---|
| 插件化 | 本包整体是双宿主写作插件；compat/engine/tools/skills/surface 各层可独立开关与版本 |
| 接口化 | 对宿主只依赖公开插件面；层间只经定义的数据模型与组装报告通信 |
| 组件化 | 工作面组件复用宿主基础设施（主题 token、流式渲染），不自创控件体系 |
| 模块化 | 五层单向依赖：surface → tools/engine → compat；skills 只依赖工具名与流程约定 |
| Token 化 | 预算是组装引擎一等公民；工具输出限长；brief 限长切片，禁止全量灌入 |

## 7. MVP 范围与验收

- **一期（证明管线）**：compat 导入导出 + engine 组装 + 组装预览（surface 最小版）。验收：真实酒馆卡+世界书导入→组装→预览可检视→导出→回酒馆可用，往返无损。
- **二期（能写）**：章节编辑面 + tools 台账与三段式 + canon 门禁。验收：连写 5 章人物/伏笔不漂移，未批准增量不落盘。
- **三期（好用）**：skills 流程包 + 审校门禁 + 预设兼容。验收：新用户带卡进来 10 分钟能开写。

非目标：独立运行（脱离宿主）、酒馆动态运行时执行、向量触发默认开、云端同步、多人协作。
