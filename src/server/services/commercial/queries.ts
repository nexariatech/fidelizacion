import { aliasedTable, and, asc, count, desc, eq, gte, ilike, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import {
  auditLog,
  branches,
  contracts,
  customers,
  loyaltyPrograms,
  merchantIncidents,
  merchants,
  plans,
  pointMovements,
  programMemberships,
  sellerAssignments,
  sellerGoals,
  sellerZones,
  staffInvitations,
  staffUsers,
  visitAttachments,
  visits,
  zones,
} from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import { assignmentIsCurrent, merchantAccess, sellerMerchantIds } from "./access";
import { addDays, startOfDayAr, todayAr, type Period } from "./period";

const sellers = aliasedTable(staffUsers, "sellers");

function like(q: string) {
  return `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
}

// ---------------------------------------------------------------------------
// Vendedor
// ---------------------------------------------------------------------------

const visitColumns = {
  id: visits.id,
  merchantId: visits.merchantId,
  merchantName: merchants.name,
  address: merchants.address,
  sellerId: visits.sellerId,
  sellerName: sellers.fullName,
  purpose: visits.purpose,
  status: visits.status,
  result: visits.result,
  scheduledFor: visits.scheduledFor,
  doneAt: visits.doneAt,
  notes: visits.notes,
  plannedNotes: visits.plannedNotes,
  rescheduledFromId: visits.rescheduledFromId,
  createdAt: visits.createdAt,
};

function visitQuery(db: DbOrTx) {
  return db
    .select(visitColumns)
    .from(visits)
    .innerJoin(merchants, eq(merchants.id, visits.merchantId))
    .innerJoin(sellers, eq(sellers.id, visits.sellerId));
}

// Agenda del vendedor: vencidas, hoy y próximos 7 días; objetivos del período.
export async function sellerHome(db: DbOrTx, ctx: StaffContext) {
  const today = todayAr();
  const startToday = startOfDayAr(today);
  const startTomorrow = startOfDayAr(addDays(today, 1));
  const in7 = startOfDayAr(addDays(today, 8));
  const pending = await visitQuery(db)
    .where(and(eq(visits.sellerId, ctx.staffUserId), eq(visits.status, "scheduled"), lt(visits.scheduledFor, in7)))
    .orderBy(asc(visits.scheduledFor));
  const merchantIds = await sellerMerchantIds(db, ctx.staffUserId);
  const goals = await goalsWithProgress(db, ctx.staffUserId, today);
  const [contractStats] = await db
    .select({
      pending: sql<number>`count(*) filter (where ${contracts.status} = 'pending_validation')::int`,
      active: sql<number>`count(*) filter (where ${contracts.status} = 'active')::int`,
    })
    .from(contracts)
    .where(eq(contracts.sellerId, ctx.staffUserId));
  return {
    overdue: pending.filter((v) => v.scheduledFor! < startToday),
    today: pending.filter((v) => v.scheduledFor! >= startToday && v.scheduledFor! < startTomorrow),
    upcoming: pending.filter((v) => v.scheduledFor! >= startTomorrow),
    portfolioCount: merchantIds.length,
    contractStats,
    goals,
  };
}

export async function goalsWithProgress(db: DbOrTx, sellerId: string, onDate?: string) {
  const goals = await db
    .select()
    .from(sellerGoals)
    .where(
      and(
        eq(sellerGoals.sellerId, sellerId),
        onDate ? sql`${sellerGoals.periodStart} <= ${onDate} and ${sellerGoals.periodEnd} >= ${onDate}` : undefined,
      ),
    )
    .orderBy(desc(sellerGoals.periodStart));
  return Promise.all(
    goals.map(async (g) => {
      const from = startOfDayAr(g.periodStart);
      const to = startOfDayAr(addDays(g.periodEnd, 1));
      const [v] = await db
        .select({ n: count() })
        .from(visits)
        .where(and(eq(visits.sellerId, sellerId), eq(visits.status, "done"), gte(visits.doneAt, from), lt(visits.doneAt, to)));
      const [c] = await db
        .select({ n: count() })
        .from(contracts)
        .where(
          and(
            eq(contracts.sellerId, sellerId),
            inArray(contracts.status, ["pending_validation", "active", "terminated"]),
            sql`${contracts.signedAt} between ${g.periodStart} and ${g.periodEnd}`,
          ),
        );
      return { ...g, doneVisits: v.n, doneContracts: c.n };
    }),
  );
}

export type PortfolioFilters = { q?: string; status?: string; purpose?: string };

// Cartera vigente del vendedor con su próxima visita y la última realizada.
export async function sellerPortfolio(db: DbOrTx, ctx: StaffContext, filters: PortfolioFilters = {}) {
  const rows = await db
    .select({
      id: merchants.id,
      name: merchants.name,
      address: merchants.address,
      city: merchants.city,
      lat: merchants.lat,
      lng: merchants.lng,
      contactName: merchants.contactName,
      contactPhone: merchants.contactPhone,
      commercialStatus: merchants.commercialStatus,
      billingStatus: merchants.billingStatus,
      kinds: sql<string[]>`array_agg(distinct ${sellerAssignments.kind}::text)`,
      endsAt: sql<Date | null>`max(${sellerAssignments.endsAt})`,
    })
    .from(sellerAssignments)
    .innerJoin(merchants, eq(merchants.id, sellerAssignments.merchantId))
    .where(
      and(
        eq(sellerAssignments.sellerId, ctx.staffUserId),
        assignmentIsCurrent,
        filters.q ? or(ilike(merchants.name, like(filters.q)), ilike(merchants.address, like(filters.q))) : undefined,
        filters.status ? sql`${merchants.commercialStatus}::text = ${filters.status}` : undefined,
      ),
    )
    .groupBy(merchants.id)
    .orderBy(merchants.name);
  // Comercios fuera de cartera con una visita asignada por el admin.
  const visitOnly = await db
    .selectDistinct({ id: merchants.id })
    .from(visits)
    .innerJoin(merchants, eq(merchants.id, visits.merchantId))
    .where(and(eq(visits.sellerId, ctx.staffUserId), eq(visits.status, "scheduled")));
  const ids = [...new Set([...rows.map((r) => r.id), ...visitOnly.map((v) => v.id)])];
  const extra = visitOnly.filter((v) => !rows.some((r) => r.id === v.id)).map((v) => v.id);
  const extraRows = extra.length
    ? await db
        .select({
          id: merchants.id,
          name: merchants.name,
          address: merchants.address,
          city: merchants.city,
          lat: merchants.lat,
          lng: merchants.lng,
          contactName: merchants.contactName,
          contactPhone: merchants.contactPhone,
          commercialStatus: merchants.commercialStatus,
          billingStatus: merchants.billingStatus,
        })
        .from(merchants)
        .where(inArray(merchants.id, extra))
    : [];
  const nextVisits = ids.length
    ? await db
        .select({
          merchantId: visits.merchantId,
          scheduledFor: sql<Date>`min(${visits.scheduledFor})`,
          purpose: sql<string>`(array_agg(${visits.purpose}::text order by ${visits.scheduledFor}))[1]`,
        })
        .from(visits)
        .where(and(inArray(visits.merchantId, ids), eq(visits.sellerId, ctx.staffUserId), eq(visits.status, "scheduled")))
        .groupBy(visits.merchantId)
    : [];
  const lastVisits = ids.length
    ? await db
        .select({
          merchantId: visits.merchantId,
          doneAt: sql<Date>`max(${visits.doneAt})`,
          result: sql<string>`(array_agg(${visits.result}::text order by ${visits.doneAt} desc))[1]`,
        })
        .from(visits)
        .where(and(inArray(visits.merchantId, ids), eq(visits.status, "done")))
        .groupBy(visits.merchantId)
    : [];
  const nextBy = new Map(nextVisits.map((v) => [v.merchantId, v]));
  const lastBy = new Map(lastVisits.map((v) => [v.merchantId, v]));
  const all = [
    ...rows.map((r) => ({ ...r, access: (r.kinds.includes("titular") ? "titular" : r.kinds.includes("temporary") ? "temporary" : "authorized") as string })),
    ...extraRows
      .filter((r) => !filters.status || r.commercialStatus === filters.status)
      .filter((r) => !filters.q || `${r.name} ${r.address ?? ""}`.toLowerCase().includes(filters.q.toLowerCase()))
      .map((r) => ({ ...r, kinds: [] as string[], endsAt: null, access: "visit" })),
  ].map((r) => ({
    ...r,
    nextVisit: nextBy.get(r.id) ?? null,
    lastVisit: lastBy.get(r.id) ?? null,
  }));
  return filters.purpose ? all.filter((r) => r.nextVisit?.purpose === filters.purpose) : all;
}

// Ficha completa de un comercio: datos, responsables, historial de visitas de
// todos los vendedores, contrataciones, inconvenientes y clientes asociados.
export async function merchantDetail(db: DbOrTx, ctx: StaffContext, merchantId: string) {
  const access = await merchantAccess(db, ctx, merchantId, ["admin.merchants", "admin.visits", "admin.contracts"]);
  if (!access) throw new DomainError("not_found", "Comercio no encontrado");
  const [merchant] = await db
    .select({ merchant: merchants, zoneName: zones.name })
    .from(merchants)
    .leftJoin(zones, eq(zones.id, merchants.zoneId))
    .where(eq(merchants.id, merchantId));
  if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");

  const assignments = await db
    .select({
      id: sellerAssignments.id,
      sellerId: sellerAssignments.sellerId,
      sellerName: sellers.fullName,
      sellerActive: sellers.active,
      kind: sellerAssignments.kind,
      startsAt: sellerAssignments.startsAt,
      endsAt: sellerAssignments.endsAt,
      reason: sellerAssignments.reason,
      revokedAt: sellerAssignments.revokedAt,
      revokeReason: sellerAssignments.revokeReason,
      current: sql<boolean>`(${assignmentIsCurrent})`,
    })
    .from(sellerAssignments)
    .innerJoin(sellers, eq(sellers.id, sellerAssignments.sellerId))
    .where(eq(sellerAssignments.merchantId, merchantId))
    .orderBy(desc(sellerAssignments.createdAt));

  const visitRows = await visitQuery(db)
    .where(eq(visits.merchantId, merchantId))
    .orderBy(sql`coalesce(${visits.doneAt}, ${visits.scheduledFor}, ${visits.createdAt}) desc`);
  const attachments = visitRows.length
    ? await db
        .select()
        .from(visitAttachments)
        .where(inArray(visitAttachments.visitId, visitRows.map((v) => v.id)))
        .orderBy(visitAttachments.createdAt)
    : [];

  const contractRows = await db
    .select({
      id: contracts.id,
      sellerId: contracts.sellerId,
      sellerName: sellers.fullName,
      planName: plans.name,
      planId: contracts.planId,
      monthlyPriceCents: contracts.monthlyPriceCents,
      branchCount: contracts.branchCount,
      conditions: contracts.conditions,
      status: contracts.status,
      signedAt: contracts.signedAt,
      validatedAt: contracts.validatedAt,
      activatedAt: contracts.activatedAt,
      endedAt: contracts.endedAt,
      endReason: contracts.endReason,
      notes: contracts.notes,
    })
    .from(contracts)
    .innerJoin(sellers, eq(sellers.id, contracts.sellerId))
    .innerJoin(plans, eq(plans.id, contracts.planId))
    .where(eq(contracts.merchantId, merchantId))
    .orderBy(desc(contracts.signedAt));

  const incidents = await db
    .select({
      id: merchantIncidents.id,
      description: merchantIncidents.description,
      status: merchantIncidents.status,
      reportedByName: sellers.fullName,
      resolution: merchantIncidents.resolution,
      resolvedAt: merchantIncidents.resolvedAt,
      createdAt: merchantIncidents.createdAt,
    })
    .from(merchantIncidents)
    .innerJoin(sellers, eq(sellers.id, merchantIncidents.reportedBy))
    .where(eq(merchantIncidents.merchantId, merchantId))
    .orderBy(desc(merchantIncidents.createdAt));

  const [customerCount] = await db
    .select({ n: count() })
    .from(programMemberships)
    .where(eq(programMemberships.merchantId, merchantId));
  const [program] = await db.select().from(loyaltyPrograms).where(eq(loyaltyPrograms.merchantId, merchantId));
  const branchRows = await db.select().from(branches).where(eq(branches.merchantId, merchantId)).orderBy(branches.name);

  return {
    access,
    merchant: merchant.merchant,
    zoneName: merchant.zoneName,
    assignments,
    titular: assignments.find((a) => a.kind === "titular" && !a.revokedAt) ?? null,
    visits: visitRows.map((v) => ({ ...v, attachments: attachments.filter((a) => a.visitId === v.id) })),
    contracts: contractRows,
    incidents,
    customerCount: customerCount.n,
    program: program ?? null,
    branches: branchRows,
  };
}

export type ContractFilters = { period?: Period; sellerId?: string; merchantId?: string; status?: string };

export async function listContracts(db: DbOrTx, filters: ContractFilters = {}) {
  return db
    .select({
      id: contracts.id,
      merchantId: contracts.merchantId,
      merchantName: merchants.name,
      sellerId: contracts.sellerId,
      sellerName: sellers.fullName,
      planId: contracts.planId,
      planName: plans.name,
      monthlyPriceCents: contracts.monthlyPriceCents,
      branchCount: contracts.branchCount,
      conditions: contracts.conditions,
      status: contracts.status,
      signedAt: contracts.signedAt,
      validatedAt: contracts.validatedAt,
      activatedAt: contracts.activatedAt,
      endedAt: contracts.endedAt,
      endReason: contracts.endReason,
      notes: contracts.notes,
      createdAt: contracts.createdAt,
    })
    .from(contracts)
    .innerJoin(merchants, eq(merchants.id, contracts.merchantId))
    .innerJoin(sellers, eq(sellers.id, contracts.sellerId))
    .innerJoin(plans, eq(plans.id, contracts.planId))
    .where(
      and(
        filters.period ? sql`${contracts.signedAt} between ${filters.period.fromDate} and ${filters.period.toDate}` : undefined,
        filters.sellerId ? eq(contracts.sellerId, filters.sellerId) : undefined,
        filters.merchantId ? eq(contracts.merchantId, filters.merchantId) : undefined,
        filters.status ? sql`${contracts.status}::text = ${filters.status}` : undefined,
      ),
    )
    .orderBy(desc(contracts.signedAt), desc(contracts.createdAt))
    .limit(1000);
}

export function contractStats(rows: { status: string; merchantId: string }[]) {
  return {
    total: rows.length,
    merchants: new Set(rows.filter((r) => r.status !== "rejected").map((r) => r.merchantId)).size,
    pending: rows.filter((r) => r.status === "pending_validation").length,
    active: rows.filter((r) => r.status === "active").length,
    terminated: rows.filter((r) => r.status === "terminated").length,
    rejected: rows.filter((r) => r.status === "rejected").length,
  };
}

// ---------------------------------------------------------------------------
// Admin: comercios
// ---------------------------------------------------------------------------

export type MerchantFilters = { q?: string; status?: string; sellerId?: string; zoneId?: string };

export async function listMerchantsAdmin(db: DbOrTx, filters: MerchantFilters = {}) {
  const titular = aliasedTable(sellerAssignments, "titular");
  const rows = await db
    .select({
      id: merchants.id,
      name: merchants.name,
      slug: merchants.slug,
      taxId: merchants.taxId,
      category: merchants.category,
      address: merchants.address,
      city: merchants.city,
      lat: merchants.lat,
      lng: merchants.lng,
      contactName: merchants.contactName,
      contactPhone: merchants.contactPhone,
      contactEmail: merchants.contactEmail,
      commercialStatus: merchants.commercialStatus,
      status: merchants.status,
      zoneName: zones.name,
      sellerId: sellers.id,
      sellerName: sellers.fullName,
      createdAt: merchants.createdAt,
      customers: sql<number>`(select count(*)::int from ${programMemberships} pm where pm.merchant_id = "merchants"."id")`,
      lastVisitAt: sql<Date | null>`(select max(v.done_at) from ${visits} v where v.merchant_id = "merchants"."id" and v.status = 'done')`,
      openIncidents: sql<number>`(select count(*)::int from ${merchantIncidents} i where i.merchant_id = "merchants"."id" and i.status = 'open')`,
    })
    .from(merchants)
    .leftJoin(zones, eq(zones.id, merchants.zoneId))
    .leftJoin(titular, and(eq(titular.merchantId, merchants.id), eq(titular.kind, "titular"), isNull(titular.revokedAt)))
    .leftJoin(sellers, eq(sellers.id, titular.sellerId))
    .where(
      and(
        filters.q
          ? or(
              ilike(merchants.name, like(filters.q)),
              ilike(merchants.address, like(filters.q)),
              ilike(merchants.contactName, like(filters.q)),
              ilike(merchants.taxId, like(filters.q.replace(/\D/g, "") || filters.q)),
            )
          : undefined,
        filters.status ? sql`${merchants.commercialStatus}::text = ${filters.status}` : undefined,
        filters.sellerId === "none" ? isNull(titular.id) : filters.sellerId ? eq(titular.sellerId, filters.sellerId) : undefined,
        filters.zoneId === "none" ? isNull(merchants.zoneId) : filters.zoneId ? eq(merchants.zoneId, filters.zoneId) : undefined,
      ),
    )
    .orderBy(merchants.name)
    .limit(2000);
  return rows;
}

// Vendedores y administradores activos, para selects de asignación.
export async function assignableSellers(db: DbOrTx) {
  return db
    .select({ id: staffUsers.id, fullName: staffUsers.fullName, platformRole: staffUsers.platformRole })
    .from(staffUsers)
    .where(and(inArray(staffUsers.platformRole, ["seller", "admin"]), eq(staffUsers.active, true)))
    .orderBy(staffUsers.fullName);
}

export async function listZones(db: DbOrTx) {
  return db
    .select({
      id: zones.id,
      name: zones.name,
      description: zones.description,
      active: zones.active,
      merchants: sql<number>`(select count(*)::int from ${merchants} m where m.zone_id = "zones"."id")`,
      sellers: sql<string[]>`coalesce((select array_agg(s.full_name order by s.full_name) from ${sellerZones} sz join ${staffUsers} s on s.id = sz.seller_id where sz.zone_id = "zones"."id"), '{}')`,
    })
    .from(zones)
    .orderBy(zones.name);
}

export async function listPlans(db: DbOrTx, onlyActive = false) {
  return db
    .select()
    .from(plans)
    .where(onlyActive ? eq(plans.active, true) : undefined)
    .orderBy(plans.monthlyPriceCents);
}

// ---------------------------------------------------------------------------
// Admin: vendedores y usuarios
// ---------------------------------------------------------------------------

export async function listSellers(db: DbOrTx, period: Period) {
  const rows = await db
    .select({
      id: staffUsers.id,
      fullName: staffUsers.fullName,
      email: staffUsers.email,
      phone: staffUsers.phone,
      platformRole: staffUsers.platformRole,
      active: staffUsers.active,
      deactivatedAt: staffUsers.deactivatedAt,
      portfolio: sql<number>`(select count(*)::int from ${sellerAssignments} sa where sa.seller_id = "staff_users"."id" and sa.kind = 'titular' and sa.revoked_at is null)`,
      temporary: sql<number>`(select count(*)::int from ${sellerAssignments} sa where sa.seller_id = "staff_users"."id" and sa.kind <> 'titular' and sa.revoked_at is null and (sa.ends_at is null or sa.ends_at > now()))`,
      visitsDone: sql<number>`(select count(*)::int from ${visits} v where v.seller_id = "staff_users"."id" and v.status = 'done' and v.done_at >= ${period.from.toISOString()} and v.done_at < ${period.to.toISOString()})`,
      visitsPending: sql<number>`(select count(*)::int from ${visits} v where v.seller_id = "staff_users"."id" and v.status = 'scheduled')`,
      contracts: sql<number>`(select count(*)::int from ${contracts} c where c.seller_id = "staff_users"."id" and c.status <> 'rejected' and c.signed_at between ${period.fromDate} and ${period.toDate})`,
      zones: sql<string[]>`coalesce((select array_agg(z.name order by z.name) from ${sellerZones} sz join ${zones} z on z.id = sz.zone_id where sz.seller_id = "staff_users"."id"), '{}')`,
    })
    .from(staffUsers)
    .where(inArray(staffUsers.platformRole, ["seller", "admin"]))
    .orderBy(desc(staffUsers.active), staffUsers.fullName);
  return rows;
}

export async function sellerDetail(db: DbOrTx, sellerId: string) {
  const [seller] = await db.select().from(staffUsers).where(eq(staffUsers.id, sellerId));
  if (!seller || seller.platformRole === "none") throw new DomainError("not_found", "Vendedor no encontrado");
  const zoneRows = await db.select({ zoneId: sellerZones.zoneId }).from(sellerZones).where(eq(sellerZones.sellerId, sellerId));
  const assignments = await db
    .select({
      id: sellerAssignments.id,
      merchantId: merchants.id,
      merchantName: merchants.name,
      commercialStatus: merchants.commercialStatus,
      kind: sellerAssignments.kind,
      startsAt: sellerAssignments.startsAt,
      endsAt: sellerAssignments.endsAt,
      reason: sellerAssignments.reason,
      revokedAt: sellerAssignments.revokedAt,
      revokeReason: sellerAssignments.revokeReason,
      current: sql<boolean>`(${assignmentIsCurrent})`,
    })
    .from(sellerAssignments)
    .innerJoin(merchants, eq(merchants.id, sellerAssignments.merchantId))
    .where(eq(sellerAssignments.sellerId, sellerId))
    .orderBy(desc(sellerAssignments.createdAt));
  const visitRows = await visitQuery(db)
    .where(eq(visits.sellerId, sellerId))
    .orderBy(sql`coalesce(${visits.doneAt}, ${visits.scheduledFor}) desc`)
    .limit(200);
  const contractRows = await listContracts(db, { sellerId });
  const goals = await goalsWithProgress(db, sellerId);
  return { seller, zoneIds: zoneRows.map((z) => z.zoneId), assignments, visits: visitRows, contracts: contractRows, goals };
}

export async function listStaffUsers(db: DbOrTx, filters: { q?: string; role?: string; active?: string } = {}) {
  const users = await db
    .select({
      id: staffUsers.id,
      fullName: staffUsers.fullName,
      email: staffUsers.email,
      phone: staffUsers.phone,
      platformRole: staffUsers.platformRole,
      permissions: staffUsers.permissions,
      active: staffUsers.active,
      deactivatedAt: staffUsers.deactivatedAt,
      createdAt: staffUsers.createdAt,
      merchants: sql<string[]>`coalesce((select array_agg(distinct m.name) from staff_assignments a join merchants m on m.id = a.merchant_id where a.staff_user_id = "staff_users"."id"), '{}')`,
    })
    .from(staffUsers)
    .where(
      and(
        filters.q ? or(ilike(staffUsers.fullName, like(filters.q)), ilike(staffUsers.email, like(filters.q))) : undefined,
        filters.role ? sql`${staffUsers.platformRole}::text = ${filters.role}` : undefined,
        filters.active === "1" ? eq(staffUsers.active, true) : filters.active === "0" ? eq(staffUsers.active, false) : undefined,
      ),
    )
    .orderBy(desc(staffUsers.active), staffUsers.fullName)
    .limit(1000);
  const invitations = await db
    .select()
    .from(staffInvitations)
    .where(isNull(staffInvitations.acceptedAt))
    .orderBy(desc(staffInvitations.createdAt));
  return { users, invitations };
}

// ---------------------------------------------------------------------------
// Admin: clientes (consumidores)
// ---------------------------------------------------------------------------

export async function listCustomers(db: DbOrTx, filters: { q?: string; status?: string; merchantId?: string } = {}) {
  const q = filters.q?.trim();
  const digits = q?.replace(/\D/g, "");
  return db
    .select({
      id: customers.id,
      fullName: customers.fullName,
      dni: customers.dni,
      email: customers.email,
      phone: customers.phone,
      status: customers.status,
      hasAccount: sql<boolean>`${customers.authUserId} is not null`,
      createdAt: customers.createdAt,
      merchants: sql<number>`(select count(*)::int from ${programMemberships} pm where pm.customer_id = "customers"."id")`,
    })
    .from(customers)
    .where(
      and(
        q
          ? or(
              ilike(customers.fullName, like(q)),
              ilike(customers.email, like(q)),
              ilike(customers.phone, like(q)),
              digits && digits.length >= 3 ? ilike(customers.dni, like(digits)) : undefined,
            )
          : undefined,
        filters.status ? sql`${customers.status}::text = ${filters.status}` : undefined,
        filters.merchantId
          ? sql`exists (select 1 from ${programMemberships} pm where pm.customer_id = "customers"."id" and pm.merchant_id = ${filters.merchantId})`
          : undefined,
      ),
    )
    .orderBy(desc(customers.createdAt))
    .limit(500);
}

export async function customerAdminDetail(db: DbOrTx, customerId: string) {
  const [customer] = await db.select().from(customers).where(eq(customers.id, customerId));
  if (!customer) throw new DomainError("not_found", "Cliente no encontrado");
  const memberships = await db
    .select({
      id: programMemberships.id,
      merchantId: merchants.id,
      merchantName: merchants.name,
      balance: programMemberships.balance,
      createdAt: programMemberships.createdAt,
    })
    .from(programMemberships)
    .innerJoin(merchants, eq(merchants.id, programMemberships.merchantId))
    .where(eq(programMemberships.customerId, customerId))
    .orderBy(merchants.name);
  const movements = memberships.length
    ? await db
        .select({
          id: pointMovements.id,
          merchantName: merchants.name,
          type: pointMovements.type,
          points: pointMovements.points,
          balanceAfter: pointMovements.balanceAfter,
          createdAt: pointMovements.createdAt,
        })
        .from(pointMovements)
        .innerJoin(merchants, eq(merchants.id, pointMovements.merchantId))
        .where(inArray(pointMovements.membershipId, memberships.map((m) => m.id)))
        .orderBy(desc(pointMovements.createdAt))
        .limit(100)
    : [];
  const history = await auditFor(db, { entityType: "customer", entityId: customerId });
  return { customer, memberships, movements, history };
}

// ---------------------------------------------------------------------------
// Admin: visitas
// ---------------------------------------------------------------------------

export type VisitFilters = {
  period?: Period;
  sellerId?: string;
  merchantId?: string;
  status?: string;
  result?: string;
  purpose?: string;
};

export async function listVisits(db: DbOrTx, filters: VisitFilters = {}) {
  const dateExpr = sql`coalesce(${visits.doneAt}, ${visits.scheduledFor}, ${visits.createdAt})`;
  return visitQuery(db)
    .where(
      and(
        filters.period ? and(sql`${dateExpr} >= ${filters.period.from.toISOString()}`, sql`${dateExpr} < ${filters.period.to.toISOString()}`) : undefined,
        filters.sellerId ? eq(visits.sellerId, filters.sellerId) : undefined,
        filters.merchantId ? eq(visits.merchantId, filters.merchantId) : undefined,
        filters.status === "failed"
          ? sql`${visits.result} in ('contact_absent', 'closed', 'cancelled', 'rejected') or (${visits.status} = 'cancelled')`
          : filters.status
            ? sql`${visits.status}::text = ${filters.status}`
            : undefined,
        filters.result ? sql`${visits.result}::text = ${filters.result}` : undefined,
        filters.purpose ? sql`${visits.purpose}::text = ${filters.purpose}` : undefined,
      ),
    )
    .orderBy(sql`${dateExpr} desc`)
    .limit(1000);
}

// ---------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------

export type AuditFilters = {
  period?: Period;
  actorId?: string;
  merchantId?: string;
  entityType?: string;
  entityId?: string;
  action?: string;
};

export async function auditFor(db: DbOrTx, filters: AuditFilters, limit = 300) {
  const actor = aliasedTable(staffUsers, "actor");
  return db
    .select({
      id: auditLog.id,
      createdAt: auditLog.createdAt,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      merchantId: auditLog.merchantId,
      merchantName: merchants.name,
      actorType: auditLog.actorType,
      actorId: auditLog.actorId,
      actorName: actor.fullName,
      data: auditLog.data,
    })
    .from(auditLog)
    .leftJoin(actor, and(eq(auditLog.actorType, "staff"), eq(actor.id, auditLog.actorId)))
    .leftJoin(merchants, eq(merchants.id, auditLog.merchantId))
    .where(
      and(
        filters.period ? and(gte(auditLog.createdAt, filters.period.from), lt(auditLog.createdAt, filters.period.to)) : undefined,
        filters.actorId ? eq(auditLog.actorId, filters.actorId) : undefined,
        filters.merchantId ? eq(auditLog.merchantId, filters.merchantId) : undefined,
        filters.entityType ? eq(auditLog.entityType, filters.entityType) : undefined,
        filters.entityId ? eq(auditLog.entityId, filters.entityId) : undefined,
        filters.action ? ilike(auditLog.action, like(filters.action)) : undefined,
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
}

// ---------------------------------------------------------------------------
// Tablero y reportes
// ---------------------------------------------------------------------------

export type DashboardFilters = { period: Period; sellerId?: string; zoneId?: string };

function merchantScope(filters: { sellerId?: string; zoneId?: string }, merchantIdColumn: SQL = sql`"merchants"."id"`): SQL | undefined {
  const parts: SQL[] = [];
  if (filters.sellerId) {
    parts.push(
      sql`exists (select 1 from ${sellerAssignments} sa where sa.merchant_id = ${merchantIdColumn} and sa.kind = 'titular' and sa.revoked_at is null and sa.seller_id = ${filters.sellerId})`,
    );
  }
  if (filters.zoneId) parts.push(sql`exists (select 1 from ${merchants} mz where mz.id = ${merchantIdColumn} and mz.zone_id = ${filters.zoneId})`);
  return parts.length ? and(...parts) : undefined;
}

export async function dashboard(db: DbOrTx, filters: DashboardFilters) {
  const { period } = filters;
  const byStatus = await db
    .select({ status: merchants.commercialStatus, n: count() })
    .from(merchants)
    .where(merchantScope(filters))
    .groupBy(merchants.commercialStatus);
  const [newMerchants] = await db
    .select({ n: count() })
    .from(merchants)
    .where(and(gte(merchants.createdAt, period.from), lt(merchants.createdAt, period.to), merchantScope(filters)));
  const [customerTotals] = await db
    .select({
      total: sql<number>`count(*)::int`,
      inPeriod: sql<number>`count(*) filter (where ${customers.createdAt} >= ${period.from.toISOString()} and ${customers.createdAt} < ${period.to.toISOString()})::int`,
      blocked: sql<number>`count(*) filter (where ${customers.status} = 'blocked')::int`,
    })
    .from(customers)
    .where(
      filters.sellerId || filters.zoneId
        ? sql`exists (select 1 from ${programMemberships} pm where pm.customer_id = "customers"."id" and ${merchantScope(filters, sql`pm.merchant_id`)})`
        : undefined,
    );
  const [activeSellers] = await db
    .select({ n: count() })
    .from(staffUsers)
    .where(and(eq(staffUsers.platformRole, "seller"), eq(staffUsers.active, true)));
  const visitSellerFilter = filters.sellerId ? eq(visits.sellerId, filters.sellerId) : undefined;
  const visitZoneFilter = filters.zoneId ? merchantScope({ zoneId: filters.zoneId }, sql`"visits"."merchant_id"`) : undefined;
  const [visitStats] = await db
    .select({
      done: sql<number>`count(*) filter (where ${visits.status} = 'done' and ${visits.doneAt} >= ${period.from.toISOString()} and ${visits.doneAt} < ${period.to.toISOString()})::int`,
      failed: sql<number>`count(*) filter (where ${visits.status} = 'done' and ${visits.result} in ('contact_absent', 'closed') and ${visits.doneAt} >= ${period.from.toISOString()} and ${visits.doneAt} < ${period.to.toISOString()})::int`,
      cancelled: sql<number>`count(*) filter (where ${visits.status} = 'cancelled' and ${visits.updatedAt} >= ${period.from.toISOString()} and ${visits.updatedAt} < ${period.to.toISOString()})::int`,
      pending: sql<number>`count(*) filter (where ${visits.status} = 'scheduled')::int`,
      overdue: sql<number>`count(*) filter (where ${visits.status} = 'scheduled' and ${visits.scheduledFor} < now())::int`,
      visitedMerchants: sql<number>`count(distinct ${visits.merchantId}) filter (where ${visits.status} = 'done' and ${visits.doneAt} >= ${period.from.toISOString()} and ${visits.doneAt} < ${period.to.toISOString()})::int`,
    })
    .from(visits)
    .where(and(visitSellerFilter, visitZoneFilter));
  const contractSellerFilter = filters.sellerId ? eq(contracts.sellerId, filters.sellerId) : undefined;
  const contractZoneFilter = filters.zoneId ? merchantScope({ zoneId: filters.zoneId }, sql`"contracts"."merchant_id"`) : undefined;
  const [contractTotals] = await db
    .select({
      signed: sql<number>`count(*) filter (where ${contracts.status} <> 'rejected' and ${contracts.signedAt} between ${period.fromDate} and ${period.toDate})::int`,
      signedMerchants: sql<number>`count(distinct ${contracts.merchantId}) filter (where ${contracts.status} <> 'rejected' and ${contracts.signedAt} between ${period.fromDate} and ${period.toDate})::int`,
      pending: sql<number>`count(*) filter (where ${contracts.status} = 'pending_validation')::int`,
      active: sql<number>`count(*) filter (where ${contracts.status} = 'active')::int`,
      terminated: sql<number>`count(*) filter (where ${contracts.status} = 'terminated' and ${contracts.endedAt} >= ${period.from.toISOString()} and ${contracts.endedAt} < ${period.to.toISOString()})::int`,
      mrrCents: sql<number>`coalesce(sum(${contracts.monthlyPriceCents}) filter (where ${contracts.status} = 'active'), 0)::int`,
    })
    .from(contracts)
    .where(and(contractSellerFilter, contractZoneFilter));
  const sellerRows = (await listSellers(db, period)).filter((s) => !filters.sellerId || s.id === filters.sellerId);
  const statusCounts = Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number>;
  return {
    merchants: {
      total: byStatus.reduce((a, r) => a + r.n, 0),
      byStatus: statusCounts,
      newInPeriod: newMerchants.n,
    },
    customers: customerTotals,
    activeSellers: activeSellers.n,
    visits: visitStats,
    contracts: contractTotals,
    // Comercios con contratación firmada en el período / comercios visitados.
    conversion: visitStats.visitedMerchants > 0 ? contractTotals.signedMerchants / visitStats.visitedMerchants : null,
    sellers: sellerRows,
  };
}

// Series mensuales y cortes para la sección de reportes.
export async function reports(db: DbOrTx, filters: DashboardFilters) {
  const { period } = filters;
  const month = (col: unknown) => sql<string>`to_char(date_trunc('month', ${col} at time zone 'America/Argentina/Buenos_Aires'), 'YYYY-MM')`;
  const contractsByMonth = await db
    .select({
      month: sql<string>`to_char(date_trunc('month', ${contracts.signedAt}), 'YYYY-MM')`,
      signed: sql<number>`count(*) filter (where ${contracts.status} <> 'rejected')::int`,
      terminated: sql<number>`count(*) filter (where ${contracts.status} = 'terminated')::int`,
      mrrCents: sql<number>`coalesce(sum(${contracts.monthlyPriceCents}) filter (where ${contracts.status} <> 'rejected'), 0)::int`,
    })
    .from(contracts)
    .where(
      and(
        sql`${contracts.signedAt} between ${period.fromDate} and ${period.toDate}`,
        filters.sellerId ? eq(contracts.sellerId, filters.sellerId) : undefined,
        filters.zoneId ? merchantScope({ zoneId: filters.zoneId }, sql`"contracts"."merchant_id"`) : undefined,
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const contractsBySeller = await db
    .select({
      sellerId: staffUsers.id,
      sellerName: staffUsers.fullName,
      signed: sql<number>`count(${contracts.id}) filter (where ${contracts.status} <> 'rejected')::int`,
      active: sql<number>`count(${contracts.id}) filter (where ${contracts.status} = 'active')::int`,
      pending: sql<number>`count(${contracts.id}) filter (where ${contracts.status} = 'pending_validation')::int`,
      mrrCents: sql<number>`coalesce(sum(${contracts.monthlyPriceCents}) filter (where ${contracts.status} = 'active'), 0)::int`,
    })
    .from(contracts)
    .innerJoin(staffUsers, eq(staffUsers.id, contracts.sellerId))
    .where(
      and(
        sql`${contracts.signedAt} between ${period.fromDate} and ${period.toDate}`,
        filters.zoneId ? merchantScope({ zoneId: filters.zoneId }, sql`"contracts"."merchant_id"`) : undefined,
      ),
    )
    .groupBy(staffUsers.id)
    .orderBy(desc(sql`2`));
  const visitsBySeller = await db
    .select({
      sellerId: staffUsers.id,
      sellerName: staffUsers.fullName,
      done: sql<number>`count(*) filter (where ${visits.status} = 'done')::int`,
      successful: sql<number>`count(*) filter (where ${visits.result} in ('successful', 'contracted'))::int`,
      failed: sql<number>`count(*) filter (where ${visits.result} in ('contact_absent', 'closed'))::int`,
      rejected: sql<number>`count(*) filter (where ${visits.result} = 'rejected')::int`,
      contracted: sql<number>`count(*) filter (where ${visits.result} = 'contracted')::int`,
    })
    .from(visits)
    .innerJoin(staffUsers, eq(staffUsers.id, visits.sellerId))
    .where(
      and(
        gte(visits.doneAt, period.from),
        lt(visits.doneAt, period.to),
        filters.sellerId ? eq(visits.sellerId, filters.sellerId) : undefined,
        filters.zoneId ? merchantScope({ zoneId: filters.zoneId }, sql`"visits"."merchant_id"`) : undefined,
      ),
    )
    .groupBy(staffUsers.id)
    .orderBy(staffUsers.fullName);
  const merchantsByZone = await db
    .select({
      zoneName: sql<string>`coalesce(${zones.name}, 'Sin zona')`,
      total: sql<number>`count(*)::int`,
      newInPeriod: sql<number>`count(*) filter (where ${merchants.createdAt} >= ${period.from.toISOString()} and ${merchants.createdAt} < ${period.to.toISOString()})::int`,
      active: sql<number>`count(*) filter (where ${merchants.commercialStatus} = 'active')::int`,
      inactive: sql<number>`count(*) filter (where ${merchants.commercialStatus} in ('suspended', 'terminated'))::int`,
      prospects: sql<number>`count(*) filter (where ${merchants.commercialStatus} in ('potential', 'negotiating'))::int`,
    })
    .from(merchants)
    .leftJoin(zones, eq(zones.id, merchants.zoneId))
    .where(merchantScope({ sellerId: filters.sellerId }))
    .groupBy(zones.name)
    .orderBy(sql`1`);
  const portfolioByMonth = await db
    .select({ month: month(merchants.createdAt), created: sql<number>`count(*)::int` })
    .from(merchants)
    .where(and(gte(merchants.createdAt, period.from), lt(merchants.createdAt, period.to), merchantScope(filters)))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const customersByMonth = await db
    .select({ month: month(customers.createdAt), created: sql<number>`count(*)::int` })
    .from(customers)
    .where(and(gte(customers.createdAt, period.from), lt(customers.createdAt, period.to)))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const membershipsByMonth = await db
    .select({ month: month(programMemberships.createdAt), created: sql<number>`count(*)::int` })
    .from(programMemberships)
    .where(
      and(
        gte(programMemberships.createdAt, period.from),
        lt(programMemberships.createdAt, period.to),
        merchantScope(filters, sql`"program_memberships"."merchant_id"`),
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const customersByMerchant = await db
    .select({
      merchantId: merchants.id,
      merchantName: merchants.name,
      commercialStatus: merchants.commercialStatus,
      customers: sql<number>`count(${programMemberships.id})::int`,
      newInPeriod: sql<number>`count(${programMemberships.id}) filter (where ${programMemberships.createdAt} >= ${period.from.toISOString()} and ${programMemberships.createdAt} < ${period.to.toISOString()})::int`,
    })
    .from(merchants)
    .leftJoin(programMemberships, eq(programMemberships.merchantId, merchants.id))
    .where(and(inArray(merchants.commercialStatus, ["active", "contracted", "suspended", "terminated"]), merchantScope(filters)))
    .groupBy(merchants.id)
    .orderBy(desc(sql`4`));
  return {
    contractsByMonth,
    contractsBySeller,
    visitsBySeller,
    merchantsByZone,
    portfolioByMonth,
    customersByMonth,
    membershipsByMonth,
    customersByMerchant,
  };
}

export function canSeeAdmin(ctx: StaffContext) {
  return hasPermission(ctx, "admin.dashboard");
}
