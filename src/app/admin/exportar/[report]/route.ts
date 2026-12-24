import { NextResponse, type NextRequest } from "next/server";
import { hasPermission } from "@/server/auth/context";
import { getViewer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import type { Permission } from "@/server/domain/permissions";
import { toCsv } from "@/lib/csv";
import { formatDateTimeAr, formatDayAr } from "@/lib/format";
import { billingStatusLabels, subscriptionStatusLabels, commercialStatusLabels, contractStatusLabels, visitPurposeLabels, visitResultLabels, visitStatusLabels } from "@/lib/commercial-labels";
import { actionLabel } from "@/lib/audit-labels";
import { billingOverview } from "@/server/services/commercial/billing";
import { parsePeriod } from "@/server/services/commercial/period";
import {
  auditFor,
  listContracts,
  listCustomers,
  listMerchantsAdmin,
  listSellers,
  listVisits,
  reports,
} from "@/server/services/commercial/queries";

const uuid = (v: string | null) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);
const pesos = (cents: number) => cents / 100;

const permissionFor: Record<string, Permission> = {
  comercios: "admin.merchants",
  visitas: "admin.visits",
  contrataciones: "admin.contracts",
  clientes: "admin.customers",
  auditoria: "admin.audit",
  cobranzas: "admin.billing",
  vendedores: "admin.dashboard",
  "contrataciones-por-mes": "admin.dashboard",
  "contrataciones-por-vendedor": "admin.dashboard",
  "visitas-por-vendedor": "admin.dashboard",
  "comercios-por-zona": "admin.dashboard",
  "clientes-por-comercio": "admin.dashboard",
  "evolucion": "admin.dashboard",
};

// Exportación CSV de cada listado y reporte, con los mismos filtros de la URL.
export async function GET(request: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  const permission = permissionFor[report];
  if (!permission) return new NextResponse("No encontrado", { status: 404 });
  const viewer = await getViewer();
  if (!viewer?.staff || !hasPermission(viewer.staff, permission)) return new NextResponse("No autorizado", { status: 403 });

  const q = request.nextUrl.searchParams;
  const db = getDb();
  const hasDates = q.get("desde") || q.get("hasta");
  const period = parsePeriod(q.get("desde"), q.get("hasta"));
  const sellerId = uuid(q.get("vendedor"));
  const zoneId = uuid(q.get("zona"));
  let csv: string;

  switch (report) {
    case "comercios": {
      const rows = await listMerchantsAdmin(db, { q: q.get("q") ?? undefined, status: q.get("estado") ?? undefined, sellerId: q.get("vendedor") ?? undefined, zoneId: q.get("zona") ?? undefined });
      csv = toCsv(
        ["Comercio", "CUIT", "Rubro", "Dirección", "Localidad", "Latitud", "Longitud", "Zona", "Estado", "Vendedor titular", "Contacto", "Teléfono", "Email", "Clientes", "Última visita", "Alta"],
        rows.map((r) => [
          r.name,
          r.taxId,
          r.category,
          r.address,
          r.city,
          r.lat,
          r.lng,
          r.zoneName,
          commercialStatusLabels[r.commercialStatus]?.label,
          r.sellerName,
          r.contactName,
          r.contactPhone,
          r.contactEmail,
          r.customers,
          r.lastVisitAt ? formatDateTimeAr(r.lastVisitAt) : "",
          formatDayAr(r.createdAt),
        ]),
      );
      break;
    }
    case "visitas": {
      const rows = await listVisits(db, {
        period: hasDates || q.get("estado") !== "scheduled" ? period : undefined,
        sellerId,
        merchantId: uuid(q.get("comercio")),
        status: q.get("estado") ?? undefined,
        result: q.get("resultado") ?? undefined,
        purpose: q.get("proposito") ?? undefined,
      });
      csv = toCsv(
        ["Fecha programada", "Fecha realizada", "Comercio", "Dirección", "Vendedor", "Propósito", "Estado", "Resultado", "Observaciones"],
        rows.map((v) => [
          v.scheduledFor ? formatDateTimeAr(v.scheduledFor) : "",
          v.doneAt ? formatDateTimeAr(v.doneAt) : "",
          v.merchantName,
          v.address,
          v.sellerName,
          visitPurposeLabels[v.purpose],
          visitStatusLabels[v.status]?.label,
          v.result ? visitResultLabels[v.result]?.label : "",
          v.notes ?? v.plannedNotes,
        ]),
      );
      break;
    }
    case "contrataciones": {
      const rows = await listContracts(db, { period: hasDates ? period : undefined, sellerId, merchantId: uuid(q.get("comercio")), status: q.get("estado") ?? undefined });
      csv = toCsv(
        ["Comercio", "Vendedor", "Plan", "Precio mensual ($)", "Sucursales", "Estado", "Firmada", "Validada", "Activada", "Baja", "Motivo", "Condiciones", "Observaciones"],
        rows.map((c) => [
          c.merchantName,
          c.sellerName,
          c.planName,
          pesos(c.monthlyPriceCents),
          c.branchCount,
          contractStatusLabels[c.status]?.label,
          c.signedAt,
          c.validatedAt ? formatDayAr(c.validatedAt) : "",
          c.activatedAt ? formatDayAr(c.activatedAt) : "",
          c.endedAt ? formatDayAr(c.endedAt) : "",
          c.endReason,
          c.conditions,
          c.notes,
        ]),
      );
      break;
    }
    case "clientes": {
      const rows = await listCustomers(db, { q: q.get("q") ?? undefined, status: q.get("estado") ?? undefined, merchantId: uuid(q.get("comercio")) });
      csv = toCsv(
        ["Nombre", "DNI", "Email", "Teléfono", "Comercios", "Cuenta online", "Estado", "Alta"],
        rows.map((c) => [c.fullName, c.dni, c.email, c.phone, c.merchants, c.hasAccount ? "Sí" : "No", c.status === "blocked" ? "Bloqueado" : "Activo", formatDayAr(c.createdAt)]),
      );
      break;
    }
    case "auditoria": {
      const rows = await auditFor(
        db,
        { period: hasDates ? period : undefined, actorId: uuid(q.get("usuario")), entityType: q.get("entidad") || undefined, action: q.get("accion") || undefined },
        10_000,
      );
      csv = toCsv(
        ["Fecha", "Usuario", "Operación", "Código", "Comercio", "Entidad", "Id", "Datos"],
        rows.map((a) => [formatDateTimeAr(a.createdAt), a.actorName ?? a.actorType, actionLabel(a.action), a.action, a.merchantName, a.entityType, a.entityId, a.data ? JSON.stringify(a.data) : ""]),
      );
      break;
    }
    case "cobranzas": {
      const { rows } = await billingOverview(db, viewer.staff, { status: q.get("estado") || undefined, zoneId: zoneId, sellerId });
      csv = toCsv(
        ["Comercio", "Plan", "Monto mensual ($)", "Estado de cobranza", "Débito", "Días de mora", "Último pago", "Prórroga hasta", "Vendedor", "Zona"],
        rows.map((r) => [
          r.merchantName,
          r.planName,
          pesos(r.monthlyPriceCents),
          billingStatusLabels[r.billingStatus]?.label,
          r.subscriptionStatus ? subscriptionStatusLabels[r.subscriptionStatus]?.label : "Sin suscripción",
          r.daysPastDue,
          r.lastPaymentAt ? formatDayAr(r.lastPaymentAt) : "",
          r.billingGraceUntil ? formatDayAr(r.billingGraceUntil) : "",
          r.sellerName,
          r.zoneName,
        ]),
      );
      break;
    }
    case "vendedores": {
      const rows = await listSellers(db, period);
      csv = toCsv(
        ["Vendedor", "Email", "Activo", "Zonas", "Cartera titular", "Temporales/autorizados", "Visitas realizadas", "Visitas pendientes", "Contrataciones"],
        rows.map((s) => [s.fullName, s.email, s.active ? "Sí" : "No", s.zones.join(", "), s.portfolio, s.temporary, s.visitsDone, s.visitsPending, s.contracts]),
      );
      break;
    }
    default: {
      const r = await reports(db, { period, sellerId, zoneId });
      if (report === "contrataciones-por-mes") {
        csv = toCsv(["Mes", "Contrataciones", "De ellas dadas de baja", "Abono mensual ($)"], r.contractsByMonth.map((x) => [x.month, x.signed, x.terminated, pesos(x.mrrCents)]));
      } else if (report === "contrataciones-por-vendedor") {
        csv = toCsv(["Vendedor", "Contrataciones", "Activas", "Pendientes", "Abono activo ($)"], r.contractsBySeller.map((x) => [x.sellerName, x.signed, x.active, x.pending, pesos(x.mrrCents)]));
      } else if (report === "visitas-por-vendedor") {
        csv = toCsv(
          ["Vendedor", "Visitas", "Exitosas", "Fallidas", "Rechazos", "Contrataciones", "Efectividad"],
          r.visitsBySeller.map((x) => [x.sellerName, x.done, x.successful, x.failed, x.rejected, x.contracted, x.done ? Math.round((x.contracted / x.done) * 1000) / 10 : 0]),
        );
      } else if (report === "comercios-por-zona") {
        csv = toCsv(["Zona", "Total", "Nuevos en el período", "Activos", "Potenciales", "Inactivos"], r.merchantsByZone.map((x) => [x.zoneName, x.total, x.newInPeriod, x.active, x.prospects, x.inactive]));
      } else if (report === "clientes-por-comercio") {
        csv = toCsv(["Comercio", "Estado", "Clientes", "Nuevos en el período"], r.customersByMerchant.map((x) => [x.merchantName, commercialStatusLabels[x.commercialStatus]?.label, x.customers, x.newInPeriod]));
      } else {
        const months = [...new Set([...r.portfolioByMonth, ...r.customersByMonth, ...r.membershipsByMonth].map((x) => x.month))].sort();
        const get = (list: { month: string; created: number }[], m: string) => list.find((x) => x.month === m)?.created ?? 0;
        csv = toCsv(
          ["Mes", "Comercios nuevos", "Clientes nuevos", "Vinculaciones cliente-comercio nuevas"],
          months.map((m) => [m, get(r.portfolioByMonth, m), get(r.customersByMonth, m), get(r.membershipsByMonth, m)]),
        );
      }
    }
  }

  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="1puntomas-${report}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
