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
    /** An admin whose costs stay hidden until they type their cost PIN */
    hasCostPin?: boolean;
  };
}