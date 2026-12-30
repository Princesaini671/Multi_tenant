import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Building2,
  CheckCircle2,
  Dumbbell,
  Edit3,
  KeyRound,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Business,
  CustomerAccount,
  SuperAdminOverview,
  UserProfile,
} from '../types/erp';
import {
  createCustomerAccount,
  deleteBusinessAdmin,
  deleteCustomerAccount,
  fetchAdminOverview,
  fetchCustomerAccounts,
  updateBusinessAdmin,
  updateCustomerAccount,
} from '../lib/erpService';
import { formatCurrency, formatDateDisplay } from '../lib/formatters';
import { getCategoryDefinition } from '../config/businessCategories';

type AdminTab = 'overview' | 'businesses' | 'customers';

interface Props {
  userProfile: UserProfile;
  onOpenBusiness: (businessId: string) => void;
  onOpenCreateBusiness: () => void;
  refreshTrigger?: number;
}

export const SuperAdminPanel: React.FC<Props> = ({
  userProfile,
  onOpenBusiness,
  onOpenCreateBusiness,
  refreshTrigger = 0,
}) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<SuperAdminOverview | null>(null);
  const [customers, setCustomers] = useState<CustomerAccount[]>([]);

  // Filters
  const [bizSearch, setBizSearch] = useState('');
  const [bizStatusFilter, setBizStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [custSearch, setCustSearch] = useState('');
  const [custBizFilter, setCustBizFilter] = useState<string>('all');

  // Edit Business modal
  const [editingBiz, setEditingBiz] = useState<Business | null>(null);
  const [editBizName, setEditBizName] = useState('');
  const [editBizPhone, setEditBizPhone] = useState('');
  const [editBizEmail, setEditBizEmail] = useState('');
  const [editBizCity, setEditBizCity] = useState('');
  const [editBizCurrency, setEditBizCurrency] = useState('INR');
  const [savingBiz, setSavingBiz] = useState(false);

  // Confirm delete business modal
  const [deletingBiz, setDeletingBiz] = useState<Business | null>(null);

  // Create Customer modal
  const [createCustOpen, setCreateCustOpen] = useState(false);
  const [custUsername, setCustUsername] = useState('');
  const [custPassword, setCustPassword] = useState('');
  const [custDisplayName, setCustDisplayName] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custMobile, setCustMobile] = useState('');
  const [custRole, setCustRole] = useState<'admin' | 'employee'>('admin');
  const [custBusinessId, setCustBusinessId] = useState('');
  const [savingCust, setSavingCust] = useState(false);

  // Edit / Reset password Customer modal
  const [resettingCust, setResettingCust] = useState<CustomerAccount | null>(null);
  const [newCustPassword, setNewCustPassword] = useState('');
  const [editCustBusinessId, setEditCustBusinessId] = useState('');
  const [editCustRole, setEditCustRole] = useState<'admin' | 'employee'>('admin');
  const [savingReset, setSavingReset] = useState(false);

  // Confirm delete customer modal
  const [deletingCust, setDeletingCust] = useState<CustomerAccount | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, custs] = await Promise.all([fetchAdminOverview(), fetchCustomerAccounts()]);
      setOverview(ov);
      setCustomers(custs);
      if (!custBusinessId && ov.businesses.length > 0) {
        setCustBusinessId(ov.businesses[0].business.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Super Admin data.');
    } finally {
      setLoading(false);
    }
  }, [custBusinessId]);

  useEffect(() => {
    void loadData();
  }, [refreshTrigger, loadData]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4500);
  };

  const filteredBusinesses = useMemo(() => {
    if (!overview) return [];
    return overview.businesses.filter((row) => {
      if (bizStatusFilter !== 'all' && row.business.status !== bizStatusFilter) return false;
      if (bizSearch.trim()) {
        const q = bizSearch.toLowerCase();
        const hay = `${row.business.name} ${row.business.category} ${row.business.city || ''} ${row.business.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview, bizSearch, bizStatusFilter]);

  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (custBizFilter !== 'all' && c.businessId !== custBizFilter) return false;
      if (custSearch.trim()) {
        const q = custSearch.toLowerCase();
        const hay = `${c.username} ${c.displayName} ${c.email} ${c.businessName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customers, custSearch, custBizFilter]);

  const openEditBiz = (biz: Business) => {
    setEditingBiz(biz);
    setEditBizName(biz.name);
    setEditBizPhone(biz.phone || '');
    setEditBizEmail(biz.email || '');
    setEditBizCity(biz.city || '');
    setEditBizCurrency(biz.currency || 'INR');
  };

  const handleSaveEditBiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBiz) return;
    setSavingBiz(true);
    setError(null);
    try {
      await updateBusinessAdmin(editingBiz.id, {
        name: editBizName.trim(),
        phone: editBizPhone.trim(),
        email: editBizEmail.trim(),
        city: editBizCity.trim(),
        currency: editBizCurrency,
      });
      setEditingBiz(null);
      showNotice(`Updated ${editBizName.trim()}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update business.');
    } finally {
      setSavingBiz(false);
    }
  };

  const handleToggleBizStatus = async (biz: Business) => {
    setError(null);
    const nextStatus = biz.status === 'active' ? 'suspended' : 'active';
    try {
      await updateBusinessAdmin(biz.id, { status: nextStatus });
      showNotice(`${biz.name} is now ${nextStatus}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleConfirmDeleteBiz = async () => {
    if (!deletingBiz) return;
    setError(null);
    try {
      await deleteBusinessAdmin(deletingBiz.id);
      const removedName = deletingBiz.name;
      setDeletingBiz(null);
      showNotice(`Deleted business "${removedName}" and its isolated workspace.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete business.');
    }
  };

  const handleOpenCreateCustomer = (defaultBusinessId?: string) => {
    setCustUsername('');
    setCustPassword('');
    setCustDisplayName('');
    setCustEmail('');
    setCustMobile('');
    setCustRole('admin');
    setCustBusinessId(
      defaultBusinessId || overview?.businesses[0]?.business.id || ''
    );
    setCreateCustOpen(true);
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCust(true);
    setError(null);
    try {
      const created = await createCustomerAccount({
        username: custUsername.trim(),
        password: custPassword,
        displayName: custDisplayName.trim() || custUsername.trim(),
        email: custEmail.trim(),
        mobile: custMobile.trim(),
        role: custRole,
        businessId: custBusinessId,
      });
      setCreateCustOpen(false);
      showNotice(`Created customer login "${created.username}" for ${created.businessName}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create customer account.');
    } finally {
      setSavingCust(false);
    }
  };

  const openResetCust = (acct: CustomerAccount) => {
    setResettingCust(acct);
    setNewCustPassword('');
    setEditCustBusinessId(acct.businessId);
    setEditCustRole(acct.role);
  };

  const handleSaveResetCust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resettingCust) return;
    setSavingReset(true);
    setError(null);
    try {
      await updateCustomerAccount(resettingCust.id, {
        businessId: editCustBusinessId,
        role: editCustRole,
        ...(newCustPassword ? { newPassword: newCustPassword } : {}),
      });
      showNotice(`Updated access for "${resettingCust.username}".`);
      setResettingCust(null);
      setNewCustPassword('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update customer account.');
    } finally {
      setSavingReset(false);
    }
  };

  const handleToggleCustStatus = async (acct: CustomerAccount) => {
    setError(null);
    const nextStatus = acct.status === 'active' ? 'disabled' : 'active';
    try {
      await updateCustomerAccount(acct.id, { status: nextStatus });
      showNotice(`Account "${acct.username}" is now ${nextStatus}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account status.');
    }
  };

  const handleConfirmDeleteCust = async () => {
    if (!deletingCust) return;
    setError(null);
    try {
      await deleteCustomerAccount(deletingCust.id);
      const removed = deletingCust.username;
      setDeletingCust(null);
      showNotice(`Deleted customer login "${removed}".`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete customer account.');
    }
  };

  const businessesList = overview?.businesses || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Super Admin Panel
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Signed in as <span className="font-mono text-slate-700 dark:text-slate-300">{userProfile.username}</span> · Manage registered businesses, customer logins, and isolated workspaces
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => handleOpenCreateCustomer()}
            disabled={businessesList.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Customer Login
          </button>
          <button
            type="button"
            onClick={onOpenCreateBusiness}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Create Business
          </button>
        </div>
      </div>

      {/* Notices */}
      {error && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'businesses', label: `Businesses (${overview?.totalBusinesses ?? 0})` },
            { id: 'customers', label: `Customer Logins (${customers.length})` },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-slate-900 dark:border-blue-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {loading && !overview ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
      ) : (
        <>
          {/* OVERVIEW TAB */}
          {tab === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Registered Businesses
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {overview.totalBusinesses}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {overview.activeBusinesses} active · {overview.suspendedBusinesses} suspended
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Customer Login Accounts
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {overview.totalCustomers}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Strictly locked to 1 business each
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Total Members Across Tenants
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {overview.totalMembers}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Library, Gym & custom categories
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Combined Net Profit (INR)
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(overview.totalNetProfit, 'INR')}
                  </div>
                  <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Rev {formatCurrency(overview.totalRevenue, 'INR')} · Exp {formatCurrency(overview.totalExpenses, 'INR')}
                  </div>
                </div>
              </div>

              {/* Category Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  {
                    key: 'library',
                    label: 'Library Management',
                    icon: BookOpen,
                    count: overview.categoryCounts.library || 0,
                  },
                  {
                    key: 'gym',
                    label: 'Gym Management',
                    icon: Dumbbell,
                    count: overview.categoryCounts.gym || 0,
                  },
                  {
                    key: 'custom',
                    label: 'Other / Custom Categories',
                    icon: Layers,
                    count: Object.entries(overview.categoryCounts)
                      .filter(([k]) => k !== 'library' && k !== 'gym')
                      .reduce((s, [, v]) => s + v, 0),
                  },
                ].map((c) => {
                  const Icon = c.icon;
                  return (
                    <div
                      key={c.key}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300">
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="text-sm font-medium text-slate-900 dark:text-white">
                          {c.label}
                        </span>
                      </div>
                      <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {c.count}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Quick Access Businesses List */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Registered Business Workspaces
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('businesses')}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Manage All
                  </button>
                </div>

                {businessesList.length === 0 ? (
                  <div className="p-10 text-center space-y-3">
                    <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      No businesses created yet
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Click Create Business to provision your first Library or Gym workspace and optionally generate its customer login account in one step.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenCreateBusiness}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
                    >
                      <Plus className="w-4 h-4" />
                      Create First Business
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-3 px-4 font-medium">Business</th>
                          <th className="py-3 px-4 font-medium">Category</th>
                          <th className="py-3 px-4 font-medium text-right">Members</th>
                          <th className="py-3 px-4 font-medium text-right">Logins</th>
                          <th className="py-3 px-4 font-medium text-right">Verified Revenue</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {businessesList.map((row) => (
                          <tr key={row.business.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {row.business.name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400">
                                {row.business.city || row.business.currency} · {row.business.id}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                              {getCategoryDefinition(row.business.category).shortLabel}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                              {row.memberCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {row.customerCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {formatCurrency(row.verifiedRevenue, row.business.currency)}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`font-medium capitalize ${
                                  row.business.status === 'active'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {row.business.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => onOpenBusiness(row.business.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                Open Dashboard
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* BUSINESSES TAB */}
          {tab === 'businesses' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={bizSearch}
                    onChange={(e) => setBizSearch(e.target.value)}
                    placeholder="Search businesses by name, city, category, or ID..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <select
                  value={bizStatusFilter}
                  onChange={(e) => setBizStatusFilter(e.target.value as typeof bizStatusFilter)}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {filteredBusinesses.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    No businesses match your filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-3 px-4 font-medium">Business</th>
                          <th className="py-3 px-4 font-medium">Category</th>
                          <th className="py-3 px-4 font-medium text-right">Members (Act/Exp)</th>
                          <th className="py-3 px-4 font-medium text-right">Logins</th>
                          <th className="py-3 px-4 font-medium text-right">Revenue</th>
                          <th className="py-3 px-4 font-medium text-right">Pending</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredBusinesses.map((row) => {
                          const b = row.business;
                          return (
                            <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-slate-900 dark:text-white">{b.name}</div>
                                <div className="text-[11px] font-mono text-slate-400">
                                  {b.id} · {b.city || 'No city'}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                {getCategoryDefinition(b.category).shortLabel}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {row.memberCount}{' '}
                                <span className="text-slate-400">
                                  ({row.activeMemberCount}/{row.expiredMemberCount})
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {row.customerCount}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                                {formatCurrency(row.verifiedRevenue, b.currency)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                {formatCurrency(row.pendingFees, b.currency)}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`font-medium capitalize ${
                                    b.status === 'active'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {b.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => onOpenBusiness(b.id)}
                                    title="Open Business Dashboard"
                                    className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                                  >
                                    Open
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCreateCustomer(b.id)}
                                    title="Add Customer Login"
                                    className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditBiz(b)}
                                    title="Edit Business"
                                    className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleBizStatus(b)}
                                    title={b.status === 'active' ? 'Suspend Business' : 'Activate Business'}
                                    className="p-1.5 rounded-md text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    {b.status === 'active' ? (
                                      <PauseCircle className="w-3.5 h-3.5" />
                                    ) : (
                                      <PlayCircle className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeletingBiz(b)}
                                    title="Delete Business"
                                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* CUSTOMER LOGINS TAB */}
          {tab === 'customers' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={custSearch}
                    onChange={(e) => setCustSearch(e.target.value)}
                    placeholder="Search customer username, name, email, or business..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <select
                  value={custBizFilter}
                  onChange={(e) => setCustBizFilter(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="all">All Businesses</option>
                  {businessesList.map((r) => (
                    <option key={r.business.id} value={r.business.id}>
                      {r.business.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleOpenCreateCustomer()}
                  disabled={businessesList.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  New Customer Login
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {filteredCustomers.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Users className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      No customer login accounts found
                    </div>
                    <p className="text-xs text-slate-500">
                      Issue a username and password so a customer can sign in exclusively to their assigned business dashboard.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-3 px-4 font-medium">Username & Name</th>
                          <th className="py-3 px-4 font-medium">Assigned Business</th>
                          <th className="py-3 px-4 font-medium">Role</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium">Last Login</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredCustomers.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="py-3 px-4">
                              <div className="font-mono font-semibold text-slate-900 dark:text-white">
                                {c.username}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {c.displayName} {c.email ? `· ${c.email}` : ''}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200">
                              {c.businessName || c.businessId}
                            </td>
                            <td className="py-3 px-4 capitalize text-slate-600 dark:text-slate-300">
                              {c.role === 'admin' ? 'Business Admin' : 'Employee'}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`font-medium capitalize ${
                                  c.status === 'active'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {c.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                              {c.lastLoginAt ? formatDateDisplay(c.lastLoginAt) : 'Never'}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openResetCust(c)}
                                  title="Reset Password or Reassign Business"
                                  className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  Manage
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleCustStatus(c)}
                                  title={c.status === 'active' ? 'Disable Account' : 'Enable Account'}
                                  className="p-1.5 rounded-md text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  {c.status === 'active' ? (
                                    <PauseCircle className="w-3.5 h-3.5" />
                                  ) : (
                                    <PlayCircle className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingCust(c)}
                                  title="Delete Account"
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* MODAL: EDIT BUSINESS */}
      {editingBiz && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Edit Business
              </h2>
              <button type="button" onClick={() => setEditingBiz(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleSaveEditBiz} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1">Business Name *</label>
                <input
                  type="text"
                  required
                  value={editBizName}
                  onChange={(e) => setEditBizName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Currency</label>
                  <select
                    value={editBizCurrency}
                    onChange={(e) => setEditBizCurrency(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="AED">AED (د.إ)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">City</label>
                  <input
                    type="text"
                    value={editBizCity}
                    onChange={(e) => setEditBizCity(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Phone</label>
                  <input
                    type="text"
                    value={editBizPhone}
                    onChange={(e) => setEditBizPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Email</label>
                  <input
                    type="email"
                    value={editBizEmail}
                    onChange={(e) => setEditBizEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingBiz(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBiz}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                >
                  {savingBiz ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE CUSTOMER LOGIN */}
      {createCustOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Create Customer Login Account
              </h2>
              <button type="button" onClick={() => setCreateCustOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleCreateCustomer} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-medium mb-1">Assign to Business *</label>
                <select
                  required
                  value={custBusinessId}
                  onChange={(e) => setCustBusinessId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {businessesList.map((r) => (
                    <option key={r.business.id} value={r.business.id}>
                      {r.business.name} ({getCategoryDefinition(r.business.category).shortLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={custUsername}
                    onChange={(e) => setCustUsername(e.target.value)}
                    placeholder="e.g. apex_owner"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Password *</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={custPassword}
                    onChange={(e) => setCustPassword(e.target.value)}
                    placeholder="Min 6 chars"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Full Name</label>
                  <input
                    type="text"
                    value={custDisplayName}
                    onChange={(e) => setCustDisplayName(e.target.value)}
                    placeholder="Customer Owner"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Role</label>
                  <select
                    value={custRole}
                    onChange={(e) => setCustRole(e.target.value as 'admin' | 'employee')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="admin">Business Admin</option>
                    <option value="employee">Employee</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Email</label>
                  <input
                    type="email"
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Mobile</label>
                  <input
                    type="text"
                    value={custMobile}
                    onChange={(e) => setCustMobile(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateCustOpen(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCust || !custBusinessId}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                >
                  {savingCust ? 'Creating...' : 'Create Customer Login'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RESET PASSWORD / REASSIGN CUSTOMER */}
      {resettingCust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Manage Account: <span className="font-mono">{resettingCust.username}</span>
              </h2>
              <button type="button" onClick={() => setResettingCust(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleSaveResetCust} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1">Assigned Business</label>
                <select
                  value={editCustBusinessId}
                  onChange={(e) => setEditCustBusinessId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {businessesList.map((r) => (
                    <option key={r.business.id} value={r.business.id}>
                      {r.business.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Role</label>
                <select
                  value={editCustRole}
                  onChange={(e) => setEditCustRole(e.target.value as 'admin' | 'employee')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="admin">Business Admin</option>
                  <option value="employee">Employee</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  Reset Password (leave blank to keep current)
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={newCustPassword}
                  onChange={(e) => setNewCustPassword(e.target.value)}
                  placeholder="Enter new password (min 6 chars)"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResettingCust(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingReset}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                >
                  {savingReset ? 'Updating...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DELETE BUSINESS CONFIRM */}
      {deletingBiz && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Delete Business Workspace?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              This will permanently remove <strong>{deletingBiz.name}</strong>, all its member/payment/expense records, and any customer login accounts linked exclusively to it.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingBiz(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteBiz}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Delete Business
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DELETE CUSTOMER CONFIRM */}
      {deletingCust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Delete Customer Login?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Remove login credentials for <strong className="font-mono">{deletingCust.username}</strong>? Their assigned business workspace and data will remain intact.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingCust(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteCust}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Delete Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
