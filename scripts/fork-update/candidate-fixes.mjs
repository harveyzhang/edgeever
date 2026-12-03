import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// A reviewed release-specific repair, never a general lint auto-fix. Replacing
// this.extensions assigns a new array, so iteration already retains its snapshot.
const reviewedFixes = new Map([
  ["86cffae0433ac2f23957686a34fc6e1104645c45", {
    path: "apps/web/src/lib/plugins/plugin-host.ts",
    beforeSha256: "edb39ee24ed755d8225da9b0816c65cbf8acf80efd32ed1794de3ec56e16da38",
    afterSha256: "4cb8b1a3897923865018d60760c0312ce1b6d8b6f527bb830845fd2f64d956a4",
    before: "for (const extension of [...this.extensions]) {",
    after: "for (const extension of this.extensions) {",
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
