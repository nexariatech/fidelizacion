import { notFound } from "next/navigation";
import { AdminBillingCard } from "@/components/crm/admin-billing-card";
import { AdminMerchantPanels } from "@/components/crm/admin-merchant-panels";
import { MerchantFile } from "@/components/crm/merchant-file";
import { hasPermission } from "@/server/auth/context";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { isMercadoPagoConfigured } from "@/server/integrations/mercadopago";
import { isStorageEnabled } from "@/server/integrations/storage";
import { merchantBilling } from "@/server/services/commercial/billing";
import { merchantQrCodes } from "@/server/services/commercial/qr-codes";
import { assignableSellers, auditFor, listPlans, listZones, merchantDetail } from "@/server/services/commercial/queries";

export default async function AdminMerchantPage({ params }: { params: Promise<{ merchantId: string }> }) {
  const { merchantId } = await params;
  const { staff } = await requireStaffPermission("admin.merchants");
  if (!/^[0-9a-f-]{36}$/.test(merchantId)) notFound();
  const db = getDb();
  const detail = await merchantDetail(db, staff, merchantId).catch((error) => {
    if (error instanceof DomainError) notFound();
    throw error;
  });
  const canBill = hasPermission(staff, "admin.billing");
  const [plans, sellers, zones, history, billing, qrCodes] = await Promise.all([
    listPlans(db, true),
    assignableSellers(db),
    listZones(db),
    hasPermission(staff, "admin.audit") ? auditFor(db, { merchantId }, 200) : Promise.resolve([]),
    canBill ? merchantBilling(db, merchantId) : Promise.resolve(null),
    merchantQrCodes(db, merchantId),
  ]);
  return (
    <MerchantFile
      detail={detail}
      viewerId={staff.staffUserId}
      isAdmin
      canEdit
      canVisit
      canContract
      canReport
      plans={plans}
      sellers={sellers}
      zones={zones.filter((z) => z.active || z.id === detail.merchant.zoneId)}
      storageEnabled={isStorageEnabled()}
      qrCodes={qrCodes}
      adminPanels={
        <>
          {billing && <AdminBillingCard merchantId={merchantId} billing={billing} configured={isMercadoPagoConfigured()} />}
          <AdminMerchantPanels detail={detail} sellers={sellers} history={history} />
        </>
      }
    />
  );
}
