/**
 * 测试替身。各模块的单元测试都用这里的替身，不发真实网络请求、不读写真实存储。
 */
import type {
  Clock,
  DiagnosticEvent,
  Diagnostics,
  KeyValueStore,
  KnowledgeDocMeta,
  KnowledgeSource,
  ModelGateway,
  ModelRequest,
  ModelResponse,
} from "../contracts/ports.ts";
import type { ContactProfile, MemoryFact, ProfileStore } from "../contracts/modules.ts";
import type { ChatMessage, Side, Transcript } from "../contracts/chat.ts";

/** 按顺序回放预设应答的模型网关，并记录收到的每个请求。 */
export class FakeGateway implements ModelGateway {
  readonly requests: ModelRequest[] = [];
  private readonly queue: Array<Partial<ModelResponse> | Error>;

  constructor(replies: Array<Partial<ModelResponse> | Error> = []) {
    this.queue = [...replies];
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(request);
    const next = this.queue.shift();
    if (!next) throw new Error(`FakeGateway：第 ${this.requests.length} 次调用没有预设应答`);
    if (next instanceof Error) throw next;
    return { text: "", model: "fake", ...next };
  }
}

export class MemoryKeyValueStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    const value = this.data.get(key);
    return value === undefined ? undefined : (structuredClone(value) as T);
  }
  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
  async keys(prefix: string): Promise<string[]> {
    return [...this.data.keys()].filter((key) => key.startsWith(prefix));
  }
}

export class FixedClock implements Clock {
  constructor(private current = "2026-01-01T00:00:00.000Z") {}
  now(): string {
    return this.current;
  }
  set(iso: string): void {
    this.current = iso;
  }
}

export class RecordingDiagnostics implements Diagnostics {
  readonly events: DiagnosticEvent[] = [];
  emit(event: DiagnosticEvent): void {
    this.events.push(event);
  }
}

export class FakeKnowledge implements KnowledgeSource {
  constructor(private readonly docs: Array<KnowledgeDocMeta & { body: string }>) {}
  async catalog(): Promise<KnowledgeDocMeta[]> {
    return this.docs.map(({ id, title, summary }) => ({ id, title, summary }));
  }
  async read(id: string): Promise<string> {
    const doc = this.docs.find((item) => item.id === id);
    if (!doc) throw new Error(`知识库里没有 ${id}`);
    return doc.body;
  }
}

/** 只用于流水线测试的内存档案库；正式实现见任务卡 T08。 */
export class FakeProfileStore implements ProfileStore {
  contacts = new Map<string, ContactProfile>();
  facts: MemoryFact[] = [];
  async getContact(id: string) {
    return this.contacts.get(id);
  }
  async listContacts() {
    return [...this.contacts.values()];
  }
  async saveContact(profile: ContactProfile) {
    this.contacts.set(profile.id, profile);
  }
  async deleteContact(id: string) {
    this.contacts.delete(id);
    this.facts = this.facts.filter((fact) => fact.contactId !== id);
  }
  async listFacts(contactId: string, limit = Infinity) {
    return this.facts.filter((fact) => fact.contactId === contactId).slice(0, limit);
  }
  async addFact(fact: Omit<MemoryFact, "id">) {
    const saved = { ...fact, id: `fact-${this.facts.length + 1}` };
    this.facts.unshift(saved);
    return saved;
  }
  async deleteFact(id: string) {
    this.facts = this.facts.filter((fact) => fact.id !== id);
  }
}

/** 用“我：…/对方：…”的简写构造对话，测试里少写样板。 */
export function transcript(lines: Array<[Side, string]>, extra: Partial<Transcript> = {}): Transcript {
  const messages: ChatMessage[] = lines.map(([side, text]) => ({ side, text }));
  return { source: "paste", confirmed: true, messages, ...extra };
}
