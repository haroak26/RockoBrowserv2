import { proxyToApi, type ProxyEnv } from "../_lib/proxy";

export const onRequest = (context: { request: Request; env: ProxyEnv }): Promise<Response> =>
  proxyToApi(context.request, context.env);
