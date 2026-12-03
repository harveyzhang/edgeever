import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareUpstreamSync } from "../prepare-upstream-sync.mjs";
import { verifyUpstreamTarget } from "../verify-upstream-target.mjs";
import { publicationPlan, validateRecordedTarget } from "./policy.mjs";
import { applyCandidateFixes } from "./candidate-fixes.mjs";

const upstream = "tianma-if/edgeever";
const tagPattern = /^v2\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const shaPattern = /^[a-f0-9]{40}$/;
const run = (command, args) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = (...args) => run("git", args);
const api = (path) => JSON.parse(run("gh", ["api", path]));
const requireSha = (value) => { if (!shaPattern.test(value ?? "")) throw new Error("Expected a full commit SHA"); return value; };
const requireTag = (value) => { if (!tagPattern.test(value ?? "")) throw new Error("Expected a stable v2 release tag"); return value; };

export function validateRelease(repository, release, requestedTag = "") {
  if (repository?.id !== 1281033762 || repository.full_name !== upstream) throw new Error("Upstream identity changed or is unavailable");
  if (!release || release.draft !== false || release.prerelease !== false) throw new Error("A published stable release is required");
  const tag = requireTag(release.tag_name);
  if (requestedTag && tag !== requestedTag) throw new Error("Requested release tag does not match API response");
  return tag;
}

export function validateApproval({ publish, requestedTag, approvedCommit = "", targetCommit }) {
  requireSha(targetCommit);
  if (publish) { requireTag(requestedTag); requireSha(approvedCommit); }
  if (approvedCommit && requireSha(approvedCommit) !== targetCommit) throw new Error("Approved commit does not match the fetched tag; the tag may have moved");
}

function fetchTag(tag) {
  requireTag(tag);
  // Fetch only the named tag. Never accept a script or planner from the candidate.
  git("fetch", "--no-tags", `https://github.com/${upstream}.git`, `refs/tags/${tag}`);
  return requireSha(git("rev-parse", "FETCH_HEAD^{commit}"));
}

function prepare(base, target, tag) {
  requireSha(base); requireSha(target); requireTag(tag);
  if (git("rev-parse", "HEAD") !== base) throw new Error("Checkout no longer matches the trusted base");
  const version = (sha) => JSON.parse(git("show", `${sha}:package.json`)).version;
  verifyUpstreamTarget({ channel: "stable", headVersion: version(base), targetVersion: version(target), targetRef: tag });
  // Applied migrations are immutable; a migration rewrite needs separate review.
  const changedMigrations = git("diff", "--name-only", "--diff-filter=MD", base, target, "--", "migrations");
  if (changedMigrations) throw new Error(`Existing migrations changed: ${changedMigrations}`);
  prepareUpstreamSync({ alignMode: "snapshot", baseRevision: base, targetRevision: target, allowUnchanged: true });
  const repaired = applyCandidateFixes({ cwd: process.cwd(), targetCommit: target });
  if (repaired.length) {
    git("add", "--", ...repaired);
    console.log(`Applied reviewed, hash-pinned candidate repair: ${repaired.join(", ")}`);
  }
  return git("write-tree");
}

function output(values) {
  if (!process.env.GITHUB_OUTPUT) throw new Error("GITHUB_OUTPUT is required");
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(""));
}

function main() {
  const command = process.argv[2];
  if (command === "resolve") {
    const requestedTag = process.env.RELEASE_TAG || "";
    const mode = process.env.PUBLISH === "true" ? "manual" : (process.env.UPDATE_MODE || "auto");
    const manual = mode === "manual";
    if (requestedTag) requireTag(requestedTag);
    if (mode === "auto" && (requestedTag || process.env.APPROVED_COMMIT)) throw new Error("Auto mode discovers the latest stable release; use check or manual for an exact target");
    if (manual) { requireTag(requestedTag); requireSha(process.env.APPROVED_COMMIT); }
    const repository = api(`repos/${upstream}`);
    const release = api(`repos/${upstream}/releases/${requestedTag ? `tags/${requestedTag}` : "latest"}`);
    const tag = validateRelease(repository, release, requestedTag);
    const base = requireSha(process.env.GITHUB_SHA);
    const target = fetchTag(tag);
    validateApproval({ publish: manual, requestedTag, approvedCommit: process.env.APPROVED_COMMIT, targetCommit: target });
    const version = (sha) => JSON.parse(git("show", `${sha}:package.json`)).version;
    const message = git("log", "-1", "--grep=^EdgeEver-Upstream-Commit: ", "--format=%B", base);
    const recorded = message.match(/^EdgeEver-Upstream-Commit:\s*([a-f0-9]{40})\s*$/m)?.[1];
    validateRecordedTarget({ headVersion: version(base), targetVersion: version(target), recorded, target });
    const tree = prepare(base, target, tag);
    const plan = publicationPlan({ event: process.env.GITHUB_EVENT_NAME, mode, enabled: process.env.AUTO_UPDATE_ENABLED, changed: tree !== git("rev-parse", `${base}^{tree}`) });
    output({ base, target, tag, tree, ...plan });
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Stable candidate\n\n- Release: ${tag}\n- Upstream commit: \`${target}\`\n- Fork base: \`${base}\`\n- Prepared tree: \`${tree}\`\n- Mode: ${plan.mode}\n- Decision: ${plan.reason}\n- Publish after successful verification: ${plan.publish}\n\nAutomatic runs skip unchanged candidates. Check/manual runs still verify unchanged versions. Publication requires both verification jobs to succeed, followed by independent verification of the exact production build.\n`);
  } else if (command === "prepare") {
    const target = fetchTag(process.env.TARGET_TAG);
    if (target !== requireSha(process.env.TARGET_COMMIT)) throw new Error("Release tag moved after resolution");
    const tree = prepare(process.env.BASE_COMMIT, target, process.env.TARGET_TAG);
    if (tree !== requireSha(process.env.EXPECTED_TREE)) throw new Error("Prepared tree differs from the resolved candidate");
    console.log(`Prepared verified tree ${tree}`);
  } else if (command === "publish") {
    // Runs on a fresh runner. No candidate code, dependencies, hooks or artifacts execute here.
    const base = requireSha(process.env.BASE_COMMIT);
    const target = requireSha(process.env.TARGET_COMMIT);
    const tree = requireSha(process.env.EXPECTED_TREE);
    const tag = requireTag(process.env.TARGET_TAG);
    if (git("rev-parse", "HEAD") !== base || git("write-tree") !== tree) throw new Error("Publish checkout/tree changed");
    const remoteBase = git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0];
    if (remoteBase !== base) throw new Error("Fork main advanced; rerun verification against the new base");
    if (process.env.UPDATE_MODE === "auto") {
      if (process.env.AUTO_UPDATE_ENABLED !== "true") throw new Error("Automatic publication is paused");
      if (tree === git("rev-parse", `${base}^{tree}`)) throw new Error("Automatic publication cannot redeploy an unchanged candidate");
    }
    // Only verified candidates enter this command. Manual mode can also rebuild
    // an unchanged version; automatic mode never creates redundant commits.
    const commit = git("commit-tree", tree, "-p", base, "-m", `chore: promote verified ${tag}\n\nEdgeEver-Upstream-Commit: ${target}`);
    git("push", "origin", `${commit}:refs/heads/main`);
    output({ commit });
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\nVerified candidate pushed to Fork main: \`${commit}\`. Production verification runs separately and must match this commit.\n`);
  } else throw new Error("Usage: node scripts/fork-update/gate.mjs resolve|prepare|publish");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
