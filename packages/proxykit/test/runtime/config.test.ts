import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { loadConfig, resolveConfigPath } from "../../src/cli/load-config";
import { normalizeRuntimeConfig } from "../../src/runtime/config";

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

describe("config loading", () => {
  test("resolveConfigPath finds proxykit.config.ts from cwd", async () => {
    const directory = await createTempDir();
    await writeFile(
      `${directory}/proxykit.config.ts`,
      `export default { target: "http://localhost:3000" };`,
    );

    expect(await resolveConfigPath({ cwd: directory })).toBe(
      `${directory}/proxykit.config.ts`,
    );
  });

  test("normalizeRuntimeConfig resolves config-relative paths and merges hooksDir before explicit hooks", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/hooks/a-first.ts`,
      `export default { name: "dir-first", transform() { return undefined; } };`,
    );
    await writeFile(
      `${directory}/hooks/z-last.ts`,
      `export default { name: "dir-last", transform() { return undefined; } };`,
    );
    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig, defineResponseHook } from ${JSON.stringify(publicEntry)};

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
  logs: {
    dir: "./custom-logs",
  },
  hooks: [
    defineResponseHook({
      name: "explicit-hook",
      transform() {
        return undefined;
      },
    }),
  ],
});`,
    );

    const loadedConfig = await loadConfig({ cwd: directory });
    const { config, validation } = await normalizeRuntimeConfig(loadedConfig);

    expect(validation.valid).toBe(true);
    expect(config).toBeDefined();
    expect(config?.logs.dir).toBe(`${directory}/custom-logs`);
    expect(config?.hooksDir).toBe(`${directory}/hooks`);
    expect(config?.hooks.map((hook) => hook.transform.name)).toEqual([
      "dir-first",
      "dir-last",
      "explicit-hook",
    ]);
  });

  test("normalizeRuntimeConfig catches duplicate names across hooksDir and explicit hooks", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/hooks/dup.ts`,
      `export default { name: "duplicate", transform() { return undefined; } };`,
    );
    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig, defineResponseHook } from ${JSON.stringify(publicEntry)};

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
  hooks: [
    defineResponseHook({
      name: "duplicate",
      transform() {
        return undefined;
      },
    }),
  ],
});`,
    );

    const loadedConfig = await loadConfig({ cwd: directory });
    const { validation } = await normalizeRuntimeConfig(loadedConfig);

    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual({
      level: "error",
      path: `${directory}/proxykit.config.ts#hooks[0]`,
      message: 'Duplicate hook name "duplicate". Already defined in dup.ts.',
    });
  });

  test("normalizeRuntimeConfig preserves array-export hook source indices in validation output", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/hooks/grouped.ts`,
      `export default [
        { name: "duplicate", transform() { return undefined; } },
        { name: "duplicate", transform() { return undefined; } },
      ];`,
    );
    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig } from ${JSON.stringify(publicEntry)};

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
});`,
    );

    const loadedConfig = await loadConfig({ cwd: directory });
    const { validation } = await normalizeRuntimeConfig(loadedConfig);

    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual({
      level: "error",
      path: "grouped.ts#1",
      message: 'Duplicate hook name "duplicate". Already defined in grouped.ts#0.',
    });
  });

  test("normalizeRuntimeConfig reports invalid config values without throwing", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig } from ${JSON.stringify(publicEntry)};

export default defineConfig({
  target: "ftp://localhost:3000/api",
  server: {
    port: 70_000,
    trustForwardHeaders: "sometimes",
  },
  logs: {
    pretty: "yes",
  },
});`,
    );

    const loadedConfig = await loadConfig({ cwd: directory });
    const { config, validation } = await normalizeRuntimeConfig(loadedConfig);

    expect(config).toBeUndefined();
    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual({
      level: "error",
      path: `${directory}/proxykit.config.ts#target`,
      message: "Unsupported target URL protocol: ftp:. Use http:// or https://.",
    });
    expect(validation.issues).toContainEqual({
      level: "error",
      path: `${directory}/proxykit.config.ts#server.port`,
      message: "server.port must be less than or equal to 65535.",
    });
    expect(validation.issues).toContainEqual({
      level: "error",
      path: `${directory}/proxykit.config.ts#server.trustForwardHeaders`,
      message: 'server.trustForwardHeaders must be "auto" or a boolean.',
    });
    expect(validation.issues).toContainEqual({
      level: "error",
      path: `${directory}/proxykit.config.ts#logs.pretty`,
      message: "logs.pretty must be a boolean.",
    });
  });

  test("normalizeRuntimeConfig reports unsupported hooksDir files as validation issues", async () => {
    const directory = await createTempDir();

    await writeFile(`${directory}/hooks/notes.txt`, `not a hook`);
    await writeFile(
      `${directory}/proxykit.config.ts`,
      `import { defineConfig } from ${JSON.stringify(publicEntry)};

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
});`,
    );

    const loadedConfig = await loadConfig({ cwd: directory });
    const { validation } = await normalizeRuntimeConfig(loadedConfig);

    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual({
      level: "error",
      path: "notes.txt",
      message: "Unsupported file in hooks directory. Only hook modules and a root README.md are allowed.",
    });
  });
});
