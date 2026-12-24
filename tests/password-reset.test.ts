import { describe, expect, it } from "vitest";
import { parseNewPassword, parseRecoveryHash } from "@/lib/password-reset";

describe("parseRecoveryHash", () => {
  it("devuelve los tokens de un link de recuperación", () => {
    expect(parseRecoveryHash("#access_token=a.b.c&expires_in=3600&refresh_token=r1&token_type=bearer&type=recovery")).toEqual({
      accessToken: "a.b.c",
      refreshToken: "r1",
    });
  });

  it("rechaza un link vencido, incompleto o de otro tipo", () => {
    expect(parseRecoveryHash("")).toBeNull();
    expect(parseRecoveryHash("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")).toBeNull();
    expect(parseRecoveryHash("#access_token=a&type=recovery")).toBeNull();
    expect(parseRecoveryHash("#refresh_token=r&type=recovery")).toBeNull();
    expect(parseRecoveryHash("#access_token=a&refresh_token=r&type=magiclink")).toBeNull();
    expect(parseRecoveryHash("#access_token=a&refresh_token=r")).toBeNull();
  });
});

describe("parseNewPassword", () => {
  const valid = { accessToken: "a", refreshToken: "r", password: "secreta123", confirmPassword: "secreta123" };

  it("acepta una contraseña de 8 o más caracteres confirmada", () => {
    expect(parseNewPassword(valid)).toEqual({ ok: true, data: { accessToken: "a", refreshToken: "r", password: "secreta123" } });
  });

  it("rechaza contraseñas cortas o distintas", () => {
    expect(parseNewPassword({ ...valid, password: "1234567", confirmPassword: "1234567" })).toMatchObject({ ok: false, error: expect.stringContaining("8") });
    expect(parseNewPassword({ ...valid, confirmPassword: "otra-cosa-123" })).toMatchObject({ ok: false, error: expect.stringContaining("no coinciden") });
  });

  it("rechaza el envío sin tokens", () => {
    expect(parseNewPassword({ ...valid, accessToken: "" })).toMatchObject({ ok: false });
    expect(parseNewPassword({ password: "secreta123", confirmPassword: "secreta123" })).toMatchObject({ ok: false });
  });
});
