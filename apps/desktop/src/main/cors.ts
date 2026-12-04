/**
 * 让界面能直连不支持跨域的模型服务商（纯函数，便于测试）。
 *
 * 浏览器版只能用允许跨域的服务商；桌面端的请求虽然也从界面发出，但主进程可以改写响应头：
 * 给响应补上允许本应用来源的跨域头，预检请求一律放行。只作用于本应用自己的窗口发出的请求。
 */

export type Headers = Record<string, string | string[]>;

/** 删掉响应里原有的跨域头（不区分大小写），换成只允许本应用来源的。 */
export function rewriteCorsHeaders(
  responseHeaders: Headers | undefined,
  options: { origin: string; requestedHeaders: string | undefined },
): Headers {
  const result: Headers = {};
  for (const [name, value] of Object.entries(responseHeaders ?? {})) {
    if (!name.toLowerCase().startsWith("access-control-")) result[name] = value;
  }
  result["Access-Control-Allow-Origin"] = [options.origin];
  result["Access-Control-Allow-Methods"] = ["GET, POST, OPTIONS"];
  // 带 Authorization 时不能用通配符，回显预检里请求的头。
  result["Access-Control-Allow-Headers"] = [options.requestedHeaders?.trim() || "*"];
  result["Access-Control-Expose-Headers"] = ["*"];
  result["Access-Control-Max-Age"] = ["600"];
  return result;
}

/** 预检请求不论服务商怎么回，都改成 204，让真正的请求能发出去。 */
export function preflightStatusLine(method: string, statusCode: number): string | undefined {
  if (method.toUpperCase() !== "OPTIONS") return undefined;
  return statusCode >= 200 && statusCode < 300 ? undefined : "HTTP/1.1 204 No Content";
}

/** 只改写跨域的 http(s) 请求；本应用自己的页面和资源不动。 */
export function shouldRewrite(url: string, appOrigin: string): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") return false;
  return target.origin !== appOrigin;
}

/** 从请求头里取预检声明的头（不区分大小写）。 */
export function requestedHeadersOf(requestHeaders: Record<string, string>): string | undefined {
  for (const [name, value] of Object.entries(requestHeaders)) {
    if (name.toLowerCase() === "access-control-request-headers") return value;
  }
  return undefined;
}
