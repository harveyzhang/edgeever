import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const entry = resolve("scripts/fork-update/gate.mjs");
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "edgeever-publication-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    git("init", "--bare", "remote.git");
    git("init", "-b", "main");
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "Test");
    writeFileSync(join(root, "app.txt"), "verified product\n");
    git("add", "app.txt"); git("commit", "-m", "baseline");
    git("remote", "add", "origin", join(root, "remote.git"));
    git("push", "origin", "main");
    const base = git("rev-parse", "HEAD");
    const tree = git("rev-parse", "HEAD^{tree}");
    const output = join(root, "outputs");
    writeFileSync(output, "");
    const publish = (extra = {}) => spawnSync(process.execPath, [entry, "publish"], {
      cwd: root, encoding: "utf8", env: { ...process.env,
        BASE_COMMIT: base, TARGET_COMMIT: "a".repeat(40), TARGET_TAG: "v2.34.1", EXPECTED_TREE: tree,
        GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(root, "summary"), ...extra },
    });
    run({git, base, tree, output, publish, root});
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test("approved same-tree publication pushes a new commit and exposes the exact deployment target", () => fixture(({git, base, tree, output, publish}) => {
  const result = publish();
  assert.equal(result.status, 0, result.stderr);
  const head = git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0];
  assert.notEqual(head, base);
  assert.equal(git("rev-parse", `${head}^{tree}`), tree);
  assert.equal(git("rev-parse", `${head}^`), base);
  assert.match(readFileSync(output, "utf8"), new RegExp(`commit=${head}\\n`));
}));
test("main advancing after verification prevents publication", () => fixture(({git, base, publish}) => {
  git("commit", "--allow-empty", "-m", "concurrent owner change");
  const advanced = git("rev-parse", "HEAD");
  git("push", "origin", "main"); git("checkout", "--detach", base);
  const result = publish();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /main advanced/);
  assert.equal(git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0], advanced);
}));
test("a mismatched candidate tree prevents publication", () => fixture(({git, base, publish}) => {
  const result = publish({EXPECTED_TREE: "b".repeat(40)});
  assert.notEqual(result.status, 0);
  assert.equal(git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0], base);
}));
test("verified automatic publication pushes a changed tree without approval inputs", () => fixture(({git, base, output, publish, root}) => {
  writeFileSync(join(root, "app.txt"), "new verified product\n");
  git("add", "app.txt");
  const tree = git("write-tree");
  const result = publish({ UPDATE_MODE: "auto", AUTO_UPDATE_ENABLED: "true", EXPECTED_TREE: tree });
  assert.equal(result.status, 0, result.stderr);
  const head = git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0];
  assert.equal(git("rev-parse", `${head}^`), base);
  assert.equal(git("rev-parse", `${head}^{tree}`), tree);
  assert.match(readFileSync(output, "utf8"), new RegExp(`commit=${head}\\n`));
}));
test("automatic publication refuses unchanged candidates and a disabled switch", () => fixture(({git, base, tree, publish, root}) => {
  const unchanged = publish({ UPDATE_MODE: "auto", AUTO_UPDATE_ENABLED: "true" });
  assert.notEqual(unchanged.status, 0);
  assert.match(unchanged.stderr, /unchanged/);
  writeFileSync(join(root, "app.txt"), "candidate\n"); git("add", "app.txt");
  const paused = publish({ UPDATE_MODE: "auto", AUTO_UPDATE_ENABLED: "false", EXPECTED_TREE: git("write-tree") });
  assert.notEqual(paused.status, 0);
  assert.match(paused.stderr, /paused/);
  assert.equal(git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0], base);
}));
