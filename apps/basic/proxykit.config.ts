import { defineConfig } from "proxykit";

export default defineConfig({
  target: "http://127.0.0.1:3000",
  hooksDir: "./hooks",
  logs: {
    enabled: false,
  },
});
