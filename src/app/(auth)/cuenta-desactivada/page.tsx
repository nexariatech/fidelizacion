import { signOut } from "@/app/actions/auth";
import { Button, Card } from "@/components/ui";

export default function DeactivatedAccount() {
  return (
    <Card title="Cuenta dada de baja">
      <p className="mb-4 text-sm text-neutral-600">
        Tu usuario fue desactivado y ya no tiene acceso a la plataforma. Si creés que es un error, hablá con el administrador de 1puntomás.
      </p>
      <form action={signOut}>
        <Button variant="secondary">Salir</Button>
      </form>
    </Card>
  );
}
