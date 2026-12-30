import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  DatabaseBackup,
  Download,
  Edit3,
  MessageSquare,
  Plus,
  RotateCcw,
  Shield,
  Trash2,
  Upload,
  UserCog,
  X,
} from 'lucide-react';
import type {
  AuditLog,
  Business,
  BusinessSettings,
  Expense,
  Member,
  MembershipPlan,
  Payment,
  StaffMember,
  StaffPermission,
  UserProfile,
  WhatsAppConnectionStatus,
} from '../types/erp';
import { ALL_PERMISSIONS } from '../types/erp';
import { apiFetch } from '../lib/authClient';
import { WhatsAppWebConnectionCard } from '../components/WhatsAppWebConnectionCard';
import { WHATSAPP_STATUS_LABELS } from '../lib/whatsappWebClient';
import {
  ADD_MEMBER_PLACEHOLDERS,
  DEFAULT_ADD_MEMBER_TEMPLATE,
  DEFAULT_FEE_COLLECTION_TEMPLATE,
  FEE_COLLECTION_PLACEHOLDERS,
  getAddMemberTemplate,
  getFeeCollectionTemplate,
  renderAddMemberMessage,
  renderFeeCollectionMessage,
} from '../lib/whatsappTemplates';
import {
  changePassword,
  computeEffectiveMemberStatus,
  computeFinancialSummary,
  removeStaffMember,
  restoreBusinessBackup,
  saveBusinessProfileAndSettings,
  saveExpense,
  saveStaffMember,
  writeAuditLog,
} from '../lib/erpService';
import {
  compressImageToDataUrl,
  formatCurrency,
  formatDateDisplay,
  generateSafeId,
  todayISO,
} from '../lib/formatters';
import { exportReportToPdf, exportTableToExcel } from '../lib/pdfGenerators';

interface Props {
  route: 'mgmt-staff' | 'mgmt-reports' | 'mgmt-settings';
  business: Business;
  settings: BusinessSettings | null;
  userProfile: UserProfile;
  isBusinessAdmin: boolean;
  members: Member[];
  plans: MembershipPlan[];
  payments: Payment[];
  expenses: Expense[];
  staff: StaffMember[];
  auditLogs: AuditLog[];
}

export const ManagementView: React.FC<Props> = ({
  route,
  business,
  settings,
  userProfile,
  isBusinessAdmin,
  members,
  plans,
  payments,
  expenses,
  staff,
  auditLogs,
}) => {
  // Staff modal state
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffMobile, setStaffMobile] = useState('');
  const [staffRole, setStaffRole] = useState<'admin' | 'employee'>('employee');
  const [staffDesignation, setStaffDesignation] = useState('');
  const [staffSalary, setStaffSalary] = useState('');
  const [staffJoinDate, setStaffJoinDate] = useState(todayISO());
  const [staffPermissions, setStaffPermissions] = useState<StaffPermission[]>(['members', 'finance']);
  const [staffStatus, setStaffStatus] = useState<'active' | 'inactive'>('active');
  const [staffSaving, setStaffSaving] = useState(false);

  // Reports filter state
  const [reportMonth, setReportMonth] = useState(todayISO().slice(0, 7));
  const [reportScope, setReportScope] = useState<'month' | 'year' | 'all'>('all');

  // Business Settings state
  const [bizForm, setBizForm] = useState<Business>(business);
  const [settingsForm, setSettingsForm] = useState<BusinessSettings>(
    settings || {
      businessId: business.id,
      paymentGatewayProvider: 'stripe',
      onlinePaymentsEnabled: true,
      addMemberWhatsappTemplate: DEFAULT_ADD_MEMBER_TEMPLATE,
      feeCollectionWhatsappTemplate: DEFAULT_FEE_COLLECTION_TEMPLATE,
      updatedAt: new Date().toISOString(),
    }
  );
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [integrationStatus, setIntegrationStatus] = useState<{
    whatsappMode: string;
    whatsappWebStatus: WhatsAppConnectionStatus;
    whatsappPhone: string | null;
    stripeConfigured: boolean;
    razorpayConfigured: boolean;
  } | null>(null);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  // Change password state
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setBizForm(business);
  }, [business]);

  useEffect(() => {
    if (settings) setSettingsForm(settings);
  }, [settings]);

  useEffect(() => {
    if (route === 'mgmt-settings') {
      apiFetch<{
        whatsappMode: string;
        whatsappWebStatus: WhatsAppConnectionStatus;
        whatsappPhone: string | null;
        stripeConfigured: boolean;
        razorpayConfigured: boolean;
      }>(`/api/integrations/status?businessId=${encodeURIComponent(business.id)}`)
        .then((d) => setIntegrationStatus(d))
        .catch(() => null);
    }
  }, [route, business.id]);

  const openStaffModal = (s?: StaffMember) => {
    if (s) {
      setEditingStaff(s);
      setStaffName(s.fullName);
      setStaffEmail(s.email);
      setStaffMobile(s.mobile);
      setStaffRole(s.role);
      setStaffDesignation(s.designation);
      setStaffSalary(String(s.monthlySalary));
      setStaffJoinDate(s.joinDate);
      setStaffPermissions(s.permissions);
      setStaffStatus(s.status);
    } else {
      setEditingStaff(null);
      setStaffName('');
      setStaffEmail('');
      setStaffMobile('');
      setStaffRole('employee');
      setStaffDesignation('Front Desk Executive');
      setStaffSalary('15000');
      setStaffJoinDate(todayISO());
      setStaffPermissions(['members', 'finance', 'whatsapp']);
      setStaffStatus('active');
    }
    setStaffModalOpen(true);
  };

  const togglePermission = (perm: StaffPermission) => {
    setStaffPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffSaving(true);
    const now = new Date().toISOString();
    try {
      const record: StaffMember = {
        id: editingStaff?.id || generateSafeId('stf'),
        businessId: business.id,
        ...(editingStaff?.uid ? { uid: editingStaff.uid } : {}),
        fullName: staffName.trim(),
        email: staffEmail.trim().toLowerCase(),
        mobile: staffMobile.trim(),
        role: staffRole,
        designation: staffDesignation.trim() || 'Staff',
        monthlySalary: Math.max(0, Number(staffSalary) || 0),
        joinDate: staffJoinDate,
        status: staffStatus,
        permissions: staffRole === 'admin' ? ALL_PERMISSIONS.map((p) => p.key) : staffPermissions,
        ...(editingStaff?.lastSalaryPaidDate ? { lastSalaryPaidDate: editingStaff.lastSalaryPaidDate } : {}),
        createdAt: editingStaff?.createdAt || now,
        updatedAt: now,
      };
      await saveStaffMember(business, record, !editingStaff);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        editingStaff ? 'STAFF_UPDATED' : 'STAFF_ADDED',
        'Staff Management',
        `${record.fullName} (${record.role}) - ${record.email}`,
        record.id
      );
      setStaffModalOpen(false);
    } finally {
      setStaffSaving(false);
    }
  };

  const handleRecordSalaryExpense = async (s: StaffMember) => {
    if (!isBusinessAdmin) return;
    const now = new Date().toISOString();
    const today = todayISO();
    await saveExpense(
      business.id,
      {
        id: generateSafeId('exp'),
        businessId: business.id,
        title: `Salary Payout - ${s.fullName}`,
        category: 'Salary',
        amount: s.monthlySalary,
        expenseDate: today,
        paymentMethod: 'bank_transfer',
        vendor: s.fullName,
        notes: `${s.designation} monthly salary`,
        recordedByUid: userProfile.uid,
        recordedByName: userProfile.displayName,
        createdAt: now,
        updatedAt: now,
      },
      true
    );
    await saveStaffMember(business, { ...s, lastSalaryPaidDate: today, updatedAt: now }, false);
    await writeAuditLog(
      business.id,
      { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
      'SALARY_PAID',
      'Staff Management',
      `Recorded salary expense of ${formatCurrency(s.monthlySalary, business.currency)} for ${s.fullName}`,
      s.id
    );
  };

  // =========================================================
  // ROUTE: STAFF MANAGEMENT
  // =========================================================
  if (route === 'mgmt-staff') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Staff & Permissions Management
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Manage Admin & Employee accounts, role permissions, salaries, and activity logs
            </p>
          </div>
          {isBusinessAdmin && (
            <button
              type="button"
              onClick={() => openStaffModal()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
            >
              <Plus className="w-4 h-4" />
              Add Staff Member
            </button>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {staff.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No staff profiles added yet for {business.name}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 font-medium">Staff Member</th>
                    <th className="py-3 px-4 font-medium">Role & Designation</th>
                    <th className="py-3 px-4 font-medium">Permissions</th>
                    <th className="py-3 px-4 font-medium text-right">Monthly Salary</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {staff.map((s) => (
                    <tr key={s.id}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{s.fullName}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.email} · {s.mobile}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium capitalize text-slate-900 dark:text-white">
                          {s.role} · {s.designation}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Joined {formatDateDisplay(s.joinDate)} · {s.status}
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-xs text-slate-600 dark:text-slate-300">
                        {s.permissions.join(', ')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(s.monthlySalary, business.currency)}
                        </div>
                        {s.lastSalaryPaidDate && (
                          <div className="text-[11px] text-emerald-600">
                            Last paid {formatDateDisplay(s.lastSalaryPaidDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isBusinessAdmin && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRecordSalaryExpense(s)}
                              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium"
                            >
                              Pay Salary
                            </button>
                            <button
                              type="button"
                              onClick={() => openStaffModal(s)}
                              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeStaffMember(business.id, s.id, s.uid)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Recent Activity Logs */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Staff Activity Logs
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {auditLogs.slice(0, 25).map((log) => (
              <div key={log.id} className="px-5 py-2.5 flex items-center justify-between gap-4 text-xs">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-white">{log.actorName}</span>{' '}
                  <span className="text-slate-500">({log.module})</span> — {log.details}
                </div>
                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                  {formatDateDisplay(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {staffModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingStaff ? 'Edit Staff Profile' : 'Add Staff Member'}
                </h2>
                <button type="button" onClick={() => setStaffModalOpen(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <form onSubmit={handleSaveStaff} className="p-6 space-y-4 overflow-y-auto">
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={staffName}
                      onChange={(e) => setStaffName(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Staff Email *</label>
                    <input
                      type="email"
                      required
                      value={staffEmail}
                      onChange={(e) => setStaffEmail(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Mobile *</label>
                    <input
                      type="text"
                      required
                      value={staffMobile}
                      onChange={(e) => setStaffMobile(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Access Role</label>
                    <select
                      value={staffRole}
                      onChange={(e) => setStaffRole(e.target.value as 'admin' | 'employee')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="employee">Employee</option>
                      <option value="admin">Business Admin</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Designation</label>
                    <input
                      type="text"
                      value={staffDesignation}
                      onChange={(e) => setStaffDesignation(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Monthly Salary ({business.currency})</label>
                    <input
                      type="number"
                      min={0}
                      value={staffSalary}
                      onChange={(e) => setStaffSalary(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Join Date</label>
                    <input
                      type="date"
                      value={staffJoinDate}
                      onChange={(e) => setStaffJoinDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                {staffRole === 'employee' && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-xs font-semibold">Module Permissions</div>
                    <div className="grid grid-cols-2 gap-2">
                      {ALL_PERMISSIONS.map((p) => (
                        <label key={p.key} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={staffPermissions.includes(p.key)}
                            onChange={() => togglePermission(p.key)}
                          />
                          {p.label}
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setStaffModalOpen(false)}
                    className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={staffSaving}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                  >
                    {staffSaving ? 'Saving...' : 'Save Staff'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================
  // ROUTE: REPORTS & ANALYTICS
  // =========================================================
  if (route === 'mgmt-reports') {
    const prefix =
      reportScope === 'month' ? reportMonth : reportScope === 'year' ? reportMonth.slice(0, 4) : '';
    const scopedMembers = prefix
      ? members.filter((m) => m.registrationDate.startsWith(prefix))
      : members;
    const scopedPayments = prefix
      ? payments.filter((p) => p.paidDate.startsWith(prefix))
      : payments;
    const scopedExpenses = prefix
      ? expenses.filter((e) => e.expenseDate.startsWith(prefix))
      : expenses;
    const scopedSummary = computeFinancialSummary(scopedPayments, scopedExpenses, members);

    const activeCount = members.filter((m) => computeEffectiveMemberStatus(m) === 'active').length;
    const expiredCount = members.filter((m) => computeEffectiveMemberStatus(m) === 'expired').length;
    const dueMembers = members.filter((m) => m.pendingAmount > 0);

    const reportCards = [
      {
        title: 'Member Directory & Registration Report',
        subtitle: `${scopedMembers.length} registrations (${activeCount} active, ${expiredCount} expired)`,
        onPdf: () =>
          exportReportToPdf(
            'Member Report',
            business.name,
            ['Code', 'Name', 'Mobile', 'Plan', 'Expiry', 'Status', 'Pending'],
            scopedMembers.map((m) => [
              m.memberCode,
              m.fullName,
              m.mobile,
              m.planName,
              m.membershipExpiryDate,
              computeEffectiveMemberStatus(m),
              m.pendingAmount,
            ])
          ),
        onExcel: () =>
          exportTableToExcel(
            `${business.name}_Members_Report`,
            'Members',
            scopedMembers.map((m) => ({
              Member_ID: m.memberCode,
              Full_Name: m.fullName,
              Mobile: m.mobile,
              Plan: m.planName,
              Registration_Date: m.registrationDate,
              Start_Date: m.membershipStartDate,
              Expiry_Date: m.membershipExpiryDate,
              Status: computeEffectiveMemberStatus(m),
              Amount_Paid: m.amountPaid,
              Pending_Fee: m.pendingAmount,
            }))
          ),
      },
      {
        title: 'Pending Fee & Dues Report',
        subtitle: `${dueMembers.length} accounts · ${formatCurrency(scopedSummary.pendingFeesTotal, business.currency)} total due`,
        onPdf: () =>
          exportReportToPdf(
            'Pending Fee Report',
            business.name,
            ['Code', 'Name', 'Mobile', 'Plan', 'Plan Fee', 'Paid', 'Pending Due'],
            dueMembers.map((m) => [
              m.memberCode,
              m.fullName,
              m.mobile,
              m.planName,
              m.planFee,
              m.amountPaid,
              m.pendingAmount,
            ])
          ),
        onExcel: () =>
          exportTableToExcel(
            `${business.name}_Pending_Fees`,
            'Pending Fees',
            dueMembers.map((m) => ({
              Member_ID: m.memberCode,
              Name: m.fullName,
              Mobile: m.mobile,
              Plan: m.planName,
              Plan_Fee: m.planFee,
              Paid: m.amountPaid,
              Pending_Due: m.pendingAmount,
            }))
          ),
      },
      {
        title: 'Revenue & Payment Method Report',
        subtitle: `Net verified revenue: ${formatCurrency(scopedSummary.netRevenue, business.currency)}`,
        onPdf: () =>
          exportReportToPdf(
            'Revenue & Payment Methods',
            business.name,
            ['Receipt #', 'Date', 'Member', 'Channel', 'Method', 'Status', 'Net Amount'],
            scopedPayments.map((p) => [
              p.receiptNumber,
              p.paidDate,
              p.memberName,
              p.channel,
              p.method,
              p.status,
              p.netAmount,
            ])
          ),
        onExcel: () =>
          exportTableToExcel(
            `${business.name}_Revenue_Report`,
            'Revenue',
            scopedPayments.map((p) => ({
              Receipt: p.receiptNumber,
              Date: p.paidDate,
              Member: p.memberName,
              Channel: p.channel,
              Method: p.method,
              Status: p.status,
              Amount: p.amount,
              Discount: p.discount,
              Net_Amount: p.netAmount,
            }))
          ),
      },
      {
        title: 'Expense & Profit & Loss Report',
        subtitle: `Expenses: ${formatCurrency(scopedSummary.totalExpenses, business.currency)} · Net Profit: ${formatCurrency(scopedSummary.netProfit, business.currency)}`,
        onPdf: () =>
          exportReportToPdf(
            'Expense & P&L Report',
            business.name,
            ['Date', 'Category', 'Title', 'Method', 'Vendor', 'Amount'],
            scopedExpenses.map((e) => [
              e.expenseDate,
              e.category,
              e.title,
              e.paymentMethod,
              e.vendor || '-',
              e.amount,
            ]),
            [
              `Verified Revenue: ${formatCurrency(scopedSummary.netRevenue, business.currency)}`,
              `Total Expenses: ${formatCurrency(scopedSummary.totalExpenses, business.currency)}`,
              `Net Profit: ${formatCurrency(scopedSummary.netProfit, business.currency)}`,
            ]
          ),
        onExcel: () =>
          exportTableToExcel(
            `${business.name}_Expenses_PnL`,
            'Expenses',
            scopedExpenses.map((e) => ({
              Date: e.expenseDate,
              Category: e.category,
              Title: e.title,
              Method: e.paymentMethod,
              Vendor: e.vendor || '',
              Amount: e.amount,
            }))
          ),
      },
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Reports & Analytics Exports
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Export verified Member, Dues, Revenue, Expense, Payment Method, and P&L reports to PDF & Excel
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={reportScope}
              onChange={(e) => setReportScope(e.target.value as typeof reportScope)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="all">All-Time</option>
              <option value="year">Selected Year</option>
              <option value="month">Selected Month</option>
            </select>
            {reportScope !== 'all' && (
              <input
                type="month"
                value={reportMonth}
                onChange={(e) => setReportMonth(e.target.value)}
                className="px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reportCards.map((rc) => (
            <div
              key={rc.title}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{rc.title}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{rc.subtitle}</p>
              </div>
              <div className="flex items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={rc.onPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export PDF
                </button>
                <button
                  type="button"
                  onClick={rc.onExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Excel (.xlsx)
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // =========================================================
  // ROUTE: BUSINESS SETTINGS & SECURITY
  // =========================================================
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageToDataUrl(file, 220, 75000);
    setBizForm((prev) => ({ ...prev, logoDataUrl: compressed }));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBusinessAdmin) return;
    setSettingsSaving(true);
    setSettingsMsg(null);
    try {
      await saveBusinessProfileAndSettings(bizForm, settingsForm);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'SETTINGS_UPDATED',
        'Business Settings',
        `Updated business profile, receipt, WhatsApp, and payment settings`,
        business.id
      );
      setSettingsMsg('Business profile & settings saved.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleDownloadBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      business: bizForm,
      settings: settingsForm,
      plans,
      members,
      payments,
      expenses,
      staff,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${business.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_backup_${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isBusinessAdmin) return;
    setRestoreMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        plans?: MembershipPlan[];
        members?: Member[];
        expenses?: Expense[];
      };
      const restoredCount = await restoreBusinessBackup(business.id, parsed);
      setRestoreMsg(`Restored ${restoredCount} records into ${business.name}.`);
    } catch (err) {
      setRestoreMsg(err instanceof Error ? err.message : 'Invalid JSON backup file.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword.length < 6) {
      setPwMsg({ type: 'err', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwMsg({ type: 'err', text: 'New passwords do not match.' });
      return;
    }
    setPwSaving(true);
    try {
      await changePassword(curPassword, newPassword);
      setCurPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwMsg({ type: 'ok', text: 'Password updated successfully.' });
    } catch (err) {
      setPwMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update password.',
      });
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          Business Settings & Security
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Configure profile, receipts, membership grace rules, WhatsApp, gateways, and database backups
        </p>
      </div>

      {settingsMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {settingsMsg}
        </div>
      )}

      {/* WhatsApp Integration (WhatsApp Web QR - Isolated Per Business) */}
      <WhatsAppWebConnectionCard
        business={business}
        userProfile={userProfile}
        isBusinessAdmin={isBusinessAdmin}
      />

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Profile & Logo */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Business Profile & Contact Details
          </h2>
          <div className="flex flex-col sm:flex-row gap-5 items-start">
            <div className="space-y-2 shrink-0">
              <div className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center">
                {bizForm.logoDataUrl ? (
                  <img
                    src={bizForm.logoDataUrl}
                    alt="Business Logo"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xs text-slate-400">Logo</span>
                )}
              </div>
              {isBusinessAdmin && (
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer">
                  <Upload className="w-3 h-3" />
                  Upload Logo
                  <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 w-full">
              <div>
                <label className="block text-xs font-medium mb-1">Business Name</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={bizForm.name}
                  onChange={(e) => setBizForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Phone</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={bizForm.phone || ''}
                  onChange={(e) => setBizForm((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Contact Email</label>
                <input
                  type="email"
                  disabled={!isBusinessAdmin}
                  value={bizForm.email || ''}
                  onChange={(e) => setBizForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Tax / Registration ID</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={bizForm.taxId || ''}
                  onChange={(e) => setBizForm((p) => ({ ...p, taxId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Address</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={bizForm.address || ''}
                  onChange={(e) => setBizForm((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Receipt & Membership Rules */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Receipt Customization & Prefixes
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Member ID Prefix</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={bizForm.memberIdPrefix || ''}
                  onChange={(e) => setBizForm((p) => ({ ...p, memberIdPrefix: e.target.value }))}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Receipt Prefix</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={bizForm.receiptPrefix || ''}
                  onChange={(e) => setBizForm((p) => ({ ...p, receiptPrefix: e.target.value }))}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Receipt Footer Note</label>
              <input
                type="text"
                disabled={!isBusinessAdmin}
                value={settingsForm.receiptFooter || ''}
                onChange={(e) => setSettingsForm((p) => ({ ...p, receiptFooter: e.target.value }))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex items-center gap-5 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settingsForm.receiptShowLogo !== false}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, receiptShowLogo: e.target.checked }))
                  }
                />
                Show Logo on PDF
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settingsForm.receiptShowAddress !== false}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, receiptShowAddress: e.target.checked }))
                  }
                />
                Show Address on PDF
              </label>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              WhatsApp & Payment Gateway Settings
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Default Country Code</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={settingsForm.whatsappCountryCode || '+91'}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, whatsappCountryCode: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Expiry Reminder (Days)</label>
                <input
                  type="number"
                  disabled={!isBusinessAdmin}
                  value={settingsForm.reminderDaysBeforeExpiry ?? 5}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      reminderDaysBeforeExpiry: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Payment Gateway</label>
                <select
                  disabled={!isBusinessAdmin}
                  value={settingsForm.paymentGatewayProvider}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      paymentGatewayProvider: e.target.value as BusinessSettings['paymentGatewayProvider'],
                    }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="stripe">Stripe Checkout</option>
                  <option value="razorpay">Razorpay Payment Links</option>
                  <option value="manual_only">Manual Only</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">UPI VPA (Optional)</label>
                <input
                  type="text"
                  disabled={!isBusinessAdmin}
                  value={settingsForm.upiVpa || ''}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, upiVpa: e.target.value }))}
                  placeholder="merchant@upi"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            {integrationStatus && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                <div>Integration Status:</div>
                <div className="font-mono">
                  WhatsApp Web QR:{' '}
                  {WHATSAPP_STATUS_LABELS[integrationStatus.whatsappWebStatus] ||
                    integrationStatus.whatsappWebStatus}
                  {integrationStatus.whatsappPhone ? ` (${integrationStatus.whatsappPhone})` : ''} · Stripe:{' '}
                  {integrationStatus.stripeConfigured ? 'Configured' : 'Not set'} · Razorpay:{' '}
                  {integrationStatus.razorpayConfigured ? 'Configured' : 'Not set'}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* WhatsApp Message Templates (Add Member & Fee Collection) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <MessageSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  WhatsApp Message Templates
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Customize the messages sent when the owner opts in during Add Member or Fee Collection
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Add Member Template */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-900 dark:text-white">
                  Add Member Template
                </label>
                {isBusinessAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsForm((p) => ({
                        ...p,
                        addMemberWhatsappTemplate: DEFAULT_ADD_MEMBER_TEMPLATE,
                      }))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Default
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                disabled={!isBusinessAdmin}
                maxLength={1500}
                value={settingsForm.addMemberWhatsappTemplate ?? DEFAULT_ADD_MEMBER_TEMPLATE}
                onChange={(e) =>
                  setSettingsForm((p) => ({ ...p, addMemberWhatsappTemplate: e.target.value }))
                }
                placeholder={DEFAULT_ADD_MEMBER_TEMPLATE}
                className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap gap-1.5">
                {ADD_MEMBER_PLACEHOLDERS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    disabled={!isBusinessAdmin}
                    onClick={() =>
                      setSettingsForm((p) => {
                        const current =
                          p.addMemberWhatsappTemplate ?? DEFAULT_ADD_MEMBER_TEMPLATE;
                        return {
                          ...p,
                          addMemberWhatsappTemplate: current
                            ? `${current}${current.endsWith(' ') ? '' : ' '}${token}`
                            : token,
                        };
                      })
                    }
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300 hover:border-blue-500 disabled:opacity-50"
                  >
                    {token}
                  </button>
                ))}
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-[10px] font-semibold tracking-wider text-slate-400">
                  SAMPLE PREVIEW
                </div>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {renderAddMemberMessage(
                    getAddMemberTemplate(settingsForm),
                    bizForm,
                    {
                      fullName: 'Aarav Sharma',
                      memberCode: `${bizForm.memberIdPrefix || 'MEM'}-0001`,
                      planName: 'Monthly Plan',
                      membershipStartDate: todayISO(),
                      membershipExpiryDate: todayISO(),
                      planFee: 1500,
                      amountPaid: 1000,
                      pendingAmount: 500,
                    }
                  )}
                </p>
              </div>
            </div>

            {/* Fee Collection Template */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-900 dark:text-white">
                  Fee Collection Template
                </label>
                {isBusinessAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsForm((p) => ({
                        ...p,
                        feeCollectionWhatsappTemplate: DEFAULT_FEE_COLLECTION_TEMPLATE,
                      }))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Default
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                disabled={!isBusinessAdmin}
                maxLength={1500}
                value={
                  settingsForm.feeCollectionWhatsappTemplate ?? DEFAULT_FEE_COLLECTION_TEMPLATE
                }
                onChange={(e) =>
                  setSettingsForm((p) => ({
                    ...p,
                    feeCollectionWhatsappTemplate: e.target.value,
                  }))
                }
                placeholder={DEFAULT_FEE_COLLECTION_TEMPLATE}
                className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap gap-1.5">
                {FEE_COLLECTION_PLACEHOLDERS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    disabled={!isBusinessAdmin}
                    onClick={() =>
                      setSettingsForm((p) => {
                        const current =
                          p.feeCollectionWhatsappTemplate ?? DEFAULT_FEE_COLLECTION_TEMPLATE;
                        return {
                          ...p,
                          feeCollectionWhatsappTemplate: current
                            ? `${current}${current.endsWith(' ') ? '' : ' '}${token}`
                            : token,
                        };
                      })
                    }
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300 hover:border-blue-500 disabled:opacity-50"
                  >
                    {token}
                  </button>
                ))}
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-[10px] font-semibold tracking-wider text-slate-400">
                  SAMPLE PREVIEW
                </div>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {renderFeeCollectionMessage(
                    getFeeCollectionTemplate(settingsForm),
                    bizForm,
                    {
                      fullName: 'Aarav Sharma',
                      memberCode: `${bizForm.memberIdPrefix || 'MEM'}-0001`,
                      planName: 'Monthly Plan',
                    },
                    {
                      receiptNumber: `${bizForm.receiptPrefix || 'RCP'}-1001`,
                      netAmount: 1000,
                      discount: 0,
                      dueAmountAfter: 500,
                      method: 'upi',
                      paidDate: todayISO(),
                      paymentLinkUrl: '',
                    }
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>

        {isBusinessAdmin && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={settingsSaving}
              className="px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500"
            >
              {settingsSaving ? 'Saving Settings...' : 'Save Business Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Database Backup & Restore + Security */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <DatabaseBackup className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Database Backup & Restore
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Export an encrypted-transport JSON snapshot of this business&apos;s isolated database records or restore records from a backup file.
          </p>
          {restoreMsg && (
            <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-700 dark:text-blue-300">
              {restoreMsg}
            </div>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Download JSON Backup
            </button>
            {isBusinessAdmin && (
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Restore from Backup
                <input type="file" accept="application/json" onChange={handleRestoreBackup} className="hidden" />
              </label>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Authentication & Password Management
            </h2>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
            <div className="flex items-center gap-2">
              <UserCog className="w-3.5 h-3.5 text-slate-400" />
              Signed in as <strong className="font-mono">{userProfile.username}</strong> ({userProfile.role.replace('_', ' ')})
            </div>
            <div>
              Tenant-isolated session backed by hashed username &amp; password authentication.
            </div>
          </div>

          <form onSubmit={handleChangePassword} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            {pwMsg && (
              <div
                className={`p-2 rounded-lg text-[11px] ${
                  pwMsg.type === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                }`}
              >
                {pwMsg.text}
              </div>
            )}
            <input
              type="password"
              required
              autoComplete="current-password"
              value={curPassword}
              onChange={(e) => setCurPassword(e.target.value)}
              placeholder="Current password"
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password"
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Confirm new"
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              disabled={pwSaving}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-60"
            >
              {pwSaving ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>

      {/* Immutable Audit Trail */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Immutable Security & Audit Logs ({auditLogs.length})
          </h2>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
          {auditLogs.map((log) => (
            <div key={log.id} className="px-5 py-2.5 flex items-center justify-between gap-4 text-xs">
              <div>
                <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                  {log.action}
                </span>{' '}
                · <span className="font-medium text-slate-900 dark:text-white">{log.actorEmail}</span> —{' '}
                <span className="text-slate-600 dark:text-slate-300">{log.details}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400 shrink-0">
                {formatDateDisplay(log.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
