export const BUSINESS_TYPES = [
  'cafe',
  'restaurant',
  'fast_food',
  'pastry',
  'clothing',
  'drugstore',
  'grocery',
  'supermarket',
  'retail',
] as const;

export type BusinessType = (typeof BUSINESS_TYPES)[number];

export type PosProfile = 'hospitality' | 'retail';

export const STAFF_ROLE_CODES = [
  'owner',
  'manager',
  'cashier',
  'waiter',
  'seller',
  'kitchen',
  'accountant',
] as const;

export type StaffRoleCode = (typeof STAFF_ROLE_CODES)[number];

export type ClientChannel = 'mobile' | 'web';

export type LandingApp = 'pos' | 'kitchen' | 'backoffice';

export type WorkspaceModule =
  | 'pos.floor'
  | 'pos.tables'
  | 'kitchen.display'
  | 'catalog.products'
  | 'sales.history'
  | 'customers'
  | 'reports'
  | 'settings'
  | 'backoffice.dashboard';

export interface CompanyWorkspace {
  id: string;
  name: string;
  businessType: BusinessType;
}

export interface BranchWorkspace {
  id: string;
  name: string;
  businessType: BusinessType;
}

export interface AuthUser {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  roles: StaffRoleCode[];
  permissions: string[];
}

export interface SessionWorkspace {
  user: AuthUser;
  company: CompanyWorkspace;
  branch: BranchWorkspace;
  businessType: BusinessType;
  posProfile: PosProfile;
  landingApp: LandingApp;
  modules: WorkspaceModule[];
}

const ROLE_ALIASES: Record<string, StaffRoleCode> = {
  owner: 'owner',
  proprietaire: 'owner',
  propriétaire: 'owner',
  manager: 'manager',
  gerant: 'manager',
  gérant: 'manager',
  cashier: 'cashier',
  caissier: 'cashier',
  waiter: 'waiter',
  serveur: 'waiter',
  serveuse: 'waiter',
  seller: 'seller',
  vendeur: 'seller',
  vendeuse: 'seller',
  kitchen: 'kitchen',
  cuisine: 'kitchen',
  accountant: 'accountant',
  comptable: 'accountant',
  employee: 'cashier',
  employe: 'cashier',
};

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  cafe: 'Café',
  restaurant: 'Restaurant',
  fast_food: 'Fast-food',
  pastry: 'Pâtisserie',
  clothing: 'Boutique de vêtements',
  drugstore: 'Drugstore',
  grocery: 'Épicerie',
  supermarket: 'Supérette',
  retail: 'Magasin de détail',
};

export const STAFF_ROLE_LABELS: Record<StaffRoleCode, string> = {
  owner: 'Propriétaire',
  manager: 'Gérant',
  cashier: 'Caissier',
  waiter: 'Serveur',
  seller: 'Vendeur',
  kitchen: 'Cuisine',
  accountant: 'Comptable',
};

const HOSPITALITY_TYPES: BusinessType[] = ['cafe', 'restaurant', 'fast_food', 'pastry'];

export function isBusinessType(value: string): value is BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value);
}

export function posProfileForBusinessType(businessType: BusinessType): PosProfile {
  return HOSPITALITY_TYPES.includes(businessType) ? 'hospitality' : 'retail';
}

export function parseStaffRoleCode(value: string): StaffRoleCode | null {
  const normalized = value.trim().toLowerCase();
  return ROLE_ALIASES[normalized] ?? null;
}

export function parseStaffRoleCodes(values: string[]): StaffRoleCode[] {
  return [...new Set(values.map(parseStaffRoleCode).filter((role): role is StaffRoleCode => role !== null))];
}

export function resolveLandingApp(roles: StaffRoleCode[], channel: ClientChannel): LandingApp {
  if (roles.includes('kitchen') && !roles.some((role) => role === 'owner' || role === 'manager')) {
    return 'kitchen';
  }

  if (roles.includes('accountant') && !roles.some((role) => ['cashier', 'waiter', 'seller'].includes(role))) {
    return 'backoffice';
  }

  const hasFloorRole = roles.some((role) => role === 'cashier' || role === 'waiter' || role === 'seller');
  if (hasFloorRole) {
    return 'pos';
  }

  if (roles.includes('kitchen')) {
    return 'kitchen';
  }

  if (channel === 'web') {
    return 'backoffice';
  }

  return 'pos';
}

export function resolveWorkspaceModules(
  posProfile: PosProfile,
  roles: StaffRoleCode[],
  landingApp: LandingApp,
): WorkspaceModule[] {
  if (landingApp === 'kitchen') {
    return ['kitchen.display', 'settings'];
  }

  const isOwnerOrManager = roles.some((role) => role === 'owner' || role === 'manager');
  const modules = new Set<WorkspaceModule>(['settings']);

  if (landingApp === 'backoffice' || isOwnerOrManager) {
    modules.add('backoffice.dashboard');
    modules.add('reports');
    modules.add('catalog.products');
    modules.add('sales.history');
    modules.add('customers');
  }

  if (landingApp === 'pos' || isOwnerOrManager) {
    modules.add('pos.floor');
    modules.add('sales.history');
    if (posProfile === 'hospitality') {
      modules.add('pos.tables');
    }
  }

  if (roles.includes('seller') || roles.includes('cashier') || isOwnerOrManager) {
    modules.add('customers');
  }

  if (roles.includes('seller') || isOwnerOrManager) {
    modules.add('catalog.products');
  }

  if (roles.includes('accountant')) {
    modules.add('reports');
    modules.add('sales.history');
  }

  if (posProfile === 'hospitality' && (roles.includes('kitchen') || isOwnerOrManager)) {
    modules.add('kitchen.display');
  }

  return [...modules];
}

export function resolveSessionWorkspace(input: {
  user: {
    id: string;
    email: string;
    firstName?: string | null;
    lastName?: string | null;
    roleCodes: string[];
    permissions: string[];
  };
  company: { id: string; name: string; businessType: string };
  branch: { id: string; name: string; businessType?: string | null };
  channel: ClientChannel;
}): SessionWorkspace {
  if (!isBusinessType(input.company.businessType)) {
    throw new Error(`Unsupported company business type: ${input.company.businessType}`);
  }

  const branchType = input.branch.businessType;
  const businessType =
    branchType && isBusinessType(branchType) ? branchType : input.company.businessType;
  const roles = parseStaffRoleCodes(input.user.roleCodes);
  const posProfile = posProfileForBusinessType(businessType);
  const landingApp = resolveLandingApp(roles, input.channel);

  return {
    user: {
      id: input.user.id,
      email: input.user.email,
      firstName: input.user.firstName,
      lastName: input.user.lastName,
      roles,
      permissions: input.user.permissions,
    },
    company: {
      id: input.company.id,
      name: input.company.name,
      businessType: input.company.businessType,
    },
    branch: {
      id: input.branch.id,
      name: input.branch.name,
      businessType,
    },
    businessType,
    posProfile,
    landingApp,
    modules: resolveWorkspaceModules(posProfile, roles, landingApp),
  };
}
