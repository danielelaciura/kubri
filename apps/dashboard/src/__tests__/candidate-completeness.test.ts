import { describe, it, expect } from "vitest";
import { hasCandidateName } from "@/lib/candidates/completeness";

describe("hasCandidateName", () => {
  it("keeps candidates whose interview reached the name", () => {
    expect(hasCandidateName({ lastName: "Rossi" })).toBe(true);
  });

  it("drops interview snapshots that arrived without a last name", () => {
    expect(hasCandidateName({ lastName: "" })).toBe(false);
    expect(hasCandidateName({ lastName: "   " })).toBe(false);
  });
});
