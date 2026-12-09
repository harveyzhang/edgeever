import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyReviewedTextFix, applyCandidateFixes } from "./candidate-fixes.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const before = "for (const item of [...items]) { visit(item); }\n";
const after = "for (const item of items) { visit(item); }\n";
const fix = { before: "[...items]", after: "items", beforeSha256: hash(before), afterSha256: hash(after) };

test("a reviewed replacement changes only the exact verified source", () => {
  assert.equal(applyReviewedTextFix(before, fix), after);
  assert.throws(() => applyReviewedTextFix(before + "// unreviewed change\n", fix), /source hash/);
  assert.throws(() => applyReviewedTextFix(after, fix), /source hash/);
});

test("a wrong output digest or ambiguous replacement stops candidate preparation", () => {
  assert.throws(() => applyReviewedTextFix(before, { ...fix, afterSha256: "0".repeat(64) }), /result hash/);
  assert.throws(() => applyReviewedTextFix(before, { ...fix, before: "not present" }), /exactly once/);
  const twice = before + before;
  assert.throws(() => applyReviewedTextFix(twice, { ...fix, beforeSha256: hash(twice) }), /exactly once/);
});

test("unknown upstream commits never receive another release's repair", () => {
  const cwd = mkdtempSync(join(tmpdir(), "candidate-fix-"));
  try {
    const file = join(cwd, "apps/web/src/lib/plugins/plugin-host.ts");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, before);
    assert.deepEqual(applyCandidateFixes({ cwd, targetCommit: "f".repeat(40) }), []);
    assert.equal(readFileSync(file, "utf8"), before);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("the pinned release cannot write a changed file or follow a symlink", () => {
  const cwd = mkdtempSync(join(tmpdir(), "candidate-fix-"));
  const targetCommit = "86cffae0433ac2f23957686a34fc6e1104645c45";
  try {
    const file = join(cwd, "apps/web/src/lib/plugins/plugin-host.ts");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, before);
    assert.throws(() => applyCandidateFixes({ cwd, targetCommit }), /source hash/);
    assert.equal(readFileSync(file, "utf8"), before);
    rmSync(file);
    const outside = join(cwd, "outside.ts");
    writeFileSync(outside, before);
    symlinkSync(outside, file);
    assert.throws(() => applyCandidateFixes({ cwd, targetCommit }), /regular file/);
    assert.equal(readFileSync(outside, "utf8"), before);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("the desktop cleanup repair rejects an unreviewed v2.47.0 fixture", () => {
  const cwd = mkdtempSync(join(tmpdir(), "candidate-cleanup-"));
  try {
    const file = join(cwd, "apps/web/src/components/settings/DesktopAcpAgentCard.test.mjs");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "// changed upstream test fixture\n");
    assert.throws(() => applyCandidateFixes({ cwd, targetCommit: "e88b99c3754eab20ba8e29a98648fd778686c5a6" }), /source hash/);
    assert.equal(readFileSync(file, "utf8"), "// changed upstream test fixture\n");
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
