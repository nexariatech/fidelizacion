"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { uploadVisitFileAction } from "@/app/actions/commercial";
import type { ActionState } from "@/lib/action-result";
import { Button, FormMessage } from "@/components/ui";

// Achica fotos en el celular antes de subirlas (lado mayor 1600 px, JPEG 80%):
// una foto de 4 MB queda en ~300 KB y sube rápido con datos móviles.
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/heic" || file.type === "image/heif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export function VisitFileUpload({ visitId }: { visitId: string }) {
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const input = form.elements.namedItem("files") as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return setState({ error: "Elegí una foto o un archivo." });
    start(async () => {
      const fd = new FormData();
      fd.set("visitId", visitId);
      for (const f of await Promise.all(files.map(shrink))) fd.append("files", f);
      const result = await uploadVisitFileAction(null, fd);
      setState(result);
      if (result?.message) {
        form.reset();
        router.refresh();
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <input
        type="file"
        name="files"
        multiple
        accept="image/*,application/pdf"
        className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-neutral-100 file:px-3 file:py-2 file:text-sm"
      />
      <FormMessage state={state} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Subiendo…" : "Adjuntar"}
      </Button>
    </form>
  );
}
