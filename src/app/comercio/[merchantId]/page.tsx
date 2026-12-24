import { notFound } from "next/navigation";
import QRCode from "qrcode";
import {
  assignEmployeeAction,
  cancelRedemptionAction,
  createBranchAction,
  createRewardAction,
  setRewardImageAction,
  toggleRewardAction,
  updateMerchantProfileAction,
  updateProgramAction,
  voidPurchaseAction,
} from "@/app/actions/staff";
import { ActionForm } from "@/components/action-form";
import { DirectDebitCard } from "@/components/direct-debit-card";
import { Badge, ButtonLink, Card, Empty, Field, Input, Select } from "@/components/ui";
import { formatDate, formatMoney, moneyInputProps } from "@/lib/format";
import { publicOrigin } from "@/lib/origin";
import { requireStaff } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { isMercadoPagoConfigured } from "@/server/integrations/mercadopago";
import { ownerBilling } from "@/server/services/commercial/billing";
import { signedFileUrls } from "@/server/integrations/storage";
import { ownerDashboard } from "@/server/services/queries";

export default async function OwnerPage({ params, searchParams }: { params: Promise<{ merchantId: string }>; searchParams: Promise<{ debito?: string }> }) {
  const { merchantId } = await params;
  const sp = await searchParams;
  const { staff } = await requireStaff();
  const d = await ownerDashboard(getDb(), staff, merchantId).catch((e) => {
    if (e instanceof DomainError) notFound();
    throw e;
  });
  const billing = await ownerBilling(getDb(), staff, merchantId);
  const imageUrls = await signedFileUrls(d.rewards.map((r) => r.imagePath));
  const hidden = <input type="hidden" name="merchantId" value={merchantId} />;
  const joinUrl = `${await publicOrigin()}/unirse/${d.merchant.slug}`;
  const joinQrSvg = await QRCode.toString(joinUrl, { type: "svg", margin: 1, width: 220 });
  // Para imprimir: grande y con el margen blanco que piden los lectores.
  const joinQrPng = await QRCode.toDataURL(joinUrl, { width: 1200, margin: 4 });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{d.merchant.name}</h1>
        <ButtonLink href="/comercio" variant="secondary">
          Ir a la caja
        </ButtonLink>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Clientes únicos", d.stats.customers],
          ["Compras", d.stats.purchases],
          ["Puntos otorgados", d.stats.pointsAwarded],
          ["Canjes", d.stats.redemptions],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-neutral-200 bg-white p-4">
            <p className="text-xs text-neutral-500">{label}</p>
            <p className="text-2xl font-semibold">{value}</p>
          </div>
        ))}
      </div>

      <DirectDebitCard merchantId={merchantId} billing={billing} configured={isMercadoPagoConfigured()} justSubscribed={sp.debito === "ok"} />

      <Card title="QR para el mostrador">
        <div className="flex flex-wrap items-center gap-6">
          <div className="w-44 shrink-0" dangerouslySetInnerHTML={{ __html: joinQrSvg }} />
          <div className="min-w-0 space-y-2 text-sm text-neutral-600">
            <p>Imprímelo y déjalo a la vista. El cliente lo escanea, entra con Google, carga su DNI una sola vez y queda registrado en tu programa. Para sumar puntos después, solo te dice su DNI.</p>
            <code className="block break-all select-all rounded bg-neutral-100 p-2 text-xs">{joinUrl}</code>
            <a
              href={joinQrPng}
              download={`qr-${d.merchant.slug}.png`}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-neutral-300 bg-white px-4 py-2 font-display text-sm font-bold text-neutral-800 hover:border-neutral-400 hover:bg-neutral-100"
            >
              Descargar QR
            </a>
          </div>
        </div>
      </Card>

      <Card title="Datos del comercio">
        <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-neutral-500">Razón social</dt>
          <dd>{d.merchant.legalName ?? "—"}</dd>
          <dt className="text-neutral-500">CUIT</dt>
          <dd>{d.merchant.taxId ?? "—"}</dd>
          <dt className="text-neutral-500">Rubro</dt>
          <dd>{d.merchant.category ?? "—"}</dd>
        </dl>
        <ActionForm action={updateMerchantProfileAction} submitLabel="Guardar" variant="secondary">
          {hidden}
          <Field label="Link de reseñas de Google (opcional)" hint="Los clientes lo ven en tu página para dejarte una reseña">
            <Input name="googleReviewsUrl" type="url" placeholder="https://g.page/r/..." defaultValue={d.merchant.googleReviewsUrl ?? ""} />
          </Field>
        </ActionForm>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Programa de puntos">
          <ActionForm action={updateProgramAction} submitLabel="Guardar">
            {hidden}
            <Field label="Nombre">
              <Input name="name" defaultValue={d.program.name} required />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Puntos">
                <Input name="pointsPerUnit" type="number" min={1} defaultValue={d.program.pointsPerUnit} required />
              </Field>
              <Field label="Por cada ($)">
                <Input name="unitAmount" {...moneyInputProps} defaultValue={String(d.program.unitAmountCents / 100)} required />
              </Field>
            </div>
            <Field label="Calcular sobre">
              <Select name="accrualBase" defaultValue={d.program.accrualBase}>
                <option value="total">Importe total de la compra</option>
                <option value="eligible">Importe elegible que informa el empleado</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={d.program.active} /> Programa activo
            </label>
          </ActionForm>
        </Card>

        <Card title="Recompensas">
          <ul className="mb-4 divide-y divide-neutral-100 text-sm">
            {d.rewards.map((r) => {
              const imageUrl = r.imagePath ? imageUrls.get(r.imagePath) : undefined;
              return (
                <li key={r.id} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-3">
                      {imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                      )}
                      <span>
                        {r.name} · {r.pointsCost} pts {!r.active && <Badge>inactiva</Badge>}
                      </span>
                    </span>
                    <form action={toggleRewardAction}>
                      {hidden}
                      <input type="hidden" name="rewardId" value={r.id} />
                      <input type="hidden" name="active" value={String(!r.active)} />
                      <button className="text-xs text-brand-700 underline">{r.active ? "Desactivar" : "Activar"}</button>
                    </form>
                  </div>
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-neutral-500">{r.imagePath ? "Cambiar o quitar foto" : "Agregar foto"}</summary>
                    <ActionForm action={setRewardImageAction} submitLabel="Guardar foto" variant="secondary" className="mt-2 space-y-2">
                      {hidden}
                      <input type="hidden" name="rewardId" value={r.id} />
                      <Input name="image" type="file" accept="image/jpeg,image/png,image/webp" />
                      {r.imagePath && (
                        <label className="flex items-center gap-2 text-xs">
                          <input type="checkbox" name="remove" /> Quitar foto
                        </label>
                      )}
                    </ActionForm>
                  </details>
                </li>
              );
            })}
          </ul>
          <ActionForm action={createRewardAction} submitLabel="Agregar recompensa" variant="secondary">
            {hidden}
            <div className="grid grid-cols-[1fr_100px] gap-3">
              <Input name="name" placeholder="Nombre" required />
              <Input name="pointsCost" type="number" min={1} placeholder="Puntos" required />
            </div>
            <Input name="description" placeholder="Descripción (opcional)" />
            <Field label="Foto (opcional)" hint="JPG, PNG o WebP, hasta 4 MB">
              <Input name="image" type="file" accept="image/jpeg,image/png,image/webp" />
            </Field>
          </ActionForm>
        </Card>

        <Card title="Sucursales">
          <ul className="mb-4 divide-y divide-neutral-100 text-sm">
            {d.branches.map((b) => (
              <li key={b.id} className="py-2">
                {b.name} {b.address && <span className="text-neutral-500">· {b.address}</span>}
              </li>
            ))}
          </ul>
          <ActionForm action={createBranchAction} submitLabel="Agregar sucursal" variant="secondary">
            {hidden}
            <Input name="name" placeholder="Nombre" required />
            <Input name="address" placeholder="Dirección (opcional)" />
          </ActionForm>
        </Card>

        <Card title="Personal">
          <ul className="mb-4 divide-y divide-neutral-100 text-sm">
            {d.staff.map((s, i) => (
              <li key={i} className="py-2">
                {s.email} · {s.role === "owner" ? "Dueño" : `Empleado en ${s.branchName}`}
              </li>
            ))}
          </ul>
          <ActionForm action={assignEmployeeAction} submitLabel="Asignar empleado" variant="secondary">
            {hidden}
            <Input name="email" type="email" placeholder="Email (debe estar registrado)" required />
            {d.branches.length === 1 ? (
              <input type="hidden" name="branchId" value={d.branches[0].id} />
            ) : (
              <Select name="branchId" required>
                {d.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </ActionForm>
        </Card>
      </div>

      <Card title="Compras recientes">
        {d.purchases.length === 0 ? (
          <Empty>Sin compras.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {d.purchases.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {formatDate(p.createdAt)} · {p.branchName} · {p.customerName} · {formatMoney(p.amountCents)} · +
                  {p.points} pts
                </span>
                {p.status === "voided" ? (
                  <Badge tone="red">anulada: {p.voidReason}</Badge>
                ) : (
                  <ActionForm action={voidPurchaseAction} submitLabel="Anular" variant="danger" className="flex gap-2">
                    {hidden}
                    <input type="hidden" name="purchaseId" value={p.id} />
                    <Input name="reason" placeholder="Motivo" required minLength={3} className="w-40" />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Canjes recientes">
        {d.redemptions.length === 0 ? (
          <Empty>Sin canjes.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {d.redemptions.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {formatDate(r.createdAt)} · {r.branchName} · {r.customerName} · {r.rewardName} · −{r.points} pts
                </span>
                {r.status === "cancelled" ? (
                  <Badge tone="red">cancelado</Badge>
                ) : (
                  <ActionForm action={cancelRedemptionAction} submitLabel="Cancelar" variant="danger" className="flex gap-2">
                    {hidden}
                    <input type="hidden" name="redemptionId" value={r.id} />
                    <Input name="reason" placeholder="Motivo" required minLength={3} className="w-40" />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
