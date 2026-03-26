import { defineConfig } from "proxykit";
import addRequestHeader from "./hooks/add-request-header";

function parseFixturePort() {
  const rawPort = Bun.env.PROXYKIT_FIXTURE_PORT;

  if (rawPort === undefined) {
    return undefined;
  }

  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`PROXYKIT_FIXTURE_PORT must be an integer between 1 and 65535. Received: ${rawPort}`);
  }

  return port;
}

const target = Bun.env.PROXYKIT_FIXTURE_TARGET ?? "http://127.0.0.1:3000";
const port = parseFixturePort();

export default defineConfig({
  target,
  server: port === undefined ? undefined : { port },
  hooks: [addRequestHeader],
  logs: {
    enabled: false,
  },
});
