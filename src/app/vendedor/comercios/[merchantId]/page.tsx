import { notFound } from "next/navigation";
import { MerchantFile } from "@/components/crm/merchant-file";
import { hasPermission } from "@/server/auth/context";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { isStorageEnabled } from "@/server/integrations/storage";
import { merchantQrCodes } from "@/server/services/commercial/qr-codes";
import { listPlans, merchantDetail } from "@/server/services/commercial/queries";

export default async function SellerMerchantPage({ params }: { params: Promise<{ merchantId: string }> }) {
  const { merchantId } = await params;
  const { staff } = await requireSellerArea();
  const db = getDb();
  if (!/^[0-9a-f-]{36}$/.test(merchantId)) notFound();
  const detail = await merchantDetail(db, staff, merchantId).catch((error) => {
    if (error instanceof DomainError) notFound();
    throw error;
  });
  const [plans, qrCodes] = await Promise.all([listPlans(db, true), merchantQrCodes(db, merchantId)]);
  const inPortfolio = detail.access !== "visit";
  const isAdmin = detail.access === "admin";
  return (
    <MerchantFile
      detail={detail}
      viewerId={staff.staffUserId}
      isAdmin={false}
      canEdit={inPortfolio && (isAdmin || hasPermission(staff, "merchants.edit"))}
      canVisit={isAdmin || hasPermission(staff, "visits.manage")}
      canContract={inPortfolio && (isAdmin || hasPermission(staff, "contracts.create"))}
      canReport={isAdmin || hasPermission(staff, "incidents.report")}
      plans={plans}
      storageEnabled={isStorageEnabled()}
      qrCodes={qrCodes}
    />
  );
}
