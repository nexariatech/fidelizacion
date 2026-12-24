// Partes puras del recupero de contraseña; las usan el navegador y el servidor.

export type RecoveryTokens = { accessToken: string; refreshToken: string };

// El link del email (flujo implícito) trae los tokens en el fragmento de la URL,
// o "error"/"error_code" si venció o ya se usó.
export function parseRecoveryHash(hash: string): RecoveryTokens | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (params.get("type") !== "recovery" || !accessToken || !refreshToken) return null;
  return { accessToken, refreshToken };
}

type NewPassword = RecoveryTokens & { password: string };

export function parseNewPassword(raw: Record<string, unknown>): { ok: true; data: NewPassword } | { ok: false; error: string } {
  const { accessToken, refreshToken, password, confirmPassword } = raw;
  if (typeof accessToken !== "string" || !accessToken || typeof refreshToken !== "string" || !refreshToken) {
    return { ok: false, error: "El link venció o ya se usó. Pide uno nuevo." };
  }
  if (typeof password !== "string" || password.length < 8) return { ok: false, error: "La contraseña debe tener al menos 8 caracteres." };
  if (confirmPassword !== password) return { ok: false, error: "Las contraseñas no coinciden." };
  return { ok: true, data: { accessToken, refreshToken, password } };
}
