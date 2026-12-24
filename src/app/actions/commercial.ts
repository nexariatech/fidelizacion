"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/server/db/client";
import { requireViewer } from "@/server/auth/session";
import type { StaffContext } from "@/server/auth/context";
import { DomainError } from "@/server/domain/errors";
import { isPermission } from "@/server/domain/permissions";
import { toActionError, type ActionState } from "@/lib/action-result";
import { parseMoneyToCents } from "@/lib/format";
import { assignTitular, grantAccess, makeTemporaryDefinitive, reassignPortfolio, revokeAssignment } from "@/server/services/commercial/assignments";
import { createContract, reportIncident, resolveIncident, savePlan, terminateContract, updateContract, validateContract } from "@/server/services/commercial/contracts";
import { adminUpdateCustomer, setCustomerStatus } from "@/server/services/commercial/customer-admin";
import { activateMerchant, createProspect, setCommercialStatus, updateMerchantInfo } from "@/server/services/commercial/merchants";
import { markNotificationsRead } from "@/server/services/commercial/notifications";
import { createQrBatch, linkQrCode, unlinkQrCode } from "@/server/services/commercial/qr-codes";
import {
  cancelInvitation,
  deactivateStaffUser,
  deleteSellerGoal,
  inviteStaff,
  reactivateStaffUser,
  saveSellerGoal,
  saveZone,
  setSellerZones,
  updateStaffUser,
} from "@/server/services/commercial/users";
import { addVisitAttachment, cancelVisit, editVisit, recordVisit, requireVisitAccess, rescheduleVisit, scheduleVisit } from "@/server/services/commercial/visits";
import { isStorageEnabled, uploadVisitFile } from "@/server/integrations/storage";
import { createMerchant } from "@/server/services/management";
import { slugify } from "@/server/services/staff-accounts";

// ---------------------------------------------------------------------------
// Lectura de formularios
// ---------------------------------------------------------------------------

const str = (fd: FormData, name: string) => String(fd.get(name) ?? "").trim();
const opt = (fd: FormData, name: string) => str(fd, name) || null;
const int = (fd: FormData, name: string, fallback?: number) => {
  const v = str(fd, name);
  return v === "" ? fallback : Number(v);
};
const coord = (fd: FormData, name: string) => {
  const v = str(fd, name);
  return v === "" ? null : Number(v);
};
// <input type="datetime-local"> no trae zona: se interpreta en hora de Argentina.
const localDateTime = (fd: FormData, name: string) => {
  const v = str(fd, name);
  return v ? new Date(`${v.length === 16 ? `${v}:00` : v}-03:00`) : null;
};
const money = (fd: FormData, name: string) => {
  const v = str(fd, name);
  if (!v) return null;
  const cents = parseMoneyToCents(v);
  if (cents === null) throw new DomainError("invalid_input", "Importe inválido");
  return cents;
};

async function staffCtx(): Promise<StaffContext> {
  const viewer = await requireViewer();
  if (!viewer.staff) redirect("/inicio");
  return viewer.staff;
}

// Corre la acción, revalida las vistas comerciales y traduce errores de negocio.
async function run(fn: (ctx: StaffContext) => Promise<unknown>, message: string): Promise<ActionState> {
  const ctx = await staffCtx();
  try {
    await fn(ctx);
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath("/vendedor", "layout");
  revalidatePath("/admin", "layout");
  return { message };
}

function merchantFields(fd: FormData) {
  return {
    name: str(fd, "name"),
    address: opt(fd, "address"),
    city: opt(fd, "city"),
    lat: coord(fd, "lat"),
    lng: coord(fd, "lng"),
    contactName: opt(fd, "contactName"),
    contactPhone: opt(fd, "contactPhone"),
    contactEmail: opt(fd, "contactEmail"),
    notes: opt(fd, "notes"),
  };
}

// ---------------------------------------------------------------------------
// Comercios
// ---------------------------------------------------------------------------

export async function createProspectAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const ctx = await staffCtx();
  let id: string;
  try {
    const merchant = await createProspect(getDb(), ctx, {
      ...merchantFields(fd),
      legalName: str(fd, "legalName"),
      taxId: str(fd, "taxId"),
      category: str(fd, "category"),
      commercialStatus: str(fd, "commercialStatus") === "negotiating" ? "negotiating" : "potential",
      titularSellerId: opt(fd, "titularSellerId"),
      zoneId: opt(fd, "zoneId"),
      allowDuplicate: fd.get("allowDuplicate") === "on",
    });
    id = merchant.id;
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath("/vendedor", "layout");
  revalidatePath("/admin", "layout");
  redirect(str(fd, "returnTo") === "admin" ? `/admin/comercios/${id}` : `/vendedor/comercios/${id}`);
}

export async function updateMerchantAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      updateMerchantInfo(getDb(), ctx, {
        merchantId: str(fd, "merchantId"),
        ...merchantFields(fd),
        legalName: fd.has("legalName") ? opt(fd, "legalName") : undefined,
        taxId: fd.has("taxId") ? opt(fd, "taxId") : undefined,
        category: fd.has("category") ? opt(fd, "category") : undefined,
        zoneId: fd.has("zoneId") ? opt(fd, "zoneId") : undefined,
      }),
    "Datos guardados.",
  );
}

export async function setCommercialStatusAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      setCommercialStatus(getDb(), ctx, {
        merchantId: str(fd, "merchantId"),
        status: str(fd, "status") as never,
        reason: opt(fd, "reason"),
      }),
    "Estado actualizado.",
  );
}

export async function activateMerchantAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async (ctx) => {
    const unitAmountCents = money(fd, "unitAmount") ?? undefined;
    await activateMerchant(getDb(), ctx, {
      merchantId: str(fd, "merchantId"),
      ownerEmail: str(fd, "ownerEmail"),
      branchName: str(fd, "branchName"),
      programName: str(fd, "programName"),
      accrualBase: str(fd, "accrualBase") === "eligible" ? "eligible" : "total",
      pointsPerUnit: int(fd, "pointsPerUnit"),
      unitAmountCents,
    });
  }, "Comercio activado: ya puede operar.");
}

// Alta completa (comercio que ya opera) desde el admin; antes vivía en /admin.
export async function createOperatingMerchantAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async (ctx) => {
    const unitAmountCents = money(fd, "unitAmount");
    if (unitAmountCents === null) throw new DomainError("invalid_input", "Importe inválido");
    await createMerchant(getDb(), ctx, {
      name: str(fd, "name"),
      legalName: str(fd, "legalName"),
      taxId: str(fd, "taxId"),
      category: str(fd, "category"),
      slug: slugify(str(fd, "slug") || str(fd, "name")),
      branchName: str(fd, "branchName"),
      ownerEmail: str(fd, "ownerEmail"),
      programName: str(fd, "programName"),
      accrualBase: str(fd, "accrualBase") === "eligible" ? "eligible" : "total",
      pointsPerUnit: Number(str(fd, "pointsPerUnit")),
      unitAmountCents,
    });
  }, "Comercio creado.");
}

// ---------------------------------------------------------------------------
// Asignaciones
// ---------------------------------------------------------------------------

export async function assignTitularAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) => assignTitular(getDb(), ctx, { merchantId: str(fd, "merchantId"), sellerId: opt(fd, "sellerId"), reason: str(fd, "reason") }),
    "Titular actualizado.",
  );
}

export async function grantAccessAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      grantAccess(getDb(), ctx, {
        merchantId: str(fd, "merchantId"),
        sellerId: str(fd, "sellerId"),
        kind: str(fd, "kind") === "authorized" ? "authorized" : "temporary",
        startsAt: localDateTime(fd, "startsAt") ?? undefined,
        endsAt: localDateTime(fd, "endsAt"),
        reason: str(fd, "reason"),
      }),
    "Acceso otorgado.",
  );
}

export async function revokeAssignmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => revokeAssignment(getDb(), ctx, { assignmentId: str(fd, "assignmentId"), reason: str(fd, "reason") }), "Asignación revocada.");
}

export async function makeDefinitiveAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => makeTemporaryDefinitive(getDb(), ctx, { assignmentId: str(fd, "assignmentId") }), "Ahora es el titular.");
}

export async function reassignPortfolioAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let moved = 0;
  const state = await run(async (ctx) => {
    moved = await reassignPortfolio(getDb(), ctx, {
      fromSellerId: str(fd, "fromSellerId"),
      toSellerId: str(fd, "toSellerId"),
      reason: str(fd, "reason"),
    });
  }, "");
  return state?.error ? state : { message: `${moved} comercio(s) reasignado(s).` };
}

// ---------------------------------------------------------------------------
// Visitas
// ---------------------------------------------------------------------------

export async function scheduleVisitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      scheduleVisit(getDb(), ctx, {
        merchantId: str(fd, "merchantId"),
        sellerId: opt(fd, "sellerId"),
        purpose: str(fd, "purpose") as never,
        scheduledFor: localDateTime(fd, "scheduledFor") ?? (undefined as never),
        plannedNotes: opt(fd, "plannedNotes"),
      }),
    "Visita programada.",
  );
}

export async function recordVisitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      recordVisit(getDb(), ctx, {
        visitId: opt(fd, "visitId"),
        merchantId: str(fd, "merchantId"),
        purpose: str(fd, "purpose") as never,
        result: str(fd, "result") as never,
        doneAt: localDateTime(fd, "doneAt") ?? undefined,
        notes: opt(fd, "notes"),
        rescheduleFor: localDateTime(fd, "rescheduleFor"),
      }),
    "Visita registrada.",
  );
}

export async function rescheduleVisitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      rescheduleVisit(getDb(), ctx, {
        visitId: str(fd, "visitId"),
        scheduledFor: localDateTime(fd, "scheduledFor") ?? (undefined as never),
        sellerId: opt(fd, "sellerId"),
        reason: str(fd, "reason"),
      }),
    "Visita reprogramada.",
  );
}

export async function cancelVisitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => cancelVisit(getDb(), ctx, { visitId: str(fd, "visitId"), reason: str(fd, "reason") }), "Visita cancelada.");
}

export async function editVisitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) => editVisit(getDb(), ctx, { visitId: str(fd, "visitId"), result: str(fd, "result") as never, notes: opt(fd, "notes") }),
    "Visita corregida.",
  );
}

const allowedMime = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

export async function uploadVisitFileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  if (!isStorageEnabled()) return { error: "Los adjuntos no están configurados (falta SUPABASE_SECRET_KEY)." };
  const visitId = str(fd, "visitId");
  const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { error: "Elegí al menos un archivo." };
  return run(async (ctx) => {
    const db = getDb();
    const visit = await requireVisitAccess(db, ctx, visitId);
    for (const file of files.slice(0, 6)) {
      if (!allowedMime.test(file.type)) throw new DomainError("invalid_input", `Tipo de archivo no permitido: ${file.name}`);
      if (file.size > 4 * 1024 * 1024) throw new DomainError("invalid_input", `${file.name} pesa más de 4 MB`);
      const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "") : "bin";
      const storagePath = `${visit.merchantId}/${visit.id}/${randomUUID()}.${ext}`;
      await uploadVisitFile(storagePath, file);
      await addVisitAttachment(db, ctx, { visitId: visit.id, storagePath, fileName: file.name.slice(0, 200), mimeType: file.type, sizeBytes: file.size });
    }
  }, "Archivo(s) adjuntado(s).");
}

// ---------------------------------------------------------------------------
// Contrataciones, planes e inconvenientes
// ---------------------------------------------------------------------------

export async function createContractAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    async (ctx) =>
      createContract(getDb(), ctx, {
        merchantId: str(fd, "merchantId"),
        planId: str(fd, "planId"),
        signedAt: str(fd, "signedAt"),
        branchCount: int(fd, "branchCount", 1),
        conditions: opt(fd, "conditions"),
        notes: opt(fd, "notes"),
        sellerId: opt(fd, "sellerId"),
        monthlyPriceCents: money(fd, "monthlyPrice"),
      }),
    "Contratación cargada. Queda pendiente de validación.",
  );
}

export async function validateContractAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const approve = str(fd, "decision") === "approve";
  return run(
    (ctx) => validateContract(getDb(), ctx, { contractId: str(fd, "contractId"), approve, reason: opt(fd, "reason") }),
    approve ? "Contratación validada." : "Contratación rechazada.",
  );
}

export async function terminateContractAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => terminateContract(getDb(), ctx, { contractId: str(fd, "contractId"), reason: str(fd, "reason") }), "Contratación dada de baja.");
}

export async function updateContractAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async (ctx) => {
    const price = money(fd, "monthlyPrice");
    if (price === null) throw new DomainError("invalid_input", "Indicá el precio mensual");
    await updateContract(getDb(), ctx, {
      contractId: str(fd, "contractId"),
      planId: str(fd, "planId"),
      monthlyPriceCents: price,
      branchCount: int(fd, "branchCount", 1)!,
      conditions: opt(fd, "conditions"),
      notes: opt(fd, "notes"),
      sellerId: str(fd, "sellerId"),
    });
  }, "Contratación actualizada.");
}

export async function savePlanAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async (ctx) => {
    const monthly = money(fd, "monthlyPrice");
    if (monthly === null) throw new DomainError("invalid_input", "Indicá el precio mensual");
    await savePlan(getDb(), ctx, {
      planId: opt(fd, "planId"),
      name: str(fd, "name"),
      description: opt(fd, "description"),
      monthlyPriceCents: monthly,
      extraBranchPriceCents: money(fd, "extraBranchPrice") ?? 0,
      active: fd.has("planId") ? fd.get("active") === "on" : true,
    });
  }, "Plan guardado.");
}

export async function reportIncidentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => reportIncident(getDb(), ctx, { merchantId: str(fd, "merchantId"), description: str(fd, "description") }), "Inconveniente reportado.");
}

export async function resolveIncidentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => resolveIncident(getDb(), ctx, { incidentId: str(fd, "incidentId"), resolution: str(fd, "resolution") }), "Inconveniente resuelto.");
}

// ---------------------------------------------------------------------------
// Usuarios, vendedores, zonas y objetivos
// ---------------------------------------------------------------------------

export async function inviteStaffAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let kind = "";
  const state = await run(async (ctx) => {
    const r = await inviteStaff(getDb(), ctx, {
      email: str(fd, "email"),
      fullName: str(fd, "fullName"),
      phone: opt(fd, "phone"),
      role: str(fd, "role") === "admin" ? "admin" : "seller",
    });
    kind = r.kind;
  }, "");
  if (state?.error) return state;
  return {
    message:
      kind === "existing"
        ? "Listo: la cuenta ya existía y ahora tiene el rol."
        : "Invitación creada. Que entre a la app con ese email (Google o link por email) y la cuenta queda lista.",
  };
}

export async function cancelInvitationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => cancelInvitation(getDb(), ctx, str(fd, "invitationId")), "Invitación cancelada.");
}

export async function updateStaffUserAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const customPerms = fd.get("customPermissions") === "on";
  const role = opt(fd, "platformRole");
  return run(
    (ctx) =>
      updateStaffUser(getDb(), ctx, {
        staffUserId: str(fd, "staffUserId"),
        fullName: str(fd, "fullName"),
        phone: opt(fd, "phone"),
        ...(fd.has("platformRole") ? { platformRole: role as never } : {}),
        ...(fd.has("permissionsForm") ? { permissions: customPerms ? fd.getAll("permissions").map(String).filter(isPermission) : null } : {}),
      }),
    "Usuario actualizado.",
  );
}

export async function deactivateStaffUserAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      deactivateStaffUser(getDb(), ctx, {
        staffUserId: str(fd, "staffUserId"),
        reason: str(fd, "reason"),
        reassignToSellerId: opt(fd, "reassignToSellerId"),
      }),
    "Usuario dado de baja. Ya no puede entrar.",
  );
}

export async function reactivateStaffUserAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => reactivateStaffUser(getDb(), ctx, str(fd, "staffUserId")), "Usuario reactivado.");
}

export async function saveZoneAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      saveZone(getDb(), ctx, {
        zoneId: opt(fd, "zoneId"),
        name: str(fd, "name"),
        description: opt(fd, "description"),
        active: fd.has("zoneId") ? fd.get("active") === "on" : true,
      }),
    "Zona guardada.",
  );
}

export async function setSellerZonesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) => setSellerZones(getDb(), ctx, { sellerId: str(fd, "sellerId"), zoneIds: fd.getAll("zoneIds").map(String) }),
    "Zonas actualizadas.",
  );
}

export async function saveGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      saveSellerGoal(getDb(), ctx, {
        sellerId: str(fd, "sellerId"),
        periodStart: str(fd, "periodStart"),
        periodEnd: str(fd, "periodEnd"),
        targetContracts: int(fd, "targetContracts", 0)!,
        targetVisits: int(fd, "targetVisits", 0)!,
        notes: opt(fd, "notes"),
      }),
    "Objetivo guardado.",
  );
}

export async function deleteGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => deleteSellerGoal(getDb(), ctx, str(fd, "goalId")), "Objetivo eliminado.");
}

// ---------------------------------------------------------------------------
// Clientes y avisos
// ---------------------------------------------------------------------------

export async function updateCustomerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(
    (ctx) =>
      adminUpdateCustomer(getDb(), ctx, {
        customerId: str(fd, "customerId"),
        fullName: str(fd, "fullName"),
        dni: str(fd, "dni"),
        email: opt(fd, "email"),
        phone: opt(fd, "phone"),
      }),
    "Cliente actualizado.",
  );
}

export async function setCustomerStatusAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const status = str(fd, "status") === "blocked" ? "blocked" : "active";
  return run(
    (ctx) => setCustomerStatus(getDb(), ctx, { customerId: str(fd, "customerId"), status, reason: str(fd, "reason") }),
    status === "blocked" ? "Cliente bloqueado." : "Cliente desbloqueado.",
  );
}

export async function markNotificationsReadAction(): Promise<void> {
  const ctx = await staffCtx();
  await markNotificationsRead(getDb(), ctx);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Carteles QR
// ---------------------------------------------------------------------------

export async function createQrBatchAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => createQrBatch(getDb(), ctx, { quantity: int(fd, "quantity", 0)! }), "Carteles generados.");
}

export async function linkQrCodeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => linkQrCode(getDb(), ctx, { code: str(fd, "code"), merchantId: str(fd, "merchantId") }), "Cartel vinculado.");
}

export async function unlinkQrCodeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run((ctx) => unlinkQrCode(getDb(), ctx, { qrId: str(fd, "qrId"), merchantId: str(fd, "merchantId") }), "Cartel desvinculado.");
}
