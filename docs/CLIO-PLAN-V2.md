# 起笔 Clio 2.0 设计案：伴写 · 双向脑图 · 多文体模板

> 状态：待确认（先定方案，再分步实现）
> 基线：dsh-clio 0.1.1（砚田 0.2.4 重建，含文风档案、脑图后端、AI Agent 审阅链路）

## 0. 一句话目标

把「一本小说一个写法」的写作台，升级成**一个结构内核 + 多种文体模板 + AI 伴写**的创作系统：结构在脑图和大纲里看得见、改得动，正文跟着变；AI 读得懂上下文和素材，写出来的东西有据可依。

---

## 1. 现状盘点

### 1.1 已经能用的（复用底座）

| 能力 | 位置 | 说明 |
| --- | --- | --- |
| 结构数据 | `novels / volumes / chapters` | 作品→卷→章，`order_index` 排序，章有正文 `content`（HTML） |
| 章纲/资料 | `novel_outlines / volume_outlines / chapter_blueprints`；`characters / world_settings / foreshadows / story_archives` | 已能作为伴写上下文 |
| AI Agent | `lib/ai/agent/*` | 原生工具循环，读资料、改正文先出候选，作者逐条保留/撤销 |
| 正文编辑 | TipTap + 自动保存 | 段落是 ProseMirror 顶层块 |
| 文风档案 | `style_profiles` + 注入 | 已生效，可作伴写风格约束 |
| 脑图后端 | `mind_maps / mind_nodes / mind_edges` | 增删改、大纲导入、递归删除已有 |
| 续写/润色 | Agent 的 `append` / `selection` 模式 + 预设 | 已有基础，缺「伴写」的统一入口和上下文装配 |

### 1.2 缺的（本方案要补）

1. 段落级身份：正文段落没有稳定 ID，脑图没法精确指到「第几段」，双向同步无从谈起。
2. 脑图只是独立画布，节点靠 `chapter_id` 弱关联，不能换序、不能反向驱动正文。
3. 伴写没有独立的上下文装配器和交互面板，素材/资料/风格不能按需喂给模型。
4. 只有小说一种文体：层级叫「卷/章」，字段、提示词、导出都写死。
5. 没有「碎片池」，散乱灵感无法被 AI 按故事结构组装。

---

## 2. 总体分层设计

```
L5 导出层      docx / Fountain / Markdown / 纯文本
L4 模板层      文体模板（层级标签、字段、提示词、蓝图、导出）
L3 智能层      伴写（上下文装配 + 模式）· 碎片组装 · 文风 · 检索
L2 视图层      正文三栏 · 大纲视图 · 脑图画布 · 碎片池
L1 结构内核    作品→部分→章→节拍→段落块（唯一顺序真相）
L0 存储层      SQLite（作品/结构/块投影/脑图布局/碎片/模板/日志）
```

**核心原则：同一个维度只有一个真相源。**

| 维度 | 真相源 | 其它视图 |
| --- | --- | --- |
| 卷/章顺序 | `volumes.order_index` / `chapters.order_index` | 大纲视图、脑图结构边（只读投影） |
| 章内段落顺序 | 正文章节 `content`（块 ID 序列） | `chapter_blocks` 投影表、脑图段落节点 |
| 脑图节点坐标 | `mind_nodes.x/y` + `mind_maps.layout_mode` | 自动布局只在 `auto` 模式生效 |
| 章纲文字 | `chapter_blueprints` | 脑图节点 note 读同一份 |
| 模板 | `templates.schema` | 项目持有的 `template_id` 快照（改模板不影响存量项目） |

---

## 3. 数据模型改造（v10 迁移）

### 3.1 新增表

```sql
-- 作品多文体：novels 加两列（不改表名，兼容旧库）
ALTER TABLE novels ADD COLUMN template_id TEXT NOT NULL DEFAULT 'novel';
ALTER TABLE novels ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';   -- 文体自定义字段

-- 段落块投影：由正文重建，用于检索、脑图引用、字数统计
CREATE TABLE chapter_blocks (
  id TEXT PRIMARY KEY,              -- 即 ProseMirror 段落的 blockId
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,         -- 0 起，段落在章内的顺序
  block_type TEXT NOT NULL DEFAULT 'p',   -- p / h1 / h2 / quote / list / hr
  text_preview TEXT NOT NULL DEFAULT '',  -- 前 80 字，供脑图显示
  text_hash TEXT NOT NULL DEFAULT '',     -- 冲突检测
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_blocks_chapter ON chapter_blocks(chapter_id, ordinal);

-- 碎片池：散乱事件/灵感
CREATE TABLE fragments (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'manual',   -- manual / import / ai
  status TEXT NOT NULL DEFAULT 'raw',      -- raw / clustered / used
  used_chapter_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_fragments_novel ON fragments(novel_id, status);

-- 文体模板
CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,               -- builtin / custom
  description TEXT NOT NULL DEFAULT '',
  schema TEXT NOT NULL,             -- JSON，见 §7.1
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

### 3.2 扩展脑图

```sql
ALTER TABLE mind_maps  ADD COLUMN layout_mode TEXT NOT NULL DEFAULT 'auto';  -- auto / manual
ALTER TABLE mind_nodes ADD COLUMN ref_kind TEXT NOT NULL DEFAULT 'idea';     -- work/part/chapter/beat/block/fragment/idea
ALTER TABLE mind_nodes ADD COLUMN ref_id TEXT NOT NULL DEFAULT '';
ALTER TABLE mind_nodes ADD COLUMN order_index INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mind_nodes ADD COLUMN collapsed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mind_nodes ADD COLUMN color TEXT NOT NULL DEFAULT '';
ALTER TABLE mind_edges ADD COLUMN kind TEXT NOT NULL DEFAULT 'association';  -- structure / association
```

- `structure` 边由 `parent_id + order_index` 隐式生成，**不落库**；只有「关联线」（伏笔、因果、对照）落 `mind_edges`，可以跨分支连线、带标签。
- 迁移时把现有 `mind_nodes` 按 `chapter_id` 反查 `ref_kind/ref_id`，老数据不丢。

### 3.3 段落块同步协议

1. **编辑器**给每个顶层段落加 `blockId` 属性（自定义 TipTap 扩展，粘贴时保留；老文档打开时补发 nanoid）。
2. 保存正文时，客户端把 `[{id, type, hash}]` 清单一起 PATCH；服务端在同一事务里重算 `chapter_blocks`（删除消失的、更新序号和摘要）。
3. **脑图换序**：客户端取该章 HTML → `lib/blocks.ts` 切分顶层块 → 按新顺序拼回 → 带 `expectedUpdatedAt` PATCH；409 则提示「正文有更新，请刷新」。
4. **正文里换序**（拖段落/剪切粘贴）：blockId 跟着段落走，保存时序号自动更新，脑图收到 `structure.changed` 事件后重排。
5. 一个「节拍」节点可以引用 1..n 个块（`ref_kind=beat` 的 note 存块 ID 列表），节拍级增删是显式操作，不随正文自动变化。

> `lib/blocks.ts` 只做顶层块切分（p/h1-h3/blockquote/ul/ol/hr），前后端共用，不引 `node:sqlite`，带单测。这是保证「脑图改顺序 → 正文真的变」的关键件。

---

## 4. 功能一：伴写（Co-writer）

### 4.1 交互

右侧栏从「AI 助手」升级为「伴写」：

- 顶部：**上下文条**（本章 / 当前节拍 / 人物 / 资料 / 素材 / 文风 / 检索结果），每一片可点开、可移除，显示字符数。
- 中部：对话流 + 候选块（沿用现有「先给你看、确认才写入」的审阅机制）。
- 底部：模式选择 + 指令输入 +「@ 引用」+ 发送。
- 快捷动作（选中正文时浮出）：续写、扩写、缩写、改写、润色（去 AI 味 / 更口语 / 更文学 / 加快节奏）、对白、按素材生成。
- 「边说边写」：输入框不锁，流式生成时继续打字 = 追加下一轮指令（排队，不打断当前流）。

### 4.2 上下文装配（`lib/ai/co-writer.ts`）

按优先级和 token 预算装配，超预算从低优先级开始丢：

| 层 | 内容 | 预算 |
| --- | --- | --- |
| 1 | 作品设定 + 模板体裁 + 当前结构路径（卷/章/节拍） | 1.5k |
| 2 | 当前章末尾正文（默认 3000 字，可调） | 3k |
| 3 | 本章章纲 + 上一章档案（状态、伏笔、时间线） | 1.5k |
| 4 | 本章出场人物卡 + 相关世界设定 + 未回收伏笔 | 1.5k |
| 5 | 用户 @ 的素材/片段 + 知识库检索 top-k | 2k |
| 6 | 文风档案 rules + 选定参考文本片段 | 0.8k |

输出一个 `ComposeBrief`（结构化简报）再进 Agent，而不是把原文直接拼进 prompt——这样模型知道「哪段是约束、哪段是素材、哪段是要接着写的」。

### 4.3 模式与提示词

| 模式 | 落点 | 说明 |
| --- | --- | --- |
| 续写 | append | 从章末接着写，带「禁止重复上文、保持叙事视角」约束 |
| 扩写 | selection | 把选中段扩成 2–4 段，保留原意 |
| 改写 | selection | 换叙述方式，交代必须保留的事实 |
| 润色 | selection | 四个方向预设（去 AI 味 / 更口语 / 更文学 / 加快节奏），可叠加文风档案 |
| 对白 | selection | 角色声口一致性检查（读人物卡 speechStyle） |
| 按素材生成 | append/rewrite | 把指定碎片/资料改写成正文，标注用了哪些素材 |
| 风格仿写 | selection/append | 读参考文本 + 文风档案，产出后给出「像在哪里」的说明 |

所有模式复用现有 Agent 工具：读资料、写候选、报告用了什么。**不改「先审阅后写入」的安全模型。**

---

## 5. 功能二：脑图 ↔ 正文 双向

### 5.1 节点层级

```
作品（根）
├─ 部分：卷 / 幕 / 集 / 章（由模板决定标签）
│  ├─ 章 / 场
│  │  ├─ 节拍（可选，来自章纲）
│  │  │  └─ 段落节点（ref: block）
│  │  └─ 段落节点
│  └─ 碎片节点（未归属，虚线）
└─ 关联线：伏笔 / 因果 / 对照 / 呼应（可跨分支）
```

- 新建项目时按模板预置层级；小说默认 作品→卷→章→段。
- 段落节点标题 = 段落前 40 字，note = 完整段；双击可在右侧详情里改标题（改标题不回写正文，避免误伤）。
- 碎片节点可拖进任一分支：落下即「引用」，写完可标记「已用」。

### 5.2 画布交互

- SVG 自绘（不引新依赖），支持平移/缩放/框选/多选/折叠子树/搜索定位。
- **换序**：同级节点上下拖动，落点显示插入线；松手 → 顺序事务（见 §3.3）→ 正文/大纲同步。
- 跨级拖动 = 改父节点（移动章节到另一卷），正文顺序跟着变。
- 布局：默认 `auto`（横向树，权重按子树大小）；手动拖动节点后自动切 `manual` 并记住坐标；「重新布局」按钮回 auto。
- 大纲视图和脑图共用同一结构，改任一处另一处立即刷新（同一 `structure.changed` 事件总线）。

### 5.3 冲突与性能

- 脑图换序带 `expectedUpdatedAt`；正文正在编辑时收到 409 → 提示「先保存/刷新」，不静默覆盖。
- 节点 > 300 时只渲染视口内节点与边（简单虚拟化）；拖拽时降级为简化边。
- 所有换序是**单章事务**：要么整章顺序改成功，要么不改。

### 5.4 视图同步矩阵

| 操作 | 正文 | 大纲 | 脑图 |
| --- | --- | --- | --- |
| 脑图里拖动段落换序 | 重排段落 | 不变 | 立即 |
| 正文里拖动段落 | 立即 | 不变 | 收到事件后重排 |
| 大纲里改章标题 | 章标题变 | 立即 | 立即 |
| 脑图里新建节拍 | 不写正文，只加节拍节点 | 章纲多一条 | 立即 |

---

## 6. 功能三：碎片 → 故事（AI 组装）

### 6.1 流程（每步都可停、可改、可重跑）

```
碎片池（自由录入/导入）
  → ① 聚类提炼：合并重复、按人物/地点/时间归组，产出「事件卡」
  → ② 选结构：从结构库挑一个（或自定义）
  → ③ 生成节拍表：每个节拍=目的/冲突/转折/出场人物/预计字数
  → ④ 映射成章：自动建卷/章/节拍节点，写章纲
  → ⑤ 逐章起草：交给伴写「续写」，一章一章来
```

- ①②③④ 都产出可编辑的中间结果（表格/树），作者确认后才进下一步。
- 结构库（首批）：三幕、英雄之旅 12 阶段、七点结构、救猫咪 15 拍、起承转合、短剧「钩子-反转-留钩」、悬疑双线、论文 IMRaD、公文「背景-事项-要求」。
- 每次组装留 `agent_runs` 记录：用了哪些碎片、选了哪个结构、生成了什么，可回溯、可局部重生成。
- 组装只写「结构 + 章纲」，**不直接写正文**；正文由伴写按章纲写，保持作者控制权。

### 6.2 碎片入口

- 碎片池页面：快速录入（标题可空，正文必填）、标签、来源、状态。
- 编辑器选中文字 →「存为碎片」；素材导入（txt/md）→ 自动切段进池。

---

## 7. 功能四：多文体模板

### 7.1 模板 schema（存 `templates.schema`）

```json
{
  "id": "screenplay",
  "name": "影视剧本",
  "levels": [
    { "key": "part", "label": "幕", "min": 3, "max": 3 },
    { "key": "chapter", "label": "场", "min": 20, "max": 60 },
    { "key": "beat", "label": "节拍", "min": 2, "max": 8 }
  ],
  "entities": {
    "character": ["姓名", "身份", "目标", "声口"],
    "scene": ["地点", "时间", "在场人物"]
  },
  "blueprintFields": ["场景目的", "冲突", "转折", "出场人物"],
  "prompts": { "beat": "…", "draft": "…", "assemble": "…" },
  "export": { "format": "fountain", "docx": false },
  "wordTarget": { "chapter": 2500, "total": 60000 }
}
```

- 项目创建时选模板，把 schema **快照**进 `novels.meta`；之后改模板不影响存量项目（可手动「升级模板」）。
- UI 标签全部从模板取：小说显示「卷/章」，剧本显示「幕/场」，宣传片显示「段落/镜头」。

### 7.2 内置模板（首批 6 个）

| 模板 | 层级 | 特有字段 | 导出 |
| --- | --- | --- | --- |
| 长篇小说 | 卷 / 章 / 段 | 视角、时间线、伏笔 | docx / md |
| 影视剧本 | 幕 / 场 / 节拍 | 场景、在场人物、动作/对白 | Fountain / docx |
| 短剧（竖屏） | 集 / 场 / 钩子节拍 | 时长、钩子、反转 | md / 分镜表 |
| 宣传片脚本 | 段落 / 镜头 | 画面、旁白、字幕、时长 | 分镜表 / docx |
| 学术论文 | 章 / 节 / 论证单元 | 摘要、关键词、参考文献 | docx |
| 公文 | 部分 / 条 / 款 | 发文机关、主送、附件 | docx |

### 7.3 自定义模板

- 「设置 → 模板」里可视化编辑：层级（增删改标签/数量）、实体字段、章纲字段、提示词、导出格式、字数目标。
- 保存进本地 `templates` 表（`kind=custom`），可导出/导入 JSON 文件，可另存为、复制内置模板再改。

### 7.4 导出

- Markdown（全文体）、Fountain（剧本）、docx（小说/论文/公文，P5 做，需做基础样式映射）。
- 导出前可选范围：整本 / 某卷 / 某章；论文附参考文献占位表。

---

## 8. 功能之间的读写关系

```
模板 ──决定──▶ 层级标签 / 字段 / 提示词 / 导出 / 结构蓝图
  │
  ▼
碎片池 ──AI组装──▶ 结构（脑图·大纲）──▶ 章节 ──▶ 段落块 ──▶ 正文
  ▲                    ▲                                  │
  │                    └──────── 脑图换序 ◀───────────────┘
  │                                    (structure.changed)
  └── 存为碎片 ◀── 正文选中 / 素材导入
                                        │
文风档案 · 人物 · 设定 · 伏笔 · 档案 · 知识库 ──上下文──▶ 伴写 ──候选──▶ 正文
```

- 伴写读：结构、章纲、档案、人物、设定、素材、文风、知识库；写：候选正文/候选资料，作者确认后落库。
- 碎片组装读：碎片池、结构库、模板；写：卷/章/节拍节点、章纲。
- 脑图读：结构 + 块投影；写：`order_index`、节点坐标、关联边、节拍节点。

---

## 9. 分期实施

| 期 | 内容 | 产出 | 验收 |
| --- | --- | --- | --- |
| P0 结构内核 | v10 迁移、块 ID 扩展、块投影、`lib/blocks.ts`、结构变更 API、备份表清单 | 老数据无损升级；换序 API 可用 | 单测 + smoke：换序后正文/投影一致 |
| P1 脑图双向 | 画布、自动布局、拖拽换序/换父、关联线、碎片节点、事件同步 | 脑图改顺序 → 正文字段跟着变 | 三视图同源演示；409 冲突提示 |
| P2 伴写 | 上下文条、模式、ComposeBrief、边说边写、@引用 | 右侧栏新版；四种润色方向 | 续写/润色/按素材生成各出候选并落库 |
| P3 碎片→故事 | 碎片池、聚类、结构库、节拍生成、映射、逐章起草 | 从 10 条碎片到一个可写大纲 | 每步可改可重跑；记录可回溯 |
| P4 模板 | 内置 6 模板、模板选择、自定义编辑器、导入导出、UI 标签适配 | 新建项目可选文体 | 剧本/论文项目可用；自定义模板可存可用 |
| P5 打磨 | 导出（docx/Fountain）、大图性能、快捷键、i18n、文档、备份兼容 | 可交付版本 | 双语检查、窄屏/宽屏、`npm test` 全绿 |

估时（我的实现轮次，不含你测试）：P0 半天、P1 1–2 天、P2 1–2 天、P3 1 天、P4 1–2 天、P5 1 天。每期结束打包安装、你验收后再进下一期。

---

## 10. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 段落 ID 在复制/粘贴/外部编辑中丢 | 保存时补发；块投影每次保存重建；换序 409 保护 |
| 脑图换序与正文编辑冲突 | `expectedUpdatedAt` + 显式提示，不静默合并 |
| 大图卡顿 | 视口虚拟化 + 简化边 + 300 节点软上限提示 |
| 老库迁移失败 | 迁移前自动备份（已有机制）；v10 只加列加表，不改旧列；迁移后 `integrity_check` |
| 模板范围蔓延 | 首批固定 6 个；自定义只做「表单配置 + JSON 导入」，不做脚本 |
| AI 成本 | 伴写按模式限 token；组装分步调用、可重跑单步；日志记 usage |
| 双语遗漏 | 新文案全部走 `tr()`；`check-i18n` 纳入 `npm test` |

---

## 11. 需要你拍板的决策

1. **同步粒度**：按「段落」同步（推荐，真正双向），还是只到「场景/节拍」级（更稳但脑图看不到段）？
2. **脑图交互**：自动布局为主、拖动即换序（推荐）；还是自由画布为主、连线表达结构？
3. **伴写落字**：候选块审阅后插入（推荐，安全）；还是正文内幽灵字直接续写（快但易误改）？
4. **首批模板**：小说 / 影视剧本 / 短剧 / 宣传片 / 论文 / 公文，够不够？要不要加「公众号/散文」？
5. **论文/公文导出**：本轮是否要 docx + 参考文献格式（GB/T 7714）？
6. **知识库/Obsidian**：伴写的检索上下文是这一轮做，还是放到模板之后？

---

## 12. 明确不做（本轮）

- 不做多人协作/云同步。
- 不做自动排版出版（LaTeX/InDesign）。
- 不改「AI 先候选、作者确认」的安全模型。
- 不动现有作品的正文与结构（v10 只加列加表）。

---

## 13. 已确认的决策（2026-12-05）

| 决策 | 选择 |
| --- | --- |
| 同步粒度 | 段落级 |
| 脑图交互 | 自动布局 + 拖动即换序 |
| 伴写落字 | 候选块审阅后插入 |
| 首批模板 | 小说 / 影视剧本 / 短剧 / 宣传片 / 学术论文 / 公文 / 公众号 / 散文（8 个） |
| docx 导出与 GB/T 7714 | 放 P5 |
| 知识库 / Obsidian | P5 之后单独一期 |

## 14. P0 完成记录

- `src/yanfield/lib/blocks.ts`：顶层块切分、派生 ID、换序、文本摘要；`scripts/blocks-check.mjs` 覆盖切分/补 ID/换序/拒绝路径，已接入 `npm run check`。
- `src/yanfield/lib/db/index.ts` v10 迁移：`novels` 加 `template_id/meta`；新表 `chapter_blocks / fragments / templates`；脑图扩列（`layout_mode / ref_kind / ref_id / order_index / collapsed / color`、边 `kind`）；旧章节回填块投影并补 `data-block-id`。
- 保存链路：`PATCH /api/chapters/:id` 与 `POST /api/chapters` 重建块投影（正文原样落库）；`POST /api/chapters/:id/blocks` 单章事务换序，`expectedUpdatedAt` 不符或顺序不是当前块集合的排列 → 409。
- 编辑器：`components/editor/block-ids.ts` 给顶层块挂稳定 ID，载入补、序列化写回。
- 备份：`chapter_blocks / fragments / templates` 纳入导出与按书过滤（块按章节归属），`templates` 视为全局表。
- 验证：`npm test` 全绿（60 路由）；用 `~/.dsh/clio/clio.db` 的副本实测 v9→v10：22 个块行、正文补 ID、`integrity_check ok`。
- 尚未安装：v10 库对旧 0.1.1 是「更新版本」，等 P1 打包一起装，避免用户库先升后被旧版拒绝。

## 15. P1 完成记录（结构脑图）

- 布局内核 `src/yanfield/lib/mindmap-layout.ts`：纯函数，输出节点/连线/画布尺寸；卷按 `orderIndex` 排序，未分卷章节归入虚拟卷，章节展开时挂段落块，父节点纵向居中于子节点。
- 页面：`src/yanfield/components/mindmap/MindMapWorkbench.tsx` + 路由 `/mindmap/:novelId`（`client/app.tsx`、`client/shims/navigation.ts` 的 `useParams` 已认识该前缀）；入口在写作台顶栏的「脑图」按钮，双击章节节点可直接跳回 `#/editor/:novelId?chapterId=…`。
- 交互：SVG 自绘（无新依赖），滚轮缩放、拖空白平移、单击章节展开/收起段落（懒加载 `GET /api/chapters/:id/blocks`）、全部展开/收起/刷新。
- 拖拽换序：章节点拖到章/卷节点 → `POST /api/chapters/:id/move`（换卷或换序）；段落节点拖到同章段落 → `POST /api/chapters/:id/blocks`（带 `expectedUpdatedAt`，409 时提示刷新）；成功后写回正文、刷新树与块缓存并广播 `notifyDataChanged("chapters")`。
- 视觉：根/卷/章/段落四级配色取自主题 token；长标题截断；右上角圆点表示该章已展开。
- 测试：新增 `scripts/mindmap-check.mjs`（层级、排序、展开/折叠、连线数、边界、未分卷虚拟卷），已接入 `npm run check`；`npm test` 全绿。
- 已知边界：P1 只做结构树双向换序，手工节点/关联线、右栏伴写、碎片与模板留到后续；未分卷章节暂不能跨入分卷。
- 交付：版本 0.1.2，已装进 `~/.dsh/profiles/desktop/node_modules/dsh-clio`（host/client 与仓库 dist 的 md5 一致）；首次启动把用户的 `clio.db` 从 v9 迁到 v10（自动备份，章节正文会补 `data-block-id`，编辑器里不可见）。

## 16. P2 伴写（0.1.3）

- 入口：写作台顶栏「伴写」（钢笔图标，脑图左侧）；只在有打开章节时出现。
- 面板：资料开关（本章上文 / 大纲 / 角色与设定 / 故事档案 / 文风档案）+ 五种快捷指令 + 自由指令 + 临时素材；流式输出、字数、停止、再写一版。
- 落字：作者看过之后，才可选「插入光标处 / 替换选中 / 追加到章末」；不自动写库，不需要额外确认弹窗。
- 服务端 `lib/ai/compose.ts`：`assembleContext`（预算 6000，含文风档案守则）+ 本章末尾 1800 字 + 选中片段 + 临时素材；`resolveTarget("prose")`，温度 0.85，上限 1800 token；SSE 回 meta/delta/done，并记录 AI 用量与日志。
- 接口 `POST /api/ai/compose`；客户端 `streamCompose`；冒烟测试覆盖「流式正文 + done 结束」。
- 已知边界：不做多轮伴写对话（单次生成后可改指令重写）；不引用 Obsidian/知识库（P5）；改写只针对当前选区，跨章重组留给 P3。

## 16. P2 修订记录：行内伴写（0.1.5）

原 P2 把「伴写」做成了「填资料 → 点生成」的对话框（现在的「起草」按钮），与 WPS 式 AI 伴写语义不符。0.1.5 改为真正常驻的行内伴写：

- 写作台顶栏的羽毛按钮是开关（默认开，`clio:editor:companion` 记忆）；开时按钮高亮。
- 光标停在文末、选区为空、停笔 900ms 后，`POST /api/ai/complete` 取光标前 1200 字（含未保存内容），用当前文风档案的 rules 约束，返回 80 字以内的续写，以浅灰斜体「幽灵字」贴在光标处（Decoration widget，不进正文、不参与导出）。
- `Tab` 接受写入正文；`Esc` 忽略；继续打字、移动光标、点击别处自动消失。失败静默，不打断写作。
- 原来的对话框保留为「起草」：显式选资料、写整段，适合需要引用大纲/角色/素材的场合。
- 实现：`lib/ai/complete.ts`、`app/api/ai/complete/route.ts`、`client/api.ts` 的 `requestCompletion`、`components/editor/ghost-text.ts`、`EditorCanvas` 的防抖调度、`EditorHeader` 的开关。
- 测试：smoke 增加 `/api/ai/complete` 正常返回与正文过短（400）两条用例；`npm test` 全绿。

## 17. 0.1.6：伴写稳定性与可发现性

- 修的 bug：幽灵字出现后，任何选区变化（点击、聚焦）都会清掉它，看起来像「闪一下没了」。现在只有继续打字才会清除；点击/移动光标不再打断。
- 续写语义收紧：提示词明确「往下续，不是扩写；从最后一句停下的地方接着写，不复述不总结」，上限 60 字 / 120 token，更接近 WPS 伴写的一句半句。
- 可发现性：设置里新增「伴写」分区（开关 + 快捷键表 + 说明）；顶栏羽毛按钮高亮表示开启；开关时弹 toast 提示用法；新增 Alt+B 开关快捷键。
- 快捷键：Tab 接受、Esc 忽略、Alt+B 开关、Alt+J AI 面板。

## 18. 0.1.7：本地模型（OpenAI 兼容）与「伴写/起草」分名

- 新增 Provider 类型 `openai`（本地模型）：默认地址 `http://127.0.0.1:11434/v1`，无需 API Key；`/api/providers/scan` 自动探测 Ollama(11434) 与 LM Studio(1234)，返回各自已下载模型。
- 设置 → 模型服务新增「添加本地模型」：扫描本机 → 选一个 → 自动填地址与模型 → 保存；再到「默认模型」选中它，伴写、起草、写作助手都会走本地，接口费用为 0。
- 原「伴写」弹窗正式更名「起草」：给主题/资料写一整段；顶栏羽毛按钮才是行内伴写（Tab 接受 / Esc 忽略 / Alt+B 开关），两者不再共用名字。

## 19. 0.1.8：伴写触发条件修正

- 症状：0.1.7 里「伴写接龙」没有反应。
- 根因：触发条件写成了「光标必须在整篇文档最末尾」（`selection.from >= doc.content.size - 2`）。只要段落后还有一个空段落（写完习惯回车），或光标停在中间段落末尾，这个条件永远为假，请求根本不会发出。
- 修正：改为「选区为空、且光标在所在段落末尾」（`$from.parentOffset >= $from.parent.content.size`）；点击段末（不改字）也会重新计时；请求返回时用同样条件复核。
- 另加：失败首次弹一条「伴写没有接上：<原因>」，不再静默；成功则不打扰。
- 提示：云端模型接一句通常要 2–4 秒，停笔后请等 2–3 秒再看；本地模型会明显更快。

## 21. 运行日志（0.1.10 / 0.1.11）

用户要求「运行要有日志，方便查问题出在哪」。现在起笔自己写一份可读日志，不再只靠控制台：

- 位置：`~/.dsh/clio/logs/clio.log`（XML 数据目录内，跟数据库同级）；界面入口：**设置 → 运行日志**，支持「只看错误」、刷新、复制，并显示文件路径。
- 记录内容：AI 调用（伴写会记 provider/model 与前文长度）、模型报错（含 baseUrl、耗时）、HTTP 接口 4xx/5xx、AI 流中断、页面未捕获异常（`window.onerror` / `unhandledrejection`，最多 20 条）、伴写失败。
- 隐私：只记错误信息与长度，不写正文内容。
- 实现：`src/yanfield/lib/log.ts`（宿主端，内存 500 条 + 文件追加，超 2MB 轮转 `.1`）、`app/api/diagnostics/logs`（GET）、`app/api/diagnostics/log`（POST，客户端上报）、`http.ts` / `sse.ts` / `complete.ts` 打点、`DiagnosticsSection`。
- 排障流程：复现问题 → 打开设置里的运行日志 → 点「只看错误」→ 复制最近几条；或直接把 `~/.dsh/clio/logs/clio.log` 交给开发者读。

## 22. 伴写「长度截断」根因与修复（0.1.12）

日志（`harness/DeepSeek 账号登录/deepseek-flash`）显示每次伴写都在 1~1.4 秒后以「模型输出因长度限制被截断」失败，前文只有 20~46 字。根因不是设置，也不是网络：deepseek-flash 是推理模型，会先输出 thinking 再写正文，而伴写当时只给 120 token 的预算，预算被思考耗尽，`finish_reason=length`，正文还没开始就被判截断。

修复：
- `src/yanfield/lib/ai/complete.ts` 的单次上限 120 → 400 token。
- 捕获「长度限制」类错误后不再上抛，改为保留已收到的正文（够一句就够用）；只有真正连不上/鉴权失败才报错并显示红条。
- `src/host.ts` 的 `prepareDatabase` 现在把最终库路径写回 `process.env.CLIO_DB_PATH`，日志与数据库统一落在 `~/.dsh/clio/`（修复前日志误落在 `~/Library/Application Support/Clio/logs/`）。

## 23. 伴写设置与触发方式（0.1.13）

- 「只出一次」的根因判断：客户端靠编辑器事件起 900ms 计时，事件在输入法/自动保存/重渲染时会被吞掉，计时器不重启也不再触发；日志证据是只有首条 `前文 46 字` 请求。
- 改为 400ms 轮询：选区为空 + 光标在段末 + 停笔 ≥ 设置值 + 无在途请求 + 无当前幽灵字 + 前文 ≥12 字 → 请求；失败后 15 秒退避。
- 设置项（本机保存，键 `clio:companion`）：开关、上文范围（600/1200/2000/3500 字，默认 1200）、续写长度（40/80/140/200 字，默认 80）、出现时机（0.6/0.9/1.5 秒，默认 0.9）、风格（跟随文风档案/平实克制/文学画面/口语对白/冷峻简洁/自定义 + ≤300 字自定义要求）。
- 风格只影响「怎么写」；选「跟随文风档案」时当前启用的文风守则一起注入。默认预算按 400 token 给足推理模型思考空间。
- 写作台顶栏羽毛按钮与设置页开关同步（`useSyncExternalStore`），快捷键 Alt+B。

## 24. 伴写稳定性与自动保存档位（0.1.14）

- 日志坐实两件事：① `setCompanion is not defined`——`EditorWorkbench` 的 Alt+B 与顶栏回调还在调用已删除的旧 setter，改为统一的 `toggleCompanion()`（写 `clio:companion`）；② 伴写请求 2 秒即 `finish_reason=length` 且 `accumulated:0`——推理模型把 400 token 预算全花在思考上。
- 伴写请求现在显式传 `thinkingLevel: "off"`；若模型/服务拒绝关闭思考，自动退回该模型默认档并把预算提到 1600 token。被截断且正文为空时静默返回空（不再弹「这次没有给出续写」），只在日志留 warn。
- 自动保存改为档位：关闭（仅手动）/ 5 / 10 / 30 分钟，默认 10 分钟；旧库里的 1.2 秒小值在 `getSettings()` 迁移为 10 分钟。切章、⌘S、离开页面仍会保存一次，避免丢稿。

## 25. P3 碎片 → 故事（0.1.16）

- 入口：写作台顶栏「碎片池」图标，或直接 `/fragments/<novelId>`；编辑器里选中文字，迷你工具条多了「存为碎片」。
- 碎片池：左侧列表（全部 / 未用 / 已用 + 搜索），右侧编辑标题、正文、标签、状态；支持「新建碎片」「导入文字」（按空行切段，每段存成未用）。
- 「整理成故事」三步（`components/fragments/AssemblyWizard.tsx`）：
  1. 选叙事骨架（9 套：三幕、英雄之旅、七点、救猫咪、起承转合、短剧钩子、悬疑双线、IMRaD、公文）；
  2. AI 把选中的碎片归成事件卡（可改标题/概括、可移除、可重新整理）；
  3. 按结构节拍生成章纲（卷/章/场景/冲突/节点），预览后「写入项目」——只建卷、章与章纲，不写正文。
- 后端：`/api/novels/:id/fragments`（GET/POST）、`/fragments/import`、`/api/fragments/:id`（PATCH/DELETE）、`/api/ai/fragments/cluster`、`/api/ai/story/outline`、`/api/novels/:id/outline/apply`；骨架在 `lib/story-structures.ts`，解析与校验在 `lib/story-assembly.ts`，结构化调用在 `lib/ai/json-task.ts`。
- 写库后写作台目录与章纲立即出现新卷章；原正文与已生成的 AI 审阅不受影响。
- 测试：smoke 覆盖录入/导入/列表/改状态/聚类/章纲/落库七段；`npm test` 全绿（66 路由）。

## 26. 0.1.17：写作台白屏修复

- 现象：进写作台整块空白，`~/.dsh/clio/logs/clio.log` 记录 `ReferenceError: Cannot access 'Mt' before initialization at EditorCanvas`。
- 原因：新增的「存为碎片」回调放在 `const { toast } = useToast()` 之前，依赖数组在渲染期就读取了 `toast`，触发 TDZ。
- 修复：把回调挪到 `toast` 声明之后；`npm test` 全绿后发布 0.1.17。
- 教训：组件里新增 `useCallback`/`useMemo` 时，依赖数组会在渲染时求值；引用的 hook 返回值必须已经声明。

## 27. G0 画布内核（0.1.18）

- 数据统一：`fragments` 原样并入 `mind_nodes`（`kind='fragment'`，`note` 存正文），旧碎片池页面读写的是同一批节点；DB 升 v11，旧库自动迁移并自动备份。
- 统一图接口：`GET /api/novels/:id/graph`、`POST /api/nodes`、`PATCH|DELETE /api/nodes/:id`、`POST /api/nodes/edges`、`DELETE /api/nodes/edges/:id`。边分 `order`（顺序，正文先后）与 `relation`（关联，不影响顺序）；顺序边成环直接拒绝。
- 画布界面 `components/canvas/CanvasWorkbench.tsx`：无限画布（滚轮缩放、空白拖拽框选、节点拖动、适应视图）、右侧圆点连顺序线、顶部圆点连关联线、`⌘G` 合并为分组、拆开、自动排列、节点编辑弹窗（标题/内容/六色）、删除、缩放工具条与操作提示。
- 入口：写作台顶栏「画布」图标（`/canvas/:novelId`）。
- 尚未接：正文↔画布双向同步、章/卷容器（G1）；AI 从素材整理成章（G3）。

## 28. 画布右键菜单与旧入口下线（0.1.19）

- 删除「碎片池」「脑图」两个入口与页面（`components/fragments/FragmentsWorkbench.tsx`、`components/mindmap/MindMapWorkbench.tsx`），路由只保留 `/canvas/:novelId`；旧脑图 API 保留但不再有入口（G1 统一进画布）。
- 画布右键菜单：节点＝编辑 / 复制 / 粘贴 / 从这里连顺序线 / 用选中的节点生成故事 / 删除；连线＝删除连线；空白＝新建素材 / 粘贴 / 用全部素材生成故事 / 自动排列 / 适应视图。
- 快捷键：`⌘C` 复制、`⌘V` 粘贴、`⌘D` 复制一份、`⌘G` 合并分组、`⇧⌘G` 拆开、`⌫` 删除、`Esc` 取消连线/关菜单。
- 「生成故事」把画布节点当作素材直接打开组装向导（选骨架 → 事件卡 → 章纲 → 写入项目），不再需要单独的碎片池。

## 29. 0.1.20：画布白屏修复 + 防白屏兜底

- 白屏根因：`CanvasWorkbench.tsx` 用了 `<AssemblyWizard>` 但漏了 import，渲染时 `ReferenceError: AssemblyWizard is not defined`，整个插件面板被 React 卸掉。
- 兜底：新增 `components/ui/error-boundary.tsx`，在 `client/index.tsx` 包住整个 `ClioApp`；任何页面渲染异常时显示错误信息 + 「重试」/「刷新页面」，并把错误写进运行日志（scope=page）。
- 防回归：新增 `scripts/type-check.mjs` + `tsconfig.check.json`，只拦 TS2304/2448/2454/2552（未定义标识符、先用后声明），已并入 `npm run check` 与 `npm test`。这类白屏 bug 会在构建前被挡住。

## 30. 0.1.21：结构化任务抗截断

- 日志：`json-task` 报「模型输出因长度限制被截断」，出在「生成故事」的聚类/章纲。
- `runJsonTask` 改写：优先用非推理模式（`thinkingLevel: "off"`）把 token 全留给正文；若该模型不支持再退回原推理档；若仍被截断但已收到的 JSON 完整，直接采用；不完整则返回 502 与可操作提示（少选素材/分两次/调高「单次输出上限」）。
- 聚类收紧：一次最多 40 条碎片、每条只喂前 600 字、最多 8 张事件卡；向导的可选上限同步为 40。

## 31. 0.1.22：本地模型与错误序列化

- 日志暴露两个独立问题：① `ApiError` 构造顺序写反（`new ApiError(502, "…")`），`Response` 收到非法状态码，接口 500；② Ollama 上的推理型本地模型把输出预算耗在思考上，正文 0 字并被判截断。
- `ApiError` 加参数防御与状态码收敛；`json-task` 增加「换更大额度重试」和「截断但 JSON 完整就直接采用」；伴写在截断且 0 字时用 4 倍额度重试一次。
- 本地模型仍只思考不出字时，建议在 Ollama 侧换非推理模型（如 qwen2.5:14b），或在设置里调高「单次输出上限」。

## 32. 0.1.23（G1a）：卷、章上图

- 画布现在自动物化目录：卷在左列、章在右列，位置与顺序跟随目录；目录里删掉的章/卷会从画布移除（连带连线）。
- 章节点：双击进写作台；右键「打开写作台」；拖到另一章上换位、拖到卷上移到卷末（走 `POST /api/chapters/:id/move`，不是画布坐标）。
- 卷/章节点不参与删除、编辑与分组——结构以目录为准；画布只提供换位入口。
- 章节标题/卷名变化会在下次打开画布时同步。

## 33. 0.1.24（G1b）：正文段落上图，双向可拖

- 章节点右上「段落」按钮展开该章正文段落：按需拉 `GET /api/chapters/:id/blocks`，不落库；再点收起。
- 段落节点贴在章右侧一列，虚线卡片、只读预览（前 80 字）；拖动段落到同章另一段 = 换序，调用 `POST /api/chapters/:id/blocks`（带 `expectedUpdatedAt`），正文与投影一起更新；双段冲突时提示并刷新，不覆盖。
- 段落节点不参与删除、分组、连线与坐标保存；双击/右键「打开写作台」回到该章。
- 写作习惯双向：顺写的人正文自动出现在画布；从画布搜集素材的人先摆节点，再落成章。

## 34. 0.1.25：结构默认连线与「按建立先后」兜底

- 卷 → 章 → 段落按现有顺序自动串成虚线链（`autoEdges`，不落库）；用户画过的同一对顺序线优先，默认线自动让位。
- 选中节点「生成故事」时：存在顺序线就沿链走（从没有入边的节点开始，链尾之后按建立先后补齐）；完全没有连线时按节点建立时间升序。
- 修正 `listFragments` 原来按 created_at **降序**，改为升序（与「先来后到」一致）。
- 段落节点仍只在展开章时出现，因此默认连线也只在该章展开时绘制。

## 35. 0.1.25（G3 + P4 + P5）

- G3 收束：画布「分组」节点右键「用这一组收束成故事」，把组内（含嵌套组）素材按 `orderIndex` 交给组装向导。
- P4 八文体模板：`lib/templates.ts` 定义小说/影视剧本/短剧/宣传片/学术论文/公文/公众号/散文，含体例 `aiGuide` 与小节提示；`novels.template_id` 落库；新建与编辑作品都可选；`lib/ai/context.ts` 把模板体例注入 AI 上下文。
- P5 导出：新增 Fountain 格式（标题页 + 每章强制场景标题 + 动作行）；新增 Obsidian 导出（POST `/api/export/:novelId/obsidian`，写 `<库>/起笔/<书名>/` 每章一个 `.md` + `索引.md` 双链）；作品概览「导出全书」改为导出弹窗。
- 交付文档：`docs/TEST-GUIDE.md`（逐功能步骤 + 勾选清单 + 自测结果 + 已知边界）。
- 自动化：smoke 增加 Fountain 与 Obsidian 用例；`npm test` 全绿（build/check/i18n/blocks/mindmap/type-check/backup/smoke）。

## 36. 结构化模板与 AI 素材连线

- `lib/templates.ts` v2：模板含 `unitLabel/groupLabel/exportKind/sections`，并生成 `unitScaffoldHtml`；新建单元与「大纲写入」都按模板预置骨架。
- 画布按模板显示单元名（场/集/镜头/节/篇）与分组名（幕/季/章/辑）。
- Fountain 导出对剧本/短剧解析小节：场景标题 → `. ` 行，动作 → 动作行，对白 → 「角色 / 台词」两行。
- 画布新增「AI 梳理连线」（`POST /api/ai/nodes/arrange`）：按选定故事结构给素材排序并标节拍，确认后写成顺序线；章节点新增「把选中素材按顺序接入本章」。

## 37. 0.1.26：素材场、封面与品牌

- 名称：「起笔 Clio」；图标换成蓝笔（`icon.svg` + `components/brand/InkstoneMark.tsx` + 市场图标 png 重新渲染）。
- 关于致谢砚田（Yanfield）原作者。
- 概念收敛：画布正式命名为「素材场」，成为作品二级导航第三栏（概览 / 写作 / 素材场）。
- 概览两个入口卡：结构素材画布、搜集素材。
- 封面：`novels/[id]/cover` POST/DELETE + `covers/[name]` GET；`CoverPicker` 支持上传/替换/移除；书架卡与概览页渲染图片封面；新建作品在建好后自动上传先选的图。
- 搜集素材：`CollectMaterialsDialog` 把「来源 / 标题 / 链接 / 摘录 / 标签」写成语料节点（`source: book|web|paper|thought:<...>`），落在素材场底部空白区。
- 下一步：网页抓取正文、PDF/EPUB 导入、引用清单与全文检索。

## 38. 0.1.25（文件管理 v1）

- 设置 → 本地文件：作品文件夹根目录（默认 `~/Documents/起笔`），可改、可打开、可恢复默认。
- 每本书一个文件夹：`正文/`（每章一个 Markdown，带 frontmatter）、`素材/`（画布素材汇总）、`导出/整本.md`、`备份/`、`说明.txt`。
- 概览与输出页都加了「作品文件夹」卡：打开文件夹、导出到文件夹（写完在 Finder 中定位）。
- 数据库仍是唯一真相源；文件夹是只读副本，不反向写回，避免库与文件打架。
- 服务端：`lib/files.ts`（路径、建目录、正文转 Markdown、导出）、`/api/files`（GET/PATCH）、`/api/files/reveal`（仅限根目录内）、`/api/novels/:id/folder`、`/api/novels/:id/folder/export`。
- 已知：正文编号按目录顺序（未分卷在前、再按卷/章），不按 chapter.orderIndex 重排。
