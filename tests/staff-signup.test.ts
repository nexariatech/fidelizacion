import { describe, expect, it } from "vitest";
import { parseStaffSignUp } from "@/server/domain/staff-signup";

const error = (raw: Record<string, unknown>) => {
  const r = parseStaffSignUp(raw);
  return r.ok ? undefined : r.error;
};

const valid = {
  fullName: "Ana López",
  email: "ana@cafe.test",
  password: "clave-segura-1",
  confirmPassword: "clave-segura-1",
  merchantName: "Café Central",
  legalName: "Café Central S.R.L.",
  taxId: "30-71122233-9",
  category: "Cafetería",
  branchName: "",
};

describe("alta libre de comercio", () => {
  it("acepta un dueño con datos completos y normaliza el CUIT", () => {
    const r = parseStaffSignUp(valid);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.taxId).toBe("30711222339");
    expect(r.data).not.toHaveProperty("confirmPassword");
  });

  it("rechaza el rol de empleado en el servidor aunque se mande el formulario a mano", () => {
    expect(error({ ...valid, role: "employee" })).toMatch(/empleados/i);
    expect(error({ ...valid, role: "admin" })).toBeDefined();
    expect(error({ ...valid, role: "owner" })).toBeUndefined();
  });

  it("exige que las contraseñas coincidan", () => {
    expect(error({ ...valid, confirmPassword: "otra-clave-123" })).toBe("Las contraseñas no coinciden.");
  });

  it("exige CUIT válido, razón social y un rubro de la lista", () => {
    expect(error({ ...valid, taxId: "30-71122233-8" })).toMatch(/CUIT/);
    expect(error({ ...valid, taxId: "" })).toMatch(/CUIT/);
    expect(error({ ...valid, legalName: "" })).toMatch(/razón social/i);
    expect(error({ ...valid, category: "Inventado" })).toMatch(/rubro/i);
  });
});
