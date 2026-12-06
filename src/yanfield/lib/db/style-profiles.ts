import { uid } from "@/lib/ui/cn"
import type { StyleProfile, StyleProfileInput } from "../style-profile"
import { all, get, nowIso, parseJson, run, toJson, tx, type Row } from "./index"

function styleProfileFromRow(row: Row): StyleProfile {
  return {
    id: String(row.id),
    name: String(row.name),
    sourceKind: row.source_kind === "file" ? "file" : "text",
    sourceName: String(row.source_name),
    sampleText: String(row.sample_text),
    traits: parseJson<string[]>(row.traits, []).map(String),
    rules: String(row.rules),
    summary: String(row.summary),
    active: row.active === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export function listStyleProfiles(): StyleProfile[] {
  return all("SELECT * FROM style_profiles ORDER BY active DESC, updated_at DESC").map(styleProfileFromRow)
}

export function getStyleProfile(id: string): StyleProfile | undefined {
  const row = get("SELECT * FROM style_profiles WHERE id = ?", [id])
  return row ? styleProfileFromRow(row) : undefined
}

export function getActiveStyleProfile(): StyleProfile | undefined {
  const row = get("SELECT * FROM style_profiles WHERE active = 1 ORDER BY updated_at DESC LIMIT 1")
  return row ? styleProfileFromRow(row) : undefined
}

function clearActive(): void {
  run("UPDATE style_profiles SET active = 0 WHERE active = 1")
}

export function createStyleProfile(input: StyleProfileInput): StyleProfile {
  const now = nowIso()
  const total = Number((get("SELECT COUNT(*) AS c FROM style_profiles") as { c: number }).c)
  const profile: StyleProfile = {
    id: uid("style"),
    name: input.name.trim(),
    sourceKind: input.sourceKind === "file" ? "file" : "text",
    sourceName: (input.sourceName ?? "").trim(),
    sampleText: input.sampleText ?? "",
    traits: (input.traits ?? []).map(String),
    rules: input.rules ?? "",
    summary: input.summary ?? "",
    // 第一条档案自动启用，避免作者存了档案却没有任何生效。
    active: input.active ?? total === 0,
    createdAt: now,
    updatedAt: now,
  }
  tx(() => {
    if (profile.active) clearActive()
    run(
      `INSERT INTO style_profiles (id,name,source_kind,source_name,sample_text,traits,rules,summary,active,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        profile.id,
        profile.name,
        profile.sourceKind,
        profile.sourceName,
        profile.sampleText,
        toJson(profile.traits),
        profile.rules,
        profile.summary,
        profile.active ? 1 : 0,
        now,
        now,
      ],
    )
  })
  return profile
}

export function updateStyleProfile(id: string, data: Partial<StyleProfileInput>): StyleProfile {
  const current = getStyleProfile(id)
  if (!current) throw new Error("style profile not found")
  const activating = data.active === true && !current.active
  const sets: string[] = []
  const params: unknown[] = []
  const put = (column: string, value: unknown) => {
    sets.push(`${column} = ?`)
    params.push(value)
  }
  if (data.name !== undefined) put("name", data.name.trim())
  if (data.sourceKind !== undefined) put("source_kind", data.sourceKind === "file" ? "file" : "text")
  if (data.sourceName !== undefined) put("source_name", data.sourceName.trim())
  if (data.sampleText !== undefined) put("sample_text", data.sampleText)
  if (data.traits !== undefined) put("traits", toJson(data.traits.map(String)))
  if (data.rules !== undefined) put("rules", data.rules)
  if (data.summary !== undefined) put("summary", data.summary)
  if (data.active !== undefined) put("active", data.active ? 1 : 0)
  if (sets.length === 0) return current
  put("updated_at", nowIso())
  params.push(id)
  tx(() => {
    if (activating) clearActive()
    run(`UPDATE style_profiles SET ${sets.join(", ")} WHERE id = ?`, params)
  })
  const next = getStyleProfile(id)
  if (!next) throw new Error("style profile not found")
  return next
}

export function deleteStyleProfile(id: string): void {
  const current = getStyleProfile(id)
  if (!current) return
  tx(() => {
    run("DELETE FROM style_profiles WHERE id = ?", [id])
    if (current.active) {
      const next = get("SELECT id FROM style_profiles ORDER BY updated_at DESC LIMIT 1") as { id: string } | undefined
      if (next) run("UPDATE style_profiles SET active = 1 WHERE id = ?", [next.id])
    }
  })
}
