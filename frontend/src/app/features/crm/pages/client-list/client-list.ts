import type { Permission } from '../../../../core/permissions/permissions';
import { Component, inject, signal, computed, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth';
import { LucideDynamicIcon, provideLucideIcons, LucidePlus, LucideSearch } from '@lucide/angular';

// Components
import { ClientTable } from '../../components/client-table/client-table';
import { ClientFormModal } from '../../components/client-form-modal/client-form-modal';

// Interfaces
import { Client } from '../../../../shared/models/client.interface';

// Services
import { ClientService } from '../../../../core/services/client';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-client-list',
  imports: [CommonModule, RouterLink, LucideDynamicIcon, ClientTable, ClientFormModal],
  templateUrl: './client-list.html',
  styleUrl: './client-list.css',
  providers: [
    provideLucideIcons(LucidePlus, LucideSearch)
  ]
})
export class ClientList implements OnInit{

  private clientService = inject(ClientService);
  private auth = inject(AuthService);
  can = (permission: Permission) => this.auth.can(permission);

  private rawClients = signal<Client[]>([]); 

  protected searchQuery = signal<string>('');

  protected filteredClients = computed(() => {
    const query = this.searchQuery().toLowerCase();
    const all = this.rawClients();

    // If search is empty, return everything
    if (!query) return all;

    // Otherwise, filter by Name, Phone, or Email
    return all.filter(client => 
      client.full_name?.toLowerCase().includes(query) || 
      client.phone_number?.includes(query)
    );
  });

  ngOnInit(): void {
    this.clientService.getClients().subscribe((data) => {
      this.rawClients.set(data);
    });
  }     

  updateSearch(event: Event) {
    const input = event.target as HTMLInputElement;
    this.searchQuery.set(input.value);
  }

  // Modal state for creating a client
  protected showCreateModal = signal<boolean>(false);

  openCreateModal() {
    this.showCreateModal.set(true);
  }

  closeCreateModal() {
    this.showCreateModal.set(false);
  }

  openEditModal(client: Client) {
    console.log('Editing client:', client);
    // Logic to open modal goes here
  }
}
