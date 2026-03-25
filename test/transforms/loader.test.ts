import { afterEach, describe, expect, test } from "bun:test";
import { discoverHookDirectory, loadHookModule, loadHooks } from "../../src/transforms/loader";

const tempDirectories: string[] = [];

async function createTempDir() {
  const directory = (await Bun.$`mktemp -d`.text()).trim();
  tempDirectories.push(directory);
  return directory;
}

async function writeHookFile(path: string, content: string) {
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

describe("hook loader", () => {
  test("missing hooks directory returns no hooks", async () => {
    const directory = `${await createTempDir()}/missing`;

    expect(await loadHooks(directory)).toEqual({
      hooks: [],
      files: [],
    });
  });

  test("discovers supported files recursively in stable order", async () => {
    const directory = await createTempDir();

    await writeHookFile(
      `${directory}/z-last.ts`,
      `export default { name: "last", transform() { return undefined; } };`,
    );
    await writeHookFile(
      `${directory}/a-first.ts`,
      `export default { name: "first", transform() { return undefined; } };`,
    );
    await writeHookFile(
      `${directory}/nested/middle.ts`,
      `export default { name: "middle", transform() { return undefined; } };`,
    );
    await Bun.write(`${directory}/README.md`, "docs");
    await Bun.write(`${directory}/ignore.map`, "map");

    const discovery = await discoverHookDirectory(directory);

    expect(discovery.supportedFiles).toEqual([
      "a-first.ts",
      "nested/middle.ts",
      "z-last.ts",
    ]);
    expect(discovery.unsupportedFiles).toEqual([]);
  });

  test("normalizes single transform exports", async () => {
    const directory = await createTempDir();
    const modulePath = `${directory}/single.ts`;

    await writeHookFile(
      modulePath,
      `export default { name: "single", transform() { return undefined; } };`,
    );

    const transforms = await loadHookModule(modulePath);

    expect(transforms).toHaveLength(1);
    expect(transforms[0]?.name).toBe("single");
  });

  test("normalizes array exports", async () => {
    const directory = await createTempDir();

    await writeHookFile(
      `${directory}/grouped.ts`,
      `export default [
        { name: "one", transform() { return undefined; } },
        { name: "two", transform() { return undefined; } },
      ];`,
    );

    const loaded = await loadHooks(directory);

    expect(loaded.files).toEqual(["grouped.ts"]);
    expect(loaded.hooks.map((entry) => entry.transform.name)).toEqual(["one", "two"]);
    expect(loaded.hooks.map((entry) => entry.path)).toEqual(["grouped.ts", "grouped.ts"]);
  });

  test("invalid module exports fail clearly", async () => {
    const directory = await createTempDir();
    const modulePath = `${directory}/invalid.ts`;

    await writeHookFile(modulePath, `export const nope = true;`);

    try {
      await loadHookModule(modulePath);
      throw new Error("Expected loadHookModule to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("Invalid hook module");
    }
  });
});
