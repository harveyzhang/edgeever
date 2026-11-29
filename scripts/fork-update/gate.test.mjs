import { test, expect } from "bun:test";
import { validateRelease, validateApproval } from "./gate.mjs";

const commit = "a".repeat(40);
const repository = { id: 1281033762, full_name: "tianma-if/edgeever" };
const release = { tag_name: "v2.34.1", draft: false, prerelease: false };

test("accepts only a published stable release from the original repository", () => {
  expect(validateRelease(repository, release, "v2.34.1")).toBe("v2.34.1");
});
for (const [name, repo, rel, requested] of [
  ["repository name reuse", { ...repository, id: 123 }, release, ""],
  ["repository replacement", { ...repository, full_name: "other/edgeever" }, release, ""],
  ["deleted repository", null, release, ""],
  ["unavailable release", repository, null, ""],
  ["draft", repository, { ...release, draft: true }, ""],
  ["prerelease", repository, { ...release, prerelease: true }, ""],
  ["malformed API response", repository, { tag_name: "v2.34.1" }, ""],
  ["tag mismatch", repository, release, "v2.34.0"],
  ["unsafe tag", repository, { ...release, tag_name: "--upload-pack=bad" }, ""],
]) {
  test(`rejects ${name}`, () => expect(() => validateRelease(repo, rel, requested)).toThrow());
}
test("manual promotion requires approval of the exact full commit and tag", () => {
  expect(() => validateApproval({ publish: true, requestedTag: "v2.34.1", approvedCommit: commit, targetCommit: commit })).not.toThrow();
  for (const changes of [{ requestedTag: "" }, { approvedCommit: "" }, { approvedCommit: "aaaaaaa" }, { targetCommit: "b".repeat(40) }]) {
    expect(() => validateApproval({ publish: true, requestedTag: "v2.34.1", approvedCommit: commit, targetCommit: commit, ...changes })).toThrow();
  }
});
test("checks accept no approval but still reject a supplied SHA that moved", () => {
  expect(() => validateApproval({ publish: false, targetCommit: commit })).not.toThrow();
  expect(() => validateApproval({ publish: false, targetCommit: commit, approvedCommit: "b".repeat(40) })).toThrow();
});
