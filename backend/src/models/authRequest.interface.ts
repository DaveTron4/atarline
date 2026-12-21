import type { Request } from 'express';

export interface AuthRequest extends Request {
  user?: {
    id: number;
    tenant_id: string;
    username: string;
    role: 'admin' | 'employee' | 'superadmin';
    /** Costs and commissions may be sent: an admin, unlocked if they have a cost PIN (set by verifyToken) */
    costs_visible?: boolean;
    /** An admin whose costs are hidden until they type their cost PIN */
    costs_locked?: boolean;
  };
}