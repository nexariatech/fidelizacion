"use server";

import { redirect } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { merchants } from "@/server/db/schema";
import { parseStaffSignUp } from "@/server/domain/staff-signup";
import { createSupabaseServerClient, supabaseEnv } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/action-result";
import { requestOrigin, safeNextPath } from "@/lib/origin";
import { parseNewPassword } from "@/lib/password-reset";

const credentials = z.object({
  email: z.email(),
  password: z.string().min(8),
});

export async function signIn(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = credentials.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Email o contraseña inválidos." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: "Email o contraseña incorrectos." };
  redirect(safeNextPath(formData.get("next")));
}

// Cliente sin cookies: no toca la sesión del navegador.
function recoveryClient() {
  const { url, anonKey } = supabaseEnv();
  return createClient(url, anonKey, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

// Recupero de contraseña. El link se suele abrir en otro navegador (la app de
// correo, el celular), donde PKCE no puede canjearlo: por eso este pedido usa el
// flujo implícito.
export async function requestPasswordReset(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.email().safeParse(formData.get("email"));
  if (!parsed.success) return { error: "Escribe un email válido." };
  const { error } = await recoveryClient().auth.resetPasswordForEmail(parsed.data, { redirectTo: `${await requestOrigin()}/nueva-clave` });
  // Misma respuesta siempre: Supabase solo limita cuentas que existen, así que
  // mostrar el error revelaría quién está registrado.
  if (error) console.error("No se pudo pedir el recupero de contraseña", error.code, error.status, error.message);
  return { message: "Si hay una cuenta con ese email, te llegará un link para elegir una contraseña nueva. Revisa el spam o vuelve a intentarlo en unos minutos." };
}

export async function updatePassword(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseNewPassword(Object.fromEntries(formData));
  if (!parsed.ok) return { error: parsed.error };
  const { accessToken, refreshToken, password } = parsed.data;
  const tokens = { access_token: accessToken, refresh_token: refreshToken };
  const supabase = recoveryClient();
  const session = await supabase.auth.setSession(tokens);
  if (session.error) return { error: "El link venció o ya se usó. Pide uno nuevo." };
  const { error } = await supabase.auth.updateUser({ password });
  if (error?.code === "same_password") return { error: "La contraseña nueva tiene que ser distinta de la anterior." };
  if (error?.code === "weak_password") return { error: "La contraseña es demasiado débil. Prueba con una más larga." };
  if (error) return { error: "No se pudo cambiar la contraseña. Intenta de nuevo." };
  // Cierra cualquier otra sesión abierta con la contraseña anterior.
  const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
  if (signOutError) console.error("No se pudieron cerrar las otras sesiones", signOutError.code, signOutError.message);
  // Recién con la contraseña cambiada queda iniciada la sesión en este navegador.
  await (await createSupabaseServerClient()).auth.setSession(tokens);
  redirect("/inicio");
}

// Alta de dueños (los empleados los agrega el dueño desde su panel). La cuenta
// de personal y el comercio se crean en el primer acceso, ya confirmado el
// email (ver getViewer), con los datos que quedan en los metadatos de la cuenta.
export async function signUpStaff(_: ActionState, formData: FormData): Promise<ActionState> {
  const raw = Object.fromEntries(formData);
  const parsed = parseStaffSignUp({
    ...raw,
    branchName: formData.get("branchName") ?? "",
    confirmPassword: formData.get("confirmPassword") ?? "",
  });
  if (!parsed.ok) return { error: parsed.error };
  const { data } = parsed;
  const [taken] = await getDb().select({ id: merchants.id }).from(merchants).where(eq(merchants.taxId, data.taxId));
  if (taken) return { error: "Ya hay un comercio registrado con ese CUIT." };
  const supabase = await createSupabaseServerClient();
  const { data: result, error } = await supabase.auth.signUp({
    email: data.email,
    password: data.password,
    options: {
      data: {
        full_name: data.fullName,
        account_type: "staff",
        merchant_name: data.merchantName,
        legal_name: data.legalName,
        tax_id: data.taxId,
        category: data.category,
        branch_name: data.branchName || "Principal",
      },
      emailRedirectTo: callbackUrl(await requestOrigin(), "/inicio"),
    },
  });
  if (error) return { error: "No se pudo crear la cuenta. ¿Ya estás registrado?" };
  if (result.session) redirect("/inicio");
  return { message: "Te enviamos un correo para confirmar tu cuenta. Al confirmarla entras directo a tu panel." };
}

function callbackUrl(origin: string, next: string) {
  return `${origin}/auth/callback?next=${encodeURIComponent(next)}`;
}

// Login y alta en un paso: si la cuenta no existe, Supabase la crea.
export async function signInWithGoogle(formData: FormData) {
  const next = safeNextPath(formData.get("next"));
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callbackUrl(await requestOrigin(), next) },
  });
  if (error || !data.url) redirect(`/login?error=google&next=${encodeURIComponent(next)}`);
  redirect(data.url);
}

// Botón de Google renderizado en nuestro dominio: Google le entrega el ID token
// a la página y nunca redirige a supabase.co, así la pantalla de Google muestra
// nuestro dominio. `nonce` es el valor crudo; Google recibió su SHA-256.
const idTokenInput = z.object({ credential: z.string().min(1), nonce: z.string().min(1) });

export async function signInWithGoogleIdToken(credential: string, nonce: string, next: string) {
  const path = safeNextPath(next);
  const failed = `/login?error=google&next=${encodeURIComponent(path)}`;
  const parsed = idTokenInput.safeParse({ credential, nonce });
  if (!parsed.success) redirect(failed);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: parsed.data.credential,
    nonce: parsed.data.nonce,
  });
  if (error) redirect(failed);
  redirect(path);
}

// Alternativa sin Google: un link de acceso por email, sin contraseña.
export async function sendMagicLink(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.email().safeParse(formData.get("email"));
  if (!parsed.success) return { error: "Escribe un email válido." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: { emailRedirectTo: callbackUrl(await requestOrigin(), safeNextPath(formData.get("next"))) },
  });
  if (error) return { error: "No se pudo enviar el email. Intenta de nuevo en un minuto." };
  return { message: "Te enviamos un link a tu email. Ábrelo desde este mismo dispositivo." };
}

export async function signOut() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/login");
}
