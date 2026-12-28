import { expect, it } from "vitest";
import { collectSignals, mostUrgent, projectMark } from "./tab";

it("marks a project with everything its sessions report", () => {
  const { sessions, projects } = collectSignals([
    ["s1", "/a", "working"],
    ["s2", "/a", "attention"],
    [null, "/b", "working"],
  ]);
  expect([...(sessions.get("s1") ?? [])]).toEqual(["working"]);
  expect([...(projects.get("/a") ?? [])]).toEqual(["working", "attention"]);
  expect(projects.has("/b")).toBe(true);
  expect(sessions.size).toBe(2);
});

it("says each thing once: at the session, or at its project while that is closed", () => {
  const signals = collectSignals([
    ["s1", "/a", "working"],
    ["s2", "/a", "working"],
    ["s3", "/a", "news"],
    [null, "/b", "working"],
  ]);
  const sessions = [{ id: "s1" }, { id: "s2" }, { id: "s3" }];
  expect(projectMark(signals, "/a", sessions, true)).toBeUndefined();
  expect(projectMark(signals, "/a", sessions, false)).toEqual({ signal: "working", count: 2 });
  // Not listed yet, so only the project can tell.
  expect(projectMark(signals, "/b", [], true)).toMatchObject({ signal: "working" });
  expect(mostUrgent(new Set(["news", "attention", "working"]))).toBe("attention");
});
