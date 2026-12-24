"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { updatePassword } from "@/app/actions/auth";
import { Button, Card, Field, FormMessage, Input } from "@/components/ui";
import { parseRecoveryHash, type RecoveryTokens } from "@/lib/password-reset";

export default function NewPasswordPage() {
  const router = useRouter();
  const [state, action, pending] = useActionState(updatePassword, null);
  // undefined: todavía no se leyó la URL. null: el link no sirve.
  const [tokens, setTokens] = useState<RecoveryTokens | null | undefined>(undefined);

  useEffect(() => {
    const parsed = parseRecoveryHash(window.location.hash);
    // StrictMode repite el efecto con la URL ya limpia: no pisar lo leído.
    setTokens((prev) => prev ?? parsed);
    // Que los tokens no queden en el historial. Con el router y no con
    // history.replaceState: Next recuerda la URL inicial y la repone al enviar el formulario.
    router.replace("/nueva-clave");
  }, [router]);

  return (
    <Card title="Elegir contraseña nueva">
      {tokens === undefined ? (
        <p className="text-sm text-neutral-600">Cargando…</p>
      ) : tokens === null ? (
        <div className="space-y-3 text-sm text-neutral-600">
          <p>El link venció o ya se usó.</p>
          <Link href="/recuperar" className="font-medium text-brand-700">
            Pedir uno nuevo
          </Link>
        </div>
      ) : (
        <form action={action} className="space-y-4">
          <input type="hidden" name="accessToken" value={tokens.accessToken} />
          <input type="hidden" name="refreshToken" value={tokens.refreshToken} />
          <Field label="Contraseña nueva" hint="Mínimo 8 caracteres">
            <Input name="password" type="password" autoComplete="new-password" required minLength={8} />
          </Field>
          <Field label="Confirmar contraseña">
            <Input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} />
          </Field>
          <FormMessage state={state} />
          {state?.error && (
            <Link href="/recuperar" className="block text-sm font-medium text-brand-700">
              Pedir otro link
            </Link>
          )}
          <Button type="submit" disabled={pending} className="w-full">
            {pending ? "Guardando…" : "Guardar contraseña"}
          </Button>
        </form>
      )}
    </Card>
  );
}
