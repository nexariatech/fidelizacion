"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getDb } from "@/server/db/client";
import { requireStaff } from "@/server/auth/session";
import { registerPurchase, voidPurchase } from "@/server/services/purchases";
import { cancelRedemption, redeemWithCode } from "@/server/services/redemptions";
import {
  assignEmployee,
  createBranch,
  createReward,
  setRewardActive,
  setRewardImage,
  updateMerchantProfile,
  updateProgram,
} from "@/server/services/management";
import { syncWalletBalance } from "@/server/services/wallet";
import { notifyCounterRegistration, notifyPointsEarned } from "@/server/services/notifications";
import { registerCustomerAtCounter } from "@/server/services/customers";
import { randomUUID } from "node:crypto";
import { requireOwner } from "@/server/auth/context";
import { DomainError } from "@/server/domain/errors";
import { validateRewardImage } from "@/server/domain/reward-image";
import {
  isStorageEnabled,
  REWARD_IMAGE_PREFIX,
  removeStorageFile,
  uploadRewardImage,
} from "@/server/integrations/storage";
import { formatDni } from "@/server/domain/dni";
import { toActionError, type ActionState } from "@/lib/action-result";
import { formatMoney, parseMoneyToCents } from "@/lib/format";

function text(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function int(formData: FormData, name: string) {
  const value = Number(text(formData, name));
  return Number.isFinite(value) ? value : NaN;
}

// --- Sucursal --------------------------------------------------------------

export async function registerPurchaseAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const amountCents = parseMoneyToCents(text(formData, "amount"));
  const eligibleRaw = text(formData, "eligibleAmount");
  const eligibleAmountCents = eligibleRaw ? parseMoneyToCents(eligibleRaw) : null;
  if (amountCents === null || (eligibleRaw && eligibleAmountCents === null)) return { error: "Importe inválido." };

  try {
    const branchId = text(formData, "branchId");
    const r = await registerPurchase(getDb(), staff, {
      branchId,
      dni: text(formData, "dni"),
      amountCents,
      eligibleAmountCents,
      externalReference: text(formData, "reference") || null,
      idempotencyKey: text(formData, "idempotencyKey"),
    });
    revalidatePath(`/comercio/sucursal/${branchId}`);
    after(() => syncWalletBalance(r.purchase.membershipId, r.balance));
    if (!r.replayed) after(() => notifyPointsEarned(getDb(), r.purchase.id));
    return {
      message: `Compra de ${formatMoney(r.purchase.amountCents)} registrada para ${r.customerName}.`,
      points: r.purchase.pointsAwarded,
      balance: r.balance,
    };
  } catch (error) {
    return toActionError(error);
  }
}

export async function registerCustomerAtCounterAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  try {
    const branchId = text(formData, "branchId");
    const customer = await registerCustomerAtCounter(getDb(), staff, {
      branchId,
      dni: text(formData, "dni"),
      fullName: text(formData, "fullName"),
      email: text(formData, "email"),
      acceptPrivacy: formData.get("acceptPrivacy") === "on",
    });
    revalidatePath(`/comercio/sucursal/${branchId}`);
    after(() => notifyCounterRegistration(getDb(), customer.id, customer.merchantId));
    return { message: `${customer.fullName} quedó registrado con DNI ${formatDni(customer.dni!)}. Ya puedes sumarle la compra.` };
  } catch (error) {
    return toActionError(error);
  }
}

export async function redeemAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  try {
    const branchId = text(formData, "branchId");
    const r = await redeemWithCode(getDb(), staff, { branchId, code: text(formData, "code"), dni: text(formData, "dni") });
    revalidatePath(`/comercio/sucursal/${branchId}`);
    after(() => syncWalletBalance(r.redemption.membershipId, r.balance));
    return {
      message: `Canje aprobado: entregar "${r.reward.name}" (−${r.reward.pointsCost} pts). Saldo: ${r.balance} pts.`,
      points: -r.reward.pointsCost,
    };
  } catch (error) {
    return toActionError(error);
  }
}

// --- Dueño -----------------------------------------------------------------

async function ownerAction(merchantId: string, run: () => Promise<string>): Promise<ActionState> {
  try {
    const message = await run();
    revalidatePath(`/comercio/${merchantId}`);
    return { message };
  } catch (error) {
    return toActionError(error);
  }
}

export async function voidPurchaseAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  return ownerAction(text(formData, "merchantId"), async () => {
    const r = await voidPurchase(getDb(), staff, {
      purchaseId: text(formData, "purchaseId"),
      reason: text(formData, "reason"),
    });
    after(() => syncWalletBalance(r.purchase.membershipId, r.balance));
    return "Compra anulada.";
  });
}

export async function cancelRedemptionAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  return ownerAction(text(formData, "merchantId"), async () => {
    const r = await cancelRedemption(getDb(), staff, {
      redemptionId: text(formData, "redemptionId"),
      reason: text(formData, "reason"),
    });
    after(() => syncWalletBalance(r.redemption.membershipId, r.balance));
    return "Canje cancelado y puntos devueltos.";
  });
}

export async function updateProgramAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const merchantId = text(formData, "merchantId");
  const unitAmountCents = parseMoneyToCents(text(formData, "unitAmount"));
  if (unitAmountCents === null) return { error: "Importe inválido." };
  return ownerAction(merchantId, async () => {
    await updateProgram(getDb(), staff, {
      merchantId,
      name: text(formData, "name"),
      active: formData.get("active") === "on",
      accrualBase: text(formData, "accrualBase") === "eligible" ? "eligible" : "total",
      pointsPerUnit: int(formData, "pointsPerUnit"),
      unitAmountCents,
    });
    return "Programa actualizado.";
  });
}

export async function updateMerchantProfileAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const merchantId = text(formData, "merchantId");
  return ownerAction(merchantId, async () => {
    await updateMerchantProfile(getDb(), staff, {
      merchantId,
      googleReviewsUrl: text(formData, "googleReviewsUrl") || null,
    });
    return "Datos del comercio guardados.";
  });
}

function imageFile(formData: FormData) {
  const file = formData.get("image");
  return file instanceof File && file.size > 0 ? file : null;
}

// Valida y sube la foto de una recompensa; devuelve la ruta en el storage.
async function uploadRewardImageFile(merchantId: string, file: File) {
  const ext = validateRewardImage(file);
  if (!isStorageEnabled()) {
    throw new DomainError("invalid_file", "Las fotos no están configuradas (falta SUPABASE_SECRET_KEY).");
  }
  const path = `${REWARD_IMAGE_PREFIX}/${merchantId}/${randomUUID()}.${ext}`;
  await uploadRewardImage(path, file);
  return path;
}

async function discardFile(path: string | null) {
  if (path) await removeStorageFile(path).catch((error) => console.error("No se pudo borrar el archivo", error));
}

export async function createRewardAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const merchantId = text(formData, "merchantId");
  return ownerAction(merchantId, async () => {
    const file = imageFile(formData);
    let imagePath: string | null = null;
    if (file) {
      requireOwner(staff, merchantId);
      imagePath = await uploadRewardImageFile(merchantId, file);
    }
    try {
      await createReward(getDb(), staff, {
        merchantId,
        name: text(formData, "name"),
        description: text(formData, "description") || null,
        pointsCost: int(formData, "pointsCost"),
        imagePath,
      });
    } catch (error) {
      await discardFile(imagePath);
      throw error;
    }
    return "Recompensa creada.";
  });
}

// Cambia la foto de una recompensa o, con "remove", la quita.
export async function setRewardImageAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const merchantId = text(formData, "merchantId");
  return ownerAction(merchantId, async () => {
    const file = imageFile(formData);
    const remove = formData.get("remove") === "on";
    if (!file && !remove) throw new DomainError("invalid_file", "Elige una foto o marca \"Quitar foto\".");
    requireOwner(staff, merchantId);
    const imagePath = file ? await uploadRewardImageFile(merchantId, file) : null;
    try {
      const { previousPath } = await setRewardImage(getDb(), staff, { rewardId: text(formData, "rewardId"), imagePath });
      await discardFile(previousPath);
    } catch (error) {
      await discardFile(imagePath);
      throw error;
    }
    return file ? "Foto actualizada." : "Foto quitada.";
  });
}

export async function toggleRewardAction(formData: FormData) {
  const { staff } = await requireStaff();
  await setRewardActive(getDb(), staff, {
    rewardId: text(formData, "rewardId"),
    active: text(formData, "active") === "true",
  });
  revalidatePath(`/comercio/${text(formData, "merchantId")}`);
}

export async function createBranchAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const merchantId = text(formData, "merchantId");
  return ownerAction(merchantId, async () => {
    await createBranch(getDb(), staff, {
      merchantId,
      name: text(formData, "name"),
      address: text(formData, "address") || null,
    });
    return "Sucursal creada.";
  });
}

export async function assignEmployeeAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const { staff } = await requireStaff();
  const merchantId = text(formData, "merchantId");
  return ownerAction(merchantId, async () => {
    await assignEmployee(getDb(), staff, {
      merchantId,
      branchId: text(formData, "branchId"),
      email: text(formData, "email"),
    });
    return "Empleado asignado.";
  });
}
