import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/bin/proxykit.ts"],
  outDir: "dist",
  format: "esm",
  dts: true,
  clean: true,
  unbundle: true,
  root: "src",
  sourcemap: true,
  platform: "node",
});
