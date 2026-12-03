export function publicationPlan({ event, mode = "auto", enabled, changed }) {
  if (!["schedule", "workflow_dispatch"].includes(event)) throw new Error("Unsupported update event");
  mode ||= "auto";
  if (!["auto", "check", "manual"].includes(mode)) throw new Error("Unsupported update mode");
  if (event === "schedule" && mode !== "auto") throw new Error("Scheduled updates must use auto mode");
  if (mode === "check") return { mode, publish: false, verify: true, reason: "check_only" };
  if (mode === "manual") return { mode, publish: true, verify: true, reason: "manual_release" };
  if (!changed) return { mode, publish: false, verify: false, reason: "already_current" };
  return { mode, publish: enabled === "true", verify: true, reason: enabled === "true" ? "new_candidate" : "automatic_publication_paused" };
}

export function validateRecordedTarget({ headVersion, targetVersion, recorded, target }) {
  if (headVersion === targetVersion && recorded && recorded !== target) {
    throw new Error("Deployed release tag moved from its recorded upstream commit");
  }
}
