/** 用真实模块装配两条流水线（照 packages/engine/src/pipeline/integration.test.ts）。 */
import {
  createAdvisor,
  createChecker,
  createDrafter,
  createJudge,
  createKnowledgeRouter,
  createMemoryExtractor,
  createProfileStore,
  createSafetyGate,
  loadSkillBundle,
  type FastPathDeps,
  type ModelGateway,
  type ProfileStore,
  type SkillBundleJson,
  type SlowPathDeps,
} from "@junshi/engine";
// 由 `bun run build:skill` 生成（predev / prebuild 会自动执行）。
import bundleJson from "../../../../packages/engine/skill.bundle.json";
import { browserClock, LocalKeyValueStore, OFFLINE_NAMESPACE } from "./storage.ts";

const bundle = bundleJson as SkillBundleJson;
export const skill = loadSkillBundle(bundle);

/** 资料 id → 标题，用于显示军师引用了哪些资料。 */
export const DOC_TITLES: ReadonlyMap<string, string> = new Map(bundle.docs.map((doc) => [doc.id, doc.title]));

// 离线测试模式（仅开发环境的 ?offline=…）读写单独的命名空间，不碰真实设置、档案和咨询记录。
const offlineMode = import.meta.env.DEV && new URLSearchParams(location.search).has("offline");
export const store = offlineMode ? new LocalKeyValueStore(undefined, OFFLINE_NAMESPACE) : new LocalKeyValueStore();
export const profiles: ProfileStore = createProfileStore({ store, clock: browserClock });
const gate = createSafetyGate();

export function fastDeps(gateway: ModelGateway): FastPathDeps {
  return {
    gate,
    profiles,
    judge: createJudge({ gateway, skill }),
    drafter: createDrafter({ gateway, skill }),
    checker: createChecker({ gateway }),
  };
}

export function slowDeps(gateway: ModelGateway): SlowPathDeps {
  const router = createKnowledgeRouter({ knowledge: skill.knowledge, gateway });
  return {
    gate,
    profiles,
    advisor: createAdvisor({ gateway, skill, router }),
    memory: createMemoryExtractor({ gateway, clock: browserClock }),
  };
}
