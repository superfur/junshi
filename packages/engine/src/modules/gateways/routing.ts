/**
 * 按用途分派的组合网关：不同用途可以走不同服务商。
 * 典型用法：分析和起草走 DeepSeek，识图（vision）走另一家支持图片的服务商。
 * 模块仍只说 purpose，不知道背后是哪家，这条架构约定不变。
 */
import type { ModelGateway, ModelPurpose } from "../../contracts/ports.ts";

export interface RoutingGatewayOptions {
  /** 没有单独指定的用途都走这里。 */
  fallback: ModelGateway;
  /** 按用途覆盖。 */
  byPurpose?: Partial<Record<ModelPurpose, ModelGateway>>;
}

export function createRoutingGateway(options: RoutingGatewayOptions): ModelGateway {
  return {
    complete(request) {
      const gateway = options.byPurpose?.[request.purpose] ?? options.fallback;
      return gateway.complete(request);
    },
  };
}
