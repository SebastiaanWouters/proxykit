const tempDirectories: string[] = [];
const childProcesses: Array<{ kill(signal?: number): void; exited: Promise<number> }> = [];

export function joinPath(...parts: string[]) {
  if (parts.length === 0) {
    return "";
  }

  let path = parts[0]!;

  for (const part of parts.slice(1)) {
    path = `${path.replace(/\/+$/u, "")}/${part.replace(/^\/+|\/+$/gu, "")}`;
  }

  return path;
}

export function resolveFromImportMeta(importMetaUrl: string, relativePath: string) {
  return new URL(relativePath, importMetaUrl).pathname;
}

export async function createTempDir() {
  const directory = (await Bun.$`mktemp -d`.text()).trim();
  tempDirectories.push(directory);
  return directory;
}

export async function writeFile(path: string, content: string) {
  const parentDirectory = path.slice(0, path.lastIndexOf("/"));
  await Bun.$`mkdir -p ${parentDirectory}`;
  await Bun.write(path, content);
}

export async function getFreePort() {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      return new Response(null, { status: 204 });
    },
  });

  const { port } = server;
  await server.stop(true);
  return port;
}

export async function createConsumerProject(
  packageRoot: string,
  files: Record<string, string>,
  options: { linkProxykit?: boolean } = {},
) {
  const directory = await createTempDir();

  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = joinPath(directory, relativePath);
    await writeFile(filePath, content);
  }

  if (options.linkProxykit ?? true) {
    const nodeModulesDirectory = joinPath(directory, "node_modules");
    const proxykitLinkPath = joinPath(nodeModulesDirectory, "proxykit");
    await Bun.$`mkdir -p ${nodeModulesDirectory}`;
    await Bun.$`ln -s ${packageRoot} ${proxykitLinkPath}`;
  }

  return directory;
}

export async function waitForProxy(url: string, timeoutMs = 10_000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      return response;
    } catch {
      await Bun.sleep(100);
    }
  }

  throw new Error(`Timed out waiting for proxy at ${url}`);
}

export function trackChildProcess(child: { kill(signal?: number): void; exited: Promise<number> }) {
  childProcesses.push(child);
  return child;
}

export async function cleanupTestArtifacts() {
  while (childProcesses.length > 0) {
    const child = childProcesses.pop();
    if (child) {
      child.kill();
      await child.exited;
    }
  }

  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory) {
      await Bun.$`rm -rf ${directory}`;
    }
  }
}
