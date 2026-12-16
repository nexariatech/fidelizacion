"use client";

import Script from "next/script";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { sendMagicLink, signIn, signInWithGoogle, signInWithGoogleIdToken } from "@/app/actions/auth";
import { Button, Field, FormMessage, Input } from "@/components/ui";

function GoogleSubmit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" disabled={pending} className="w-full gap-2 py-3 text-base">
      <svg aria-hidden viewBox="0 0 48 48" className="h-5 w-5">
        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
        <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
        <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
      </svg>
      {pending ? "Abriendo Google…" : "Continuar con Google"}
    </Button>
  );
}

type GoogleIdentity = {
  initialize(options: { client_id: string; nonce: string; callback: (r: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
};
declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentity } };
  }
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

export function GoogleButton({ next }: { next: string }) {
  // ponytail: sin client ID queda el flujo OAuth viejo (muestra supabase.co en Google).
  if (googleClientId) return <GoogleIdentityButton clientId={googleClientId} next={next} />;
  return (
    <form action={signInWithGoogle}>
      <input type="hidden" name="next" value={next} />
      <GoogleSubmit />
    </form>
  );
}

function GoogleIdentityButton({ clientId, next }: { clientId: string; next: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const google = window.google;
    const el = container.current;
    if (!scriptReady || !google || !el) return;
    let cancelled = false;
    const nonce = crypto.randomUUID();
    sha256Hex(nonce).then((hashedNonce) => {
      if (cancelled) return;
      google.accounts.id.initialize({
        client_id: clientId,
        nonce: hashedNonce,
        callback: ({ credential }) => startTransition(() => signInWithGoogleIdToken(credential, nonce, next)),
      });
      google.accounts.id.renderButton(el, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "pill",
        locale: "es",
        width: Math.min(400, Math.max(200, el.offsetWidth)),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [scriptReady, clientId, next]);

  return (
    <div className="space-y-2">
      <Script src="https://accounts.google.com/gsi/client" onReady={() => setScriptReady(true)} />
      <div ref={container} className="flex min-h-11 w-full justify-center" />
      {pending && <p className="text-center text-sm text-neutral-600">Ingresando…</p>}
    </div>
  );
}

export function MagicLinkForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(sendMagicLink, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="next" value={next} />
      <Field label="O recibe un link en tu email">
        <Input name="email" type="email" autoComplete="email" placeholder="tu@email.com" required />
      </Field>
      <FormMessage state={state} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Enviando…" : "Enviarme el link"}
      </Button>
    </form>
  );
}

export function PasswordForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signIn, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Contraseña">
        <Input name="password" type="password" autoComplete="current-password" required minLength={8} />
      </Field>
      <FormMessage state={state} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Ingresando…" : "Ingresar"}
      </Button>
    </form>
  );
}
