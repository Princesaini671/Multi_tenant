import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ChevronDown,
  CreditCard,
  Dumbbell,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PackagePlus,
  Plus,
  Receipt,
  Settings,
  ShieldCheck,
  Sun,
  Tag,
  TrendingUp,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  logoutSession,
  subscribeBusinesses,
  subscribeBusinessWorkspace,
} from './lib/erpService';
import type {
  AdditionalFacility,
  AuditLog,
  Business,
  BusinessNotification,
  BusinessSettings,
  CustomerAccount,
  Expense,
  Member,
  MembershipPlan,
  Payment,
  SidebarRoute,
  StaffMember,
  UserProfile,
  WhatsAppMessage,
  WhatsAppMessageType,
  WhatsAppTemplate,
} from './types/erp';
import { getCategoryDefinition } from './config/businessCategories';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate, HostedCheckoutView } from './components/AuthGate';
import { BusinessRegistrationModal } from './components/BusinessRegistrationModal';
import { SuperAdminPanel } from './views/SuperAdminPanel';
import { DashboardView } from './views/DashboardView';
import { LibrarySeatsPanel } from './components/LibrarySeatsPanel';
import { MembersView } from './views/MembersView';
import { FacilitiesView } from './views/FacilitiesView';
import { FinanceView } from './views/FinanceView';
import { CommunicationView } from './views/CommunicationView';
import { ManagementView } from './views/ManagementView';

interface NavGroup {
  label: string;
  items: Array<{
    route: SidebarRoute;
    label: string;
    icon: React.FC<{ className?: string }>;
  }>;
}

const SIDEBAR_GROUPS: NavGroup[] = [
  {
    label: 'OVERVIEW',
    items: [{ route: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'MEMBERS',
    items: [
      { route: 'members-add', label: 'Add Member', icon: UserPlus },
      { route: 'members-view', label: 'View Members', icon: Users },
      { route: 'members-plans', label: 'Membership Plans', icon: Tag },
      { route: 'members-facilities', label: 'Additional Facilities', icon: PackagePlus },
      { route: 'members-expired', label: 'Expired Members', icon: UserMinus },
    ],
  },
  {
    label: 'FINANCE',
    items: [
      { route: 'finance-collect', label: 'Fee Collection', icon: CreditCard },
      { route: 'finance-history', label: 'Payment History', icon: History },
      { route: 'finance-pending', label: 'Pending Fees', icon: Wallet },
      { route: 'finance-revenue', label: 'Revenue', icon: TrendingUp },
      { route: 'finance-expenses', label: 'Expenses', icon: Receipt },
      { route: 'finance-pnl', label: 'Profit & Loss', icon: BarChart3 },
    ],
  },
  {
    label: 'COMMUNICATION',
    items: [
      { route: 'comm-whatsapp', label: 'WhatsApp Reminders', icon: MessageSquare },
      { route: 'comm-notifications', label: 'Notifications', icon: Bell },
    ],
  },
  {
    label: 'MANAGEMENT',
    items: [
      { route: 'mgmt-staff', label: 'Staff Management', icon: UserCheck },
      { route: 'mgmt-reports', label: 'Reports & Analytics', icon: FileSpreadsheet },
      { route: 'mgmt-settings', label: 'Business Settings', icon: Settings },
    ],
  },
];

const ROUTE_TITLES: Record<SidebarRoute, string> = {
  dashboard: 'Dashboard',
  'library-seats': 'Seat Allocation',
  'members-add': 'Add Member',
  'members-view': 'View Members',
  'members-plans': 'Membership Plans',
  'members-facilities': 'Additional Facilities',
  'members-expired': 'Expired Members',
  'finance-collect': 'Fee Collection',
  'finance-history': 'Payment History',
  'finance-pending': 'Pending Fees',
  'finance-revenue': 'Revenue',
  'finance-expenses': 'Expenses',
  'finance-pnl': 'Profit & Loss',
  'comm-whatsapp': 'WhatsApp Reminders',
  'comm-notifications': 'Notifications',
  'mgmt-staff': 'Staff Management',
  'mgmt-reports': 'Reports & Analytics',
  'mgmt-settings': 'Business Settings',
};

function MeridianWorkspace() {
  // Check if launched via hosted online payment link
  const [checkoutToken, setCheckoutToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('checkoutToken');
  });

  // Theme preference (non-sensitive UI setting)
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('meridian_theme');
    return saved === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('meridian_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  // Authenticated User (Bearer token lives strictly in memory inside authClient.ts)
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // View Mode: Super Admin lands on 'super-admin'; Customers are strictly locked to 'workspace'
  const [viewMode, setViewMode] = useState<'super-admin' | 'workspace'>('super-admin');
  const [adminRefreshTick, setAdminRefreshTick] = useState(0);

  // Registered businesses
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessesLoaded, setBusinessesLoaded] = useState(false);
  const [activeBusinessId, setActiveBusinessId] = useState<string>('');

  // Active workspace collections
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [facilities, setFacilities] = useState<AdditionalFacility[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [whatsappMessages, setWhatsappMessages] = useState<WhatsAppMessage[]>([]);
  const [whatsappTemplates, setWhatsappTemplates] = useState<WhatsAppTemplate[]>([]);
  const [notifications, setNotifications] = useState<BusinessNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Navigation & UI state
  const [activeRoute, setActiveRoute] = useState<SidebarRoute>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bizSwitcherOpen, setBizSwitcherOpen] = useState(false);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);

  // WhatsApp quick prefill state
  const [waPreselectedMember, setWaPreselectedMember] = useState<Member | null>(null);
  const [waPreselectedType, setWaPreselectedType] = useState<WhatsAppMessageType>('fee_due');
  const [waPreselectedLink, setWaPreselectedLink] = useState<string | undefined>(undefined);

  const resetWorkspaceData = () => {
    setSettings(null);
    setMembers([]);
    setPlans([]);
    setFacilities([]);
    setPayments([]);
    setExpenses([]);
    setStaff([]);
    setWhatsappMessages([]);
    setWhatsappTemplates([]);
    setNotifications([]);
    setAuditLogs([]);
  };

  const handleAuthenticated = (user: UserProfile) => {
    setAuthError(null);
    setUserProfile(user);
    setBusinesses([]);
    setBusinessesLoaded(false);
    resetWorkspaceData();
    if (user.role === 'super_admin') {
      setViewMode('super-admin');
      setActiveBusinessId('');
    } else {
      setViewMode('workspace');
      setActiveBusinessId(user.businessId || '');
      setActiveRoute('dashboard');
    }
  };

  const handleSignOut = async () => {
    await logoutSession();
    setUserProfile(null);
    setBusinesses([]);
    setBusinessesLoaded(false);
    setActiveBusinessId('');
    resetWorkspaceData();
    setViewMode('super-admin');
    setBizSwitcherOpen(false);
    setMobileMenuOpen(false);
  };

  // Load authorized businesses when user signs in
  useEffect(() => {
    if (!userProfile) return;
    const unsub = subscribeBusinesses(
      userProfile,
      (list) => {
        setBusinesses(list);
        setBusinessesLoaded(true);
        if (list.length > 0) {
          setActiveBusinessId((prev) => {
            if (userProfile.role !== 'super_admin' && userProfile.businessId) {
              return userProfile.businessId;
            }
            const stillExists = list.some((b) => b.id === prev);
            return stillExists ? prev : list[0].id;
          });
        } else {
          setActiveBusinessId('');
        }
      },
      (err) => setAuthError(err.message)
    );
    return () => unsub();
  }, [userProfile]);

  const activeBusiness = useMemo(() => {
    if (!userProfile) return null;
    if (userProfile.role !== 'super_admin' && userProfile.businessId) {
      return businesses.find((b) => b.id === userProfile.businessId) || null;
    }
    return businesses.find((b) => b.id === activeBusinessId) || null;
  }, [businesses, activeBusinessId, userProfile]);

  // Subscribe to selected business workspace data when in workspace mode
  useEffect(() => {
    if (!userProfile || !activeBusiness || viewMode !== 'workspace') return;
    setWorkspaceLoading(true);
    let initialized = false;
    const unsub = subscribeBusinessWorkspace(activeBusiness.id, {
      onSettings: (s) => {
        setSettings(s);
        if (!initialized) {
          initialized = true;
          setWorkspaceLoading(false);
        }
      },
      onMembers: setMembers,
      onPlans: setPlans,
      onFacilities: setFacilities,
      onPayments: setPayments,
      onExpenses: setExpenses,
      onStaff: setStaff,
      onWhatsappMessages: setWhatsappMessages,
      onWhatsappTemplates: setWhatsappTemplates,
      onNotifications: setNotifications,
      onAuditLogs: setAuditLogs,
      onError: () => setWorkspaceLoading(false),
    });
    return () => unsub();
  }, [activeBusiness?.id, viewMode, userProfile]);

  if (checkoutToken) {
    return (
      <HostedCheckoutView
        token={checkoutToken}
        onClose={() => {
          setCheckoutToken(null);
          const url = new URL(window.location.href);
          url.searchParams.delete('checkoutToken');
          window.history.replaceState({}, '', url.toString());
        }}
      />
    );
  }

  if (!userProfile) {
    return <AuthGate authError={authError} onAuthenticated={handleAuthenticated} />;
  }

  const isSuperAdmin = userProfile.role === 'super_admin';
  const isBusinessAdmin = isSuperAdmin || userProfile.role === 'admin';
  const unreadNotificationsCount = notifications.filter((n) => !n.read).length;

  const handleSelectBusiness = (bizId: string) => {
    if (!isSuperAdmin && bizId !== userProfile.businessId) return;
    setActiveBusinessId(bizId);
    setViewMode('workspace');
    setBizSwitcherOpen(false);
    setMobileMenuOpen(false);
    setActiveRoute('dashboard');
  };

  const handleBusinessCreated = (biz: Business, _customer: CustomerAccount | null) => {
    setAdminRefreshTick((n) => n + 1);
    setActiveBusinessId(biz.id);
    if (viewMode === 'workspace') {
      setActiveRoute('dashboard');
    }
  };

  const handleQuickWhatsApp = (
    member: Member,
    type: WhatsAppMessageType = 'expiry_reminder',
    paymentLink?: string
  ) => {
    setWaPreselectedMember(member);
    setWaPreselectedType(type);
    setWaPreselectedLink(paymentLink);
    setActiveRoute('comm-whatsapp');
  };

  // SUPER ADMIN PANEL SHELL
  if (isSuperAdmin && viewMode === 'super-admin') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col text-slate-900 dark:text-slate-100">
        <header className="h-14 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              Meridian ERP
            </span>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 truncate">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Super Admin Console
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 mr-1">
              {userProfile.username}
            </span>
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6">
          <SuperAdminPanel
            userProfile={userProfile}
            refreshTrigger={adminRefreshTick}
            onOpenBusiness={(bizId) => handleSelectBusiness(bizId)}
            onOpenCreateBusiness={() => setRegisterModalOpen(true)}
          />
        </main>

        <BusinessRegistrationModal
          open={registerModalOpen}
          onClose={() => setRegisterModalOpen(false)}
          userProfile={userProfile}
          onCreated={handleBusinessCreated}
        />
      </div>
    );
  }

  // Empty state for customers without an assigned business
  if (businessesLoaded && businesses.length === 0) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
        <header className="px-6 py-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-5 h-5 text-blue-600" />
            <span className="font-display font-bold text-base text-slate-900 dark:text-white">
              Meridian ERP
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-500 font-mono">{userProfile.username}</span>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-5 text-center">
            <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 mx-auto flex items-center justify-center">
              <Building2 className="w-6 h-6" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                No Business Workspace Assigned
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Your account is authenticated, but no active business workspace is linked to it. Please contact the Super Admin.
              </p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const activeCategoryDef = activeBusiness ? getCategoryDefinition(activeBusiness.category) : null;
  const isSuspended = activeBusiness?.status === 'suspended';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand + Business Header / Switcher */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </div>
              <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white">
                Meridian ERP
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1 text-slate-400"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {isSuperAdmin ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setViewMode('super-admin');
                  setMobileMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/80 transition-colors"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                Super Admin Panel
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setBizSwitcherOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-left hover:border-slate-300 dark:hover:border-slate-700"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {activeBusiness?.name || 'Select Business'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {activeCategoryDef?.shortLabel || 'Workspace'}
                    </div>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>

                {bizSwitcherOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg py-1.5 max-h-72 overflow-y-auto">
                    <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400">
                      REGISTERED BUSINESSES ({businesses.length})
                    </div>
                    {businesses.map((b) => {
                      const Icon =
                        b.category === 'library'
                          ? BookOpen
                          : b.category === 'gym'
                          ? Dumbbell
                          : Building2;
                      const selected = b.id === activeBusiness?.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => handleSelectBusiness(b.id)}
                          className={`w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs transition-colors ${
                            selected
                              ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate">{b.name}</div>
                            <div className="text-[10px] text-slate-400 capitalize">{b.category}</div>
                          </div>
                        </button>
                      );
                    })}

                    <div className="mt-1 pt-1 border-t border-slate-100 dark:border-slate-800 px-2">
                      <button
                        type="button"
                        onClick={() => {
                          setBizSwitcherOpen(false);
                          setRegisterModalOpen(true);
                        }}
                        className="w-full flex items-center gap-2 px-2 py-2 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Create New Business
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {activeBusiness?.name || userProfile.businessName || 'My Business'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {activeCategoryDef?.shortLabel || 'Assigned Workspace'}
              </div>
            </div>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {SIDEBAR_GROUPS.map((group) => {
            const items =
              group.label === 'OVERVIEW' && activeBusiness?.category === 'library'
                ? [
                    ...group.items,
                    { route: 'library-seats' as SidebarRoute, label: 'Seat Allocation', icon: Armchair },
                  ]
                : group.items;
            return (
              <div key={group.label} className="space-y-1">
                <div className="px-3 text-[10px] font-semibold tracking-wider text-slate-400 dark:text-slate-500">
                  {group.label}
                </div>
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeRoute === item.route;
                  return (
                    <button
                      key={item.route}
                      type="button"
                      onClick={() => {
                        setActiveRoute(item.route);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {userProfile.displayName}
            </div>
            <div className="text-[11px] font-mono text-slate-500 truncate">
              {userProfile.username}
            </div>
          </div>
          <button
            type="button"
            title="Sign Out"
            onClick={handleSignOut}
            className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="font-medium text-slate-900 dark:text-white truncate">
                {activeBusiness?.name}
              </span>
              <span>/</span>
              <span className="truncate">{ROUTE_TITLES[activeRoute]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setViewMode('super-admin')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Super Admin Panel
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveRoute('comm-notifications')}
              title="Business Notifications"
              className="relative p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 px-1 min-w-[16px] h-4 rounded-full bg-red-600 text-white text-[10px] font-mono flex items-center justify-center">
                  {unreadNotificationsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Suspended Banner */}
        {isSuspended && (
          <div className="px-4 sm:px-6 py-2.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              This business workspace is currently marked as <strong>Suspended</strong> by the Super Admin.
            </span>
          </div>
        )}

        {/* Viewport */}
        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
          {!activeBusiness || workspaceLoading ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-8 w-56 bg-slate-200 dark:bg-slate-800 rounded-lg" />
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 bg-slate-200 dark:bg-slate-800 rounded-xl" />
                ))}
              </div>
              <div className="h-72 bg-slate-200 dark:bg-slate-800 rounded-xl" />
            </div>
          ) : (
            <>
              {(activeRoute === 'dashboard' ||
                (activeRoute === 'library-seats' && activeBusiness.category !== 'library')) && (
                <DashboardView
                  business={activeBusiness}
                  settings={settings}
                  userProfile={userProfile}
                  isBusinessAdmin={isBusinessAdmin}
                  members={members}
                  payments={payments}
                  expenses={expenses}
                  onNavigate={setActiveRoute}
                  onQuickWhatsApp={(m, t) => handleQuickWhatsApp(m, t || 'fee_due')}
                />
              )}

              {activeRoute === 'library-seats' && activeBusiness.category === 'library' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                      Seat Allocation
                    </h1>
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      {activeBusiness.name} · Assign, move, release, and configure reading room seats
                    </p>
                  </div>
                  <LibrarySeatsPanel
                    business={activeBusiness}
                    settings={settings}
                    userProfile={userProfile}
                    isBusinessAdmin={isBusinessAdmin}
                    members={members}
                    onNavigate={setActiveRoute}
                    onQuickWhatsApp={(m, t) => handleQuickWhatsApp(m, t || 'fee_due')}
                  />
                </div>
              )}

              {activeRoute === 'members-facilities' && (
                <FacilitiesView
                  business={activeBusiness}
                  userProfile={userProfile}
                  isBusinessAdmin={isBusinessAdmin}
                  facilities={facilities}
                  members={members}
                />
              )}

              {(activeRoute === 'members-add' ||
                activeRoute === 'members-view' ||
                activeRoute === 'members-plans' ||
                activeRoute === 'members-expired') && (
                <MembersView
                  route={activeRoute}
                  business={activeBusiness}
                  settings={settings}
                  userProfile={userProfile}
                  isBusinessAdmin={isBusinessAdmin}
                  members={members}
                  plans={plans}
                  facilities={facilities}
                  payments={payments}
                  onNavigate={setActiveRoute}
                  onQuickWhatsApp={(m) => handleQuickWhatsApp(m, 'expiry_reminder')}
                />
              )}

              {(activeRoute === 'finance-collect' ||
                activeRoute === 'finance-history' ||
                activeRoute === 'finance-pending' ||
                activeRoute === 'finance-revenue' ||
                activeRoute === 'finance-expenses' ||
                activeRoute === 'finance-pnl') && (
                <FinanceView
                  route={activeRoute}
                  business={activeBusiness}
                  settings={settings}
                  userProfile={userProfile}
                  isBusinessAdmin={isBusinessAdmin}
                  members={members}
                  plans={plans}
                  facilities={facilities}
                  payments={payments}
                  expenses={expenses}
                  onNavigate={setActiveRoute}
                  onQuickWhatsApp={(m, t, link) => handleQuickWhatsApp(m, t, link)}
                />
              )}

              {(activeRoute === 'comm-whatsapp' || activeRoute === 'comm-notifications') && (
                <CommunicationView
                  route={activeRoute}
                  business={activeBusiness}
                  settings={settings}
                  userProfile={userProfile}
                  isBusinessAdmin={isBusinessAdmin}
                  members={members}
                  whatsappMessages={whatsappMessages}
                  whatsappTemplates={whatsappTemplates}
                  notifications={notifications}
                  preselectedMember={waPreselectedMember}
                  preselectedType={waPreselectedType}
                  preselectedLink={waPreselectedLink}
                  onNavigate={setActiveRoute}
                />
              )}

              {(activeRoute === 'mgmt-staff' ||
                activeRoute === 'mgmt-reports' ||
                activeRoute === 'mgmt-settings') && (
                <ManagementView
                  route={activeRoute}
                  business={activeBusiness}
                  settings={settings}
                  userProfile={userProfile}
                  isBusinessAdmin={isBusinessAdmin}
                  members={members}
                  plans={plans}
                  payments={payments}
                  expenses={expenses}
                  staff={staff}
                  auditLogs={auditLogs}
                />
              )}
            </>
          )}
        </main>
      </div>

      {isSuperAdmin && (
        <BusinessRegistrationModal
          open={registerModalOpen}
          onClose={() => setRegisterModalOpen(false)}
          userProfile={userProfile}
          onCreated={handleBusinessCreated}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MeridianWorkspace />
    </ErrorBoundary>
  );
}
