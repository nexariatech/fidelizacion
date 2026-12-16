"use client";

import { useActionState, useEffect, useState, type ReactNode } from "react";
import type { ActionState } from "@/lib/action-result";
import { Button, FormMessage } from "./ui";

type Props = {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  submitLabel: string;
  variant?: "primary" | "secondary" | "danger";
  className?: string;
  children: ReactNode;
};

// Formulario genérico para server actions: muestra el resultado y se limpia al tener éxito.
export function ActionForm({ action, submitLabel, variant = "primary", className = "space-y-3", children }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  // Cada éxito monta un formulario nuevo: queda vacío sin depender de form.reset(),
  // que dejaba los guardados seguidos trabados.
  const [formKey, setFormKey] = useState(0);
  useEffect(() => {
    if (state?.message) setFormKey((k) => k + 1);
  }, [state]);

  return (
    <form key={formKey} action={formAction} className={className}>
      {children}
      <FormMessage state={state} />
      <Button type="submit" variant={variant} disabled={pending}>
        {pending ? "Guardando…" : submitLabel}
      </Button>
    </form>
  );
}
