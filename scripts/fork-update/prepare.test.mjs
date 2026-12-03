import { test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { prepareUpstreamSync } from "../prepare-upstream-sync.mjs";

test("snapshot keeps the trusted gate and tests when upstream replaces or deletes them", () => {
  const cwd = mkdtempSync(join(tmpdir(), "fork-gate-"));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), text); };
  const trusted = [".github/workflows/sync-edgeever-upstream.yml", "scripts/verify-upstream-target.mjs", "scripts/verify-upstream-target.test.mjs", "scripts/fork-update/gate.mjs", "scripts/fork-update/candidate-fixes.mjs", "scripts/fork-update/candidate-fixes.test.mjs", "scripts/fork-update/prepare.test.mjs", "tests/deployment-entrypoints.test.ts"];
  try {
    git("init", "-b", "main");
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "Test");
    for (const path of trusted) put(path, "trusted\n");
    put("app.txt", "old\n");
    git("add", "."); git("commit", "-m", "trusted");
    const base = git("rev-parse", "HEAD");
    git("checkout", "-b", "upstream");
    for (const path of trusted) git("rm", path);
    put("scripts/fork-update/injected.mjs", "throw new Error('untrusted')\n");
    put("app.txt", "new\n");
    git("add", "."); git("commit", "-m", "upstream");
    const target = git("rev-parse", "HEAD");
    git("checkout", "main");
    prepareUpstreamSync({ alignMode: "snapshot", cwd, targetRevision: target });
    expect(readFileSync(join(cwd, "app.txt"), "utf8")).toBe("new\n");
    for (const path of trusted) expect(readFileSync(join(cwd, path), "utf8")).toBe("trusted\n");
    expect(git("diff", "--cached", "--name-only", base)).toBe("app.txt");
    git("commit", "-m", "candidate");
    // A same-version/same-tree candidate is valid and must still reach CI tests.
    expect(() => prepareUpstreamSync({ alignMode: "snapshot", cwd, targetRevision: target, allowUnchanged: true })).not.toThrow();
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
