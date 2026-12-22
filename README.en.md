<div align="center">

<img src="icon.svg" alt="Clio: a vermilion field grid and an ink drop on a rice-paper tile" width="88" height="88">

# Clio 起笔

**A long-form writing desk inside DeepSeek Harness.**

Manuscript, outline, world notes and an AI assistant on one desk.<br>
Your book stays local, the model is the DeepSeek you already configured, and every AI edit is reviewed by you.

[![DSH version](https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.4-4f7864?style=flat-square)](#install)
[![Node for builds](https://img.shields.io/badge/Node-%E2%89%A5%2022.19-4f7864?style=flat-square)](https://nodejs.org)
[![Version](https://img.shields.io/badge/version-1.0.14-a97f2b&style=flat-square)](https://github.com/elk771-alt/kuf/releases/latest)
[![license](https://img.shields.io/badge/license-PolyForm%20Noncommercial-a97f2b?style=flat-square)](LICENSE)

[Install](#install) · [First run](#first-run) · [Features](#features) · [AI and cost](#ai-and-cost) · [Screenshots](#screenshots) · [Data and backup](#data-and-backup) · [Troubleshooting](#troubleshooting) · [Development](#development) · [中文](README.md)

</div>

> [!NOTE]
> Clio is still being polished; UI and behavior will keep changing. Bugs and ideas are welcome in [Issues](https://github.com/elk771-alt/kuf/issues/new/choose) — the Bug report / Feature request forms (with environment and steps) get fixed faster. Pull requests are welcome too.

> Screenshots below are from the Yanfield era; 1.0 (material canvas, inline companion, templates) still needs new captures. The live UI is authoritative.

The three-pane writing desk in DeepSeek Harness — chapter tree, prose, and the AI assistant side by side. All UI labels in these screenshots are English; the manuscripts shown are the bundled Chinese demo books (create a new book to write in English).

<p align="center"><sub>Three-column writing desk · sample manuscript · click for full size</sub></p>

## What this plugin is

Clio is a **DeepSeek Harness plugin**, not a standalone app. After installation a **Clio** entry (「起笔」 when the interface is Chinese) appears in the Harness sidebar; opening it gives you a long-form writing desk rendered inside the panel.

- **Writing desk** — novels / volumes / chapters, three columns (outline · prose · AI), autosave, word counts, focus mode, adjustable typography, and two themes (rice-paper light, night-sail dark).
- **My documents** — write long-form documents across books, then insert one into any chapter. The document and the chapter's live block stay in sync both ways; removing the block detaches the reference without deleting the document. The document editor has the same AI assistance: chat, seven writing shortcuts, ask AI about a selection, and companion suggestions when you pause. Once embedded, AI-applied edits also reach the book. Click Save to file to write a Markdown copy on your computer, or choose Save as for Markdown, plain text, or Word (`.docx`); Word and WPS can open the DOCX for further editing. The document page also includes basic formatting (font, size, paragraph style, alignment, lists and more) and a Print button that opens the system print dialog, where you can also save a PDF.
- **One pipeline** — Overview / Material field / Writing / Review / Export, all one click apart: collect material first, or write first and break it back into the map.
- **Material field** — an infinite canvas for ideas, scenes, excerpts and paragraphs. Order lines decide prose order, relation lines carry subplots; group and drag to consolidate.
- **Gather from the web** — describe a topic and Clio plans Chinese and English queries, searches Bing, fetches page text, and translates foreign titles into Chinese; pick what you need and keep it in the current book's material pool. Paywalled sources are listed with a link only.
- **Companion & draft** — pause and a pale suggestion appears after the caret (Tab accepts, Esc dismisses; tune context, length and style). Use Draft when you need a whole passage from your materials.
- **Style profiles** — extract rules from your own writing, or pick a preset / custom example; the assistant and companion write to it.
- **Knowledge base** — reusable notes across books, cited with `@knowledge` while writing.
- **Notes at hand** — chapter blueprints, characters, world settings, foreshadowing and story archives live in the left rail, edited in place without leaving the page.
- **AI proposes, you decide** — the assistant reads your notes, works in several steps, and proposes prose and note changes; prose is reviewed paragraph by paragraph (green insertions, red deletions) and only what you keep is written into the manuscript.
- **Local first** — manuscript, notes and conversations live in a local SQLite file; use the DeepSeek service already configured in Harness, or a local model through Ollama / LM Studio.
- **Local files & backups** — export a book to your own folder (prose / material / full text / backups); standalone documents go in `文档/` under the same root. Automatic snapshots and restorable versions are included, and you can export Markdown, plain text, Fountain, Word or Obsidian.
- **English and Chinese** — the interface follows the Harness language (`Settings → General → Language`): the sidebar entry and every screen switch between 起笔 and Clio. Manuscripts are never translated, and the AI replies in the language you write in.

## Install

Requires DeepSeek Harness `>=0.3.0-rc.4`.

1. In DSH, open **Plugins → Add plugin**.
2. Enter `dsh-clio` in **Package name or address** and click **Install**.
3. Click **Enable now** if prompted, then open **Clio** from the left sidebar. If DSH prompts you to restart, quit Harness completely and reopen it. Find the version and build time under **Clio → Settings → About**.

![Clio writing desk: contents, prose and the AI panel](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-workspace.jpg)

About 14 seconds, recorded in the Chinese interface with the light theme. Click the GIF for full size.

When you open the Clio library or editor, Harness checks whether a compatible update is available for the current installation. Use the update button on the library notice or in the editor toolbar to review and confirm it in the Harness plugin details. You can dismiss the notice for that release or check manually in Clio under **Settings → About**. If DSH reports that it cannot find `pnpm`, install pnpm and make sure it is on the `PATH` of the environment that launches DSH.

## First run

1. Open **Clio** from the sidebar and click **New book** on the shelf (title, genre, cover color, one-line pitch).
2. Open the novel and click **Write** to enter the three-column desk.
3. Type into the AI box on the right, e.g. "make the first paragraph more vivid, only the first paragraph", "draft a blueprint for the next chapter", "create a character card for Zhou Wan".
4. Prose edits open in a review view: keep or revert each paragraph, then press **Confirm review** — only kept paragraphs are written. Note changes are confirmed item by item in the task card.

Where the model comes from (`Settings → Model services`):

| Route | What you need | Notes |
| --- | --- | --- |
| DSH account sign-in | Signed in to DeepSeek inside Harness | Recommended, zero setup, balance readable |
| Official API key | `DEEPSEEK_API_KEY` | Pay per token; can also be stored on Harness' model page |
| Custom DSH model | Configure the API under Settings → Models in DSH | Connects to LM Studio, vLLM, or llama.cpp |
| Offline demo | Nothing | Template text only, for trying the UI; cannot really edit |

Pick a model in Clio's Model services or in the writing assistant. Models are grouped by DSH route.

## Features

*English screenshots are pending; the Chinese captures below show the same layout.*

**Writing**

- Novel / volume / chapter tree with word counts and status; create, reorder, navigate
- Autosave with an adjustable delay, manual save, and live word, paragraph, and reading-time stats
- Chapter version history with snapshots, previews, and an automatic snapshot before restoring earlier text
- Typography controls: serif or sans, size, weight, line height, letter spacing, paragraph spacing, margins, max line width
- Focus mode, typewriter mode, writing goal and daily target
- `Alt + 1` collapse the outline, `Alt + J` focus the AI box, `Ctrl / ⌘ + K` quick jump, `Ctrl / ⌘ + F` find in chapter

**Notes**

- Three-level outline: book / volume / chapter blueprints (goal, conflict, scene beats, hooks)
- Character cards, world settings, foreshadowing, story archive (chapter summary, character states, setting changes, timeline, unresolved conflicts)
- Settings stay hidden from the AI until their reveal chapter; turning off "AI visibility" hides them even from explicit `@` references
- TXT import (chapter titles detected, preview before writing), Markdown / TXT export

**AI assistant**

- One conversation handles continuation, rewriting, card creation, note edits and blueprint drafting, with skill presets, style presets and a customizable persona
- `@` to reference chapters, characters, settings, foreshadowing and archives; context budget and per-section preview
- Progress steps keep their order, the current step updates in place, and autoscroll pauses while you read back
- Prose changes are reviewed inline (green insertions, red deletions); note changes are compared field by field
- The assistant finds and reads material as needed, then prepares changes for review. You can review successful changes in a batch and check any failures in the execution log. Ask for notes alongside new prose to get note proposals with source quotes you can verify
- Save frequently used instructions as prompt presets. The toolbar's continuation, expansion, polishing, and AI-tone cleanup shortcuts use the corresponding presets


## AI and cost

- **Models** — models from all available DSH routes appear in both `Settings → Model services` and the writing assistant. See [AI and cost](docs/en/ai-and-cost.md) for LM Studio, vLLM, and llama.cpp setup.
- **Catalog** — `deepseek-flash` (DeepSeek-V4.1-Flash, text and images) and `deepseek-v4-pro` (DeepSeek-V4-Pro, text only), roughly 1M tokens of context each; new models registered in Harness are synced automatically.
- **Balance** — the **Balance** button under the composer queries the signed-in DSH account, no key needed.
- **Cost** — the footer shows *today's* cumulative estimate, not a single task. Unit prices come from a built-in DeepSeek price table and switch between peak and off-peak by Beijing time (peak: weekdays 09:00–12:00 and 14:00–18:00; everything else, including weekends and public holidays, is off-peak at half price). **Estimates only — the DeepSeek bill is authoritative.**
- **Usage controls** — a short model call determines the scope of each request. Routine decisions skip deep thinking, short polishes use a lower thinking level, and long tool results are paginated.

## Screenshots

More: [shelf](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-library.jpg) · [writing desk](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-workspace.jpg) · [material canvas](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-canvas.jpg) · [export](https://raw.githubusercontent.com/elk771-alt/kuf/main/docs/screenshots/clio-export.jpg) · [screenshot notes](docs/screenshots/README.md)

## Data and backup

- Manuscripts live in `$DSH_HOME/yanfield/yanfield.db` (plus `-wal` / `-shm`). `Settings → Data` shows the real path and can open the folder.
- Set `YANFIELD_DB_PATH` to select a database file. If the profile's `cordis.patch.yml` sets the plugin's `dataDir`, its `yanfield.db` takes precedence.
- In **Settings → Data → Export backup**, download a `.yanfield` file. Select books to back up their manuscripts, story notes, and AI history, plus the documents those books actually reference. A full backup also includes all standalone documents, global settings, presets, model service configuration, and statistics.
- Use **Import backup** to preview the file and import copies. With a full backup, you can also **Restore full library**. Clio creates a `yanfield-before-restore-*.db` snapshot in the data folder first. To roll back, quit Harness, replace the current database with that snapshot, and move the current database’s matching `-wal` and `-shm` files out of the folder.
- Full exports omit model service API keys by default. Select **Encrypt the backup and include model service API keys** to transfer keys stored in Clio. Set up Harness-managed accounts and credentials separately on the destination.
- Before upgrading the database schema, Clio creates a full snapshot in the same folder. If the backup fails, the upgrade stops. After a successful upgrade, Clio keeps the three most recent automatic upgrade backups.
- Removing the plugin does not delete your manuscript; the database stays where it is.

## Troubleshooting

<details>
<summary>No **Clio** entry in the sidebar</summary>

Make sure you fully quit and restarted Harness (a page refresh is not enough), then check `Settings → Plugins` that `dsh-clio` is enabled and at the version you just installed.
</details>

<details>
<summary>"no API key" / model unavailable</summary>

The selected model uses the official API key route, which needs a credential. Pick a model in the DeepSeek account group in Clio or enter the API key under Settings → Models in DSH.
</details>

<details>
<summary>Balance shows a dash or says not signed in</summary>

Balance comes from the DeepSeek account signed in to Harness. Sign in there first, then press **Balance** again.
</details>

<details>
<summary>Cost always says unknown</summary>

That request returned no usage (for example it was interrupted), or the model is not in the built-in price table and no unit price is configured in `Settings → AI & context`. Fill in the three prices to get an estimate.
</details>

<details>
<summary>Where is my manuscript / how do I move it</summary>

See “Data and backup” above. Export a full backup and restore it on the new machine.
</details>

<details>
<summary>Uninstall</summary>

```bash
dsh plugin --profile desktop remove dsh-clio
```

Then restart Harness. Your manuscript is not deleted.
</details>

## Development

Requires Node.js ≥ 22.19 (build and checks only; the runtime comes from Harness).

```bash
npm ci      # install build dependencies from package-lock.json
npm test    # build dist/, check the manifest and run smoke tests
```

```bash
client/     plugin half: Shadow DOM mount, slot registration, style entry
src/host.ts host half: REST/SSE routes under /yanfield, model and account bridge
src/yanfield/  the desk itself (React components, domain logic, SQLite access)
scripts/    build, check, smoke, reinstall, website build
site/       source of the website (yanfield.com)
docs/       features, AI and cost, architecture, development, FAQ
```

See [development](docs/en/development.md) for the build chain and local testing, [architecture](docs/en/architecture.md) for the data model, [features](docs/en/features.md) for the full list, [AI and cost](docs/en/ai-and-cost.md) for model details, and [FAQ](docs/en/faq.md) for troubleshooting.

The website ([yanfield.com](https://yanfield.com)) is a static site in `site/`: `npm run build:site` builds it, `npm run check:site` checks it, `npm run preview:site` previews it locally, and GitHub Pages deploys it from `main`. See [website](docs/en/website.md) for build and deployment details.

中文文档：[README.md](README.md) · [docs/](docs/features.md)

## Roadmap

- **v0.2.0 (current)**: writing desk, notes system, chapter version history, AI review, and cost visibility;
- **Next**: EPUB export and more detailed writing statistics;
- **Later**: knowledge-graph view, model comparison, collaborative review.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): use, study, modify and share freely; no commercial use. Novels written with it belong to their author.
