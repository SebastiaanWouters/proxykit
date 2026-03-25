import { defineConfig } from "proxykit";
import addRequestHeader from "./hooks/add-request-header";

export default defineConfig({
  target: "http://127.0.0.1:3000",
  hooks: [addRequestHeader],
  logs: {
    enabled: false,
  },
});
