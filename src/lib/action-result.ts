import { DomainError, type DomainErrorCode } from "@/server/domain/errors";

// code: el error de negocio, para que el formulario reaccione (p. ej. ofrecer el
// alta del cliente cuando el DNI no está registrado).
// points: puntos sumados (+) o descontados (−) por la operación, para mostrarlos grandes en la caja.
// balance: saldo total del cliente después de la operación.
export type ActionState = { error?: string; message?: string; code?: DomainErrorCode; points?: number; balance?: number } | null;

const messages: Record<DomainErrorCode, string> = {
  invalid_input: "Revisa los datos ingresados.",
  invalid_file: "El archivo no es válido.",
  not_found: "No se encontró lo que buscabas o no tienes acceso.",
  forbidden: "No tienes permiso para esta acción.",
  merchant_suspended: "El comercio está suspendido.",
  program_inactive: "El programa de puntos del comercio está inactivo.",
  idempotency_conflict: "Esta operación ya se registró con otros datos. Recarga la página.",
  already_voided: "La compra ya estaba anulada.",
  points_already_spent: "No se puede anular: el cliente ya usó esos puntos.",
  insufficient_points: "Puntos insuficientes.",
  reward_inactive: "La recompensa no está disponible.",
  authorization_invalid: "Código inválido, vencido o ya usado.",
  already_cancelled: "El canje ya estaba cancelado.",
  dni_taken: "Ese DNI ya está registrado en otra cuenta.",
  dni_not_registered: "Ese DNI no está registrado. Completa su nombre abajo para darlo de alta.",
  dni_mismatch: "El DNI no coincide con el del cliente. No entregues la recompensa.",
  account_type_conflict: "Esta cuenta ya está registrada con otro tipo (cliente o comercio). Usa otro email.",
  customer_blocked: "La cuenta de este cliente está bloqueada. Consultá con 1puntomás.",
  duplicate_merchant: "Ese comercio ya está cargado.",
  seller_inactive: "Ese vendedor está dado de baja.",
  qr_already_linked: "Ese QR ya está vinculado a otro comercio.",
};

// Traduce errores de negocio a mensajes para el usuario; el resto se relanza.
export function toActionError(error: unknown): { error: string; code: DomainErrorCode } {
  if (error instanceof DomainError) {
    const custom = error.message !== error.code && error.code !== "invalid_input" ? error.message : null;
    return { error: custom ?? messages[error.code], code: error.code };
  }
  throw error;
}
