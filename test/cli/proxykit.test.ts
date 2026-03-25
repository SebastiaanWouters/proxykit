import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseCliArgs, runCli } from "../../src/bin/proxykit";

const tempDirectories: string[] = [];
const publicEntry = join(process.cwd(), "src/public/index.ts");

async function createTempDir() {
  const directory = (await Bun.$`mktemp -d`.text()).trim();
  tempDirectories.push(directory);
  return directory;
}

async function writeFile(path: string, content: string) {
  await Bun.$`mkdir -p ${path.slice(0, path.lastIndexOf("/"))}`;
  await Bun.write(path, content);
}

afterEach(async () => {
  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory) {
      await Bun.$`rm -rf ${directory}`;
    }
  }
});

describe("proxykit cli", () => {
  test("parseCliArgs supports --config", () => {
    expect(parseCliArgs(["validate", "--config", "./proxykit.config.ts"])).toEqual({
      command: "validate",
      configPath: "./proxykit.config.ts",
    });
  });

  test("runCli validate reports success for a valid config", async () => {
    const directory = await createTempDir();
    const lines: string[] = [];

    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig } from ${JSON.stringify(publicEntry)};
export default defineConfig({ target: "http://localhost:3000" });`,
    );

    const exitCode = await runCli({
      command: "validate",
      cwd: directory,
      stdout: {
        log: (line) => lines.push(line),
        error: (line) => lines.push(`ERR:${line}`),
      },
    });

    expect(exitCode).toBe(0);
    expect(lines.some((line) => line.startsWith("Validation passed."))).toBe(true);
  });

  test("runCli validate reports failures for invalid hooks", async () => {
    const directory = await createTempDir();
    const lines: string[] = [];

    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig, defineResponseHook } from ${JSON.stringify(publicEntry)};
export default defineConfig({
  target: "http://localhost:3000",
  hooks: [defineResponseHook({ name: "", transform: "nope" })],
});`,
    );

    const exitCode = await runCli({
      command: "validate",
      cwd: directory,
      stdout: {
        log: (line) => lines.push(line),
        error: (line) => lines.push(`ERR:${line}`),
      },
    });

    expect(exitCode).toBe(1);
    expect(lines.some((line) => line.includes("Hook must define a non-empty string name."))).toBe(true);
    expect(lines.some((line) => line.includes("Validation failed."))).toBe(true);
  });
});
