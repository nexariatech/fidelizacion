const block = "rounded-2xl bg-[linear-gradient(90deg,var(--color-neutral-200)_0%,var(--color-neutral-100)_50%,var(--color-neutral-200)_100%)] bg-[length:200%_100%] animate-shimmer";

export function PageLoading() {
  return (
    <div className="space-y-4" aria-label="Cargando" role="status">
      <div className={`h-8 w-48 ${block}`} />
      <div className={`h-40 ${block}`} />
      <div className={`h-40 ${block}`} />
    </div>
  );
}
