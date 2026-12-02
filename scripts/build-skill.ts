/**
 * 把 skill/ 打包成 packages/engine/skill.bundle.json（SkillBundleJson）。
 *
 * 用法：bun run build:skill          生成打包产物
 *       bun run build:skill --check  只校验，不写文件
 *
 * 校验不通过时以非零状态退出：目录与文件必须一一对应，id 不得重复，摘要不得为空。
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SkillBundleJson } from "../packages/engine/src/contracts/skill.ts";

const ROOT = join(import.meta.dir, "..");
const SKILL = join(ROOT, "skill");
const REFERENCES = join(SKILL, "references");
const OUTPUT = join(ROOT, "packages/engine/skill.bundle.json");

interface CatalogEntry {
  id: string;
  file: string;
  title: string;
  summary: string;
  bundle?: boolean;
}

export async function listReferenceFiles(dir: string = REFERENCES): Promise<string[]> {
  const found: string[] = [];
  for (const group of ["knowledge", "practical"]) {
    for (const name of await readdir(join(dir, group))) {
      // macOS 的文件名是分解形式的 Unicode，统一成组合形式再比较。
      if (name.endsWith(".md")) found.push(`${group}/${name}`.normalize("NFC"));
    }
  }
  return found.sort();
}

/** 返回全部问题；空数组表示目录合法。 */
export function validateCatalog(entries: CatalogEntry[], files: string[]): string[] {
  const problems: string[] = [];
  const listed = entries.map((entry) => entry.file.normalize("NFC"));
  for (const file of files) if (!listed.includes(file)) problems.push(`目录里缺少：${file}`);
  for (const file of listed) if (!files.includes(file)) problems.push(`目录里列了不存在的文件：${file}`);

  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) problems.push(`id 重复：${entry.id}`);
    seen.add(entry.id);
    if (!entry.title?.trim()) problems.push(`缺标题：${entry.id}`);
    if (!entry.summary?.trim()) problems.push(`缺摘要：${entry.id}`);
  }
  return problems;
}

/** 去掉 SKILL.md 开头的 YAML frontmatter。 */
export function stripFrontmatter(markdown: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(markdown);
  return (match ? markdown.slice(match[0].length) : markdown).trim();
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes("--check");
  const catalog = JSON.parse(await readFile(join(REFERENCES, "catalog.json"), "utf8")) as { docs: CatalogEntry[] };
  const files = await listReferenceFiles();

  const problems = validateCatalog(catalog.docs, files);
  if (problems.length > 0) {
    console.error(`skill 目录校验失败（${problems.length} 处）：\n` + problems.map((line) => `  - ${line}`).join("\n"));
    process.exit(1);
  }

  const docs: SkillBundleJson["docs"] = [];
  for (const entry of catalog.docs) {
    if (entry.bundle === false) continue;
    const body = (await readFile(join(REFERENCES, entry.file), "utf8")).trim();
    docs.push({ id: entry.id, title: entry.title, summary: entry.summary, body });
  }

  const bundle: SkillBundleJson = {
    version: (await readFile(join(SKILL, "VERSION"), "utf8")).trim(),
    core: stripFrontmatter(await readFile(join(SKILL, "SKILL.md"), "utf8")),
    docs,
  };

  const skipped = catalog.docs.length - docs.length;
  if (checkOnly) {
    console.log(`校验通过：${docs.length} 篇进包，${skipped} 篇不进包，版本 ${bundle.version}`);
    return;
  }
  const json = JSON.stringify(bundle);
  await writeFile(OUTPUT, json);
  console.log(
    `已生成 packages/engine/skill.bundle.json：${docs.length} 篇（另有 ${skipped} 篇不进包），` +
      `版本 ${bundle.version}，${Math.round(json.length / 1024)} KB`,
  );
}

if (import.meta.main) await main();
