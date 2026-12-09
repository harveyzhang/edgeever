import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Upstream's suite includes static assertions about its official packaging and
// updater workflows. Test those contracts with the same release's files, without
// ever publishing or granting privileges to the upstream workflows. All product
// code, tests, dependencies and reviewed repairs remain the exact candidate.
export function runProductTests({ cwd = process.cwd(), target, expectedTree, runTests }) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  for (const sha of [target, expectedTree]) if (!/^[a-f0-9]{40}$/.test(sha ?? "")) throw new Error("Full candidate and upstream hashes are required");
  if (git("write-tree") !== expectedTree) throw new Error("Candidate index differs from verified tree");
  git("diff", "--quiet");
  if (git("ls-files", "--others", "--exclude-standard", "--", ".github/workflows")) throw new Error("Untracked workflow files would be overwritten");
  try {
    git("restore", `--source=${target}`, "--staged", "--worktree", "--", ".github/workflows");
    // This fixture may only change workflow definitions, never application code
    // or tests. The workflow files are data on this unprivileged test runner.
    git("diff", "--cached", "--quiet", expectedTree, "--", ".", ":(exclude).github/workflows");
    git("diff", "--cached", "--quiet", target, "--", ".github/workflows");
    console.log(`Testing candidate ${expectedTree} with workflow contracts from ${target}`);
    runTests();
  } finally {
    git("restore", `--source=${expectedTree}`, "--staged", "--worktree", "--", ".github/workflows");
    if (git("write-tree") !== expectedTree) throw new Error("Tests changed the candidate index");
    git("diff", "--quiet");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runProductTests({ target: process.env.TARGET_COMMIT, expectedTree: process.env.EXPECTED_TREE, runTests: () => {
    const result = spawnSync("bun", ["run", "test"], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Complete upstream suite failed (${result.status ?? result.signal})`);
  }});
}
