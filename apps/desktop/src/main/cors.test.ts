import { describe, expect, test } from "bun:test";
import { preflightStatusLine, requestedHeadersOf, rewriteCorsHeaders, shouldRewrite } from "./cors.ts";

describe("rewriteCorsHeaders", () => {
  test("替换原有跨域头，保留其他头", () => {
    const result = rewriteCorsHeaders(
      { "content-type": ["application/json"], "access-control-allow-origin": ["https://example.com"] },
      { origin: "app://junshi", requestedHeaders: "authorization, content-type" },
    );
    expect(result["content-type"]).toEqual(["application/json"]);
    expect(result["access-control-allow-origin"]).toBeUndefined();
    expect(result["Access-Control-Allow-Origin"]).toEqual(["app://junshi"]);
    expect(result["Access-Control-Allow-Headers"]).toEqual(["authorization, content-type"]);
  });

  test("没有预检声明的头时用通配符", () => {
    const result = rewriteCorsHeaders(undefined, { origin: "app://junshi", requestedHeaders: undefined });
    expect(result["Access-Control-Allow-Headers"]).toEqual(["*"]);
  });
});

describe("preflightStatusLine", () => {
  test("预检失败改成 204", () => {
    expect(preflightStatusLine("OPTIONS", 405)).toBe("HTTP/1.1 204 No Content");
    expect(preflightStatusLine("options", 401)).toBe("HTTP/1.1 204 No Content");
  });
  test("预检成功和普通请求不改", () => {
    expect(preflightStatusLine("OPTIONS", 200)).toBeUndefined();
    expect(preflightStatusLine("POST", 401)).toBeUndefined();
  });
});

describe("shouldRewrite", () => {
  test("只改跨域的 http(s) 请求", () => {
    expect(shouldRewrite("https://api.deepseek.com/v1/chat/completions", "app://junshi")).toBe(true);
    expect(shouldRewrite("app://junshi/index.html", "app://junshi")).toBe(false);
    expect(shouldRewrite("http://localhost:5173/src/main.tsx", "http://localhost:5173")).toBe(false);
    expect(shouldRewrite("devtools://devtools/x", "app://junshi")).toBe(false);
    expect(shouldRewrite("不是网址", "app://junshi")).toBe(false);
  });
});

test("requestedHeadersOf 不区分大小写", () => {
  expect(requestedHeadersOf({ "Access-Control-Request-Headers": "authorization" })).toBe("authorization");
  expect(requestedHeadersOf({ "access-control-request-headers": "x" })).toBe("x");
  expect(requestedHeadersOf({})).toBeUndefined();
});
