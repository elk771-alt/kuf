import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { CRAWLER_SKILL_REPO, findCrawlerSkill, installCrawlerSkill, listCrawlSkills } from "@/lib/material-search/skills";
import { browserInfo, findWebReaper } from "@/lib/material-search/search";
import { installWebReaper } from "@/lib/material-search/webreaper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** 本机已装的技能，以及有没有能抓网页的技能。 */
export const GET = handle(async () => {
  const skills = await listCrawlSkills();
  const crawler = await findCrawlerSkill();
  return ok({ skills, crawler, browser: browserInfo(), webreaper: { available: Boolean(findWebReaper()) }, repo: CRAWLER_SKILL_REPO });
});

/** 装抓取技能（GitHub 浅克隆到技能目录）。 */
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const url = typeof body.url === "string" && body.url.trim() ? body.url.trim() : CRAWLER_SKILL_REPO;
  if (body.confirm !== true) return bad("装技能会写入本机技能目录，请先确认");
  if (body.tool === "webreaper") {
    const result = await installWebReaper();
    return ok({ installed: [{ name: "webreaper", dir: result.dir }], browser: result.browser }, { status: 201 });
  }
  const result = await installCrawlerSkill(url);
  if (!result.installed.length && result.existing.length) return ok({ ...result, already: true });
  if (!result.installed.length) return bad("没有装到新技能，可能已经装过或仓库结构不对");
  return ok(result, { status: 201 });
});
