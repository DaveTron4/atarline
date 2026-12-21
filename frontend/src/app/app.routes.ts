import { Routes } from '@angular/router';

// Import Pages
import { LoginPage } from './features/auth/pages/login-page/login-page';
import { PricingPage } from './features/auth/pages/pricing-page/pricing-page';
import { SignupPage } from './features/auth/pages/signup-page/signup-page';
import { SignupSuccess } from './features/auth/pages/signup-success/signup-success';
import { SignupCancel } from './features/auth/pages/signup-cancel/signup-cancel';
import { NotFoundPage } from './shared/pages/not-found/not-found';

// Import Guards
import { authGuard } from './core/guards/auth-guard';
import { loginGuard } from './core/guards/login-guard';
import { permissionGuard } from './core/guards/permission-guard';
import { featureGuard } from './core/guards/feature-guard';

// Import Layouts
import { MainLayout } from './core/layouts/main-layout/main-layout';
import { AuthLayout } from './features/auth/layout/auth-layout/auth-layout';

export const routes: Routes = [
    // =====================
    // Print pages (no app layout: just the slip, sized for the receipt printer)
    // ====================
    {
        path: 'print/repairs/:id',
        loadComponent: () => import('./features/repairs/pages/repair-print/repair-print').then((m) => m.RepairPrint),
        canActivate: [authGuard],
    },
    {
        path: 'print/sales/:id',
        loadComponent: () => import('./features/checkout/pages/sale-receipt-print/sale-receipt-print').then((m) => m.SaleReceiptPrint),
        canActivate: [authGuard],
    },
    {
        path: 'print/end-of-day/:day',
        loadComponent: () => import('./features/end-of-day/pages/end-of-day-print/end-of-day-print').then((m) => m.EndOfDayPrint),
        canActivate: [authGuard],
    },
    {
        path: 'print/bill-payments/:id',
        loadComponent: () => import('./features/bills/pages/bill-receipt-print/bill-receipt-print').then((m) => m.BillReceiptPrint),
        canActivate: [authGuard],
    },

    {
        path: 'print/labels',
        loadComponent: () => import('./features/inventory/pages/labels-print/labels-print').then((m) => m.LabelsPrint),
        canActivate: [authGuard],
    },

    // Customers' unsubscribe link from a reminder email (public, no login)
    {
        path: 'unsubscribe',
        loadComponent: () => import('./features/reminders/pages/unsubscribe/unsubscribe').then((m) => m.Unsubscribe),
    },

    // =====================
    // Authentication routes (public)
    // ====================
    {
        path: '',
        component: AuthLayout,
        canActivate: [loginGuard],
        children: [
            { path: 'login', component: LoginPage },
            { path: 'pricing', component: PricingPage },
            { path: 'signup', component: SignupPage },
            { path: 'signup/success', component: SignupSuccess },
            { path: 'signup/cancel', component: SignupCancel },
            {
                path: 'forgot-password',
                loadComponent: () => import('./features/auth/pages/forgot-password/forgot-password').then((m) => m.ForgotPassword),
            },
            { path: '', redirectTo: 'login', pathMatch: 'full' }
        ]
    },

    // The link in a password reset email works whether or not someone is logged in on this device
    {
        path: '',
        component: AuthLayout,
        children: [
            {
                path: 'reset-password',
                loadComponent: () => import('./features/auth/pages/reset-password/reset-password').then((m) => m.ResetPassword),
            },
        ],
    },

    // Protected routes (require authentication)
    {
        path: '', 
        component: MainLayout,
        canActivate: [authGuard],
        children: [
            // Home: today's numbers and what needs someone
            {
                path: 'dashboard',
                loadComponent: () => import('./features/dashboard/pages/dashboard/dashboard').then((m) => m.Dashboard),
            },
            {
                path: 'settings',
                loadComponent: () => import('./features/settings/pages/settings/settings').then((m) => m.Settings),
                canActivate: [permissionGuard('store.settings')],
            },

            // =====================
            // Checkout (the register) and inventory
            // ====================
            {
                path: 'checkout',
                loadComponent: () => import('./features/checkout/pages/checkout/checkout').then((m) => m.Checkout),
                canActivate: [featureGuard('sales')],
            },
            {
                path: 'end-of-day',
                loadComponent: () => import('./features/end-of-day/pages/end-of-day/end-of-day').then((m) => m.EndOfDay),
            },
            {
                path: 'reminders',
                loadComponent: () => import('./features/reminders/pages/reminders/reminders').then((m) => m.Reminders),
            },
            {
                path: 'inventory',
                loadComponent: () => import('./features/inventory/pages/inventory-dashboard/inventory-dashboard').then((m) => m.InventoryDashboard),
            },
        
            // =====================
            // CRM routes
            // ====================
            // Loaded only when opened, like the other larger pages
            { path: 'clients', loadComponent: () => import('./features/crm/pages/client-list/client-list').then((m) => m.ClientList) },
            { path: 'clients/:id', loadComponent: () => import('./features/crm/pages/client-detail/client-detail').then((m) => m.ClientDetail) },

            // =====================
            // Pages for some roles only (hidden in the menu too; the server checks every request)
            // ====================
            {
                path: 'employees',
                loadComponent: () => import('./features/employees/pages/employee-list/employee-list').then((m) => m.EmployeeList),
                canActivate: [permissionGuard('store.logins')],
            },
            {
                path: 'import',
                loadComponent: () => import('./features/import/pages/import/import').then((m) => m.ImportPage),
                canActivate: [permissionGuard('inventory.import')],
            },
            { path: 'account', loadComponent: () => import('./features/account/pages/account/account').then((m) => m.Account) },
        
            // =====================
            // Repairs routes (Pro+ feature)
            // ====================
            // Loaded only when opened, to keep the app's first download small
            {
                path: 'repairs',
                loadComponent: () => import('./features/repairs/pages/repairs/repairs').then((m) => m.Repairs),
                canActivate: [featureGuard('repairs')],
            },
            {
                path: 'repairs/:id',
                loadComponent: () => import('./features/repairs/pages/repair-detail/repair-detail').then((m) => m.RepairDetail),
                canActivate: [featureGuard('repairs')],
            },

            // =====================
            // Carrier bill payments
            // ====================
            {
                path: 'bills',
                loadComponent: () => import('./features/bills/pages/bills/bills').then((m) => m.Bills),
                canActivate: [featureGuard('subscriptions')],
            },

            // =====================
            // Default route
            // ====================
            { path: '', redirectTo: '/dashboard', pathMatch: 'full' },
        ]
    },

    { path: '**', component: NotFoundPage },
];