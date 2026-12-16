import { describe, expect, it } from "vitest";
import { formatCuit, isValidCuit, normalizeCuit } from "@/server/domain/cuit";

describe("CUIT", () => {
  it("acepta CUITs con dígito verificador correcto, con o sin guiones", () => {
    expect(isValidCuit("20-12345678-6")).toBe(true);
    expect(isValidCuit("30712345671")).toBe(true);
    // Resto 0: el verificador 11 se escribe como 0.
    expect(isValidCuit("20-00000006-0")).toBe(true);
  });

  it("rechaza verificador incorrecto, largo inválido o letras", () => {
    expect(isValidCuit("20-12345678-5")).toBe(false);
    expect(isValidCuit("2012345678")).toBe(false);
    expect(isValidCuit("20-1234567a-6")).toBe(false);
    expect(isValidCuit("")).toBe(false);
  });

  it("rechaza los números cuyo verificador daría 10", () => {
    for (let d = 0; d <= 9; d++) expect(isValidCuit(`2000000001${d}`)).toBe(false);
  });

  it("normaliza quitando guiones y espacios, y formatea con guiones", () => {
    expect(normalizeCuit(" 20-12345678-6 ")).toBe("20123456786");
    expect(formatCuit("20123456786")).toBe("20-12345678-6");
  });
});
