import type { Request } from 'express';

export interface AuthRequest extends Request {
  user?: {
    id: number;
    tenant_id: string;
    username: string;
    role: 'admin' | 'employee' | 'superadmin';
    /** What this login may do, from its role (set by verifyToken) */
    permissions?: string[];
    /** Costs and commissions may be sent: the role has "See costs", unlocked if they have a cost PIN (set by verifyToken) */
    costs_visible?: boolean;
    /** An admin whose costs are hidden until they type their cost PIN */
    costs_locked?: boolean;
  };
}