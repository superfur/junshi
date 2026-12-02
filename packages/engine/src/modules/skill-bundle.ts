// 任务卡 T04（docs/TASKS.md）。
import type { KnowledgeDocMeta, KnowledgeSource } from "../contracts/ports.ts";
import type { SkillBundle, SkillBundleJson } from "../contracts/skill.ts";

/** 把构建脚本产出的 JSON 变成引擎使用的技能包。 */
export function loadSkillBundle(json: SkillBundleJson): SkillBundle {
  const bodies = new Map<string, string>();
  const metas: KnowledgeDocMeta[] = [];
  for (const doc of json.docs) {
    if (bodies.has(doc.id)) throw new Error(`技能包里有重复的文档 id：${doc.id}`);
    bodies.set(doc.id, doc.body);
    metas.push({ id: doc.id, title: doc.title, summary: doc.summary });
  }

  const knowledge: KnowledgeSource = {
    async catalog() {
      return metas.map((meta) => ({ ...meta }));
    },
    async read(id) {
      const body = bodies.get(id);
      if (body === undefined) throw new Error(`知识库里没有 ${id}`);
      return body;
    },
  };

  return { version: json.version, core: json.core, knowledge };
}
