import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getViewer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { visitAttachments } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { signedVisitFileUrl } from "@/server/integrations/storage";
import { requireVisitAccess } from "@/server/services/commercial/visits";

// Abre un adjunto de visita: chequea permisos y redirige a una URL firmada de
// corta duración (el bucket es privado).
export async function GET(_: NextRequest, { params }: { params: Promise<{ attachmentId: string }> }) {
  const { attachmentId } = await params;
  const viewer = await getViewer();
  if (!viewer?.staff?.active) return new NextResponse("No autorizado", { status: 401 });
  const db = getDb();
  const [attachment] = /^[0-9a-f-]{36}$/.test(attachmentId)
    ? await db.select().from(visitAttachments).where(eq(visitAttachments.id, attachmentId))
    : [];
  if (!attachment) return new NextResponse("No encontrado", { status: 404 });
  try {
    await requireVisitAccess(db, viewer.staff, attachment.visitId);
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse("No encontrado", { status: 404 });
    throw error;
  }
  const url = await signedVisitFileUrl(attachment.storagePath);
  if (!url) return new NextResponse("Adjuntos no configurados", { status: 503 });
  return NextResponse.redirect(url);
}
