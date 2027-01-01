import { describe, expect, it } from "vitest";
import { previewUrlFrom } from "../../../scripts/vercel-preview-url.mjs";

/* Which Vercel deployment is the PR's Preview (flows GATE-15 and GATE-15E in specs/platform/dev-tooling.md). */

type Status = { state: string; environment_url?: string };
const lookup = (table: Record<number, Status[]>) => (id: number) => table[id] ?? [];

describe("GATE-15 previewUrlFrom picks the newest successful Preview", () => {
  it("takes the first successful Preview, skipping other environments, running and failed ones, and trims the slash", () => {
    const deployments = [
      { id: 1, environment: "Production" },
      { id: 2, environment: "Preview" },
      { id: 3, environment: "Preview" },
      { id: 4, environment: "Preview" },
    ];
    const statuses = lookup({
      1: [{ state: "success", environment_url: "https://prod.test" }],
      2: [{ state: "pending" }],
      3: [{ state: "failure", environment_url: "https://failed.test" }],
      4: [{ state: "success", environment_url: "https://good.test/" }],
    });

    expect(previewUrlFrom(deployments, statuses)).toBe("https://good.test");
  });

  it("reads a deployment's newest status first (a later failure hides an earlier success)", () => {
    const statuses = lookup({ 2: [{ state: "failure" }, { state: "success", environment_url: "https://old.test" }] });

    expect(previewUrlFrom([{ id: 2, environment: "Preview" }], statuses)).toBeNull();
  });
});

describe("GATE-15E previewUrlFrom has no answer yet", () => {
  it("returns null when no Preview has succeeded", () => {
    const statuses = lookup({ 2: [{ state: "pending" }] });

    expect(previewUrlFrom([{ id: 2, environment: "Preview" }], statuses)).toBeNull();
    expect(previewUrlFrom([], lookup({}))).toBeNull();
  });
});
