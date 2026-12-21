import { TestBed } from '@angular/core/testing';
import { CanActivateFn, Router } from '@angular/router';
import { permissionGuard } from './permission-guard';
import { AuthService } from '../services/auth';

describe('permissionGuard', () => {
  const setup = (allowed: boolean) => {
    const navigate = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { can: () => allowed } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    const guard: CanActivateFn = permissionGuard('store.settings');
    const result = TestBed.runInInjectionContext(() => guard({} as any, {} as any));
    return { result, navigate };
  };

  it('lets in a login whose role has the permission', () => {
    expect(setup(true).result).toBe(true);
  });

  it('sends anyone else home', () => {
    const { result, navigate } = setup(false);
    expect(result).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/dashboard']);
  });
});
