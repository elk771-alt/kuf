<div align="center">

<img src="icon.svg" alt="起笔：浅蓝圆角底上的一支蓝色钢笔" width="88" height="88">

# 起笔 Clio

**DeepSeek Harness 里的长篇写作台。**

正文、大纲、设定与 AI 助手，在同一张书桌上。<br>
书稿留在本地，模型用你已配好的 DeepSeek，AI 的改动由你逐段审阅。

[![DSH 版本](https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.4-4f7864?style=flat-square)](#安装)
[![构建用 Node](https://img.shields.io/badge/Node-%E2%89%A5%2022.19-4f7864?style=flat-square)](https://nodejs.org)
![版本](https://img.shields.io/badge/version-1.0.14-a97f2b&style=flat-square)
[![npm](https://img.shields.io/npm/v/dsh-clio?style=flat-square&color=4f7864)](https://www.npmjs.com/package/dsh-clio)
[![许可](https://img.shields.io/badge/license-PolyForm%20Noncommercial-a97f2b?style=flat-square)](LICENSE)

[安装](#安装) · [第一次使用](#第一次使用) · [功能](#功能) · [AI 与费用](#ai-与费用) · [截图](#截图) · [数据与备份](#数据与备份) · [排障](#排障) · [开发](#开发) · [English](README.en.md)

</div>

> [!TIP]
> **一分钟装好：** ① Harness 左下角 **Plugins** → 添加插件，输入包名 `dsh-clio` 安装；或者下载 [`releases/dsh-clio-1.0.14.tgz`](releases/dsh-clio-1.0.14.tgz) 用 **Add plugin** 选文件；② 完全退出 Harness 再打开；③ 侧栏点「起笔 Clio」。
> 图文步骤与常见问题见 [INSTALL.md](INSTALL.md)。不需要命令行，不需要装 Node。

> [!NOTE]
> 起笔还在打磨中，界面与行为会继续调整。遇到问题、有想法，欢迎在 [Issues](https://github.com/elk771-alt/kuf/issues/new/choose) 里说——用「Bug 报告 / 功能建议」模板带上环境与复现步骤会快很多；也可以直接发邮件到 **elk771@gmail.com**（主题写「起笔 Clio 反馈」），我会逐条看。也欢迎直接提 PR。目前项目由我一人维护，难免有疏漏，感谢你的理解与包涵~

<p align="center"><sub>三栏写作台 · 点击图片查看原图</sub></p>

> **本分支说明**：起笔 Clio 是 [砚田 Yanfield](https://github.com/ZzimaR/dsh-yanfield) 的非商用分支，沿用 PolyForm Noncommercial 1.0.0；上游版权归 ZzimaR。本分支在砚田 0.2.4 基础上重建，新增素材场画布、伴写与起草、文风档案、知识库、校对与输出流水线、本地文件与备份，详见 [NOTICE.md](NOTICE.md)。

功能地图、逐项测试步骤与已知边界整理在 [交付说明](docs/交付说明.md)；装好后照着 [测试说明](docs/TEST-GUIDE.md) 走一遍即可。

## 这个插件做什么

起笔是一个 **DeepSeek Harness 插件**，不是独立应用：安装后 Harness 左侧导航会出现「起笔」，点开就是一个跑在面板里的长篇写作台。

界面跟随 DSH 的语言设置（设置 → 通用 → 语言）：DSH 用英文时，侧栏显示 **Clio**，工作台、AI 面板与设置页也全部切换为英文；中文界面保持原样。书稿内容不会被翻译，AI 用你写作的语言回复。

- **写作台**：作品 / 卷 / 章三级结构，三栏布局（目录 · 正文 · AI），自动保存、字数统计、专注模式、排版可调、宣纸 / 夜航双主题。
- **我的文档**：在「我的文档」里跨作品写作，也可一键插入任意章节。插入后文档与章节里的联动块双向同步；删除章节里的块只断开引用，不会删除文档。文档页同样有 AI 协作：对话、七个写作快捷任务、选区问 AI 和停笔伴写；文档嵌入章节后，AI 写下的修改也会同步到书里。还可以「存到文件」把当前文档写成电脑里的 Markdown 副本；「另存为」提供 Markdown、纯文本和 Word（`.docx`）三种格式，Word 与 WPS 都能继续编辑。文档页带字体、字号、段落样式、对齐、列表等基础排版工具，并可直接打印或经系统打印对话框存为 PDF。
- **一条流水线**：概览 / 素材场 / 写作 / 校对 / 输出五个入口随时互通，先攒素材再写，或写完再拆回画布。
- **素材场**：无限画布上摊开灵感、场景、摘录与段落；连顺序线决定正文先后，连关联线表达暗线，拖动分组即收束。
- **全网搜集素材**：写一个主题，自动拆中英文检索词、搜必应、抓正文、把外语资料译成中文摘要；勾选后直接存进当前作品的素材池，付费内容只留链接与出处。
- **伴写与起草**：停笔片刻，光标后浮出浅灰续写（Tab 接受、Esc 忽略，可调上文范围、长度与风格）；需要整段时用「起草」带资料写。
- **文风档案**：从自己的文章里析出写作守则，或从预设与自定义范例里挑一套，AI 按它写。
- **知识库**：跨作品的设定、资料与判断，写作时用 `@知识` 直接引用。
- **资料随写随查**：章纲、设定、角色、伏笔、故事档案都在左栏，浮窗就地编辑，不离开正文。
- **AI 改稿，作者做主**：AI 读资料、多步执行，提出正文与资料改动；正文逐段对比（绿色新增、红色删除），你决定保留哪几段，确认后才写进书稿。
- **文体模板**：小说、影视剧本、短剧、宣传片、论文、公文、公众号、散文八种内置体例；剧本按「场」、论文按「节」、宣传片按「镜头」建骨架，导出按各自排版走。也可以**从零自定义模板**：单元叫法、小节骨架、体例要求与导出排版都由你定，建好后出现在「新建作品 → 文体模板」。
- **本地优先**：书稿、设定、对话都在本机 SQLite 里；模型走 Harness 已经配好的 DeepSeek，也可以接 Ollama / LM Studio 的本地模型。
- **本地文件与备份**：作品可导出到自己的文件夹（正文 / 素材 / 整本 / 备份），独立文档存到同一根目录下的 `文档/`；自动备份与版本可回滚；导出 Markdown、纯文本、Fountain 剧本、Word、Obsidian。

## 安装

需要 DeepSeek Harness `>=0.3.0-rc.4`。

1. 在 DSH 中打开 **插件 → 添加插件**。
2. 在 **包名或地址** 中输入 `dsh-clio`，点击 **安装**。
3. 安装后如果出现 **立即启用**，点击它。左侧导航出现 **起笔** 后即可打开。如果 DSH 提示重启，完全退出后重新打开。版本与构建时间可在 **起笔 → 设置 → 关于** 查看。

![起笔 Clio 的写作台：目录、正文与 AI 助手](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-workspace.jpg)

约 14 秒，中文浅色界面。点击动图可看原图。

打开起笔书架或写作台时，会通过 Harness 检查当前安装有没有兼容的新版本。有更新时可点书架提示或编辑器顶栏的更新入口，在 Harness 的插件详情里确认。关闭提醒后，同一版本不会再提示。也可以在起笔的 **设置 → 关于** 手动检查。如果 DSH 报找不到 `pnpm`，请安装 pnpm，并确认启动 DSH 的环境能在 `PATH` 上找到它。

## 第一次使用

1. 点左侧「起笔」，在书架页 **新建作品**（书名、类型、封面底色、一句话简介）。
2. 进入作品后点 **写作**，就来到三栏写作台：左栏目录 / 章纲 / 设定 / 档案 / 素材池，中间正文，右侧 AI 助手。
3. 右侧输入框直接说需求即可，例如「把第一段改得更有画面感，只改第一段」「为下一章写一份章纲」「给周晚建一张角色卡」。
4. AI 提出的正文改动会在正文区打开审阅：逐段「保留 / 还原」，点「确认审阅结果」后只写入保留的段落；资料改动在任务卡里逐项确认。

模型来源（`设置 → 模型服务`）：

| 方式 | 需要什么 | 说明 |
| --- | --- | --- |
| DSH 账号登录 | 在 Harness 里登录 DeepSeek | 推荐，零配置；余额可直接查 |
| 官方 API Key | `DEEPSEEK_API_KEY` | 按量计费；也可在 DSH 的模型服务页填写 |
| DSH 自定义模型 | 在 DSH 的「设置 → 模型」中配置 API | 可接入 LM Studio、vLLM 或 llama.cpp |
| 离线演示 | 不需要 | 只有模板文本，用于试用界面，不能真正改稿 |

在起笔的「模型服务」或写作助手中直接选择模型。模型按 DSH 路由分组。

## 功能

> 界面截图仍是砚田时期的旧图，素材场、伴写、校对与输出等新界面待补拍；以实际界面为准。

![书架：作品卡片、封面与进度](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-library.jpg)

**写作**

- 作品 / 卷 / 章三级结构；新建卷、新建章、拖拽排序，章节树显示字数与状态
- 正文自动保存（延迟可调）+ 手动保存；字数、段落、阅读时间实时统计
- 章节版本历史：保存快照、预览旧稿，并在恢复正文前自动留存当前版本
- 排版可调：衬线 / 黑体、字号、字重、行高、字间距、段落间距、页边距、最大行宽
- 专注模式（隐藏侧栏）、打字机模式（光标居中）、写作目标与每日字数
- `Alt + 1` 收起 / 打开目录，`Alt + J` 聚焦 AI 输入框，`Ctrl / ⌘ + K` 快速跳转，`Ctrl / ⌘ + F` 页内查找

**资料**

- 总纲 / 卷纲 / 章纲三级大纲（目标、冲突、场景节拍、钩子）
- 角色卡、世界观、伏笔、故事档案（本章摘要、人物状态、设定变动、时间线、待确认冲突）
- 设定在揭示章节前默认对 AI 隐藏；关掉「AI 可见性」后即使 `@` 引用也读不到
- TXT 导入（识别「第 N 章」等标题自动拆章，预览后写入）、Markdown / TXT 导出

**AI 助手**

- 一个对话里完成续写、改稿、建卡、改设定、理章纲；带技能预设、文风选择与可自定义人设
- `@` 引用章节、角色、设定、伏笔、档案；上下文预算与分节预览可调
- 关键进展按顺序保留，当前步骤原地更新；上翻阅读时暂停自动滚动
- 正文改动在正文区逐段审阅（绿色新增 / 红色删除），资料改动按字段对比
- 助手根据本轮指令查找和读取资料，再生成待审阅的改动。批量改动的成功项可以先审阅，失败项可在「执行记录」查看。需要从新稿整理资料时，可在同一条指令里提出，候选会附上可核对的正文引文
- 支持把常用指令存成提示词预设。工具栏「AI 助手」的续写、扩写、润色和去 AI 味快捷任务会使用对应的预设

![校对：空章、超长章与重名章会被一眼挑出来](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-review.jpg)

## AI 与费用

- **模型**：`设置 → 模型服务` 和写作助手的模型列表同时显示 DSH 各路由中的可用模型。LM Studio、vLLM 和 llama.cpp 的配置方式见 [AI 与费用](docs/ai-and-cost.md)。
- **模型目录**：`deepseek-flash`（DeepSeek-V4.1-Flash，支持文本与图像）与 `deepseek-v4-pro`（DeepSeek-V4-Pro，纯文本），上下文各约 100 万 token；Harness 新增模型时会自动同步进选择器。
- **余额**：输入框底部的「余额」直接查 DSH 已登录账号的余额，不需要填 Key。
- **费用**：底部「今日 N tok · 预估 ¥X」是**今日累计**的估算，不是单次任务；单价由插件内置的 DeepSeek 官方价目表提供，按北京时间自动区分高峰与空闲（高峰为工作日 9:00–12:00、14:00–18:00，其余时段与法定节假日按空闲计，空闲价是高峰价的一半）。**估算仅供参考，账单以 DeepSeek 官方为准。**
- **用量控制**：每轮先用一次短模型调用判断任务范围，一般决策轮关闭深度思考。小段润色、选区改写自动降档，较长的工具回执分页返回。

## 截图

| 书架 | 写作台 |
| --- | --- |
| [![书架：作品卡片与封面底色](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-library.jpg)](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-library.jpg) | [![写作台：目录、正文与 AI 助手](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-workspace.jpg)](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-workspace.jpg) |

| 素材场画布 | 输出 |
| --- | --- |
| [![素材场：卷、章与素材在同一张画布上](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-canvas.jpg)](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-canvas.jpg) | [![输出：Markdown、Word、文件夹、Obsidian 与打印](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-export.jpg)](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-export.jpg) |

更多：[作品概览](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-overview.jpg) · [模型服务设置（含本地模型）](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-settings-models.jpg) · [截图说明](docs/screenshots/README.md)

## 数据与备份

- 书稿默认在 `$DSH_HOME/yanfield/yanfield.db`（含 `-wal` / `-shm` 附属文件）。`设置 → 数据` 会显示实际路径并能一键打开所在文件夹。
- 用环境变量 `YANFIELD_DB_PATH` 可指定数据库文件。若 profile 的 `cordis.patch.yml` 配置了插件的 `dataDir`，优先使用该目录里的 `yanfield.db`。
- 在 **设置 → 数据 → 导出备份** 下载 `.yanfield` 文件。可以选择作品，备份正文、设定、资料和 AI 历史，并带上该作品实际引用的文档；整库备份还会包含所有独立文档，以及全局设置、预设、模型服务配置和统计。
- 在 **导入备份** 预览文件并导入作品副本。只有整库备份可用来 **恢复整库**，恢复前起笔会在数据目录保存一份 `yanfield-before-restore-*.db`。需要回退时，退出 Harness，再用该快照替换当前数据库文件，并移走当前库的同名 `-wal` 和 `-shm` 文件。
- 整库导出默认省略模型服务 API Key。请勾选 **加密备份并包含模型服务 API Key** 来迁移起笔保存的密钥。Harness 管理的账号与凭据需要在目标环境分别配置。
- 数据库结构升级前，起笔会在同一目录创建整库快照。备份失败时会停止升级。升级成功后保留最近三份自动升级备份。
- 卸载插件不会删除书稿；数据库仍在上面那个路径里。

## 排障

<details>
<summary>左侧没有「起笔」</summary>

先确认是完全退出 Harness 后重开的（不是刷新页面），再看 `设置 → 插件` 里 `dsh-clio` 是否已启用、版本是否为刚装的那次。
</details>

<details>
<summary>发消息报 no API key / 模型不可用</summary>

当前选的是「DeepSeek 官方 API Key」路由下的模型，但还没有填 Key。在起笔选择「DeepSeek 账号登录」分组下的模型，或在 DSH 的「设置 → 模型」填写 API Key。
</details>

<details>
<summary>余额显示「—」或提示未登录</summary>

余额来自 DSH 已登录的 DeepSeek 账号。先在 Harness 里登录 DeepSeek 账号，再回来点一下「查询余额」。
</details>

<details>
<summary>费用一直是「费用未知」</summary>

说明这次调用没有返回 usage（比如请求中断），或者模型不在内置价目表里、你也没有在 `设置 → AI 与上下文` 里填单价。填上三档单价后会显示预估值。
</details>

<details>
<summary>书稿在哪 / 换电脑怎么迁</summary>

见上面「数据与备份」。换机器时导出整库备份，在目标环境导入并恢复。
</details>

<details>
<summary>怎么卸载</summary>

```bash
dsh plugin --profile desktop remove dsh-clio
```

然后重启 Harness。书稿不会被删除。
</details>

## 开发

需要 Node.js ≥ 22.19（构建与自检用；运行时由 Harness 提供）。

```bash
npm ci      # 按 package-lock.json 安装构建依赖
npm test    # 构建 dist/，再运行清单检查与冒烟测试
```

```bash
client/     插件半区：Shadow DOM 挂载、插槽注册、样式入口
src/host.ts 宿主半区：/yanfield 下的 REST/SSE 路由、模型与账号桥接
src/yanfield/  写作台本体（React 组件、领域逻辑、SQLite 访问）
scripts/    构建、自检、冒烟、重装、官网构建
site/       官网（yanfield.com）源码
docs/       功能、AI 与费用、架构、开发、常见问题
```

从本地源码安装到隔离 profile 的步骤见 [本地联调](docs/development.md#五本地联调)。架构与数据模型见 [架构说明](docs/architecture.md)，功能清单见 [功能说明](docs/features.md)，AI 接入和费用见 [AI 与费用](docs/ai-and-cost.md)，排障见 [常见问题](docs/faq.md)。

官网（[yanfield.com](https://yanfield.com)）是 `site/` 下的纯静态站点：`npm run build:site` 构建，`npm run check:site` 检查，`npm run preview:site` 本地预览，推送到 `main` 后由 GitHub Pages 部署。构建和部署细节见 [官网](docs/website.md)。

English docs: [README.en.md](README.en.md) · [docs/en/](docs/en/features.md)

## 路线图

- **v0.2.0（当前）**：三栏写作台、资料系统、章节版本历史、AI 审阅与费用可视化；
- **下一步**：EPUB 导出、更细的写作统计；
- **更远**：知识图谱视图、多模型对比、协作审阅。

## 许可

[PolyForm Noncommercial 1.0.0](LICENSE)：可以自用、学习、修改和分享，不得商用。用它写出来的小说，版权归作者。
