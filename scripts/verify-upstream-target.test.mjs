import { describe, expect, test } from "bun:test";
import { compareVersions, verifyUpstreamTarget } from "./verify-upstream-target.mjs";

describe("upstream target promotion policy", () => {
  test("accepts a stable release that matches package.json", () => {
    expect(verifyUpstreamTarget({
      channel: "stable",
      headVersion: "2.33.0",
      publish: true,
      targetRef: "v2.34.1",
      targetVersion: "2.34.1",
    })).toEqual({ channel: "stable", targetRef: "v2.34.1", targetVersion: "2.34.1" });
  });

  test("rejects a mismatched release tag", () => {
    expect(() => verifyUpstreamTarget({
      channel: "stable",
      headVersion: "2.33.0",
      publish: false,
      targetRef: "v2.34.1",
      targetVersion: "2.34.0",
    })).toThrow("does not match");
  });

  test("rejects production promotion from the edge channel", () => {
    expect(() => verifyUpstreamTarget({
      channel: "edge",
      headVersion: "2.33.0",
      publish: true,
      targetRef: "upstream/main",
      targetVersion: "2.34.1",
    })).toThrow("stable channel");
  });

  test("rejects a stable downgrade", () => {
    expect(() => verifyUpstreamTarget({
      channel: "stable",
      headVersion: "2.34.1",
      publish: true,
      targetRef: "v2.33.0",
      targetVersion: "2.33.0",
    })).toThrow("downgrade");
  });

  test("compares three-part versions numerically", () => {
    expect(compareVersions("2.34.1", "2.34.0")).toBeGreaterThan(0);
    expect(compareVersions("2.10.0", "2.9.0")).toBeGreaterThan(0);
    expect(compareVersions("2.34.0", "2.34.0")).toBe(0);
  });

  for (const changes of [
    { headVersion: "unknown" },
    { headVersion: "" },
    { targetRef: "v3.0.0", targetVersion: "3.0.0" },
    { targetRef: "v2.034.1", targetVersion: "2.034.1" },
    { channel: "edge" },
    { channel: "typo" },
  ]) {
    test(`fails closed for invalid release policy ${JSON.stringify(changes)}`, () => {
      expect(() => verifyUpstreamTarget({
        channel: "stable", headVersion: "2.33.0", publish: false,
        targetRef: "v2.34.1", targetVersion: "2.34.1", ...changes,
      })).toThrow();
    });
  }
});
