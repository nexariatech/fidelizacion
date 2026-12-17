import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { auditLog, merchants, plans, zones, sellerAssignments, staffInvitations, staffNotifications, staffUsers, visits } from "@/server/db/schema";
import { loadStaffContext, type StaffContext } from "@/server/auth/context";
import { merchantAccess } from "@/server/services/commercial/access";
import { grantAccess, makeTemporaryDefinitive, assignTitular, reassignPortfolio } from "@/server/services/commercial/assignments";
import { createContract, terminateContract, validateContract } from "@/server/services/commercial/contracts";
import { setCustomerStatus } from "@/server/services/commercial/customer-admin";
import { activateMerchant, createProspect, setCommercialStatus, updateMerchantInfo } from "@/server/services/commercial/merchants";
import { dashboard, listSellers, listStaffUsers, merchantDetail, sellerHome, sellerPortfolio } from "@/server/services/commercial/queries";
import { parsePeriod } from "@/server/services/commercial/period";
import { deactivateStaffUser, inviteStaff, updateStaffUser } from "@/server/services/commercial/users";
import { cancelVisit, recordVisit, rescheduleVisit, scheduleVisit } from "@/server/services/commercial/visits";
import { registerPurchase } from "@/server/services/purchases";
import { acceptStaffInvitation } from "@/server/services/staff-accounts";
import { createAuthUser, createCustomer, createMerchant, createPlatformAdmin, createPlatformUser, createSeller, key, setupTestDb, validCuit } from "./helpers";

let db: Db;
let close: () => Promise<void>;
let admin: StaffContext;

beforeAll(async () => {
  ({ db, close } = await setupTestDb());
  admin = await createPlatformAdmin(db);
});
afterAll(async () => close());

let n = 0;
function prospect(extra: Record<string, unknown> = {}) {
  n++;
  return {
    name: `Panadería ${n} ${randomUUID().slice(0, 6)}`,
    legalName: `Panadería ${n} S.R.L.`,
    taxId: validCuit(),
    category: "Panadería" as string,
    address: `Calle ${n} ${randomUUID().slice(0, 4)}`,
    ...extra,
  };
}

async function plan() {
  const [p] = await db
    .insert(plans)
    .values({ name: `Plan ${randomUUID()}`, monthlyPriceCents: 4_700_000, extraBranchPriceCents: 3_300_000 })
    .returning();
  return p;
}

describe("alta de comercios por vendedores", () => {
  it("el vendedor da de alta un comercio fuera de su lista y queda titular", async () => {
    const seller = await createSeller(db);
    const m = await createProspect(db, seller, prospect({ taxId: "20-12345678-6" }));
    expect(m.commercialStatus).toBe("potential");
    expect(m.taxId).toBe("20123456786");
    expect(await merchantAccess(db, seller, m.id)).toBe("titular");
    const [audit] = await db.select().from(auditLog).where(eq(auditLog.entityId, m.id));
    expect(audit.action).toBe("merchant.prospect_created");
  });

  it("en el prospecto razón social, CUIT y rubro son opcionales, pero si vienen se validan", async () => {
    const seller = await createSeller(db);
    await expect(createProspect(db, seller, prospect({ taxId: "20-12345678-5" }))).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createProspect(db, seller, prospect({ taxId: "" }))).resolves.toBeTruthy();
    await expect(createProspect(db, seller, prospect({ legalName: "", taxId: validCuit() }))).resolves.toBeTruthy();
    await expect(createProspect(db, seller, prospect({ category: "Cualquier cosa" }))).rejects.toMatchObject({ code: "invalid_input" });
    const m = await createProspect(db, seller, prospect({ legalName: "Panificadora Sur S.A." }));
    expect(m.legalName).toBe("Panificadora Sur S.A.");
  });

  it("en la edición el rubro debe ser de la lista, salvo el que el comercio ya tenía", async () => {
    const seller = await createSeller(db);
    const m = await createProspect(db, seller, prospect());
    await expect(updateMerchantInfo(db, seller, { merchantId: m.id, name: m.name, category: "Otra cosa" })).rejects.toMatchObject({
      code: "invalid_input",
    });
    const ok = await updateMerchantInfo(db, seller, { merchantId: m.id, name: m.name, category: "Cafetería" });
    expect(ok.category).toBe("Cafetería");
    // Un comercio anterior a la lista cerrada se puede seguir editando sin tocar el rubro.
    await db.update(merchants).set({ category: "Rubro viejo" }).where(eq(merchants.id, m.id));
    const legacy = await updateMerchantInfo(db, seller, { merchantId: m.id, name: m.name, category: "Rubro viejo", contactName: "Ana" });
    expect(legacy.category).toBe("Rubro viejo");
  });

  it("bloquea duplicados por CUIT, teléfono o nombre+dirección sin revelar la cartera ajena", async () => {
    const a = await createSeller(db);
    const b = await createSeller(db);
    const base = prospect({ taxId: "30711222339", contactPhone: "+54 9 11 4444-5555" });
    await createProspect(db, a, base);
    await expect(createProspect(db, b, prospect({ taxId: "30-71122233-9" }))).rejects.toMatchObject({ code: "duplicate_merchant" });
    await expect(createProspect(db, b, prospect({ contactPhone: "011 4444 5555" }))).rejects.toMatchObject({ code: "duplicate_merchant" });
    await expect(createProspect(db, b, prospect({ name: base.name.toUpperCase(), address: ` ${base.address}  ` }))).rejects.toMatchObject({
      code: "duplicate_merchant",
    });
    // El admin puede forzar el alta.
    const forced = await createProspect(db, admin, { ...prospect(), name: base.name, address: base.address, allowDuplicate: true });
    expect(forced.id).toBeTruthy();
  });

  it("un vendedor no ve ni edita comercios de otro", async () => {
    const a = await createSeller(db);
    const b = await createSeller(db);
    const m = await createProspect(db, a, prospect());
    expect(await merchantAccess(db, b, m.id)).toBeNull();
    await expect(merchantDetail(db, b, m.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(updateMerchantInfo(db, b, { merchantId: m.id, name: m.name, contactName: "X" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("el vendedor no cambia nombre ni CUIT ni pasa a estados de admin", async () => {
    const a = await createSeller(db);
    const m = await createProspect(db, a, prospect());
    await expect(updateMerchantInfo(db, a, { merchantId: m.id, name: "Otro nombre" })).rejects.toMatchObject({ code: "forbidden" });
    const updated = await updateMerchantInfo(db, a, { merchantId: m.id, name: m.name, contactName: "Ana", lat: -34.6, lng: -58.4 });
    expect(updated.contactName).toBe("Ana");
    await setCommercialStatus(db, a, { merchantId: m.id, status: "negotiating" });
    await expect(setCommercialStatus(db, a, { merchantId: m.id, status: "suspended" })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("asignaciones", () => {
  it("la reasignación temporal da acceso y al vencer vuelve solo al titular", async () => {
    const titular = await createSeller(db);
    const temp = await createSeller(db);
    const m = await createProspect(db, titular, prospect());
    const a = await grantAccess(db, admin, {
      merchantId: m.id,
      sellerId: temp.staffUserId,
      kind: "temporary",
      endsAt: new Date(Date.now() + 86_400_000),
      reason: "Vacaciones",
    });
    expect(await merchantAccess(db, temp, m.id)).toBe("temporary");
    expect(await merchantAccess(db, titular, m.id)).toBe("titular");
    // Simula el vencimiento.
    await db.update(sellerAssignments).set({ startsAt: new Date(Date.now() - 2 * 86_400_000), endsAt: new Date(Date.now() - 1000) }).where(eq(sellerAssignments.id, a.id));
    expect(await merchantAccess(db, temp, m.id)).toBeNull();
    expect(await merchantAccess(db, titular, m.id)).toBe("titular");
    const [notification] = await db.select().from(staffNotifications).where(eq(staffNotifications.recipientId, temp.staffUserId));
    expect(notification.type).toBe("assignment");
  });

  it("un temporal puede pasar a titular (definitiva) y queda un solo titular", async () => {
    const titular = await createSeller(db);
    const temp = await createSeller(db);
    const m = await createProspect(db, titular, prospect());
    const a = await grantAccess(db, admin, { merchantId: m.id, sellerId: temp.staffUserId, kind: "temporary", endsAt: new Date(Date.now() + 86_400_000), reason: "Viaje" });
    await makeTemporaryDefinitive(db, admin, { assignmentId: a.id });
    expect(await merchantAccess(db, temp, m.id)).toBe("titular");
    expect(await merchantAccess(db, titular, m.id)).toBeNull();
    const titulars = await db
      .select()
      .from(sellerAssignments)
      .where(sql`${sellerAssignments.merchantId} = ${m.id} and ${sellerAssignments.kind} = 'titular' and ${sellerAssignments.revokedAt} is null`);
    expect(titulars).toHaveLength(1);
  });

  it("solo el admin asigna", async () => {
    const a = await createSeller(db);
    const b = await createSeller(db);
    const m = await createProspect(db, a, prospect());
    await expect(assignTitular(db, a, { merchantId: m.id, sellerId: b.staffUserId, reason: "x x" })).rejects.toMatchObject({ code: "forbidden" });
    await assignTitular(db, admin, { merchantId: m.id, sellerId: b.staffUserId, reason: "Reorganización" });
    expect(await merchantAccess(db, b, m.id)).toBe("titular");
    const moved = await reassignPortfolio(db, admin, { fromSellerId: b.staffUserId, toSellerId: a.staffUserId, reason: "Cambio de zona" });
    expect(moved).toBe(1);
    expect(await merchantAccess(db, a, m.id)).toBe("titular");
  });
});

describe("baja de vendedores", () => {
  it("pierde el acceso en el acto, se revocan sus asignaciones y se conserva su historial", async () => {
    const leaving = await createSeller(db);
    const other = await createSeller(db);
    const m = await createProspect(db, leaving, prospect());
    const done = await recordVisit(db, leaving, { merchantId: m.id, purpose: "prospecting", result: "successful", notes: "Interesado" });
    const pending = await scheduleVisit(db, leaving, { merchantId: m.id, purpose: "sale", scheduledFor: new Date(Date.now() + 86_400_000) });

    const r = await deactivateStaffUser(db, admin, { staffUserId: leaving.staffUserId, reason: "Renuncia", reassignToSellerId: other.staffUserId });
    expect(r).toMatchObject({ reassigned: 1, movedVisits: 1 });

    const [user] = await db.select().from(staffUsers).where(eq(staffUsers.id, leaving.staffUserId));
    const ctx = (await loadStaffContext(db, user.authUserId))!;
    expect(ctx.active).toBe(false);
    expect(ctx.permissions).toEqual([]);
    expect(await merchantAccess(db, ctx, m.id)).toBeNull();
    expect(await merchantAccess(db, other, m.id)).toBe("titular");
    // Historial intacto: la visita realizada sigue a su nombre; la pendiente pasó al otro.
    const [kept] = await db.select().from(visits).where(eq(visits.id, done.visit.id));
    expect(kept.sellerId).toBe(leaving.staffUserId);
    const [moved] = await db.select().from(visits).where(eq(visits.id, pending.id));
    expect(moved.sellerId).toBe(other.staffUserId);
    await expect(createProspect(db, ctx, prospect())).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("visitas", () => {
  it("responsable ausente con nueva fecha deja la próxima programada y enlazada", async () => {
    const s = await createSeller(db);
    const m = await createProspect(db, s, prospect());
    const v = await scheduleVisit(db, s, { merchantId: m.id, purpose: "prospecting", scheduledFor: new Date(Date.now() + 3_600_000) });
    const tomorrow = new Date(Date.now() + 86_400_000);
    const r = await recordVisit(db, s, { visitId: v.id, merchantId: m.id, purpose: "prospecting", result: "contact_absent", rescheduleFor: tomorrow });
    expect(r.visit.status).toBe("done");
    expect(r.next?.rescheduledFromId).toBe(v.id);
    expect(r.next?.status).toBe("scheduled");
    const home = await sellerHome(db, s);
    expect(home.today.length + home.upcoming.length).toBeGreaterThanOrEqual(1);
  });

  it("el admin asigna una visita fuera de cartera: el vendedor la ve y la registra, nada más", async () => {
    const owner = await createSeller(db);
    const visitor = await createSeller(db);
    const m = await createProspect(db, owner, prospect());
    const v = await scheduleVisit(db, admin, { merchantId: m.id, sellerId: visitor.staffUserId, purpose: "support", scheduledFor: new Date(Date.now() + 3_600_000) });
    expect(await merchantAccess(db, visitor, m.id)).toBe("visit");
    const portfolio = await sellerPortfolio(db, visitor);
    expect(portfolio.map((p) => p.id)).toContain(m.id);
    await expect(updateMerchantInfo(db, visitor, { merchantId: m.id, name: m.name, contactName: "X" })).rejects.toMatchObject({ code: "forbidden" });
    await recordVisit(db, visitor, { visitId: v.id, merchantId: m.id, purpose: "support", result: "successful" });
    expect(await merchantAccess(db, visitor, m.id)).toBeNull();
    const detail = await merchantDetail(db, owner, m.id);
    expect(detail.visits.map((x) => x.sellerId)).toContain(visitor.staffUserId);
  });

  it("reprogramar y cancelar solo visitas pendientes", async () => {
    const s = await createSeller(db);
    const m = await createProspect(db, s, prospect());
    const v = await scheduleVisit(db, s, { merchantId: m.id, purpose: "follow_up", scheduledFor: new Date(Date.now() + 3_600_000) });
    const next = await rescheduleVisit(db, s, { visitId: v.id, scheduledFor: new Date(Date.now() + 7_200_000), reason: "Pidió otro día" });
    expect(next.rescheduledFromId).toBe(v.id);
    await expect(cancelVisit(db, s, { visitId: v.id, reason: "x x" })).rejects.toMatchObject({ code: "invalid_input" });
    await cancelVisit(db, s, { visitId: next.id, reason: "Cerró el local" });
  });
});

describe("contrataciones", () => {
  it("vendedor carga, admin valida, activa el comercio y queda listo para operar", async () => {
    const s = await createSeller(db);
    const p = await plan();
    const m = await createProspect(db, s, prospect());
    const c = await createContract(db, s, { merchantId: m.id, planId: p.id, signedAt: "2026-12-01", branchCount: 2 });
    expect(c.status).toBe("pending_validation");
    expect(c.monthlyPriceCents).toBe(8_000_000);
    expect(c.sellerId).toBe(s.staffUserId);
    let [row] = await db.select().from(merchants).where(eq(merchants.id, m.id));
    expect(row.commercialStatus).toBe("contracted");

    await expect(validateContract(db, s, { contractId: c.id, approve: true })).rejects.toMatchObject({ code: "forbidden" });
    await validateContract(db, admin, { contractId: c.id, approve: true });

    const ownerAuth = await createAuthUser(db);
    await activateMerchant(db, admin, { merchantId: m.id, ownerEmail: ownerAuth.email, branchName: "Centro", programName: "Club" });
    [row] = await db.select().from(merchants).where(eq(merchants.id, m.id));
    expect(row).toMatchObject({ commercialStatus: "active", status: "active" });
    const detail = await merchantDetail(db, admin, m.id);
    expect(detail.contracts[0].activatedAt).toBeTruthy();
    expect(detail.branches).toHaveLength(1);

    await terminateContract(db, admin, { contractId: c.id, reason: "Cerró el local" });
    [row] = await db.select().from(merchants).where(eq(merchants.id, m.id));
    expect(row).toMatchObject({ commercialStatus: "terminated", status: "suspended" });
  });

  it("rechazo vuelve a negociación; el vendedor no fija precio", async () => {
    const s = await createSeller(db);
    const p = await plan();
    const m = await createProspect(db, s, prospect());
    await expect(createContract(db, s, { merchantId: m.id, planId: p.id, signedAt: "2026-12-01", monthlyPriceCents: 1 })).rejects.toMatchObject({
      code: "forbidden",
    });
    const c = await createContract(db, s, { merchantId: m.id, planId: p.id, signedAt: "2026-12-01" });
    await validateContract(db, admin, { contractId: c.id, approve: false, reason: "Faltan datos" });
    const [row] = await db.select().from(merchants).where(eq(merchants.id, m.id));
    expect(row.commercialStatus).toBe("negotiating");
  });

  it("el tablero cuenta contrataciones y conversión del período", async () => {
    const s = await createSeller(db);
    const p = await plan();
    const m = await createProspect(db, s, prospect());
    await recordVisit(db, s, { merchantId: m.id, purpose: "sale", result: "contracted" });
    await createContract(db, s, { merchantId: m.id, planId: p.id, signedAt: new Date().toISOString().slice(0, 10) });
    const d = await dashboard(db, { period: parsePeriod(), sellerId: s.staffUserId });
    expect(d.contracts.signed).toBe(1);
    expect(d.visits.visitedMerchants).toBe(1);
    expect(d.conversion).toBe(1);
  });
});

describe("filtros del tablero y listados", () => {
  it("filtra por vendedor y por zona, y cuenta la cartera de cada vendedor", async () => {
    const a = await createSeller(db);
    const b = await createSeller(db);
    const [zone] = await db.insert(zones).values({ name: `Zona ${randomUUID()}` }).returning();
    await createProspect(db, a, prospect());
    await createProspect(db, a, prospect());
    const mb = await createProspect(db, b, prospect());
    await db.update(merchants).set({ zoneId: zone.id }).where(eq(merchants.id, mb.id));
    await recordVisit(db, b, { merchantId: mb.id, purpose: "sale", result: "successful" });

    const byA = await dashboard(db, { period: parsePeriod(), sellerId: a.staffUserId });
    expect(byA.merchants.total).toBe(2);
    expect(byA.visits.done).toBe(0);
    const byZone = await dashboard(db, { period: parsePeriod(), zoneId: zone.id });
    expect(byZone.merchants.total).toBe(1);
    expect(byZone.visits.done).toBe(1);

    const sellers = await listSellers(db, parsePeriod());
    expect(sellers.find((r) => r.id === a.staffUserId)?.portfolio).toBe(2);
    expect(sellers.find((r) => r.id === b.staffUserId)?.visitsDone).toBe(1);
    const { users } = await listStaffUsers(db);
    expect(users.some((u) => u.id === a.staffUserId)).toBe(true);
  });
});

describe("usuarios y permisos", () => {
  it("invitación: el vendedor invitado queda creado al primer ingreso", async () => {
    const auth = await createAuthUser(db);
    await inviteStaff(db, admin, { email: auth.email, fullName: "Vera Vendedora", role: "seller" });
    const ctx = await acceptStaffInvitation(db, { authUserId: auth.id, email: auth.email });
    expect(ctx).toMatchObject({ platformRole: "seller", active: true });
    const [inv] = await db.select().from(staffInvitations).where(eq(staffInvitations.email, auth.email));
    expect(inv.acceptedAt).toBeTruthy();
  });

  it("permisos por usuario: un vendedor sin alta de comercios no puede crear", async () => {
    const s = await createPlatformUser(db, "seller", ["visits.manage"]);
    await expect(createProspect(db, s, prospect())).rejects.toMatchObject({ code: "forbidden" });
    const s2 = await createSeller(db);
    await updateStaffUser(db, admin, { staffUserId: s2.staffUserId, fullName: "S2", permissions: ["visits.manage"] });
    const [u] = await db.select().from(staffUsers).where(eq(staffUsers.id, s2.staffUserId));
    const ctx = (await loadStaffContext(db, u.authUserId))!;
    expect(ctx.permissions).toEqual(["visits.manage"]);
    await expect(updateStaffUser(db, admin, { staffUserId: admin.staffUserId, fullName: "Yo", platformRole: "seller" })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("un cliente bloqueado no suma puntos", async () => {
    const m = await createMerchant(db);
    const { customer } = await createCustomer(db);
    await setCustomerStatus(db, admin, { customerId: customer.id, status: "blocked", reason: "Fraude" });
    await expect(
      registerPurchase(db, m.employeeA, { branchId: m.branchA.id, dni: customer.dni!, amountCents: 10_000, idempotencyKey: key() }),
    ).rejects.toMatchObject({ code: "customer_blocked" });
  });
});
