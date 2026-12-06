#!/usr/bin/env node
/**
 * 把仓库信息换成你自己的：npm run setup:repo -- owner/repo
 *
 * 只改「本仓库」指向的地址（package.json 的 repository/homepage/bugs、README 的
 * 徽章与 Issues 链接、正文里的仓库地址）；凡是提到砚田 Yanfield 或 ZzimaR 的
 * 上游署名与许可证说明都原样保留。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2] ?? "";
const match = input.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/) ?? input.match(/^([^/\s]+)\/([^/\s]+)$/);
if (!match) {
  console.error("用法：npm run setup:repo -- 你的用户名/仓库名");
  process.exit(1);
}
const owner = match[1];
const repo = match[2].replace(/\.git$/, "");
const slug = `${owner}/${repo}`;
const url = `https://github.com/${slug}`;

const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
pkg.repository = { type: "git", url: `${url}.git` };
pkg.homepage = `${url}#readme`;
pkg.bugs = { url: `${url}/issues` };
pkg.author = owner;
await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

/** 只替换指向「我们自己」的链接；带 upstream/砚田/Yanfield 的行保留。 */
async function rewrite(file) {
  const filePath = path.join(root, file);
  let text;
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    return;
  }
  const lines = text.split("\n");
  let changed = 0;
  const next = lines.map((line) => {
    if (/砚田|Yanfield|upstream|上游|fork|衍生/.test(line)) return line;
    if (!line.includes("github.com/ZzimaR/dsh-yanfield")) return line;
    changed += 1;
    return line.split("https://github.com/ZzimaR/dsh-yanfield").join(url);
  });
  if (changed > 0) {
    await writeFile(filePath, next.join("\n"));
    console.log(`[setup-repo] ${file}: ${changed} 处`);
  }
}

for (const file of ["README.md", "README.en.md", "NOTICE.md", "docs/development.md", "docs/faq.md", "docs/website.md", "docs/en/development.md", "docs/en/faq.md", "cordis.patch.yml"]) {
  await rewrite(file);
}
console.log(`[setup-repo] 完成：${slug}`);
console.log("[setup-repo] README 徽章里的版本号请顺手改成当前版本；插件市场与发布流程仍沿用上游的，仓库地址不参与运行时。");
