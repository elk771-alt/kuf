# 起笔 Clio 迁移计划（dsh-yanfield 0.2.4 → dsh-clio）

> 状态：待确认 · 目标版本：`dsh-clio@0.1.1` · 代码基线：`dsh-yanfield@0.2.4`（本地已含文风档案改动）
> 本文只描述计划，未执行任何改名。

## 0. 目标与原则

1. **一个插件，叫起笔 Clio**：把当前的砚田 0.2.4 源码树整体转成起笔的身份（包名、插件 id、路由前缀、数据库目录、品牌、图标），不再保留砚田插件。
2. **数据优先**：现有 `~/.dsh/clio/clio.db`（v9，1 部作品 / 5 章 / 1 张脑图）继续可用；旧 `~/.dsh/yanfield/yanfield.db`（v7，2 部作品）先备份，再决定是否导入。
3. **合规**：保留 PolyForm Noncommercial 1.0.0 许可证、ZzimaR 的版权与 fork 声明（`LICENSE`、`NOTICE.md`、`package.json` 的 `forkedFrom`），不改许可证。
4. **低风险改造**：只改「用户可见 + 运行时身份」，不重命名内部源码目录（`src/yanfield/` 与 `@/` 别名保持不变，避免 86 个文件的大规模改动与上游冲突）。

## 1. 身份改名清单（Phase 1）

| 项目 | 现在（砚田） | 改为（起笔） | 涉及位置 |
|---|---|---|---|
| npm 包名 | `dsh-yanfield` | `dsh-clio` | `package.json` |
| 版本 | `0.2.4` | `0.1.1`（建议，见决策点） | `package.json` |
| 插件 id | `yanfield` | `clio` | `cordis.patch.yml`、`src/host.ts` 的 `name` |
| 路由前缀 | `/yanfield` | `/clio` | `src/host.ts`、`client/index.tsx` 的 `apiUrl` 前缀 |
| 用户代理 | `dsh-yanfield/<v>` | `dsh-clio/<v>` | `src/host.ts`、`src/yanfield/lib/ai/provider.ts` |
| 数据库 | `~/.dsh/yanfield/yanfield.db` | `~/.dsh/clio/clio.db` | `src/host.ts` 的 `resolveDbPath`、`src/yanfield/lib/db/data-path.mjs` |
| 环境变量 | `YANFIELD_DB_PATH` / `YANFIELD_IN_DSH` | `CLIO_DB_PATH` / `CLIO_IN_DSH`，旧名保留兼容 | 同上 |
| 侧栏与插槽 | `id: "yanfield"`、`key: "dsh-yanfield:tab"`、`data-dsh-panel-entry="yanfield"`、`layout.selectPanel("yanfield")` | 全部 `clio` / `dsh-clio:tab` | `client/index.tsx` |
| 中英品牌 | 砚田 / Yanfield | 起笔 / Clio | `locale/{zh,en}.json`、`src/yanfield/lib/i18n/*`、landing、About |
| 本地存储键 | `yanfield:theme`、`yanfield:ui-font`、`yanfield:open-settings` 等 | `clio:*` | `lib/ui/theme.ts`、`AppShell.tsx`、`components/settings/*` |
| 导出文件名 | `yanfield-*.json` | `clio-*.json` | `app/api/_lib/export.ts`、`backup/*`、`lib/backup-format.ts` |
| 图标 | 砚田田字格图标 | 使用起笔 0.1.0 的 `icon.svg` | `icon.svg` |
| 文档 | README/docs 写砚田 | 全量改为起笔；`NOTICE.md` 写明「起笔是砚田的非商用分支」 | `README.md`、`README.en.md`、`docs/` |

**保持不变（仅内部可见）**：`src/yanfield/` 目录、`@/` 别名、CSS 类前缀 `yf-`、`data-yf-*` 属性、内部 CustomEvent 名（`yf:*`）。这些改动收益为零、风险最高。

**首次启动的数据兜底**：若 `~/.dsh/clio/clio.db` 不存在而旧的 `~/.dsh/yanfield/yanfield.db` 存在，则先把旧库复制为 `clio.db`（复制前备份），保证任何情况下都不出现「一升级书没了」。校验库版本：v7 → 自动迁移到 v9；已是 v9 则不动。

## 2. 功能清单与差距（Phase 2–4）

| 功能 | 现状 | 待做 |
|---|---|---|
| 文风档案 | 后端（表 / 仓储 / `/api/styles` / 流式分析）+ 设置页 UI 已完成 | 与起笔文案对齐、端到端联调 |
| 按你的方向润色 | 无（仅内置「润色语言」预设） | 选区工具条入口 → 方向输入弹窗 → 专用流式接口 → 采纳替换 / 放弃；只影响本次 |
| 联想续写（ghost text） | 无 | `POST /api/ai/continue`（取本章尾部约 1600 字、出 3 句、温度 0.9）+ 编辑器停笔触发 + Tab 采纳 / Esc 取消 |
| 脑图 | 数据库表 + 仓储已移植（`lib/db/mind-map.ts`） | API（图、节点、连线、按大纲生成、AI 展开）、作品页「脑图」页签、画布（缩放/拖拽/连线/就地编辑） |
| 从砚田导入（可选） | 无 | `/api/import/yanfield`：只读打开旧库，复制书/卷/章/版本/大纲/设定/档案/对话/脑图，不回写源库 |

四项的验收标准都以「起笔 0.1.0 实际行为」为准：润色有方向输入且只影响本次；续写在停笔后出现浅色建议且 Tab 采纳；脑图能按大纲生成并可增删节点/连线；文风档案启用后自动注入写作上下文。

## 3. 安装与卸载（Phase 5）

当前 desktop profile 同时装着：`dsh-yanfield`（0.2.1 声明，实际 0.2.4 构建）与 `dsh-clio@0.1.0`（tgz）。

1. `npm test` 全绿 → `npm pack` 产出 `dsh-clio-0.1.1.tgz`。
2. 用 `plugin_manager` 移除 `dsh-yanfield` 与旧 `dsh-clio`，清掉 `node_modules` 残留。
3. 安装新 tgz（或开发期用 `scripts/reinstall.mjs`）。
4. 启动后核对：侧栏「起笔」、路由 `/clio`、库文件 `~/.dsh/clio/clio.db`、`user_version=9`、备份页可导出/恢复。
5. 砚田数据：`~/.dsh/yanfield/` 整体归档（先备份，不直接删）；`dsh-clio-0.1.0.tgz` 与旧构建留在桌面备查。

**回滚**：保留本次 `npm pack` 的 tgz 与 `~/.dsh/clio/clio.db` 备份；随时可装回 0.2.4 并用备份恢复。

## 4. 验证清单

- [ ] `npm test`：build、manifest check、i18n（missing = 0）、smoke 全绿。
- [ ] 中文 / 英文界面切换：侧栏、书架、写作台、AI 面板、设置、弹窗、空状态均无未翻译。
- [ ] 窄（≈860px）与宽（≈1440px）布局无重叠/截断。
- [ ] 现有 clio.db 打开正常，旧 v7 库能迁移，备份导出→恢复后表数据一致。
- [ ] 四项功能各走一遍手工路径（含失败与取消）。
- [ ] 历史数据（书、章、设定、档案、对话、脑图）无丢失。

## 5. 决策点（需要你拍板）

1. **砚田的 2 部作品**要不要搬进起笔？A. 不搬，只归档旧库（简单，约 0.5h）；B. 做「从砚田导入」功能再搬（约 2–3h）。
2. **版本号**用 `0.1.1`，还是直接 `0.2.0`（表示从 0.2.4 基线重建）？
3. **内部目录** `src/yanfield/` 是否也改名 `src/clio/`？建议不改（不可见、改动面大）。
4. 是否保留 `YANFIELD_DB_PATH` 兼容旧配置？建议保留（只读回退），不保留则必须迁移环境变量。

## 6. 工作量与顺序

| 阶段 | 内容 | 预估 |
|---|---|---|
| P1 | 身份改名 + 数据兜底 + 打包 | 半天 |
| P2 | 按你的方向润色 | 1–2 h |
| P3 | 联想续写 | 2–3 h |
| P4 | 脑图 API + 画布 UI | 约 1 天 |
| P5 | 卸载砚田 / 旧 clio、安装、回归 | 1–2 h |

顺序建议：P1（先变成「起笔」）→ P5 装一次让你确认外壳 → P2 / P3 → P4。这样你能在中途试用，而不是等全部做完。
