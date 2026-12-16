import { describe, expect, it } from "vitest";
import { merchantCategories } from "@/lib/merchant-categories";

describe("rubros de comercio", () => {
  it("es una lista cerrada, sin repetidos ni vacíos, que incluye \"Otro\"", () => {
    expect(new Set(merchantCategories).size).toBe(merchantCategories.length);
    expect(merchantCategories.every((c) => c.trim() === c && c.length > 0)).toBe(true);
    expect(merchantCategories).toContain("Otro");
  });
});
