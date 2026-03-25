import { validateHookDirectory } from "../transforms/validate";

const DEFAULT_HOOKS_DIR = "./proxy-hooks";

function formatIssuePrefix(level: "error" | "warning") {
  return level === "error" ? "error" : "warn";
}

const hooksDirectory = DEFAULT_HOOKS_DIR;
const result = await validateHookDirectory(hooksDirectory);

for (const issue of result.issues) {
  console.log(`[${formatIssuePrefix(issue.level)}] ${issue.path}: ${issue.message}`);
}

if (result.valid) {
  console.log(
    `Hooks directory is valid. files=${result.fileCount} hooks=${result.hookCount} dir=${hooksDirectory}`,
  );
  process.exit(0);
}

console.error(
  `Hooks directory is invalid. files=${result.fileCount} hooks=${result.hookCount} dir=${hooksDirectory}`,
);
process.exit(1);
