import { DomainError } from "./errors";

export const REWARD_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const REWARD_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// Valida la foto de una recompensa (tipo y tamaño) y devuelve su extensión.
export function validateRewardImage(file: { type: string; size: number }): string {
  const ext = extensions[file.type];
  if (!ext) throw new DomainError("invalid_file", "La foto debe ser JPG, PNG o WebP.");
  if (file.size > REWARD_IMAGE_MAX_BYTES) throw new DomainError("invalid_file", "La foto pesa más de 4 MB.");
  return ext;
}
