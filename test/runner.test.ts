import { describe, it, expect } from "vitest";
import { dueAt, easternClock } from "../src/runner";

const at = (iso: string) => Date.parse(iso);

describe("scan runner timing", () => {
  it("reads Eastern time across DST", () => {
    expect(easternClock(at("2026-12-02T14:30:00Z")).minutes).toBe(9 * 60 + 30); // EST
    expect(easternClock(at("2026-07-01T13:30:00Z")).minutes).toBe(9 * 60 + 30); // EDT
  });
  it("runs every five-minute timer tick in the regular session only", () => {
    expect(dueAt(at("2026-12-02T14:30:00Z"))).toBe(true);
    expect(dueAt(at("2026-12-02T14:35:00Z"))).toBe(true);
    expect(dueAt(at("2026-12-02T14:40:00Z"))).toBe(true);
    expect(dueAt(at("2026-12-02T14:20:00Z"))).toBe(false); // 9:20 ET, before the open
    expect(dueAt(at("2026-12-02T21:00:00Z"))).toBe(false); // 16:00 ET, closed
    expect(dueAt(at("2026-12-02T20:55:00Z"))).toBe(true);
  });
  it("never runs on weekends", () => {
    expect(dueAt(at("2026-12-05T15:00:00Z"))).toBe(false);
    expect(dueAt(at("2026-12-06T15:00:00Z"))).toBe(false);
  });
});
