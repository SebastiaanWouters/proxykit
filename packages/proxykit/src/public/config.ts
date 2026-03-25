import type { ProxyHook } from "../transforms/types";

export interface ProxykitConfig {
  target: string;
  server?: {
    port?: number;
    upstreamTimeoutMs?: number;
    slowRequestMs?: number;
    trustForwardHeaders?: "auto" | boolean;
  };
  logs?: {
    enabled?: boolean;
    dir?: string;
    retention?: number;
    pretty?: boolean;
  };
  hooks?: ProxyHook[];
  hooksDir?: string;
}

export function defineConfig(config: ProxykitConfig): ProxykitConfig {
  return config;
}
