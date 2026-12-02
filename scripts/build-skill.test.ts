import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { listReferenceFiles, stripFrontmatter, validateCatalog } from "./build-skill.ts";

const entry = (id: string, file: string) => ({ id, file, title: "标题", summary: "摘要" });

describe("目录校验", () => {
  const files = ["knowledge/01-a.md", "practical/b.md"];

  test("一一对应时没有问题", () => {
    expect(validateCatalog([entry("knowledge/01", files[0]!), entry("practical/b", files[1]!)], files)).toEqual([]);
  });

  test("多出一篇文件（目录里没列）会报错", () => {
    expect(validateCatalog([entry("knowledge/01", files[0]!)], files)).toEqual(["目录里缺少：practical/b.md"]);
  });

  test("目录里列了不存在的文件会报错", () => {
    const problems = validateCatalog([...files.map((f, i) => entry(`x/${i}`, f)), entry("x/9", "knowledge/missing.md")], files);
    expect(problems).toEqual(["目录里列了不存在的文件：knowledge/missing.md"]);
  });

  test("重复 id、空标题、空摘要都会报错", () => {
    const problems = validateCatalog(
      [entry("same", files[0]!), { id: "same", file: files[1]!, title: " ", summary: "" }],
      files,
    );
    expect(problems).toEqual(["id 重复：same", "缺标题：same", "缺摘要：same"]);
  });

  test("文件名的 Unicode 形式不同也能对上", () => {
    const composed = "practical/é.md".normalize("NFC");
    const decomposed = composed.normalize("NFD");
    expect(composed).not.toBe(decomposed);
    expect(validateCatalog([entry("practical/é", decomposed)], [composed])).toEqual([]);
  });
});

describe("frontmatter", () => {
  test("去掉开头的 YAML 块", () => {
    expect(stripFrontmatter("---\nname: x\ndescription: y\n---\n\n# 正文\n内容\n")).toBe("# 正文\n内容");
  });
  test("没有 frontmatter 时原样返回", () => {
    expect(stripFrontmatter("# 正文\n")).toBe("# 正文");
  });
});

describe("仓库里的真实 skill", () => {
  test("目录与 references 下的文件一一对应", async () => {
    const root = join(import.meta.dir, "../skill/references");
    const catalog = JSON.parse(await readFile(join(root, "catalog.json"), "utf8"));
    expect(validateCatalog(catalog.docs, await listReferenceFiles(root))).toEqual([]);
  });
});
