import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runProductTests } from "./run-product-tests.mjs";

function fixture(check) {
  const cwd = mkdtempSync(join(tmpdir(), "edgeever-workflow-contracts-"));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (path, value) => { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), value); };
  const read = (path) => readFileSync(join(cwd, path), "utf8");
  try {
    git("init", "-b", "main"); git("config", "user.email", "test@example.invalid"); git("config", "user.name", "Test");
    put(".github/workflows/sync.yml", "trusted updater"); put("app.txt", "old product");
    git("add", "."); git("commit", "-m", "base");
    const base = git("rev-parse", "HEAD");
    put(".github/workflows/sync.yml", "upstream contract"); put(".github/workflows/new.yml", "new upstream workflow"); put("app.txt", "new product");
    git("add", "."); git("commit", "-m", "upstream");
    const target = git("rev-parse", "HEAD");
    git("restore", `--source=${base}`, "--staged", "--worktree", "--", ".github/workflows");
    const expectedTree = git("write-tree");
    const run = (runTests, extra = {}) => runProductTests({ cwd, target, expectedTree, runTests, ...extra });
    check({ cwd, git, put, read, expectedTree, run });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

test("full suite sees release-matched workflows while product stays exact, then restores candidate", () => fixture(({ cwd, git, read, expectedTree, run }) => {
  let called = 0;
  run(() => {
    called++;
    assert.equal(read(".github/workflows/sync.yml"), "upstream contract");
    assert.equal(read(".github/workflows/new.yml"), "new upstream workflow");
    assert.equal(read("app.txt"), "new product");
  });
  assert.equal(called, 1);
  assert.equal(read(".github/workflows/sync.yml"), "trusted updater");
  assert.equal(existsSync(join(cwd, ".github/workflows/new.yml")), false);
  assert.equal(git("write-tree"), expectedTree);
  assert.equal(git("diff", "--name-only"), "");
}));

test("a product test failure remains a failure and restores the trusted workflow", () => fixture(({ git, read, expectedTree, run }) => {
  assert.throws(() => run(() => { throw new Error("product regression"); }), /product regression/);
  assert.equal(read(".github/workflows/sync.yml"), "trusted updater");
  assert.equal(git("write-tree"), expectedTree);
}));

test("refuses candidate mismatch and dirty or untracked workflow input before running tests", () => fixture(({ put, run }) => {
  const unexpected = () => assert.fail("must not execute");
  assert.throws(() => run(unexpected, { expectedTree: "a".repeat(40) }), /differs/);
  put(".github/workflows/local.yml", "local work");
  assert.throws(() => run(unexpected), /Untracked/);
}));

test("a staged product mutation cannot pass after the workflow fixture is restored", () => fixture(({ git, put, run }) => {
  assert.throws(() => run(() => { put("app.txt", "wrong product"); git("add", "app.txt"); }), /changed the candidate/);
}));

test("an unstaged product mutation cannot pass after tests", () => fixture(({ put, run }) => {
  assert.throws(() => run(() => put("app.txt", "wrong product")));
}));
