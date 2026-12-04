type Tone = "neutral" | "green" | "red" | "amber";

export const commercialStatusLabels: Record<string, { label: string; tone: Tone }> = {
  potential: { label: "Potencial", tone: "neutral" },
  negotiating: { label: "En negociación", tone: "amber" },
  contracted: { label: "Contratado", tone: "amber" },
  active: { label: "Activo", tone: "green" },
  suspended: { label: "Suspendido", tone: "red" },
  terminated: { label: "Dado de baja", tone: "red" },
};

export const visitPurposeLabels: Record<string, string> = {
  prospecting: "Captación / presentación",
  sale: "Venta / contratación",
  maintenance: "Mantenimiento",
  advice: "Asesoramiento y capacitación",
  support: "Consultas o inconvenientes",
  follow_up: "Seguimiento",
};

export const visitResultLabels: Record<string, { label: string; tone: Tone }> = {
  successful: { label: "Realizada con éxito", tone: "green" },
  contact_absent: { label: "Responsable ausente", tone: "amber" },
  closed: { label: "Establecimiento cerrado", tone: "amber" },
  cancelled: { label: "Cancelada", tone: "red" },
  rescheduled: { label: "Reprogramada", tone: "amber" },
  rejected: { label: "Rechazó la propuesta", tone: "red" },
  contracted: { label: "Contratación concretada", tone: "green" },
};

export const visitStatusLabels: Record<string, { label: string; tone: Tone }> = {
  scheduled: { label: "Pendiente", tone: "amber" },
  done: { label: "Realizada", tone: "green" },
  cancelled: { label: "Cancelada", tone: "neutral" },
};

export const contractStatusLabels: Record<string, { label: string; tone: Tone }> = {
  pending_validation: { label: "Pendiente de validación", tone: "amber" },
  active: { label: "Activa", tone: "green" },
  rejected: { label: "Rechazada", tone: "red" },
  terminated: { label: "Dada de baja", tone: "neutral" },
};

export const assignmentKindLabels: Record<string, string> = {
  titular: "Titular",
  temporary: "Temporal",
  authorized: "Autorizado",
  visit: "Visita asignada",
  admin: "Administrador",
};

export function label<T extends { label: string }>(map: Record<string, T>, key: string | null | undefined) {
  return (key && map[key]) || ({ label: key ?? "—", tone: "neutral" } as unknown as T);
}

export function percent(value: number | null) {
  return value === null ? "—" : `${Math.round(value * 1000) / 10}%`;
}
