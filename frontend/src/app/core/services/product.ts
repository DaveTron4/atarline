import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { LookupResult, Product, ProductInput, ProductUnit, ReceiveUnitsInput, UnitDetailsInput, UnitStatus } from '../../shared/models/product.interface';

// Inventory: products, stock and phones tracked by IMEI. Changes are admin-only on the server.
@Injectable({ providedIn: 'root' })
export class ProductService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/products`;

  getProducts(filters: { q?: string; category?: string; lowStock?: boolean; includeInactive?: boolean } = {}) {
    let params = new HttpParams();
    if (filters.q?.trim()) params = params.set('q', filters.q.trim());
    if (filters.category) params = params.set('category', filters.category);
    if (filters.lowStock) params = params.set('low_stock', 'true');
    if (filters.includeInactive) params = params.set('include_inactive', 'true');
    return this.http.get<Product[]>(this.apiUrl, { params });
  }

  /** What a scanned code is: a phone by IMEI, a product by barcode... */
  lookup(code: string) {
    return this.http.get<LookupResult>(`${this.apiUrl}/lookup`, { params: { code } });
  }

  createProduct(input: ProductInput) {
    return this.http.post<Product>(this.apiUrl, input);
  }

  updateProduct(id: number, changes: Partial<ProductInput>) {
    return this.http.put<Product>(`${this.apiUrl}/${id}`, changes);
  }

  /** Gives a product without a barcode the store's next own barcode (admins) */
  makeBarcode(id: number) {
    return this.http.post<Product>(`${this.apiUrl}/${id}/barcode`, {});
  }

  /** Archives it: hidden from lists and checkout, old sales keep it */
  archiveProduct(id: number) {
    return this.http.delete<{ archived: boolean }>(`${this.apiUrl}/${id}`);
  }

  /** Counted products: add a delivery, or set the count after counting the shelf */
  adjustStock(id: number, change: { add: number } | { set_quantity: number }) {
    return this.http.post<Product>(`${this.apiUrl}/${id}/stock`, change);
  }

  getUnits(productId: number, status?: UnitStatus) {
    const params = status ? new HttpParams().set('status', status) : undefined;
    return this.http.get<ProductUnit[]>(`${this.apiUrl}/${productId}/units`, { params });
  }

  receiveUnits(productId: number, input: ReceiveUnitsInput) {
    return this.http.post<{ received: number; product: Product }>(`${this.apiUrl}/${productId}/units`, input);
  }

  updateUnit(unitId: number, input: UnitDetailsInput) {
    return this.http.put<ProductUnit>(`${this.apiUrl}/units/${unitId}`, input);
  }

  removeUnit(unitId: number, reason: string) {
    return this.http.post<{ removed: boolean }>(`${this.apiUrl}/units/${unitId}/remove`, { reason });
  }
}
