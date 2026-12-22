import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveDbPath } from "./data-path.mjs";
import { blocksWithIds } from "../blocks";
import { countWords } from "../ui/cn";

/**
 * SQLite 访问层（使用 Node 内置 node:sqlite，零原生依赖）
 * - 数据库文件默认在系统用户数据目录（见 data-path.mjs），可用 CLIO_DB_PATH 覆盖
 * - 单例 + WAL + 外键约束 + user_version 版本化迁移
 */

// v2 的表定义。发布后，地点表的结构变更放在新的迁移里。
const LOCATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL DEFAULT 'other',
  importance TEXT NOT NULL DEFAULT 'medium',
  summary TEXT NOT NULL DEFAULT '',
  sensory TEXT NOT NULL DEFAULT '',
  layout TEXT NOT NULL DEFAULT '',
  occupants TEXT NOT NULL DEFAULT '',
  rules TEXT NOT NULL DEFAULT '',
  story_role TEXT NOT NULL DEFAULT '',
  current_state TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  ai_visible INTEGER NOT NULL DEFAULT 1,
  reveal_at_chapter INTEGER,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_locations_novel ON locations(novel_id);
`;

const CHAPTER_VERSION_SCHEMA = `
CREATE TABLE IF NOT EXISTS chapter_versions (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  chapter_title TEXT NOT NULL,
  content TEXT NOT NULL,
  word_count INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('manual', 'before_restore')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapter_versions_chapter ON chapter_versions(chapter_id, created_at DESC);
`;

const MATERIAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  color TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_materials_novel ON materials(novel_id, updated_at DESC);
`;

/** 全网搜集素材：一次检索一条记录，候选条目挂在下面，入库后指向 materials。 */
const MATERIAL_SEARCH_SCHEMA = `
CREATE TABLE IF NOT EXISTS material_searches (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  query TEXT NOT NULL DEFAULT '',
  categories TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'running',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_material_searches_novel ON material_searches(novel_id, created_at DESC);
CREATE TABLE IF NOT EXISTS material_search_items (
  id TEXT PRIMARY KEY,
  search_id TEXT NOT NULL REFERENCES material_searches(id) ON DELETE CASCADE,
  novel_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  title_original TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  site TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT '',
  paywalled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'candidate',
  material_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_material_search_items_search ON material_search_items(search_id, created_at);
`;

const STYLE_PROFILE_SCHEMA = `
CREATE TABLE IF NOT EXISTS style_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT 'text',
  source_name TEXT NOT NULL DEFAULT '',
  sample_text TEXT NOT NULL DEFAULT '',
  traits TEXT NOT NULL DEFAULT '[]',
  rules TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_style_profiles_active ON style_profiles(active, updated_at DESC);
`;

const KNOWLEDGE_SCHEMA = `
CREATE TABLE IF NOT EXISTS knowledge_entries (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_knowledge_updated ON knowledge_entries(updated_at DESC);
`;

const MIND_MAP_SCHEMA = `
CREATE TABLE IF NOT EXISTS mind_maps (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '脑图',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mind_maps_novel ON mind_maps(novel_id, created_at ASC);
CREATE TABLE IF NOT EXISTS mind_nodes (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES mind_maps(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES mind_nodes(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'idea',
  chapter_id TEXT,
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mind_nodes_map ON mind_nodes(map_id);
CREATE TABLE IF NOT EXISTS mind_edges (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES mind_maps(id) ON DELETE CASCADE,
  from_node TEXT NOT NULL,
  to_node TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mind_edges_map ON mind_edges(map_id);
`;

const CHAPTER_BLOCK_SCHEMA = `
CREATE TABLE IF NOT EXISTS chapter_blocks (
  id TEXT NOT NULL,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  block_type TEXT NOT NULL DEFAULT 'p',
  text_preview TEXT NOT NULL DEFAULT '',
  text_hash TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chapter_id, id)
);
CREATE INDEX IF NOT EXISTS idx_chapter_blocks_chapter ON chapter_blocks(chapter_id, ordinal);
`;

const FRAGMENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS fragments (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'raw',
  used_chapter_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fragments_novel ON fragments(novel_id, status);
`;

const TEMPLATE_SCHEMA = `
CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'custom',
  description TEXT NOT NULL DEFAULT '',
  schema TEXT NOT NULL DEFAULT '{}',
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS novels (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '玄幻',
  tags TEXT NOT NULL DEFAULT '[]',
  synopsis TEXT NOT NULL DEFAULT '',
  cover_key TEXT NOT NULL DEFAULT 'ink',
  status TEXT NOT NULL DEFAULT 'draft',
  word_goal INTEGER NOT NULL DEFAULT 1000000,
  target_chapters INTEGER NOT NULL DEFAULT 300,
  style_guide TEXT NOT NULL DEFAULT '',
  pov TEXT NOT NULL DEFAULT '',
  forbidden_words TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_opened_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_novels_updated ON novels(updated_at DESC);

CREATE TABLE IF NOT EXISTS volumes (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_volumes_novel ON volumes(novel_id, order_index);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  volume_id TEXT REFERENCES volumes(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  order_index INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapters_novel ON chapters(novel_id, order_index);
CREATE INDEX IF NOT EXISTS idx_chapters_volume ON chapters(volume_id, order_index);

${CHAPTER_VERSION_SCHEMA}

${MATERIAL_SCHEMA}

CREATE TABLE IF NOT EXISTS novel_outlines (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL UNIQUE REFERENCES novels(id) ON DELETE CASCADE,
  premise TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT '',
  main_plot TEXT NOT NULL DEFAULT '',
  subplots TEXT NOT NULL DEFAULT '[]',
  character_arcs TEXT NOT NULL DEFAULT '[]',
  world_rules TEXT NOT NULL DEFAULT '[]',
  ending TEXT NOT NULL DEFAULT '',
  hooks TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS volume_outlines (
  id TEXT PRIMARY KEY,
  volume_id TEXT NOT NULL UNIQUE REFERENCES volumes(id) ON DELETE CASCADE,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  summary TEXT NOT NULL DEFAULT '',
  arc_goal TEXT NOT NULL DEFAULT '',
  key_events TEXT NOT NULL DEFAULT '[]',
  foreshadow_plan TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chapter_blueprints (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL UNIQUE REFERENCES chapters(id) ON DELETE CASCADE,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  goal TEXT NOT NULL DEFAULT '',
  pov TEXT NOT NULL DEFAULT '',
  conflict TEXT NOT NULL DEFAULT '',
  emotional_arc TEXT NOT NULL DEFAULT '',
  scenes TEXT NOT NULL DEFAULT '[]',
  plot_points TEXT NOT NULL DEFAULT '[]',
  hooks TEXT NOT NULL DEFAULT '[]',
  suspense TEXT NOT NULL DEFAULT 'medium',
  twist TEXT NOT NULL DEFAULT 'medium',
  target_words INTEGER NOT NULL DEFAULT 2500,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  role TEXT NOT NULL DEFAULT 'supporting',
  gender TEXT NOT NULL DEFAULT '',
  age TEXT NOT NULL DEFAULT '',
  identity TEXT NOT NULL DEFAULT '',
  appearance TEXT NOT NULL DEFAULT '',
  personality TEXT NOT NULL DEFAULT '',
  goals TEXT NOT NULL DEFAULT '',
  secrets TEXT NOT NULL DEFAULT '',
  arc TEXT NOT NULL DEFAULT '',
  speech_style TEXT NOT NULL DEFAULT '',
  relations TEXT NOT NULL DEFAULT '[]',
  current_state TEXT NOT NULL DEFAULT '',
  ai_visible INTEGER NOT NULL DEFAULT 1,
  reveal_at_chapter INTEGER,
  tags TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_characters_novel ON characters(novel_id);

CREATE TABLE IF NOT EXISTS world_settings (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES world_settings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'custom',
  importance TEXT NOT NULL DEFAULT 'medium',
  summary TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  ai_visible INTEGER NOT NULL DEFAULT 1,
  reveal_at_chapter INTEGER,
  order_index INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_world_novel ON world_settings(novel_id, order_index);

CREATE TABLE IF NOT EXISTS foreshadows (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  planted_chapter_id TEXT,
  payoff_chapter_id TEXT,
  status TEXT NOT NULL DEFAULT 'planted',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_foreshadows_novel ON foreshadows(novel_id, status);

${LOCATION_SCHEMA}

CREATE TABLE IF NOT EXISTS story_archives (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  order_index INTEGER NOT NULL DEFAULT 0,
  chapter_summary TEXT NOT NULL DEFAULT '',
  character_states TEXT NOT NULL DEFAULT '[]',
  setting_states TEXT NOT NULL DEFAULT '[]',
  ledger TEXT NOT NULL DEFAULT '[]',
  timeline TEXT NOT NULL DEFAULT '[]',
  foreshadows TEXT NOT NULL DEFAULT '[]',
  conflicts TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'fresh',
  source_word_count INTEGER NOT NULL DEFAULT 0,
  generated_by TEXT NOT NULL DEFAULT 'ai',
  model TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_archives_novel ON story_archives(novel_id, order_index);
CREATE INDEX IF NOT EXISTS idx_archives_chapter ON story_archives(chapter_id);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '新对话',
  agent_id TEXT NOT NULL DEFAULT 'supervisor',
  mode TEXT NOT NULL DEFAULT 'chat',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_novel ON chat_sessions(novel_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  actions TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'complete',
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  usage TEXT,
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  models TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompt_presets (
  id TEXT PRIMARY KEY,
  novel_id TEXT REFERENCES novels(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  name TEXT NOT NULL,
  system_prompt TEXT NOT NULL DEFAULT '',
  user_template TEXT NOT NULL DEFAULT '',
  temperature REAL NOT NULL DEFAULT 0.8,
  model_role TEXT NOT NULL DEFAULT 'chat',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prompts_feature ON prompt_presets(feature, enabled);

CREATE TABLE IF NOT EXISTS ai_logs (
  id TEXT PRIMARY KEY,
  novel_id TEXT,
  chapter_id TEXT,
  feature TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT NOT NULL DEFAULT '',
  prompt_preview TEXT NOT NULL DEFAULT '',
  response_preview TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_created ON ai_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_novel ON ai_logs(novel_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS word_snapshots (
  date TEXT PRIMARY KEY,
  words INTEGER NOT NULL DEFAULT 0,
  ai_tokens INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_novel ON agent_runs(novel_id, created_at DESC);
`;

export type DB = DatabaseSync;

let dbInstance: DB | null = null;

function columnsOf(db: DB, table: string): Set<string> {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
}

function materialHtmlFromText(text: string): string {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return "";
  const escape = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return trimmed
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * 按 PRAGMA user_version 顺序执行的迁移；MIGRATIONS[i] 把库从版本 i 升到 i + 1。
 * 以后改表结构只追加新迁移，不要修改已发布的迁移。
 * 整次升级使用一个事务，迁移函数只负责修改表和数据。
 */
const MIGRATIONS: ((db: DB) => void)[] = [
  // v1：基线。补齐版本化之前开发期数据库缺少的列。
  (db) => {
    const logColumns = columnsOf(db, "ai_logs");
    for (const column of ["cached_input_tokens", "cache_reported_input_tokens"]) {
      if (!logColumns.has(column)) db.exec(`ALTER TABLE ai_logs ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    }
    if (!columnsOf(db, "world_settings").has("importance")) {
      db.exec("ALTER TABLE world_settings ADD COLUMN importance TEXT NOT NULL DEFAULT 'medium'");
    }
  },
  // v2：地点卡。场景发生的地方，和世界观里的规则、势力分开存。
  (db) => {
    db.exec(LOCATION_SCHEMA);
  },
  // v3：世界观不再有「地点」分类。原来的地点设定并进地点卡，避免和地点两套并存。
  (db) => {
    const rows = db.prepare("SELECT * FROM world_settings WHERE category = 'geography'").all() as {
      id: string; novel_id: string; parent_id: string | null; title: string; importance: string | null;
      summary: string | null; content: string | null; tags: string | null; ai_visible: number | null;
      reveal_at_chapter: number | null; pinned: number | null; created_at: string; updated_at: string;
    }[];
    const novelById = new Map(rows.map((row) => [row.id, row.novel_id]));
    // 旧地点没有类型字段，按名字推断类型，原有层级在第二轮恢复。
    const kindOfName = (title: string): string => {
      if (/[国朝邦]$/.test(title)) return "country";
      if (/[州郡府省县地区]$/.test(title)) return "region";
      if (/[镇乡]$/.test(title)) return "town";
      if (/[村]$/.test(title)) return "village";
      if (/[渡口关驿]$/.test(title)) return "route";
      if (/[宫殿楼阁塔寺]$/.test(title)) return "building";
      if (/[城]$/.test(title)) return "city";
      return "region";
    };
    const insert = db.prepare(
      `INSERT INTO locations (id,novel_id,name,kind,importance,summary,sensory,tags,ai_visible,reveal_at_chapter,pinned,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const row of rows) {
      const importance = row.importance === "high" || row.importance === "low" ? row.importance : "medium";
      insert.run(
        row.id, row.novel_id, row.title, kindOfName(row.title), importance,
        row.summary ?? "", row.content ?? "", row.tags ?? "[]",
        row.ai_visible ?? 1, row.reveal_at_chapter, row.pinned ?? 0, row.created_at, row.updated_at,
      );
    }
    // 目标行全部写入后再补父级，外键校验就不依赖旧行的读取顺序。
    const setParent = db.prepare("UPDATE locations SET parent_id = ? WHERE id = ?");
    for (const row of rows) {
      if (row.parent_id && novelById.get(row.parent_id) === row.novel_id) {
        setParent.run(row.parent_id, row.id);
      }
    }
    db.exec("UPDATE world_settings SET parent_id = NULL WHERE parent_id IN (SELECT id FROM world_settings WHERE category = 'geography')");
    db.exec("DELETE FROM world_settings WHERE category = 'geography'");
  },
  // v4：地点改成层级。旧的 settlement 现在拆成 city / town / village，统一并入 town，作者再按需改。
  (db) => {
    db.exec("UPDATE locations SET kind = 'town' WHERE kind = 'settlement'");
  },
  // v5：章纲加节奏标记（悬念 / 转折强度）。旧章纲一律按「中」起步，作者逐章改。
  (db) => {
    const blueprintColumns = columnsOf(db, "chapter_blueprints");
    if (!blueprintColumns.has("suspense")) {
      db.exec("ALTER TABLE chapter_blueprints ADD COLUMN suspense TEXT NOT NULL DEFAULT 'medium'");
    }
    if (!blueprintColumns.has("twist")) {
      db.exec("ALTER TABLE chapter_blueprints ADD COLUMN twist TEXT NOT NULL DEFAULT 'medium'");
    }
  },
  // v6：写作台资料列表的顺序独立于卡片内容和父级。
  (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS codex_order (
      novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
      group_key TEXT NOT NULL,
      ids TEXT NOT NULL,
      PRIMARY KEY (novel_id, group_key)
    )`);
  },
  // v7：章节正文版本历史。
  (db) => {
    db.exec(CHAPTER_VERSION_SCHEMA);
  },
  // v8：文风档案。作者自己的文章析出写作守则，跨作品注入生成请求。
  (db) => {
    db.exec(STYLE_PROFILE_SCHEMA);
  },
  // v9：脑图。作品级的自由联想面板，节点可挂章节、作者手排位置。
  (db) => {
    db.exec(MIND_MAP_SCHEMA);
  },
  // v10：结构内核。段落块投影、作品多文体字段、碎片池与模板；脑图扩成可换序的结构图。
  (db) => {
    const novelColumns = columnsOf(db, "novels");
    if (!novelColumns.has("template_id")) db.exec("ALTER TABLE novels ADD COLUMN template_id TEXT NOT NULL DEFAULT 'novel'");
    if (!novelColumns.has("meta")) db.exec("ALTER TABLE novels ADD COLUMN meta TEXT NOT NULL DEFAULT '{}'");
    db.exec(CHAPTER_BLOCK_SCHEMA);
    db.exec(FRAGMENT_SCHEMA);
    db.exec(TEMPLATE_SCHEMA);
    const mapColumns = columnsOf(db, "mind_maps");
    if (!mapColumns.has("layout_mode")) db.exec("ALTER TABLE mind_maps ADD COLUMN layout_mode TEXT NOT NULL DEFAULT 'auto'");
    const nodeColumns = columnsOf(db, "mind_nodes");
    const nodeAdditions: [string, string][] = [
      ["ref_kind", "TEXT NOT NULL DEFAULT 'idea'"],
      ["ref_id", "TEXT NOT NULL DEFAULT ''"],
      ["order_index", "INTEGER NOT NULL DEFAULT 0"],
      ["collapsed", "INTEGER NOT NULL DEFAULT 0"],
      ["color", "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [name, ddl] of nodeAdditions) {
      if (!nodeColumns.has(name)) db.exec(`ALTER TABLE mind_nodes ADD COLUMN ${name} ${ddl}`);
    }
    const edgeColumns = columnsOf(db, "mind_edges");
    if (!edgeColumns.has("kind")) db.exec("ALTER TABLE mind_edges ADD COLUMN kind TEXT NOT NULL DEFAULT 'association'");
    // 旧节点里挂了章节的，就是章节节点；其余保持自由灵感。
    db.exec("UPDATE mind_nodes SET ref_kind = 'chapter', ref_id = chapter_id WHERE chapter_id IS NOT NULL AND chapter_id <> ''");
    backfillChapterBlocks(db);
  },
  // v11：画布统一。碎片并进节点表，补齐画布字段（位置/尺寸/标签/状态/来源）。
  (db) => {
    const nodeColumns = columnsOf(db, "mind_nodes");
    const additions: [string, string][] = [
      ["tags", "TEXT NOT NULL DEFAULT '[]'"],
      ["status", "TEXT NOT NULL DEFAULT 'raw'"],
      ["source", "TEXT NOT NULL DEFAULT ''"],
      ["used_chapter_id", "TEXT"],
      ["w", "REAL NOT NULL DEFAULT 0"],
      ["h", "REAL NOT NULL DEFAULT 0"],
    ];
    for (const [name, ddl] of additions) {
      if (!nodeColumns.has(name)) db.exec(`ALTER TABLE mind_nodes ADD COLUMN ${name} ${ddl}`);
    }
    const createMap = db.prepare("INSERT OR IGNORE INTO mind_maps (id, novel_id, title, created_at, updated_at) VALUES (?,?,?,?,?)");
    const insertNode = db.prepare(
      "INSERT OR IGNORE INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at, ref_kind, ref_id, order_index, collapsed, color, tags, status, source, used_chapter_id, w, h) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    const fragments = db.prepare("SELECT * FROM fragments").all() as Record<string, unknown>[];
    fragments.forEach((row, index) => {
      const novelId = String(row.novel_id);
      const mapId = `map-${novelId}`;
      createMap.run(mapId, novelId, "画布", String(row.created_at), String(row.updated_at));
      insertNode.run(
        String(row.id), mapId, null, String(row.title ?? ""), String(row.body ?? ""), "fragment", null,
        (index % 4) * 300, Math.floor(index / 4) * 170,
        String(row.created_at), String(row.updated_at), "fragment", "", index, 0, "",
        String(row.tags ?? "[]"), String(row.status ?? "raw"), String(row.source ?? "manual"), row.used_chapter_id ?? null,
        0, 0,
      );
    });
    },
  // v12：个人知识库。跨作品的词条，写作/起草时按条引用。
  (db) => {
    db.exec(KNOWLEDGE_SCHEMA);
  },
  // v13：书架自定义顺序。初始顺序与当前「最近更新」一致，之后由作者拖拽改写。
  (db) => {
    if (!columnsOf(db, "novels").has("sort_order")) {
      db.exec("ALTER TABLE novels ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0");
    }
    const rows = db
      .prepare("SELECT id FROM novels ORDER BY COALESCE(last_opened_at, updated_at) DESC, created_at DESC")
      .all() as { id: string }[];
    const update = db.prepare("UPDATE novels SET sort_order = ? WHERE id = ?");
    rows.forEach((row, index) => update.run(index, row.id));
  },
  // v14：素材池。把画布上已有的自由素材/笔记回填成可独立写作的素材文档，节点改为引用素材。
  (db) => {
    db.exec(MATERIAL_SCHEMA);
    const rows = db
      .prepare(
        `SELECT n.id, n.title, n.note, n.created_at, n.updated_at, m.novel_id
         FROM mind_nodes n JOIN mind_maps m ON m.id = n.map_id
         WHERE n.kind IN ('fragment', 'note') AND COALESCE(n.ref_kind, '') = ''`,
      )
      .all() as {
      id: string;
      title: string;
      note: string;
      created_at: string;
      updated_at: string;
      novel_id: string;
    }[];
    const insert = db.prepare(
      `INSERT OR IGNORE INTO materials (id, novel_id, title, content, summary, tags, color, word_count, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    );
    const link = db.prepare("UPDATE mind_nodes SET ref_kind = 'material', ref_id = ? WHERE id = ?");
    for (const row of rows) {
      const content = materialHtmlFromText(row.note);
      insert.run(
        row.id,
        row.novel_id,
        row.title || "未命名素材",
        content,
        String(row.note ?? "").trim().slice(0, 160),
        "[]",
        "",
        countWords(content),
        row.created_at,
        row.updated_at,
      );
      link.run(row.id, row.id);
    }
  },
  // v15：全网搜集素材。素材补来源链接，另存检索记录与候选条目。
  (db) => {
    const materialColumns = columnsOf(db, "materials");
    if (!materialColumns.has("source_url")) {
      db.exec("ALTER TABLE materials ADD COLUMN source_url TEXT NOT NULL DEFAULT ''");
    }
    db.exec(MATERIAL_SEARCH_SCHEMA);
  },
  // v16：检索记录记住按哪些类目搜（文字/新闻/学术/视频）。
  (db) => {
    const cols = columnsOf(db, "material_searches");
    if (!cols.has("categories")) {
      db.exec("ALTER TABLE material_searches ADD COLUMN categories TEXT NOT NULL DEFAULT '[]'");
    }
  },
  // v17：素材池里每篇素材都要在素材场有节点；补齐历史上漏建的（搜集保存的素材曾经没进画布）。
  (db) => {
    const rows = db.prepare(`
      SELECT m.id, m.novel_id, m.title, m.content, m.created_at, m.updated_at
      FROM materials m
      WHERE NOT EXISTS (SELECT 1 FROM mind_nodes n WHERE n.ref_kind = 'material' AND n.ref_id = m.id)
    `).all() as { id: string; novel_id: string; title: string; content: string; created_at: string; updated_at: string }[];
    if (rows.length === 0) return;
    const mapOf = db.prepare("SELECT id FROM mind_maps WHERE novel_id = ? ORDER BY created_at ASC LIMIT 1");
    const countOf = db.prepare("SELECT COUNT(*) AS n FROM mind_nodes WHERE map_id = ? AND kind IN ('fragment','note')");
    const insert = db.prepare(
      `INSERT INTO mind_nodes (id, map_id, parent_id, title, note, kind, chapter_id, x, y, created_at, updated_at,
        ref_kind, ref_id, order_index, collapsed, color, tags, status, source, used_chapter_id, w, h)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const row of rows) {
      const map = mapOf.get(row.novel_id) as { id: string } | undefined;
      if (!map) continue;
      const index = (countOf.get(map.id) as { n: number }).n;
      const text = row.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
      insert.run(
        randomUUID(), map.id, null, row.title || "未命名素材", text, "fragment", null,
        80 + (index % 5) * 240, 120 + Math.floor(index / 5) * 180,
        row.created_at, row.updated_at, "material", row.id, 0, 0, "", "[]", "raw", "materials", null, 0, 0,
      );
    }
  },
  // v18：跨作品共用的「我的文档」。章节通过 data-document-id 联动，正文以 documents 为准。
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        word_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_documents_updated ON documents(updated_at DESC);
    `);
  },
];



/**
 * 给升级前已有的章节建段落块投影。
 * 只跑一次（投影表为空时）；顺带把缺 ID 的段落补上 data-block-id，之后编辑器和脑图才能对上。
 */
function backfillChapterBlocks(db: DB): void {
  const existing = db.prepare("SELECT COUNT(*) AS n FROM chapter_blocks").get() as { n: number };
  if (existing.n > 0) return;
  const chapters = db.prepare("SELECT id, content, updated_at FROM chapters").all() as {
    id: string; content: string; updated_at: string;
  }[];
  const insert = db.prepare(
    "INSERT INTO chapter_blocks (id, chapter_id, ordinal, block_type, text_preview, text_hash, updated_at) VALUES (?,?,?,?,?,?,?)",
  );
  const update = db.prepare("UPDATE chapters SET content = ? WHERE id = ?");
  for (const chapter of chapters) {
    if (!chapter.content || !chapter.content.trim()) continue;
    const { html, blocks } = blocksWithIds(chapter.content);
    if (html !== chapter.content) update.run(html, chapter.id);
    blocks.forEach((block, ordinal) => {
      insert.run(block.id, chapter.id, ordinal, block.type, block.text.slice(0, 80), block.hash, chapter.updated_at);
    });
  }
}

export const SCHEMA_VERSION = MIGRATIONS.length;

function readUserVersion(db: DB): number {
  return Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
}

/** Scratch database for validating backup rows against the actual schema. */
export function openBackupDatabase(): DB {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  applySchemaMigrations(db, 0);
  return db;
}

export function applySchemaMigrations(db: DB, from: number): void {
  for (let step = from; step < SCHEMA_VERSION; step += 1) MIGRATIONS[step](db);
}

const KEEP_MIGRATION_BACKUPS = 3;
const NEWER_DATABASE_ERROR = "数据库由更新版本的起笔创建，请升级起笔后再打开";

/** VACUUM INTO includes committed changes in the WAL. */
function backupBeforeMigrate(db: DB, dbPath: string, from: number): void {
  const dir = path.dirname(dbPath);
  const base = path.basename(dbPath, path.extname(dbPath));
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  const target = path.join(dir, `${base}.backup-v${from}-${stamp}-${randomUUID()}.db`);
  try {
    db.prepare("VACUUM INTO ?").run(target);
  } catch {
    throw new Error("无法创建升级前的数据库备份，升级已停止。请检查磁盘空间和数据库目录的写入权限后重试");
  }
}

function pruneMigrationBackups(dbPath: string): void {
  const dir = path.dirname(dbPath);
  const base = path.basename(dbPath, path.extname(dbPath));
  try {
    const prefix = `${base}.backup-v`;
    const stale = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith(prefix) && /^\d+-\d{8}(?:-\d{6}|T\d{9}Z-[a-f0-9-]{36})\.db$/.test(name.slice(prefix.length)))
      .map((name) => ({ name, time: fs.statSync(path.join(dir, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time)
      .slice(KEEP_MIGRATION_BACKUPS);
    for (const file of stale) fs.unlinkSync(path.join(dir, file.name));
  } catch {
    /* 清理旧备份失败无所谓，下次迁移再清 */
  }
}

function migrate(db: DB, dbPath: string): void {
  const current = readUserVersion(db);
  if (current > SCHEMA_VERSION) {
    throw new Error(NEWER_DATABASE_ERROR);
  }
  db.exec("PRAGMA foreign_keys = ON");
  if (current === SCHEMA_VERSION) return;

  const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get();
  if (!fresh) backupBeforeMigrate(db, dbPath, current);

  db.exec("PRAGMA journal_mode = WAL");
  db.exec("BEGIN IMMEDIATE");
  try {
    // Another process may have completed the upgrade while this process was taking a backup.
    const version = readUserVersion(db);
    if (version > SCHEMA_VERSION) {
      throw new Error(NEWER_DATABASE_ERROR);
    }
    if (version < SCHEMA_VERSION) {
      db.exec(SCHEMA);
      applySchemaMigrations(db, version);
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (!fresh) pruneMigrationBackups(dbPath);
}

/** 当前进程实际使用的数据库文件绝对路径 */
let pluginDbPath: { file: string; custom: boolean } | undefined;

export function setPluginDbPath(file: string, custom: boolean): void {
  pluginDbPath = { file, custom };
}

export function hasCustomDbPath(): boolean {
  return pluginDbPath?.custom ?? Boolean(process.env.CLIO_DB_PATH?.trim());
}

export function getDbPath(): string {
  return pluginDbPath?.file ?? resolveDbPath();
}

export function getDb(): DB {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    migrate(db, dbPath);
  } catch (err) {
    db.close();
    throw err;
  }
  dbInstance = db;
  return db;
}

/* ---------------- 查询辅助 ---------------- */

export type Row = Record<string, unknown>;

export function all<T = Row>(sql: string, params: unknown[] = []): T[] {
  const stmt = getDb().prepare(sql);
  return stmt.all(...(params as never[])) as T[];
}

export function get<T = Row>(sql: string, params: unknown[] = []): T | undefined {
  const stmt = getDb().prepare(sql);
  return stmt.get(...(params as never[])) as T | undefined;
}

export function run(sql: string, params: unknown[] = []) {
  const stmt = getDb().prepare(sql);
  return stmt.run(...(params as never[]));
}

export function exec(sql: string) {
  getDb().exec(sql);
}

/** 简单事务包装 */
export function tx<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/* ---------------- 序列化辅助 ---------------- */

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function toJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function boolOf(value: unknown): boolean {
  return value === 1 || value === true || value === "1";
}

export function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
