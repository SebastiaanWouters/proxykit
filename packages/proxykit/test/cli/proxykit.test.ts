import { afterEach, describe, expect, test } from "bun:test";
import { parseCliArgs, runCli } from "../../src/bin/proxykit";
import { resolveFromImportMeta } from "./test-utils";

const tempDirectories: string[] = [];
const publicEntry = resolveFromImportMeta(import.meta.url, "../../src/public/index.ts");

async function createTempDir() {
  const directory = (await Bun.$`mktemp -d`.text()).trim();
  tempDirectories.push(directory);
  return directory;
}

async function writeFile(path: string, content: string) {
  const parentDirectory = path.slice(0, path.lastIndexOf("/"));
  await Bun.$`mkdir -p ${parentDirectory}`;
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

  test("parseCliArgs supports help, version, and init", () => {
    expect(parseCliArgs([])).toEqual({ command: "help" });
    expect(parseCliArgs(["--help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["--version"])).toEqual({ command: "version" });
    expect(parseCliArgs(["init"])).toEqual({ command: "init" });
  });

  test("runCli help and version do not require a config", async () => {
    const helpLines: string[] = [];
    const versionLines: string[] = [];

    const helpExitCode = await runCli({
      command: "help",
      stdout: {
        log: (line) => helpLines.push(line),
        error: (line) => helpLines.push(`ERR:${line}`),
      },
    });
    const versionExitCode = await runCli({
      command: "version",
      stdout: {
        log: (line) => versionLines.push(line),
        error: (line) => versionLines.push(`ERR:${line}`),
      },
    });

    expect(helpExitCode).toBe(0);
    expect(versionExitCode).toBe(0);
    expect(helpLines.some((line) => line.includes("Usage: proxykit <serve|validate>"))).toBe(true);
    expect(helpLines.some((line) => line.includes("proxykit init"))).toBe(true);
    expect(versionLines).toHaveLength(1);
    expect(versionLines[0]).toMatch(/^proxykit \d+\.\d+\.\d+/u);
  });

  test("runCli init creates a minimal config in cwd", async () => {
    const directory = await createTempDir();
    const lines: string[] = [];

    const exitCode = await runCli({
      command: "init",
      cwd: directory,
      stdout: {
        log: (line) => lines.push(line),
        error: (line) => lines.push(`ERR:${line}`),
      },
    });

    const configPath = `${directory}/proxykit.config.ts`;
    const configContents = await Bun.file(configPath).text();

    expect(exitCode).toBe(0);
    expect(lines).toEqual([`Created ${configPath}`]);
    expect(configContents).toContain('import { defineConfig } from "proxykit";');
    expect(configContents).toContain('target: "http://127.0.0.1:3000"');
    expect(configContents).toContain("Change this to the upstream origin you want to proxy to.");
    expect(configContents).toContain("proxykit listens on port 9642 by default.");
    expect(configContents.includes("hooksDir:")).toBe(false);
    expect(configContents.includes("logs:")).toBe(false);
    expect(configContents.includes("server:")).toBe(false);
  });

  test("runCli init refuses to overwrite an existing config", async () => {
    const directory = await createTempDir();
    const lines: string[] = [];
    const existingConfigPath = `${directory}/proxykit.config.js`;

    await writeFile(existingConfigPath, "export default { target: \"http://localhost:3000\" };\n");

    const exitCode = await runCli({
      command: "init",
      cwd: directory,
      stdout: {
        log: (line) => lines.push(line),
        error: (line) => lines.push(`ERR:${line}`),
      },
    });

    expect(exitCode).toBe(1);
    expect(lines).toEqual([`ERR:Refusing to overwrite existing config. Found: ${existingConfigPath}`]);
    expect(await Bun.file(`${directory}/proxykit.config.ts`).exists()).toBe(false);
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

  test("runCli validate reports invalid config values as validation errors", async () => {
    const directory = await createTempDir();
    const lines: string[] = [];

    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig } from ${JSON.stringify(publicEntry)};
export default defineConfig({
  target: "http://localhost:3000/api",
  logs: { retention: 0 },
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
    expect(
      lines.some((line) =>
        line.includes("target must be an origin only, without path, query, or hash."),
      ),
    ).toBe(true);
    expect(lines.some((line) => line.includes("logs.retention must be a positive integer."))).toBe(true);
    expect(lines.some((line) => line.includes("Validation failed."))).toBe(true);
  });

  test("runCli serve aborts before startup when config normalization fails", async () => {
    const directory = await createTempDir();
    const lines: string[] = [];

    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig } from ${JSON.stringify(publicEntry)};
export default defineConfig({
  target: "http://localhost:3000/api",
});`,
    );

    const exitCode = await runCli({
      command: "serve",
      cwd: directory,
      stdout: {
        log: (line) => lines.push(line),
        error: (line) => lines.push(`ERR:${line}`),
      },
    });

    expect(exitCode).toBe(1);
    expect(lines.some((line) => line.includes("Validation failed."))).toBe(true);
    expect(lines.some((line) => line.includes("Config could not be normalized"))).toBe(false);
    expect(lines.some((line) => line.startsWith("Serving proxykit"))).toBe(false);
  });
});
