import { afterEach, describe, expect, test } from "bun:test";
import { validateHookDirectory, validateTransformShape } from "../../src/transforms/validate";

const tempDirectories: string[] = [];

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

describe("hook validation", () => {
  test("validateTransformShape reports invalid hook fields", () => {
    expect(
      validateTransformShape(
        {
          name: "",
          transform: "nope",
          match: 1,
          requestMatch: true,
          parse: {},
        },
        "bad.ts#0",
      ),
    ).toEqual([
      {
        level: "error",
        path: "bad.ts#0",
        message: "Hook must define a non-empty string name.",
      },
      {
        level: "error",
        path: "bad.ts#0",
        message: "Hook must define a transform(context) function.",
      },
      {
        level: "error",
        path: "bad.ts#0",
        message: "Optional match property must be a function.",
      },
      {
        level: "error",
        path: "bad.ts#0",
        message: "Optional requestMatch property must be a function.",
      },
      {
        level: "error",
        path: "bad.ts#0",
        message: "Optional parse property must be a function.",
      },
    ]);
  });

  test("validateTransformShape accepts explicit kind discriminants", () => {
    expect(
      validateTransformShape(
        {
          name: "request-hook",
          kind: "request",
          transform() {
            return undefined;
          },
        },
        "request.ts",
      ),
    ).toEqual([]);
  });

  test("validateTransformShape rejects inconsistent kind and parse combinations", () => {
    expect(
      validateTransformShape(
        {
          name: "bad-request-hook",
          kind: "request",
          parse(value: unknown) {
            return value;
          },
          transform() {
            return undefined;
          },
        },
        "bad-request.ts",
      ),
    ).toContainEqual({
      level: "error",
      path: "bad-request.ts",
      message:
        'Request hooks may not define parse(...). Use kind: "json-response" or defineResponseHook(...) for JSON response hooks.',
    });
  });

  test("valid hooks directory passes", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/ok.ts`,
      `export default { name: "ok", transform() { return undefined; } };`,
    );

    const result = await validateHookDirectory(directory);

    expect(result.valid).toBe(true);
    expect(result.fileCount).toBe(1);
    expect(result.hookCount).toBe(1);
    expect(result.issues).toEqual([]);
  });

  test("unsupported file types fail validation", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/ok.ts`,
      `export default { name: "ok", transform() { return undefined; } };`,
    );
    await Bun.write(`${directory}/notes.txt`, "not allowed");

    const result = await validateHookDirectory(directory);

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual({
      level: "error",
      path: "notes.txt",
      message: "Unsupported file in hooks directory. Only hook modules and a root README.md are allowed.",
    });
  });

  test("duplicate hook names fail validation", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/one.ts`,
      `export default { name: "duplicate", transform() { return undefined; } };`,
    );
    await writeFile(
      `${directory}/two.ts`,
      `export default { name: "duplicate", transform() { return undefined; } };`,
    );

    const result = await validateHookDirectory(directory);

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes("Duplicate hook name"))).toBe(true);
  });

  test("json transforms without requestMatch only warn", async () => {
    const directory = await createTempDir();

    await writeFile(
      `${directory}/json.ts`,
      `export default {
        name: "json-transform",
        parse(value) { return value; },
        transform() { return undefined; },
      };`,
    );

    const result = await validateHookDirectory(directory);

    expect(result.valid).toBe(true);
    expect(result.issues).toContainEqual({
      level: "warning",
      path: "json.ts",
      message:
        "JSON response hooks should define requestMatch(...) to avoid conservative match-all prefetch behavior.",
    });
  });
});
