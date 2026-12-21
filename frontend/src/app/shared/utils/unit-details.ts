import { ProductUnit } from '../models/product.interface';

type UnitFields = Pick<ProductUnit, 'condition' | 'carrier_lock' | 'color' | 'storage' | 'battery_health'>;

/** One line about a phone: "Like new · Unlocked · Blue · 128GB · Battery 87%" */
export const unitSummary = (u: Partial<UnitFields>): string =>
  [u.condition, u.carrier_lock, u.color, u.storage, u.battery_health != null ? `Battery ${u.battery_health}%` : null]
    .filter(Boolean)
    .join(' · ');

/** What a buyer must know: the phone is locked to someone's account, reported lost or stolen, or not paid off */
export const unitWarnings = (u: Partial<Pick<ProductUnit, 'activation_lock' | 'imei_status'>>): string[] => {
  const out: string[] = [];
  if (u.activation_lock === 'On') out.push('iCloud / Google lock on');
  if (u.imei_status === 'Blacklisted') out.push('Blacklisted');
  if (u.imei_status === 'Unpaid balance') out.push('Unpaid balance');
  return out;
};
