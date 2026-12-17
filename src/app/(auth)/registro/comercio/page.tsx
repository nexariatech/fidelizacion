"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signUpStaff } from "@/app/actions/auth";
import { Button, Card, Field, FormMessage, Input, Select } from "@/components/ui";
import { merchantCategories } from "@/lib/merchant-categories";

// Alta de dueños, separada de la de clientes: esta cuenta no suma puntos como
// cliente. Los empleados no se registran acá: los agrega el dueño desde su panel.
export default function StaffSignUpPage() {
  const [state, action, pending] = useActionState(signUpStaff, null);
  return (
    <Card title="Registrar mi comercio">
      <form action={action} className="space-y-4">
        <Field label="Nombre del comercio">
          <Input name="merchantName" required minLength={2} />
        </Field>
        <Field label="Razón social">
          <Input name="legalName" required minLength={2} />
        </Field>
        <Field label="CUIT" hint="11 dígitos, con o sin guiones">
          <Input name="taxId" inputMode="numeric" pattern="[0-9\-\s]{11,14}" placeholder="30-12345678-9" required />
        </Field>
        <Field label="Rubro">
          <Select name="category" defaultValue="" required>
            <option value="" disabled>
              Elegí un rubro
            </option>
            {merchantCategories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Primera sucursal" hint="Puedes agregar más después">
          <Input name="branchName" placeholder="Principal" />
        </Field>
        <Field label="Tu nombre y apellido">
          <Input name="fullName" autoComplete="name" required minLength={2} />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Contraseña" hint="Mínimo 8 caracteres">
          <Input name="password" type="password" autoComplete="new-password" required minLength={8} />
        </Field>
        <Field label="Confirmar contraseña">
          <Input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} />
        </Field>
        <p className="text-xs text-neutral-500">
          ¿Trabajas en un comercio? Pídele al dueño que te agregue como empleado desde su panel.
        </p>
        <FormMessage state={state} />
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Creando…" : "Crear cuenta de comercio"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-neutral-600">
        ¿Ya tienes cuenta?{" "}
        <Link href="/login" className="font-medium text-brand-700">
          Inicia sesión
        </Link>
      </p>
    </Card>
  );
}
