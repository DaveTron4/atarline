export interface AuthResponse {
  token: string;
  user: {
    id: number;
    tenantId: string;
    storeId: string;
    username: string;
    fullName: string;
    email?: string;
    role: 'superadmin' | 'admin' | 'employee';
    /** Can see costs, but only after typing their cost PIN */
    hasCostPin?: boolean;
    /** The store's name for their role (Owner, Manager, a custom one…) */
    roleName?: string | null;
    /** What their role allows (core/permissions). Missing on logins saved before roles existed. */
    permissions?: string[];
  };
}