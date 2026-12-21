import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { User } from '../../shared/models/user.interface';

@Injectable({
  providedIn: 'root',
})
export class EmployeeService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/users`;

  private get headers() {
    const token = localStorage.getItem('atarline_token');
    return token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : undefined;
  }

  // ==========================================================
  // GET ALL EMPLOYEES
  // ==========================================================
  getEmployees() {
    return this.http.get<User[]>(this.apiUrl, { headers: this.headers });
  }

  // ==========================================================
  // GET EMPLOYEE BY ID
  // ==========================================================
  getEmployeeById(id: number) {
    return this.http.get<User>(`${this.apiUrl}/${id}`, { headers: this.headers });
  }

  // ==========================================================
  // CREATE EMPLOYEE (uses /auth/register)
  // ==========================================================
  createEmployee(data: { username: string; password: string; full_name?: string; email?: string; tenant_id?: string; role?: string; role_id?: number }) {
    const authUrl = `${environment.apiUrl}/auth/register`;
    return this.http.post<User>(authUrl, data, { headers: this.headers });
  }

  updateEmployee(id: number, data: { full_name?: string | null; email?: string | null; role?: string; role_id?: number }) {
    return this.http.put<User>(`${this.apiUrl}/${id}`, data, { headers: this.headers });
  }

  /** Logs that person out on every device */
  setPassword(id: number, password: string) {
    return this.http.post<{ ok: true }>(`${this.apiUrl}/${id}/password`, { password }, { headers: this.headers });
  }

  setLoginOn(id: number, on: boolean) {
    return this.http.post<User>(`${this.apiUrl}/${id}/${on ? 'enable' : 'disable'}`, {}, { headers: this.headers });
  }
}
