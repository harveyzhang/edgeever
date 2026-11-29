import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE_VERSION = /^2\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RELEASE_TAG = /^v(2\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;

export const compareVersions = (left, right) => {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  return 0;
};

export const verifyUpstreamTarget = ({
  channel,
  headVersion,
  publish,
  targetRef,
  targetVersion,
}) => {
  if (channel !== "stable") {
    throw new Error("Production promotion is allowed only for the stable channel");
  }

  if (!RELEASE_VERSION.test(headVersion)) throw new Error("Current version must be a known stable v2 release");

  const tagMatch = RELEASE_TAG.exec(targetRef);
  if (!tagMatch || !RELEASE_VERSION.test(targetVersion)) {
    throw new Error(`Stable target must use a vX.Y.Z release tag: ${targetRef} / ${targetVersion}`);
  }
  if (tagMatch[1] !== targetVersion) {
    throw new Error(`Release tag ${targetRef} does not match package version ${targetVersion}`);
  }
  if (compareVersions(targetVersion, headVersion) < 0) {
    throw new Error(`Refusing to promote a downgrade from v${headVersion} to v${targetVersion}`);
  }

  return { channel, targetVersion, targetRef };
};

function runCli() {
  const result = verifyUpstreamTarget({
    channel: process.env.UPDATE_CHANNEL || "stable",
    headVersion: process.env.HEAD_VERSION || "",
    publish: process.env.PUBLISH_TO_MAIN === "true",
    targetRef: process.env.TARGET_REF || "",
    targetVersion: process.env.TARGET_VERSION || "",
  });
  process.stdout.write(
    `[ok] ${result.channel} target ${result.targetRef} / v${result.targetVersion}; promotion=${process.env.PUBLISH_TO_MAIN === "true"}\n`,
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) runCli();
