import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// Identidad
// ---------------------------------------------------------------------------

// Cuenta global del cliente: una sola por persona, válida en todos los comercios.
// auth_user_id es el id del proveedor de autenticación (Supabase Auth); no hay FK
// para no atar el esquema a un proveedor concreto. Una cuenta de autenticación es
// cliente o personal, nunca las dos (lo controla el código al dar de alta).
// Un cliente que se registró en la caja no tiene auth_user_id hasta que crea su
// cuenta online con el mismo DNI.
export const customerStatus = pgEnum("customer_status", ["active", "blocked"]);

export const customers = pgTable(
  "customers",
  {
    id: id(),
    authUserId: uuid("auth_user_id").unique(),
    fullName: text("full_name").notNull(),
    // Opcional en el alta en caja; si está, solo esa persona puede reclamar la cuenta.
    email: text("email").unique(),
    // DNI solo dígitos. Único global: identifica a la persona en todos los
    // comercios y es lo que pide la caja para sumar puntos. Nulo solo en cuentas
    // online anteriores a esta regla; la app obliga a completarlo antes de operar.
    dni: text("dni").unique(),
    phone: text("phone"),
    birthDate: date("birth_date"),
    // Aceptación de la política de privacidad (Ley 25.326): online la marca el
    // cliente; en caja, el empleado que lo registró (registered_by_staff_id).
    privacyAcceptedAt: timestamp("privacy_accepted_at", { withTimezone: true }),
    // bloqueado: la caja no le suma puntos ni le canjea (lo decide el admin).
    status: customerStatus("status").notNull().default("active"),
    registeredByStaffId: uuid("registered_by_staff_id").references((): AnyPgColumn => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    check("customers_dni_format", sql`${t.dni} is null or ${t.dni} ~ '^[0-9]{7,8}$'`),
    check("customers_identity", sql`${t.authUserId} is not null or ${t.dni} is not null`),
  ],
);

// Rol en la plataforma 1puntomás (no en un comercio): none = dueño o empleado
// de comercio; seller = vendedor; admin = administrador de plataforma.
export const platformRole = pgEnum("platform_role", ["none", "seller", "admin"]);

// Usuarios que operan comercios (dueños, empleados), vendedores y administradores.
// Nunca se borran: la baja es active = false y conserva todo su historial.
export const staffUsers = pgTable("staff_users", {
  id: id(),
  authUserId: uuid("auth_user_id").notNull().unique(),
  fullName: text("full_name").notNull(),
  email: text("email").notNull().unique(),
  phone: text("phone"),
  platformRole: platformRole("platform_role").notNull().default("none"),
  // Permisos por módulo. Nulo = los del rol (ver domain/permissions.ts).
  permissions: text("permissions").array(),
  active: boolean("active").notNull().default(true),
  deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
  deactivatedBy: uuid("deactivated_by").references((): AnyPgColumn => staffUsers.id),
  createdAt: createdAt(),
});

// Invitación de un vendedor o administrador: al primer ingreso con ese email
// (Google o link) se crea su cuenta de personal con ese rol.
export const staffInvitations = pgTable("staff_invitations", {
  id: id(),
  email: text("email").notNull().unique(),
  fullName: text("full_name").notNull(),
  phone: text("phone"),
  platformRole: platformRole("platform_role").notNull(),
  invitedBy: uuid("invited_by").notNull().references(() => staffUsers.id),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Estructura comercial
// ---------------------------------------------------------------------------

export const merchantStatus = pgEnum("merchant_status", ["active", "suspended"]);

// Estado de cobranza del comercio. none: sin débito (o sin contrato); active: al
// día; past_due: pago rechazado, en período de gracia; suspended: suspendido POR
// FALTA DE PAGO (solo este estado se reactiva solo al cobrar).
export const billingStatus = pgEnum("billing_status", ["none", "active", "past_due", "suspended"]);

// Ciclo comercial del comercio para 1puntomás. Un prospecto es un comercio
// "potencial" sin programa, sucursales ni personal; los recibe al activarse.
// status (arriba) es el operativo: suspendido/baja lo pasan a suspended.
export const commercialStatus = pgEnum("commercial_status", [
  "potential",
  "negotiating",
  "contracted",
  "active",
  "suspended",
  "terminated",
]);

export const zones = pgTable("zones", {
  id: id(),
  name: text("name").notNull().unique(),
  description: text("description"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const merchants = pgTable(
  "merchants",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    status: merchantStatus("status").notNull().default("active"),
    commercialStatus: commercialStatus("commercial_status").notNull().default("active"),
    // CUIT, solo dígitos. Opcional, pero es lo que mejor evita duplicados.
    taxId: text("tax_id").unique(),
    // Razón social (nombre fiscal), distinta del nombre comercial.
    legalName: text("legal_name"),
    // Rubro: uno de merchantCategories (src/lib/merchant-categories.ts). Se guarda como texto.
    category: text("category"),
    // Link para dejar reseña en Google (opcional).
    googleReviewsUrl: text("google_reviews_url"),
    address: text("address"),
    city: text("city"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    zoneId: uuid("zone_id").references(() => zones.id),
    contactName: text("contact_name"),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    notes: text("notes"),
    billingStatus: billingStatus("billing_status").notNull().default("none"),
    // Desde cuándo está en mora (primer pago rechazado sin regularizar).
    pastDueSince: timestamp("past_due_since", { withTimezone: true }),
    // Prórroga manual del admin: no se suspende hasta esta fecha.
    billingGraceUntil: date("billing_grace_until"),
    createdByStaffId: uuid("created_by_staff_id").references((): AnyPgColumn => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    check("merchants_tax_id_format", sql`${t.taxId} is null or ${t.taxId} ~ '^[0-9]{11}$'`),
    check("merchants_coords", sql`(${t.lat} is null) = (${t.lng} is null)`),
    index("merchants_commercial_status_idx").on(t.commercialStatus),
  ],
);

export const branches = pgTable(
  "branches",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    name: text("name").notNull(),
    address: text("address"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("branches_merchant_idx").on(t.merchantId)],
);

export const staffRole = pgEnum("staff_role", ["owner", "employee"]);

// owner: branch_id nulo, alcance de todo el comercio.
// employee: branch_id obligatorio, alcance de esa sucursal.
export const staffAssignments = pgTable(
  "staff_assignments",
  {
    id: id(),
    staffUserId: uuid("staff_user_id").notNull().references(() => staffUsers.id),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    branchId: uuid("branch_id").references(() => branches.id),
    role: staffRole("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("staff_assignments_unique").on(t.staffUserId, t.merchantId, t.branchId).nullsNotDistinct(),
    check(
      "staff_assignments_scope",
      sql`(${t.role} = 'owner' and ${t.branchId} is null) or (${t.role} = 'employee' and ${t.branchId} is not null)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Programa de fidelización
// ---------------------------------------------------------------------------

export const accrualBase = pgEnum("accrual_base", ["total", "eligible"]);

// Un programa por comercio en el MVP. Regla: points_per_unit puntos por cada
// unit_amount_cents gastados, redondeo hacia abajo. accrual_base define si se
// calcula sobre el total de la compra o sobre un importe elegible que informa
// el empleado.
export const loyaltyPrograms = pgTable(
  "loyalty_programs",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().unique().references(() => merchants.id),
    name: text("name").notNull(),
    description: text("description"),
    active: boolean("active").notNull().default(true),
    accrualBase: accrualBase("accrual_base").notNull().default("total"),
    pointsPerUnit: integer("points_per_unit").notNull(),
    unitAmountCents: integer("unit_amount_cents").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("loyalty_programs_rule", sql`${t.pointsPerUnit} > 0 and ${t.unitAmountCents} > 0`),
  ],
);

// Participación de un cliente en el programa de un comercio. El saldo se comparte
// entre sucursales y solo cambia junto con un movimiento en point_movements.
export const programMemberships = pgTable(
  "program_memberships",
  {
    id: id(),
    programId: uuid("program_id").notNull().references(() => loyaltyPrograms.id),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    balance: integer("balance").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("program_memberships_unique").on(t.programId, t.customerId),
    index("program_memberships_merchant_idx").on(t.merchantId),
    check("program_memberships_balance", sql`${t.balance} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Operaciones
// ---------------------------------------------------------------------------

export const purchaseStatus = pgEnum("purchase_status", ["confirmed", "voided"]);

export const purchases = pgTable(
  "purchases",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    membershipId: uuid("membership_id").notNull().references(() => programMemberships.id),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    amountCents: integer("amount_cents").notNull(),
    eligibleAmountCents: integer("eligible_amount_cents"),
    pointsAwarded: integer("points_awarded").notNull(),
    // Regla aplicada, para reconstruir el cálculo aunque el programa cambie.
    ruleSnapshot: jsonb("rule_snapshot").notNull(),
    externalReference: text("external_reference"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: purchaseStatus("status").notNull().default("confirmed"),
    registeredBy: uuid("registered_by").notNull().references(() => staffUsers.id),
    voidedBy: uuid("voided_by").references(() => staffUsers.id),
    voidReason: text("void_reason"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    // Sin uso: antes marcaba "no reconozco esta compra"; esa función se quitó
    // (el canje se valida con el DNI en la caja). Se conserva la columna.
    disputedAt: timestamp("disputed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("purchases_idempotency").on(t.merchantId, t.idempotencyKey),
    index("purchases_merchant_created_idx").on(t.merchantId, t.createdAt),
    check("purchases_amount", sql`${t.amountCents} > 0`),
    check(
      "purchases_eligible_amount",
      sql`${t.eligibleAmountCents} is null or (${t.eligibleAmountCents} >= 0 and ${t.eligibleAmountCents} <= ${t.amountCents})`,
    ),
  ],
);

export const rewards = pgTable(
  "rewards",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    name: text("name").notNull(),
    description: text("description"),
    pointsCost: integer("points_cost").notNull(),
    // Foto opcional en Supabase Storage (bucket privado; se muestra con URL firmada).
    imagePath: text("image_path"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("rewards_merchant_idx").on(t.merchantId), check("rewards_cost", sql`${t.pointsCost} > 0`)],
);

export const authorizationStatus = pgEnum("redemption_authorization_status", ["pending", "used", "expired", "cancelled"]);

// Autorización temporal de un solo uso que el cliente genera desde su cuenta.
// Queda atada a cliente, comercio, sucursal y recompensa.
export const redemptionAuthorizations = pgTable(
  "redemption_authorizations",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    membershipId: uuid("membership_id").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    rewardId: uuid("reward_id").notNull().references(() => rewards.id),
    code: text("code").notNull(),
    status: authorizationStatus("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "redemption_authorizations_membership_fk",
      columns: [t.membershipId],
      foreignColumns: [programMemberships.id],
    }),
    // Un código pendiente no puede repetirse en la misma sucursal.
    uniqueIndex("redemption_authorizations_pending_code")
      .on(t.branchId, t.code)
      .where(sql`${t.status} = 'pending'`),
  ],
);

export const redemptionStatus = pgEnum("redemption_status", ["completed", "cancelled"]);

export const redemptions = pgTable(
  "redemptions",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    membershipId: uuid("membership_id").notNull().references(() => programMemberships.id),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    rewardId: uuid("reward_id").notNull().references(() => rewards.id),
    authorizationId: uuid("authorization_id")
      .notNull()
      .unique()
      .references(() => redemptionAuthorizations.id),
    pointsSpent: integer("points_spent").notNull(),
    status: redemptionStatus("status").notNull().default("completed"),
    redeemedBy: uuid("redeemed_by").notNull().references(() => staffUsers.id),
    cancelledBy: uuid("cancelled_by").references(() => staffUsers.id),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("redemptions_merchant_created_idx").on(t.merchantId, t.createdAt)],
);

export const movementType = pgEnum("point_movement_type", [
  "purchase",
  "purchase_void",
  "redemption",
  "redemption_cancel",
  // Histórico: regalo por completar datos, eliminado el 2026-11-16.
  "profile_bonus",
]);

// Libro de movimientos: inmutable, nunca se edita ni se borra.
// Los lotes y vencimientos de la fase 2 se apoyan en este libro.
export const pointMovements = pgTable(
  "point_movements",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    // Nulo solo en movimientos que no ocurren en una caja (regalo por perfil).
    branchId: uuid("branch_id").references(() => branches.id),
    membershipId: uuid("membership_id").notNull().references(() => programMemberships.id),
    type: movementType("type").notNull(),
    points: integer("points").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    purchaseId: uuid("purchase_id").references(() => purchases.id),
    redemptionId: uuid("redemption_id").references(() => redemptions.id),
    actorStaffId: uuid("actor_staff_id").references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("point_movements_membership_idx").on(t.membershipId, t.createdAt),
    check("point_movements_nonzero", sql`${t.points} <> 0`),
    // ::text porque Postgres no permite usar un valor nuevo del enum en la
    // misma transacción que lo agrega.
    check("point_movements_branch", sql`${t.branchId} is not null or ${t.type}::text = 'profile_bonus'`),
  ],
);

// ---------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    merchantId: uuid("merchant_id").references(() => merchants.id),
    actorType: text("actor_type").notNull(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_merchant_created_idx").on(t.merchantId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Gestión comercial de 1puntomás (vendedores, visitas, contrataciones)
// ---------------------------------------------------------------------------

export const sellerZones = pgTable(
  "seller_zones",
  {
    sellerId: uuid("seller_id").notNull().references(() => staffUsers.id),
    zoneId: uuid("zone_id").notNull().references(() => zones.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("seller_zones_unique").on(t.sellerId, t.zoneId)],
);

// titular: responsable del comercio (uno solo vigente). temporal: reemplazo
// con fecha de fin; al vencer, el comercio vuelve solo al titular porque el
// titular nunca se quitó. authorized: permiso explícito del admin, con o sin
// fin. Nunca se edita ni se borra: reasignar = revocar y crear otra.
export const assignmentKind = pgEnum("seller_assignment_kind", ["titular", "temporary", "authorized"]);

export const sellerAssignments = pgTable(
  "seller_assignments",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    sellerId: uuid("seller_id").notNull().references(() => staffUsers.id),
    kind: assignmentKind("kind").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    reason: text("reason"),
    createdBy: uuid("created_by").notNull().references(() => staffUsers.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => staffUsers.id),
    revokeReason: text("revoke_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("seller_assignments_one_titular")
      .on(t.merchantId)
      .where(sql`${t.kind} = 'titular' and ${t.revokedAt} is null`),
    index("seller_assignments_seller_idx").on(t.sellerId),
    index("seller_assignments_merchant_idx").on(t.merchantId),
    check("seller_assignments_temporary_end", sql`${t.kind} <> 'temporary' or ${t.endsAt} is not null`),
    check("seller_assignments_titular_end", sql`${t.kind} <> 'titular' or ${t.endsAt} is null`),
    check("seller_assignments_range", sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
  ],
);

// Propósito de la visita / tipo de gestión (las dos listas del requerimiento
// se superponen y se unificaron).
export const visitPurpose = pgEnum("visit_purpose", [
  "prospecting",
  "sale",
  "maintenance",
  "advice",
  "support",
  "follow_up",
]);

export const visitStatus = pgEnum("visit_status", ["scheduled", "done", "cancelled"]);

export const visitResult = pgEnum("visit_result", [
  "successful",
  "contact_absent",
  "closed",
  "cancelled",
  "rescheduled",
  "rejected",
  "contracted",
]);

export const visits = pgTable(
  "visits",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    // Vendedor responsable. Se conserva aunque el comercio cambie de vendedor.
    sellerId: uuid("seller_id").notNull().references(() => staffUsers.id),
    purpose: visitPurpose("purpose").notNull(),
    status: visitStatus("status").notNull().default("scheduled"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    result: visitResult("result"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    notes: text("notes"),
    // Planificación (lo que se carga al programar) separada del resultado.
    plannedNotes: text("planned_notes"),
    rescheduledFromId: uuid("rescheduled_from_id").references((): AnyPgColumn => visits.id),
    createdBy: uuid("created_by").notNull().references(() => staffUsers.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("visits_merchant_idx").on(t.merchantId, t.createdAt),
    index("visits_seller_idx").on(t.sellerId, t.scheduledFor),
    // Realizada: con resultado y fecha. Pendiente: sin resultado. Cancelada:
    // resultado opcional (cancelled o rescheduled cuando se reprogramó).
    check("visits_done_result", sql`${t.status} <> 'done' or (${t.result} is not null and ${t.doneAt} is not null)`),
    check("visits_scheduled_result", sql`${t.status} <> 'scheduled' or ${t.result} is null`),
    check("visits_scheduled_date", sql`${t.status} <> 'scheduled' or ${t.scheduledFor} is not null`),
  ],
);

// Fotos o documentos de una visita, en Supabase Storage (bucket privado).
export const visitAttachments = pgTable(
  "visit_attachments",
  {
    id: id(),
    visitId: uuid("visit_id").notNull().references(() => visits.id),
    storagePath: text("storage_path").notNull().unique(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: uuid("uploaded_by").notNull().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index("visit_attachments_visit_idx").on(t.visitId)],
);

export const plans = pgTable(
  "plans",
  {
    id: id(),
    name: text("name").notNull().unique(),
    description: text("description"),
    monthlyPriceCents: integer("monthly_price_cents").notNull(),
    // Precio por sucursal adicional (0 si no aplica).
    extraBranchPriceCents: integer("extra_branch_price_cents").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [check("plans_price", sql`${t.monthlyPriceCents} >= 0 and ${t.extraBranchPriceCents} >= 0`)],
);

export const contractStatus = pgEnum("contract_status", ["pending_validation", "active", "rejected", "terminated"]);

// Contratación. Vendedor y precio quedan copiados al firmar: son la base de las
// comisiones de una etapa posterior. Cada cambio queda en audit_log.
export const contracts = pgTable(
  "contracts",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    sellerId: uuid("seller_id").notNull().references(() => staffUsers.id),
    planId: uuid("plan_id").notNull().references(() => plans.id),
    monthlyPriceCents: integer("monthly_price_cents").notNull(),
    branchCount: integer("branch_count").notNull().default(1),
    conditions: text("conditions"),
    status: contractStatus("status").notNull().default("pending_validation"),
    signedAt: date("signed_at").notNull(),
    validatedBy: uuid("validated_by").references(() => staffUsers.id),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason"),
    notes: text("notes"),
    createdBy: uuid("created_by").notNull().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("contracts_seller_idx").on(t.sellerId, t.signedAt),
    index("contracts_merchant_idx").on(t.merchantId),
    check("contracts_price", sql`${t.monthlyPriceCents} >= 0 and ${t.branchCount} > 0`),
  ],
);

export const incidentStatus = pgEnum("incident_status", ["open", "resolved"]);

// Inconvenientes reportados por un vendedor o el admin sobre un comercio.
export const merchantIncidents = pgTable(
  "merchant_incidents",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    description: text("description").notNull(),
    status: incidentStatus("status").notNull().default("open"),
    reportedBy: uuid("reported_by").notNull().references(() => staffUsers.id),
    resolvedBy: uuid("resolved_by").references(() => staffUsers.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolution: text("resolution"),
    createdAt: createdAt(),
  },
  (t) => [index("merchant_incidents_merchant_idx").on(t.merchantId, t.createdAt)],
);

// Objetivos comerciales por vendedor y período.
export const sellerGoals = pgTable(
  "seller_goals",
  {
    id: id(),
    sellerId: uuid("seller_id").notNull().references(() => staffUsers.id),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    targetContracts: integer("target_contracts").notNull().default(0),
    targetVisits: integer("target_visits").notNull().default(0),
    notes: text("notes"),
    createdBy: uuid("created_by").notNull().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("seller_goals_unique").on(t.sellerId, t.periodStart, t.periodEnd),
    check("seller_goals_range", sql`${t.periodEnd} >= ${t.periodStart}`),
    check("seller_goals_targets", sql`${t.targetContracts} >= 0 and ${t.targetVisits} >= 0`),
  ],
);

// Avisos dentro de la app para personal (asignaciones, visitas, reprogramaciones).
export const staffNotifications = pgTable(
  "staff_notifications",
  {
    id: id(),
    recipientId: uuid("recipient_id").notNull().references(() => staffUsers.id),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("staff_notifications_recipient_idx").on(t.recipientId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Cobranzas (débito automático con Mercado Pago)
// ---------------------------------------------------------------------------

export const subscriptionStatus = pgEnum("subscription_status", ["pending", "authorized", "paused", "cancelled"]);
export const billingPaymentStatus = pgEnum("billing_payment_status", ["approved", "rejected", "pending", "refunded", "cancelled"]);
export const billingPaymentSource = pgEnum("billing_payment_source", ["mercadopago", "manual"]);

// Una suscripción de Mercado Pago por contratación: se crea un plan de suscripción
// (mp_plan_id) y el dueño se adhiere con su cuenta (mp_preapproval_id).
export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    contractId: uuid("contract_id").notNull().unique().references(() => contracts.id),
    mpPlanId: text("mp_plan_id").notNull().unique(),
    mpPreapprovalId: text("mp_preapproval_id").unique(),
    initPoint: text("init_point").notNull(),
    status: subscriptionStatus("status").notNull().default("pending"),
    amountCents: integer("amount_cents").notNull(),
    nextPaymentDate: timestamp("next_payment_date", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("billing_subscriptions_merchant_idx").on(t.merchantId)],
);

export const billingPayments = pgTable(
  "billing_payments",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id),
    subscriptionId: uuid("subscription_id").references(() => billingSubscriptions.id),
    mpAuthorizedPaymentId: text("mp_authorized_payment_id").unique(),
    mpPaymentId: text("mp_payment_id"),
    amountCents: integer("amount_cents").notNull(),
    status: billingPaymentStatus("status").notNull(),
    source: billingPaymentSource("source").notNull().default("mercadopago"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    note: text("note"),
    createdBy: uuid("created_by").references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index("billing_payments_merchant_idx").on(t.merchantId, t.createdAt)],
);

// Una sola fila (id = true): configuración global de cobranzas.
export const billingSettings = pgTable(
  "billing_settings",
  {
    id: boolean("id").primaryKey().default(true),
    graceDays: integer("grace_days").notNull().default(7),
  },
  (t) => [check("billing_settings_single", sql`${t.id}`), check("billing_settings_grace", sql`${t.graceDays} >= 0`)],
);

// ---------------------------------------------------------------------------
// Carteles con QR impresos por adelantado
// ---------------------------------------------------------------------------

// El cartel apunta a /q/<code>; el comercio se vincula al concretar la venta.
export const qrCodes = pgTable(
  "qr_codes",
  {
    id: id(),
    code: text("code").notNull().unique(),
    // Los generados juntos, para imprimirlos juntos.
    batchId: uuid("batch_id").notNull(),
    merchantId: uuid("merchant_id").references(() => merchants.id),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    linkedBy: uuid("linked_by").references(() => staffUsers.id),
    createdBy: uuid("created_by").notNull().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("qr_codes_batch_idx").on(t.batchId),
    index("qr_codes_merchant_idx").on(t.merchantId),
    check("qr_codes_link", sql`(${t.merchantId} is null) = (${t.linkedAt} is null)`),
  ],
);
