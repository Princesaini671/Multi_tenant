export type BusinessCategoryId = 'library' | 'gym' | string;

export type UserRole = 'super_admin' | 'admin' | 'employee';

export type StaffPermission =
  | 'members'
  | 'plans'
  | 'finance'
  | 'expenses'
  | 'whatsapp'
  | 'reports'
  | 'staff'
  | 'settings';

export const ALL_PERMISSIONS: { key: StaffPermission; label: string; description: string }[] = [
  { key: 'members', label: 'Members Directory', description: 'Add, edit, renew, and view members & ID cards' },
  { key: 'plans', label: 'Membership Plans', description: 'Create and modify pricing tiers' },
  { key: 'finance', label: 'Fee Collection & Ledger', description: 'Record payments, issue receipts, manage dues' },
  { key: 'expenses', label: 'Expense Tracking', description: 'Log and review operating expenses' },
  { key: 'whatsapp', label: 'WhatsApp Reminders', description: 'Send reminders and manage templates' },
  { key: 'reports', label: 'Reports & Exports', description: 'Generate PDF and Excel analytics reports' },
  { key: 'staff', label: 'Staff & Payroll', description: 'Manage staff roles and salary records' },
  { key: 'settings', label: 'Business Settings', description: 'Configure receipts, gateways, and backups' },
];

export const FIELD_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  maxIdLen: 128,
  maxNameLen: 160,
  maxMobileLen: 24,
  maxAddressLen: 400,
  maxNotesLen: 600,
  maxPhotoDataUrlLen: 120000,
  maxWhatsappBodyLen: 1500,
} as const;

export interface UserProfile {
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  businessId?: string;
  businessName?: string;
  activeBusinessId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerAccount {
  id: string;
  username: string;
  displayName: string;
  email: string;
  mobile?: string;
  role: 'admin' | 'employee';
  businessId: string;
  businessName?: string;
  status: 'active' | 'disabled';
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminBusinessSummary {
  business: Business;
  memberCount: number;
  activeMemberCount: number;
  expiredMemberCount: number;
  customerCount: number;
  verifiedRevenue: number;
  totalExpenses: number;
  netProfit: number;
  pendingFees: number;
}

export interface SuperAdminOverview {
  totalBusinesses: number;
  activeBusinesses: number;
  suspendedBusinesses: number;
  totalCustomers: number;
  totalMembers: number;
  totalRevenue: number;
  totalExpenses: number;
  totalNetProfit: number;
  categoryCounts: Record<string, number>;
  businesses: SuperAdminBusinessSummary[];
}

export interface UserBusinessMembership {
  businessId: string;
  businessName: string;
  category: BusinessCategoryId;
  role: 'admin' | 'employee';
  grantedAt: string;
}

export interface Business {
  id: string;
  name: string;
  category: BusinessCategoryId;
  status: 'active' | 'suspended';
  ownerUid: string;
  ownerEmail: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  taxId?: string;
  currency: string;
  logoDataUrl?: string;
  memberIdPrefix?: string;
  receiptPrefix?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessAccess {
  uid: string;
  email: string;
  role: 'admin' | 'employee';
  permissions: StaffPermission[];
  active: boolean;
  updatedAt: string;
}

export interface BusinessSettings {
  businessId: string;
  receiptHeader?: string;
  receiptFooter?: string;
  receiptShowLogo?: boolean;
  receiptShowAddress?: boolean;
  autoExpireGraceDays?: number;
  reminderDaysBeforeExpiry?: number;
  reminderDaysBeforeDue?: number;
  overdueReminderIntervalDays?: number;
  autoSendPaymentReceiptWhatsApp?: boolean;
  whatsappRequireConsent?: boolean;
  whatsappCountryCode?: string;
  whatsappSenderDisplay?: string;
  addMemberWhatsappTemplate?: string;
  feeCollectionWhatsappTemplate?: string;
  paymentGatewayProvider: 'stripe' | 'razorpay' | 'manual_only';
  onlinePaymentsEnabled: boolean;
  convenienceFeePercent?: number;
  paymentLinkExpiryHours?: number;
  upiVpa?: string;
  bankAccountSummary?: string;
  totalSeats?: number;
  seatPrefix?: string;
  updatedAt: string;
}

export interface Member {
  id: string;
  businessId: string;
  memberCode: string;
  fullName: string;
  mobile: string;
  email?: string;
  address?: string;
  photoDataUrl?: string;
  registrationDate: string;
  planId: string;
  planName: string;
  membershipStartDate: string;
  membershipExpiryDate: string;
  status: 'active' | 'expired' | 'suspended';
  paymentStatus: 'paid' | 'partial' | 'pending' | 'overdue';
  planFee: number;
  amountPaid: number;
  pendingAmount: number;
  whatsappConsent: boolean;
  facilities?: SelectedFacility[];
  facilitiesFee?: number;
  notes?: string;
  categoryData?: Record<string, string>;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export type PlanBillingCycle = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly' | 'custom';

export interface MembershipPlan {
  id: string;
  businessId: string;
  name: string;
  billingCycle: PlanBillingCycle;
  durationDays: number;
  price: number;
  description?: string;
  features?: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdditionalFacility {
  id: string;
  businessId: string;
  name: string;
  price: number;
  description?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SelectedFacility {
  facilityId: string;
  name: string;
  price: number;
}

export type PaymentType = 'membership_fee' | 'renewal' | 'upgrade' | 'partial_settlement' | 'refund';
export type PaymentChannel = 'manual' | 'online';
export type PaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'payment_link' | 'card' | 'netbanking';
export type PaymentStatus = 'pending' | 'verified' | 'failed' | 'refunded';

export interface Payment {
  id: string;
  businessId: string;
  receiptNumber: string;
  memberId: string;
  memberCode?: string;
  memberName: string;
  memberMobile?: string;
  planId?: string;
  planName?: string;
  facilities?: SelectedFacility[];
  facilitiesFee?: number;
  paymentType: PaymentType;
  channel: PaymentChannel;
  method: PaymentMethod;
  amount: number;
  discount: number;
  netAmount: number;
  status: PaymentStatus;
  isPartial: boolean;
  dueAmountAfter: number;
  gatewayProvider?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  gatewaySignature?: string;
  paymentLinkUrl?: string;
  recordedByUid: string;
  recordedByName: string;
  verifiedAt?: string;
  paidDate: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type ExpenseCategory = 'Rent' | 'Electricity' | 'Salary' | 'Maintenance' | 'Other';

export interface Expense {
  id: string;
  businessId: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  expenseDate: string;
  paymentMethod: 'cash' | 'upi' | 'bank_transfer' | 'card';
  vendor?: string;
  referenceNumber?: string;
  notes?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffMember {
  id: string;
  businessId: string;
  uid?: string;
  fullName: string;
  email: string;
  mobile: string;
  role: 'admin' | 'employee';
  designation: string;
  monthlySalary: number;
  joinDate: string;
  status: 'active' | 'inactive';
  permissions: StaffPermission[];
  lastSalaryPaidDate?: string;
  createdAt: string;
  updatedAt: string;
}

export type WhatsAppMessageType =
  | 'fee_due'
  | 'expiry_reminder'
  | 'overdue_alert'
  | 'renewal_confirmation'
  | 'payment_confirmation'
  | 'custom';

export interface WhatsAppMessage {
  id: string;
  businessId: string;
  memberId: string;
  memberName: string;
  mobile: string;
  messageType: WhatsAppMessageType;
  templateName?: string;
  body: string;
  deliveryStatus: 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  providerMessageId?: string;
  providerMode?: string;
  errorMessage?: string;
  consentVerified: boolean;
  sentByUid: string;
  createdAt: string;
  updatedAt: string;
}

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'initializing'
  | 'waiting_for_qr'
  | 'authenticating'
  | 'connected'
  | 'connection_lost'
  | 'reconnecting';

export interface WhatsAppSessionSnapshot {
  businessId: string;
  status: WhatsAppConnectionStatus;
  phoneNumber: string | null;
  displayName: string | null;
  qrDataUrl: string | null;
  qrUpdatedAt: string | null;
  connectedAt: string | null;
  lastError: string | null;
  hasSavedSession: boolean;
  reconnectAttempt: number;
  updatedAt: string;
}

export interface WhatsAppTemplate {
  id: string;
  businessId: string;
  name: string;
  messageType: WhatsAppMessageType;
  content: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessNotification {
  id: string;
  businessId: string;
  type: 'expiry' | 'fee_due' | 'payment_confirmation' | 'new_member' | 'business_alert' | 'whatsapp';
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical' | 'success';
  relatedEntityId?: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  businessId: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  action: string;
  module: string;
  targetId?: string;
  details: string;
  createdAt: string;
}

export interface StaffInvite {
  id: string;
  businessId: string;
  businessName: string;
  category: BusinessCategoryId;
  staffId: string;
  email: string;
  role: 'admin' | 'employee';
  permissions: StaffPermission[];
  claimed: boolean;
  createdAt: string;
}

export type SidebarRoute =
  | 'dashboard'
  | 'library-seats'
  | 'members-add'
  | 'members-view'
  | 'members-plans'
  | 'members-facilities'
  | 'members-expired'
  | 'finance-collect'
  | 'finance-history'
  | 'finance-pending'
  | 'finance-revenue'
  | 'finance-expenses'
  | 'finance-pnl'
  | 'comm-whatsapp'
  | 'comm-notifications'
  | 'mgmt-staff'
  | 'mgmt-reports'
  | 'mgmt-settings';
