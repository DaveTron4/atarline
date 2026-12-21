import { HttpInterceptorFn, HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, tap, throwError } from 'rxjs';
import { AuthService } from '../services/auth';
import { CostsService } from '../services/costs';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const costs = inject(CostsService);
  
  // Get token from localStorage
  const token = localStorage.getItem('atarline_token');
  
  // Clone request and add auth header if token exists
  // An admin who typed their cost PIN: the unlock goes with every request while it lasts
  const unlock = token ? costs.token() : null;
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (unlock) headers['X-Cost-Unlock'] = unlock;
  const authReq = token ? req.clone({ setHeaders: headers }) : req;

  return next(authReq).pipe(
    tap((event) => {
      if (event instanceof HttpResponse && event.headers.get('X-Costs-Locked') === '1') costs.serverSaysLocked();
    }),
    catchError((error: HttpErrorResponse) => {
      // 401 on a logged-in request: the session ended (expired, password changed, login turned off).
      // Log out and tell them why on the login page. (A wrong password at login is also a 401, but has no token.)
      if (error.status === 401 && token && !req.url.includes('/auth/login')) {
        authService.logout(error.error?.error);
      }
      return throwError(() => error);
    })
  );
};
