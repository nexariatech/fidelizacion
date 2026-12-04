// Fondo de marca: una ficha naranja inclinada con lunares, como en la landing.
export function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-0">
      <div className="absolute -right-24 -top-24 h-72 w-72 rotate-12 rounded-[3rem] bg-brand-500 opacity-90 [background-image:radial-gradient(#1A141022_16%,transparent_17%)] [background-size:22px_22px]" />
      <div className="absolute -bottom-16 -left-16 h-40 w-40 rounded-full border-[6px] border-tinta bg-lima" />
    </div>
  );
}
