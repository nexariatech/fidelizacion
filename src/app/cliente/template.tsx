// Se vuelve a montar en cada navegación: la pantalla nueva entra suave.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="animate-enter space-y-6">{children}</div>;
}
