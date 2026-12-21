import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CostsService } from './costs';

describe('CostsService', () => {
  let costs: CostsService;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    costs = TestBed.inject(CostsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const unlock = (pin: string, answer: object) => {
    let result: string | null | undefined;
    costs.unlockWith(pin).subscribe((r) => (result = r));
    http.expectOne((r) => r.url.endsWith('/auth/unlock-costs') && r.body.pin === pin).flush(answer);
    return result;
  };

  it('staff never see costs', () => {
    costs.setUser({ role: 'employee', hasCostPin: true });
    expect(costs.visible()).toBe(false);
    expect(costs.locked()).toBe(false);
  });

  it('an admin without a PIN always sees costs', () => {
    costs.setUser({ role: 'admin' });
    expect(costs.visible()).toBe(true);
    expect(costs.usesPin()).toBe(false);
  });

  it('an admin with a PIN sees costs only after typing it, for 15 minutes', () => {
    costs.setUser({ role: 'admin', hasCostPin: true });
    expect(costs.locked()).toBe(true);
    expect(costs.token()).toBeNull();

    expect(unlock('0000', { ok: false, error: "That PIN isn't right. 4 tries left." })).toContain('4 tries left');
    expect(costs.locked()).toBe(true);

    const version = costs.version();
    const expires = new Date(Date.now() + 15 * 60_000).toISOString();
    expect(unlock('2468', { ok: true, token: 'unlock-token', expires_at: expires })).toBeNull();
    expect(costs.visible()).toBe(true);
    expect(costs.token()).toBe('unlock-token');
    expect(costs.minutesLeft()).toBe(15);
    expect(costs.version()).toBe(version + 1);   // pages load again to show the amounts
  });

  it('locking or the server saying "locked" hides costs again', () => {
    costs.setUser({ role: 'admin', hasCostPin: true });
    unlock('2468', { ok: true, token: 't', expires_at: new Date(Date.now() + 60_000).toISOString() });
    costs.lock();
    expect(costs.locked()).toBe(true);

    unlock('2468', { ok: true, token: 't', expires_at: new Date(Date.now() + 60_000).toISOString() });
    costs.serverSaysLocked();
    expect(costs.locked()).toBe(true);
  });

  it('an admin told by the server that a PIN was set on another device is locked', () => {
    costs.setUser({ role: 'admin', hasCostPin: false });
    costs.serverSaysLocked();
    expect(costs.usesPin()).toBe(true);
    expect(costs.locked()).toBe(true);
  });

  it('logging out forgets the unlock', () => {
    costs.setUser({ role: 'admin', hasCostPin: true });
    unlock('2468', { ok: true, token: 't', expires_at: new Date(Date.now() + 60_000).toISOString() });
    costs.setUser(null);
    expect(sessionStorage.getItem('atarline_cost_unlock')).toBeNull();
    expect(costs.visible()).toBe(false);
  });
});
