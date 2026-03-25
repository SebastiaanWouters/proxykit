const packageRoot = new URL("../", import.meta.url).pathname;
const packOutputDir = `${packageRoot}dist/pack`;
const tarballPath = `${packOutputDir}/proxykit.tgz`;
const dryRun = Bun.argv.includes("--dry-run");

await Bun.$`bun run build`.cwd(packageRoot);

if (dryRun) {
  await Bun.$`bun pm pack --dry-run --ignore-scripts`.cwd(packageRoot);
} else {
  await Bun.$`mkdir -p ${packOutputDir}`.cwd(packageRoot);
  await Bun.$`bun pm pack --filename ${tarballPath} --ignore-scripts`.cwd(packageRoot);
}
