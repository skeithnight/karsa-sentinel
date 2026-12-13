import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

async function main() {
  const root = process.cwd();
  const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf-8"));
  const readme = await fs.readFile(path.join(root, "README.md"), "utf-8");

  // 1. Ensure dist/index.js and dist/index.d.ts exist (run after `npm run build`)
  for (const rel of ["dist/index.js", "dist/index.d.ts", "dist/cli/index.js"]) {
    await fs.access(path.join(root, rel));
  }

  // 2. Ensure built MarkdownRequirementParser parses the README Quickstart snippet cleanly!
  const distMod = await import(pathToFileURL(path.join(root, "dist/index.js")).href);
  const mdBlockMatch = readme.match(/```markdown\n([\s\S]*?)```/);
  if (!mdBlockMatch) {
    throw new Error("README.md is missing a ```markdown Quickstart example block.");
  }

  const parser = new distMod.MarkdownRequirementParser();
  const req = await parser.parse("docs/specs/login.md", mdBlockMatch[1]);
  if (req.scenarios.length === 0) {
    throw new Error("README.md Quickstart markdown snippet parsed 0 scenarios!");
  }

  // 3. Ensure README version badge matches package.json version
  if (!readme.includes(pkg.version)) {
    throw new Error(`README.md does not reference package.json version "${pkg.version}".`);
  }

  // 4. Ensure no broken Jira claims remain in README v1.0.0
  if (/\bJira\s+tickets\b/i.test(readme)) {
    throw new Error("README.md contains unimplemented Jira claim for v1.0.0.");
  }

  console.log(`✅ Docs verified cleanly for karsa-sentinel v${pkg.version} (${req.scenarios.length} Quickstart scenario parsed).`);
}

main().catch((err) => {
  console.error("❌ Doc verification failed:", err.message);
  process.exit(1);
});
