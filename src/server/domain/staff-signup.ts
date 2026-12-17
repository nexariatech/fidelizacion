import { z } from "zod";
import { merchantCategories } from "@/lib/merchant-categories";
import { isValidCuit, normalizeCuit } from "./cuit";

const staffSignUpInput = z.object({
  fullName: z.string().trim().min(2, "Escribí tu nombre y apellido.").max(120),
  email: z.email("Escribí un email válido."),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres."),
  confirmPassword: z.string(),
  merchantName: z.string().trim().min(2, "Escribí el nombre de tu comercio.").max(120),
  legalName: z.string().trim().min(2, "Escribí la razón social.").max(160),
  taxId: z
    .string()
    .transform(normalizeCuit)
    .refine(isValidCuit, "El CUIT no es válido (revisá los 11 dígitos y el verificador)."),
  category: z.enum(merchantCategories, "Elegí un rubro de la lista."),
  branchName: z.string().trim().max(120),
});

export type StaffSignUp = Omit<z.output<typeof staffSignUpInput>, "confirmPassword">;

// El alta libre solo crea dueños: los empleados los agrega el dueño desde su
// panel. Se rechaza el rol "employee" acá (y no solo en la pantalla) porque el
// formulario se puede enviar a mano.
export function parseStaffSignUp(raw: Record<string, unknown>): { ok: true; data: StaffSignUp } | { ok: false; error: string } {
  if (raw.role !== undefined && raw.role !== "owner") {
    return { ok: false, error: "El alta de empleados la hace el dueño del comercio desde su panel." };
  }
  const parsed = staffSignUpInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisá los datos ingresados." };
  const { confirmPassword, ...data } = parsed.data;
  if (confirmPassword !== data.password) return { ok: false, error: "Las contraseñas no coinciden." };
  return { ok: true, data };
}
