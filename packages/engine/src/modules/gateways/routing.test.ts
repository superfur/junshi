import { describe, expect, test } from "bun:test";
import { ModelError } from "../../contracts/ports.ts";
import { FakeGateway } from "../../testing/index.ts";
import { createRoutingGateway } from "./routing.ts";

const request = (purpose: "judge" | "vision") => ({ purpose, system: "s", turns: [{ role: "user" as const, text: "t" }] });

describe("按用途分派的网关", () => {
  test("指定了用途的走专用网关，其余走默认网关", async () => {
    const main = new FakeGateway([{ model: "main" }]);
    const vision = new FakeGateway([{ model: "vision" }]);
    const gateway = createRoutingGateway({ fallback: main, byPurpose: { vision } });
    expect((await gateway.complete(request("vision"))).model).toBe("vision");
    expect((await gateway.complete(request("judge"))).model).toBe("main");
    expect(main.requests.map((r) => r.purpose)).toEqual(["judge"]);
    expect(vision.requests.map((r) => r.purpose)).toEqual(["vision"]);
  });

  test("没有专用网关时全部走默认网关", async () => {
    const main = new FakeGateway([{ model: "main" }]);
    expect((await createRoutingGateway({ fallback: main }).complete(request("vision"))).model).toBe("main");
  });

  test("错误原样传出，不改写", async () => {
    const error = new ModelError("auth", "密钥无效");
    const gateway = createRoutingGateway({ fallback: new FakeGateway(), byPurpose: { vision: new FakeGateway([error]) } });
    await expect(gateway.complete(request("vision"))).rejects.toBe(error);
  });
});
