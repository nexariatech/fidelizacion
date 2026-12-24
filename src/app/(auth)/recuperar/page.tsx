"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordReset } from "@/app/actions/auth";
import { Button, Card, Field, FormMessage, Input } from "@/components/ui";

export default function PasswordResetRequestPage() {
  const [state, action, pending] = useActionState(requestPasswordReset, null);
  return (
    <Card title="Recuperar contraseña">
      <form action={action} className="space-y-4">
        <Field label="Email" hint="Te enviamos un link para elegir una contraseña nueva">
          <Input name="email" type="email" autoComplete="email" required />
        </Field>
        <FormMessage state={state} />
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Enviando…" : "Enviarme el link"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-neutral-600">
        <Link href="/login" className="font-medium text-brand-700">
          Volver a ingresar
        </Link>
      </p>
    </Card>
  );
}
