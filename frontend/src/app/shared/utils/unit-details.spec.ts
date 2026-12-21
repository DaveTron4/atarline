import { unitSummary, unitWarnings } from './unit-details';

describe('unit details', () => {
  it('sums up a phone in one line, leaving out what is empty', () => {
    expect(unitSummary({ condition: 'Like new', carrier_lock: 'Unlocked', color: 'Blue', storage: '128GB', battery_health: 87 }))
      .toBe('Like new · Unlocked · Blue · 128GB · Battery 87%');
    expect(unitSummary({ condition: 'New', carrier_lock: 'Unlocked', color: null, storage: null, battery_health: null }))
      .toBe('New · Unlocked');
  });

  it('shows a battery at 0%', () => {
    expect(unitSummary({ battery_health: 0 })).toBe('Battery 0%');
  });

  it('warns about locked, blacklisted and unpaid phones only', () => {
    expect(unitWarnings({ activation_lock: 'On', imei_status: 'Blacklisted' })).toEqual(['iCloud / Google lock on', 'Blacklisted']);
    expect(unitWarnings({ imei_status: 'Unpaid balance' })).toEqual(['Unpaid balance']);
    expect(unitWarnings({ activation_lock: 'Off', imei_status: 'Clean' })).toEqual([]);
    expect(unitWarnings({ activation_lock: null, imei_status: null })).toEqual([]);
  });
});
