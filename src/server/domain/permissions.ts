// Permisos por módulo. Cada rol de plataforma trae los suyos por defecto y el
// admin puede ajustarlos por usuario (staff_users.permissions). Un rol nuevo en
// el futuro = un valor más en platform_role y su lista de permisos acá.
export const permissionLabels = {
  "merchants.create": "Dar de alta comercios",
  "merchants.edit": "Editar datos de contacto de su cartera",
  "visits.manage": "Programar y registrar visitas",
  "contracts.create": "Cargar contrataciones",
  "incidents.report": "Reportar inconvenientes",
  "admin.dashboard": "Admin: tablero y reportes",
  "admin.sellers": "Admin: vendedores, zonas, objetivos y asignaciones",
  "admin.merchants": "Admin: todos los comercios",
  "admin.customers": "Admin: clientes",
  "admin.visits": "Admin: todas las visitas",
  "admin.contracts": "Admin: contrataciones y planes",
  "admin.users": "Admin: usuarios, roles y permisos",
  "admin.audit": "Admin: auditoría",
  "admin.billing": "Admin: cobranzas y facturación",
} as const;

export type Permission = keyof typeof permissionLabels;
export type PlatformRole = "none" | "seller" | "admin";

export const allPermissions = Object.keys(permissionLabels) as Permission[];

const sellerDefaults: Permission[] = [
  "merchants.create",
  "merchants.edit",
  "visits.manage",
  "contracts.create",
  "incidents.report",
];

export const roleDefaults: Record<PlatformRole, Permission[]> = {
  none: [],
  seller: sellerDefaults,
  admin: allPermissions,
};

export function isPermission(value: string): value is Permission {
  return value in permissionLabels;
}

// Los dueños y empleados de comercio (rol none) no reciben permisos de plataforma.
export function effectivePermissions(role: PlatformRole, override: string[] | null): Permission[] {
  if (role === "none") return [];
  if (!override) return roleDefaults[role];
  return override.filter(isPermission);
}

export const roleLabels: Record<PlatformRole, string> = {
  none: "Comercio",
  seller: "Vendedor",
  admin: "Administrador",
};
