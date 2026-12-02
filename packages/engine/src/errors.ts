/** 模块尚未实现。消息里带任务卡编号，方便定位该找哪张卡。 */
export class NotImplementedError extends Error {
  constructor(public readonly task: string) {
    super(`尚未实现：见 docs/TASKS.md 的 ${task}`);
    this.name = "NotImplementedError";
  }
}
