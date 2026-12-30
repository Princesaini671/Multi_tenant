import { apiFetch, clearAuthToken, setAuthToken } from './authClient';
import type {
  AdditionalFacility,
  AuditLog,
  Business,
  BusinessCategoryId,
  BusinessNotification,
  BusinessSettings,
  CustomerAccount,
  Expense,
  Member,
  MembershipPlan,
  Payment,
  StaffMember,
  StaffPermission,
  SuperAdminOverview,
  UserProfile,
  WhatsAppMessage,
  WhatsAppTemplate,
} from '../types/erp';
import { generateSafeId, todayISO } from './formatters';

// =========================================================
// LIGHTWEIGHT IN-MEMORY PUB/SUB FOR LIVE WORKSPACE SYNC
// =========================================================
type Listener = () => void;
const businessListListeners = new Set<Listener>();
const workspaceListeners = new Map<string, Set<Listener>>();

function notifyBusinessesChanged() {
  businessListListeners.forEach((fn) => fn());
}

function notifyWorkspaceChanged(businessId: string) {
  workspaceListeners.get(businessId)?.forEach((fn) => fn());
}

export function refreshWorkspaceData(businessId: string) {
  notifyWorkspaceChanged(businessId);
}

export function refreshBusinessesList() {
  notifyBusinessesChanged();
}

// =========================================================
// AUTHENTICATION API (Username & Password)
// =========================================================
export interface AuthStatusResponse {
  configured: boolean;
  needsBootstrap: boolean;
  envOverrideActive: boolean;
}

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return apiFetch<AuthStatusResponse>('/api/auth/status');
}

export async function loginWithPassword(
  username: string,
  password: string
): Promise<{ token: string; user: UserProfile }> {
  const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  setAuthToken(res.token);
  return res;
}

export async function fetchCurrentUser(): Promise<UserProfile> {
  const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
  return res.user;
}

export async function logoutSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore errors on logout so client always clears state cleanly
  } finally {
    clearAuthToken();
  }
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  await apiFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

// =========================================================
// SUPER ADMIN PANEL API
// =========================================================
export async function fetchAdminOverview(): Promise<SuperAdminOverview> {
  return apiFetch<SuperAdminOverview>('/api/admin/overview');
}

export async function registerBusiness(params: {
  name: string;
  category: BusinessCategoryId;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  taxId?: string;
  currency: string;
  customerAccount?: {
    username: string;
    password: string;
    displayName?: string;
    email?: string;
    mobile?: string;
  };
}): Promise<{ business: Business; customer: CustomerAccount | null }> {
  const res = await apiFetch<{ business: Business; customer: CustomerAccount | null }>(
    '/api/admin/businesses',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
  notifyBusinessesChanged();
  return res;
}

export async function updateBusinessAdmin(
  businessId: string,
  patch: Partial<Pick<Business, 'name' | 'status' | 'phone' | 'email' | 'city' | 'address' | 'taxId' | 'currency'>>
): Promise<Business> {
  const res = await apiFetch<{ business: Business }>(
    `/api/admin/businesses/${encodeURIComponent(businessId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
  notifyBusinessesChanged();
  notifyWorkspaceChanged(businessId);
  return res.business;
}

export async function deleteBusinessAdmin(businessId: string): Promise<void> {
  await apiFetch(`/api/admin/businesses/${encodeURIComponent(businessId)}`, {
    method: 'DELETE',
  });
  notifyBusinessesChanged();
}

export async function fetchCustomerAccounts(): Promise<CustomerAccount[]> {
  const res = await apiFetch<{ customers: CustomerAccount[] }>('/api/admin/customers');
  return res.customers;
}

export async function createCustomerAccount(params: {
  username: string;
  password: string;
  displayName?: string;
  email?: string;
  mobile?: string;
  role: 'admin' | 'employee';
  businessId: string;
}): Promise<CustomerAccount> {
  const res = await apiFetch<{ customer: CustomerAccount }>('/api/admin/customers', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return res.customer;
}

export async function updateCustomerAccount(
  accountId: string,
  patch: {
    displayName?: string;
    email?: string;
    mobile?: string;
    role?: 'admin' | 'employee';
    status?: 'active' | 'disabled';
    businessId?: string;
    newPassword?: string;
  }
): Promise<CustomerAccount> {
  const res = await apiFetch<{ customer: CustomerAccount }>(
    `/api/admin/customers/${encodeURIComponent(accountId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
  return res.customer;
}

export async function deleteCustomerAccount(accountId: string): Promise<void> {
  await apiFetch(`/api/admin/customers/${encodeURIComponent(accountId)}`, {
    method: 'DELETE',
  });
}

// =========================================================
// TENANT-ISOLATED WORKSPACE SUBSCRIPTIONS
// =========================================================
export function subscribeBusinesses(
  _userProfile: UserProfile,
  onData: (businesses: Business[]) => void,
  onError?: (err: Error) => void
): () => void {
  let cancelled = false;

  const load = async () => {
    try {
      const res = await apiFetch<{ businesses: Business[] }>('/api/businesses');
      if (!cancelled) onData(res.businesses || []);
    } catch (err) {
      if (!cancelled && onError) {
        onError(err instanceof Error ? err : new Error('Failed to load businesses'));
      }
    }
  };

  businessListListeners.add(load);
  void load();

  return () => {
    cancelled = true;
    businessListListeners.delete(load);
  };
}

interface WorkspaceResponse {
  business: Business;
  settings: BusinessSettings | null;
  members: Member[];
  plans: MembershipPlan[];
  facilities?: AdditionalFacility[];
  payments: Payment[];
  expenses: Expense[];
  staff: StaffMember[];
  whatsappMessages: WhatsAppMessage[];
  whatsappTemplates: WhatsAppTemplate[];
  notifications: BusinessNotification[];
  auditLogs: AuditLog[];
}

export function subscribeBusinessWorkspace(
  businessId: string,
  handlers: {
    onSettings: (s: BusinessSettings | null) => void;
    onMembers: (m: Member[]) => void;
    onPlans: (p: MembershipPlan[]) => void;
    onFacilities?: (f: AdditionalFacility[]) => void;
    onPayments: (p: Payment[]) => void;
    onExpenses: (e: Expense[]) => void;
    onStaff: (s: StaffMember[]) => void;
    onWhatsappMessages: (w: WhatsAppMessage[]) => void;
    onWhatsappTemplates: (t: WhatsAppTemplate[]) => void;
    onNotifications: (n: BusinessNotification[]) => void;
    onAuditLogs: (a: AuditLog[]) => void;
    onError?: (err: Error) => void;
  }
): () => void {
  let cancelled = false;

  const load = async () => {
    try {
      const data = await apiFetch<WorkspaceResponse>(
        `/api/businesses/${encodeURIComponent(businessId)}/workspace`
      );
      if (cancelled) return;
      handlers.onSettings(data.settings || null);
      handlers.onMembers(data.members || []);
      handlers.onPlans(data.plans || []);
      handlers.onFacilities?.(data.facilities || []);
      handlers.onPayments(data.payments || []);
      handlers.onExpenses(data.expenses || []);
      handlers.onStaff(data.staff || []);
      handlers.onWhatsappMessages(data.whatsappMessages || []);
      handlers.onWhatsappTemplates(data.whatsappTemplates || []);
      handlers.onNotifications(data.notifications || []);
      handlers.onAuditLogs(data.auditLogs || []);
    } catch (err) {
      if (!cancelled && handlers.onError) {
        handlers.onError(err instanceof Error ? err : new Error('Failed to load workspace'));
      }
    }
  };

  if (!workspaceListeners.has(businessId)) {
    workspaceListeners.set(businessId, new Set());
  }
  workspaceListeners.get(businessId)!.add(load);
  void load();

  return () => {
    cancelled = true;
    const set = workspaceListeners.get(businessId);
    if (set) {
      set.delete(load);
      if (set.size === 0) workspaceListeners.delete(businessId);
    }
  };
}

export async function fetchBusinessPlans(businessId: string): Promise<MembershipPlan[]> {
  const data = await apiFetch<WorkspaceResponse>(
    `/api/businesses/${encodeURIComponent(businessId)}/workspace`
  );
  return data.plans || [];
}

export async function fetchBusinessFacilities(businessId: string): Promise<AdditionalFacility[]> {
  const data = await apiFetch<WorkspaceResponse>(
    `/api/businesses/${encodeURIComponent(businessId)}/workspace`
  );
  return data.facilities || [];
}

// =========================================================
// WORKSPACE CRUD MUTATIONS
// =========================================================
export async function writeAuditLog(
  businessId: string,
  actor: { uid: string; email: string; name: string },
  action: string,
  module: string,
  details: string,
  targetId?: string
): Promise<void> {
  const id = generateSafeId('log');
  const payload: AuditLog = {
    id,
    businessId,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorName: actor.name,
    action: action.slice(0, 120),
    module: module.slice(0, 80),
    ...(targetId ? { targetId: targetId.slice(0, 128) } : {}),
    details: details.slice(0, 600),
    createdAt: new Date().toISOString(),
  };
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/auditLogs`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyWorkspaceChanged(businessId);
}

export async function createBusinessNotification(
  businessId: string,
  notif: Omit<BusinessNotification, 'id' | 'businessId' | 'read' | 'createdAt'>
): Promise<void> {
  const payload: BusinessNotification = {
    id: generateSafeId('notif'),
    businessId,
    ...notif,
    read: false,
    createdAt: new Date().toISOString(),
  };
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/notifications`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyWorkspaceChanged(businessId);
}

export async function markNotificationRead(
  businessId: string,
  notificationId: string
): Promise<void> {
  await apiFetch(
    `/api/businesses/${encodeURIComponent(businessId)}/notifications/${encodeURIComponent(
      notificationId
    )}/read`,
    { method: 'PATCH' }
  );
  notifyWorkspaceChanged(businessId);
}

export async function saveMember(
  businessId: string,
  member: Member,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/members`, {
    method: 'POST',
    body: JSON.stringify(member),
  });
  notifyWorkspaceChanged(businessId);
}

export async function removeMember(businessId: string, memberId: string): Promise<void> {
  await apiFetch(
    `/api/businesses/${encodeURIComponent(businessId)}/members/${encodeURIComponent(memberId)}`,
    { method: 'DELETE' }
  );
  notifyWorkspaceChanged(businessId);
}

export async function savePlan(
  businessId: string,
  plan: MembershipPlan,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/plans`, {
    method: 'POST',
    body: JSON.stringify(plan),
  });
  notifyWorkspaceChanged(businessId);
}

export async function removePlan(businessId: string, planId: string): Promise<void> {
  await apiFetch(
    `/api/businesses/${encodeURIComponent(businessId)}/plans/${encodeURIComponent(planId)}`,
    { method: 'DELETE' }
  );
  notifyWorkspaceChanged(businessId);
}

export async function saveFacility(
  businessId: string,
  facility: AdditionalFacility,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/facilities`, {
    method: 'POST',
    body: JSON.stringify(facility),
  });
  notifyWorkspaceChanged(businessId);
}

export async function removeFacility(businessId: string, facilityId: string): Promise<void> {
  await apiFetch(
    `/api/businesses/${encodeURIComponent(businessId)}/facilities/${encodeURIComponent(facilityId)}`,
    { method: 'DELETE' }
  );
  notifyWorkspaceChanged(businessId);
}

export async function savePayment(
  businessId: string,
  payment: Payment,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/payments`, {
    method: 'POST',
    body: JSON.stringify(payment),
  });
  notifyWorkspaceChanged(businessId);
}

export async function saveExpense(
  businessId: string,
  expense: Expense,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/expenses`, {
    method: 'POST',
    body: JSON.stringify(expense),
  });
  notifyWorkspaceChanged(businessId);
}

export async function removeExpense(businessId: string, expenseId: string): Promise<void> {
  await apiFetch(
    `/api/businesses/${encodeURIComponent(businessId)}/expenses/${encodeURIComponent(expenseId)}`,
    { method: 'DELETE' }
  );
  notifyWorkspaceChanged(businessId);
}

export async function saveStaffMember(
  business: Business,
  staff: StaffMember,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(business.id)}/staff`, {
    method: 'POST',
    body: JSON.stringify(staff),
  });
  notifyWorkspaceChanged(business.id);
}

export async function removeStaffMember(
  businessId: string,
  staffId: string,
  _uid?: string
): Promise<void> {
  await apiFetch(
    `/api/businesses/${encodeURIComponent(businessId)}/staff/${encodeURIComponent(staffId)}`,
    { method: 'DELETE' }
  );
  notifyWorkspaceChanged(businessId);
}

export async function saveWhatsAppMessage(
  businessId: string,
  msg: WhatsAppMessage
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/whatsappMessages`, {
    method: 'POST',
    body: JSON.stringify(msg),
  });
  notifyWorkspaceChanged(businessId);
}

export async function saveWhatsAppTemplate(
  businessId: string,
  tpl: WhatsAppTemplate,
  _isNew: boolean
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(businessId)}/whatsappTemplates`, {
    method: 'POST',
    body: JSON.stringify(tpl),
  });
  notifyWorkspaceChanged(businessId);
}

export async function saveBusinessProfileAndSettings(
  business: Business,
  settings: BusinessSettings
): Promise<void> {
  await apiFetch(`/api/businesses/${encodeURIComponent(business.id)}/profile`, {
    method: 'PUT',
    body: JSON.stringify({ business, settings }),
  });
  notifyBusinessesChanged();
  notifyWorkspaceChanged(business.id);
}

export async function restoreBusinessBackup(
  businessId: string,
  backup: {
    plans?: MembershipPlan[];
    members?: Member[];
    expenses?: Expense[];
  }
): Promise<number> {
  const res = await apiFetch<{ ok: boolean; restoredCount: number }>(
    `/api/businesses/${encodeURIComponent(businessId)}/restore`,
    {
      method: 'POST',
      body: JSON.stringify(backup),
    }
  );
  notifyWorkspaceChanged(businessId);
  return res.restoredCount || 0;
}

// =========================================================
// ANALYTICS HELPERS
// =========================================================
export function computeEffectiveMemberStatus(member: Member): 'active' | 'expired' | 'suspended' {
  if (member.status === 'suspended') return 'suspended';
  if (member.membershipExpiryDate && member.membershipExpiryDate < todayISO()) {
    return 'expired';
  }
  return 'active';
}

export interface FinancialSummary {
  grossVerifiedCollections: number;
  standaloneRefunds: number;
  markedRefundedTotal: number;
  netRevenue: number;
  totalExpenses: number;
  netProfit: number;
  todayCollection: number;
  monthRevenue: number;
  monthExpenses: number;
  pendingFeesTotal: number;
  revenueByMethod: Record<string, number>;
  expensesByCategory: Record<string, number>;
}

export function computeFinancialSummary(
  payments: Payment[],
  expenses: Expense[],
  members: Member[]
): FinancialSummary {
  const today = todayISO();
  const monthPrefix = today.slice(0, 7);

  let grossVerifiedCollections = 0;
  let standaloneRefunds = 0;
  let markedRefundedTotal = 0;
  let todayCollection = 0;
  let monthRevenue = 0;
  const revenueByMethod: Record<string, number> = {};

  for (const p of payments) {
    if (p.status === 'refunded') {
      markedRefundedTotal += p.netAmount;
      continue;
    }
    if (p.status !== 'verified') continue;

    if (p.paymentType === 'refund') {
      standaloneRefunds += p.netAmount;
      if (p.paidDate.startsWith(monthPrefix)) {
        monthRevenue -= p.netAmount;
      }
      continue;
    }

    grossVerifiedCollections += p.netAmount;
    if (p.paidDate === today) todayCollection += p.netAmount;
    if (p.paidDate.startsWith(monthPrefix)) monthRevenue += p.netAmount;

    revenueByMethod[p.method] = (revenueByMethod[p.method] || 0) + p.netAmount;
  }

  const netRevenue = Math.max(0, grossVerifiedCollections - standaloneRefunds);

  let totalExpenses = 0;
  let monthExpenses = 0;
  const expensesByCategory: Record<string, number> = {
    Rent: 0,
    Electricity: 0,
    Salary: 0,
    Maintenance: 0,
    Other: 0,
  };

  for (const e of expenses) {
    totalExpenses += e.amount;
    if (e.expenseDate.startsWith(monthPrefix)) monthExpenses += e.amount;
    expensesByCategory[e.category] = (expensesByCategory[e.category] || 0) + e.amount;
  }

  const pendingFeesTotal = members.reduce((sum, m) => sum + (Number(m.pendingAmount) || 0), 0);

  return {
    grossVerifiedCollections,
    standaloneRefunds,
    markedRefundedTotal,
    netRevenue,
    totalExpenses,
    netProfit: netRevenue - totalExpenses,
    todayCollection,
    monthRevenue,
    monthExpenses,
    pendingFeesTotal,
    revenueByMethod,
    expensesByCategory,
  };
}

export const ALL_MODULE_PERMISSIONS: StaffPermission[] = [
  'members',
  'plans',
  'finance',
  'expenses',
  'whatsapp',
  'reports',
  'staff',
  'settings',
];
