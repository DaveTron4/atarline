import jwt from 'jsonwebtoken';

// After an admin types their cost PIN, the app gets a short "costs unlocked" token and sends it in the
// X-Cost-Unlock header. It's signed with a key derived from JWT_SECRET, so it can never pass as a login token
// (and a login token can't pass as one). It ends after 15 minutes, or when the PIN is changed or removed.
export const COST_UNLOCK_HEADER = 'x-cost-unlock';
export const COST_UNLOCK_MINUTES = 15;

const key = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET is not set');
    return `${secret}:cost-unlock`;
};

export const signCostUnlock = (userId: number, tenantId: string) => {
    const token = jwt.sign({ purpose: 'cost-unlock', id: userId, tenant_id: tenantId, at: Date.now() }, key(), {
        algorithm: 'HS256',
        expiresIn: `${COST_UNLOCK_MINUTES}m`,
    });
    return { token, expires_at: new Date(Date.now() + COST_UNLOCK_MINUTES * 60_000).toISOString() };
};

/** True when the header holds this user's unlock, issued after their PIN was last set */
export const isCostUnlockValid = (header: unknown, userId: number, tenantId: string, pinSetAt: Date | null): boolean => {
    if (typeof header !== 'string' || !header) return false;
    try {
        const d = jwt.verify(header, key(), { algorithms: ['HS256'] }) as any;
        if (d.purpose !== 'cost-unlock' || d.id !== userId || d.tenant_id !== tenantId) return false;
        return !pinSetAt || (typeof d.at === 'number' && d.at >= pinSetAt.getTime());
    } catch {
        return false;
    }
};
