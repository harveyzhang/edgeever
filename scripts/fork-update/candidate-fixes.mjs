import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// Reviewed release-specific repairs, never general automatic source changes.
const reviewedFixes = new Map([
  // Assigning this.extensions a new array preserves the active iterator snapshot.
  ["86cffae0433ac2f23957686a34fc6e1104645c45", {
    path: "apps/web/src/lib/plugins/plugin-host.ts",
    beforeSha256: "edb39ee24ed755d8225da9b0816c65cbf8acf80efd32ed1794de3ec56e16da38",
    afterSha256: "4cb8b1a3897923865018d60760c0312ce1b6d8b6f527bb830845fd2f64d956a4",
    before: "for (const extension of [...this.extensions]) {",
    after: "for (const extension of this.extensions) {",
  }],
  // LinkeDOM window setters write through to globalThis. Restore every mocked
  // bridge/timer so later files cannot inherit a desktop environment or fake clock.
  ["e88b99c3754eab20ba8e29a98648fd778686c5a6", {
    path: "apps/web/src/components/settings/DesktopAcpAgentCard.test.mjs",
    beforeSha256: "73aaecf3d33c76aae4b4b564256864282646c2e1eab667bbba26ac9313b7d1bc",
    afterSha256: "ec09c938b8b4037fa7e7d52dd03d20f3febee5b76306fb91376204eb6e9b4182",
    before: '"window", "document", "localStorage", "Event", "Node", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"',
    after: '"window", "document", "localStorage", "Event", "Node", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT", "edgeeverDesktop", "setInterval", "clearInterval"',
  }],
]);

export function applyReviewedTextFix(source, fix) {
  if (sha256(source) !== fix.beforeSha256) throw new Error("Reviewed repair source hash mismatch");
  if (!fix.before || source.split(fix.before).length !== 2) throw new Error("Reviewed replacement must occur exactly once");
  const result = source.replace(fix.before, fix.after);
  if (sha256(result) !== fix.afterSha256) throw new Error("Reviewed repair result hash mismatch");
  return result;
}

export function applyCandidateFixes({ cwd, targetCommit }) {
  const fix = reviewedFixes.get(targetCommit);
  if (!fix) return [];
  const path = join(cwd, fix.path);
  if (!lstatSync(path).isFile()) throw new Error("Reviewed repair requires a regular file");
  const result = applyReviewedTextFix(readFileSync(path, "utf8"), fix);
  writeFileSync(path, result);
  return [fix.path];
}
