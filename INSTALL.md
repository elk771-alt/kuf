# 安装起笔 Clio

起笔是一个 DeepSeek Harness（DSH）插件。安装一次，之后在 Harness 侧栏点「起笔 Clio」就能用。

## 方式一：在插件页按包名安装（推荐，不需要命令行）

1. 打开 DeepSeek Harness → 左下角 **Plugins**（插件）。
2. 在添加插件处输入包名 **`dsh-clio`**，确认安装。
3. 安装完成后**完全退出 Harness 再打开**（⌘Q / 右上角退出，不是关窗口）。
4. 侧栏出现「起笔 Clio」，点进去，选一个文体模板，开始写。

包在 npm 上：[dsh-clio](https://www.npmjs.com/package/dsh-clio)。

## 方式二：下载安装包

1. 下载安装包：[`releases/dsh-clio-1.0.11.tgz`](releases/dsh-clio-1.0.11.tgz)（点开页面右上角 **Download**）。
2. Harness → 左下角 **Plugins** → **Add plugin**，选择刚下载的 `.tgz` 文件。
3. 完全退出 Harness 再打开；侧栏出现「起笔 Clio」。

## 方式三：从源码目录安装

适合想改代码的人：

```bash
git clone https://github.com/elk771-alt/kuf.git
cd kuf
npm ci
npm test          # 构建 + 自检 + 冒烟测试
```

然后在 Harness 里 **Plugins → Add plugin**，选择 `kuf` 这个文件夹（或其中的 `dsh-clio-*.tgz`）。

## 首次使用

1. 侧栏「起笔 Clio」→ 书架 → **新建作品**。
2. 选文体模板：小说 / 影视剧本 / 短剧 / 宣传片 / 学术论文 / 公文 / 公众号 / 散文，也可以从零自定义。
3. 写作台顶栏五个板块：**概览 · 素材场 · 写作 · 校对 · 输出**。
4. 写不动时按 `Alt+B` 开伴写：停笔片刻，光标后浮出浅灰续写，`Tab` 接受，`Esc` 忽略。
5. 写完去 **输出**：Markdown / 纯文本 / Fountain / Word / 打印，或写进 Obsidian。

## 环境要求

- DeepSeek Harness ≥ 0.2.1-rc.5
- 不需要额外安装 Node.js（Harness 自带运行时）
- 模型：用 Harness 里已登录的 DeepSeek 账号即可；想省钱可在 **设置 → 模型** 里加本地 Ollama / LM Studio。

## 数据存在哪

- 作品、素材、设置：`~/.dsh/clio/clio.db`（单一 SQLite 库，自动保留升级前备份）
- 作品文件夹、自动备份、版本：设置 → 本地文件（默认 `~/Documents/起笔`）
- 运行日志：`~/.dsh/clio/logs/clio.log`（设置 → 运行日志可直接看）

## 卸载

Plugins 里停用或移除 `dsh-clio` 即可。作品数据保留在 `~/.dsh/clio/`，想彻底删除再手动删这个文件夹。
