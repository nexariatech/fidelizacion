export type DomainErrorCode =
  | "invalid_input"
  | "invalid_file"
  | "not_found"
  | "forbidden"
  | "merchant_suspended"
  | "program_inactive"
  | "idempotency_conflict"
  | "already_voided"
  | "points_already_spent"
  | "insufficient_points"
  | "reward_inactive"
  | "authorization_invalid"
  | "already_cancelled"
  | "dni_taken"
  | "dni_not_registered"
  | "dni_mismatch"
  | "account_type_conflict"
  | "customer_blocked"
  | "duplicate_merchant"
  | "seller_inactive"
  | "qr_already_linked";

export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "DomainError";
  }
}
