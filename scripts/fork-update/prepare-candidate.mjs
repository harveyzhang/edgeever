import { execFileSync } from "node:child_process";

// Keep the executable Actions control plane trusted. Product tests and upstream
// helpers travel with the product; workflow contract tests use their matching
// upstream fixtures through run-product-tests.mjs, never stale Fork workflows.
export const protectedUpdaterPaths = [
  ".github/workflows",
  "scripts/fork-update",
  "scripts/verify-upstream-target.mjs",
  "scripts/verify-upstream-target.test.mjs",
];

export function prepareCandidate({ cwd = process.cwd(), baseRevision = "HEAD", targetRevision, allowUnchanged = false }) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (!targetRevision) throw new Error("targetRevision is required");
  if (git("status", "--porcelain=v1", "--untracked-files=no")) throw new Error("Candidate requires a clean tracked worktree");
  const base = git("rev-parse", "--verify", `${baseRevision}^{commit}`);
  const target = git("rev-parse", "--verify", `${targetRevision}^{commit}`);
  git("read-tree", "--reset", "-u", target);
  for (const path of protectedUpdaterPaths) {
    const exists = git("ls-tree", base, "--", path);
    if (exists) git("restore", `--source=${base}`, "--staged", "--worktree", "--", path);
    else git("rm", "-r", "-f", "--ignore-unmatch", "--", path);
  }
  git("diff", "--cached", "--quiet", base, "--", ...protectedUpdaterPaths);
  git("diff", "--cached", "--quiet", target, "--", ".", ...protectedUpdaterPaths.map((path) => `:(exclude)${path}`));
  if (!allowUnchanged && git("write-tree") === git("rev-parse", `${base}^{tree}`)) throw new Error("No candidate changes");
  return { baseCommit: base, targetCommit: target };
}
