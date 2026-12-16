import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  
  // Get token from localStorage
  const token = localStorage.getItem('atarline_token');
  
  // Clone request and add auth header if token exists
  const authReq = token
    ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
    : req;

  return next(authReq).pipe(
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
