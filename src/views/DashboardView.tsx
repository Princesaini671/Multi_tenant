import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CalendarClock,
  CreditCard,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  Business,
  BusinessSettings,
  Expense,
  Member,
  Payment,
  SidebarRoute,
  UserProfile,
  WhatsAppMessageType,
} from '../types/erp';
import { getCategoryDefinition } from '../config/businessCategories';
import { computeEffectiveMemberStatus, computeFinancialSummary } from '../lib/erpService';
import { daysBetween, formatCurrency, formatDateDisplay, todayISO } from '../lib/formatters';
import { FinancialChart, type FinancialSeriesPoint } from '../components/FinancialChart';
import { computeLibrarySeatStats } from '../components/LibrarySeatsPanel';

interface Props {
  business: Business;
  settings?: BusinessSettings | null;
  userProfile?: UserProfile;
  isBusinessAdmin?: boolean;
  members: Member[];
  payments: Payment[];
  expenses: Expense[];
  onNavigate: (route: SidebarRoute) => void;
  onQuickWhatsApp?: (member: Member, type?: WhatsAppMessageType) => void;
}

export const DashboardView: React.FC<Props> = ({
  business,
  settings = null,
  userProfile,
  isBusinessAdmin = false,
  members,
  payments,
  expenses,
  onNavigate,
  onQuickWhatsApp,
}) => {
  const [chartGranularity, setChartGranularity] = useState<'monthly' | 'yearly'>('monthly');
  const cat = getCategoryDefinition(business.category);
  const today = todayISO();

  const metrics = useMemo(() => {
    const fin = computeFinancialSummary(payments, expenses, members);
    let activeCount = 0;
    let expiredCount = 0;
    const expiringSoon: Array<{ member: Member; daysLeft: number }> = [];
    const slotBreakdown: Record<string, number> = {};

    for (const m of members) {
      const effStatus = computeEffectiveMemberStatus(m);
      if (effStatus === 'active') activeCount += 1;
      if (effStatus === 'expired') expiredCount += 1;

      if (effStatus === 'active' && m.membershipExpiryDate) {
        const diff = daysBetween(today, m.membershipExpiryDate);
        if (diff >= 0 && diff <= 14) {
          expiringSoon.push({ member: m, daysLeft: diff });
        }
      }

      const slotVal = m.categoryData?.[cat.primarySlotFieldKey] || 'Unassigned';
      slotBreakdown[slotVal] = (slotBreakdown[slotVal] || 0) + 1;
    }

    expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);

    return {
      ...fin,
      totalMembers: members.length,
      activeCount,
      expiredCount,
      expiringSoon,
      slotBreakdown,
    };
  }, [members, payments, expenses, today, cat.primarySlotFieldKey]);

  const chartSeries: FinancialSeriesPoint[] = useMemo(() => {
    if (chartGranularity === 'monthly') {
      const points: FinancialSeriesPoint[] = [];
      const base = new Date();
      for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

        let rev = 0;
        for (const p of payments) {
          if (p.status === 'verified' && p.paidDate.startsWith(key)) {
            rev += p.paymentType === 'refund' ? -p.netAmount : p.netAmount;
          }
        }
        let exp = 0;
        for (const e of expenses) {
          if (e.expenseDate.startsWith(key)) {
            exp += e.amount;
          }
        }
        points.push({ label, revenue: Math.max(0, rev), expenses: exp, profit: Math.max(0, rev) - exp });
      }
      return points;
    }

    const yearsSet = new Set<string>();
    const currentYear = new Date().getFullYear();
    for (let y = currentYear - 3; y <= currentYear; y += 1) yearsSet.add(String(y));
    payments.forEach((p) => yearsSet.add(p.paidDate.slice(0, 4)));
    expenses.forEach((e) => yearsSet.add(e.expenseDate.slice(0, 4)));
    const years = Array.from(yearsSet).filter((y) => /^\d{4}$/.test(y)).sort();

    return years.map((yr) => {
      let rev = 0;
      for (const p of payments) {
        if (p.status === 'verified' && p.paidDate.startsWith(yr)) {
          rev += p.paymentType === 'refund' ? -p.netAmount : p.netAmount;
        }
      }
      let exp = 0;
      for (const e of expenses) {
        if (e.expenseDate.startsWith(yr)) exp += e.amount;
      }
      return { label: yr, revenue: Math.max(0, rev), expenses: exp, profit: Math.max(0, rev) - exp };
    });
  }, [payments, expenses, chartGranularity]);

  const recentTransactions = payments.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            {business.name} Overview
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {cat.name} · Live operational & financial metrics
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('members-add')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add {cat.memberNoun}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('finance-collect')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-xs font-medium text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
          >
            <CreditCard className="w-3.5 h-3.5" />
            Collect Fee
          </button>
        </div>
      </div>

      {/* Primary KPI Grid (8 enterprise metrics) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total {cat.memberNounPlural}</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.totalMembers}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">{metrics.activeCount} active</span>
            {' · '}
            <span className="text-red-600 dark:text-red-400 font-medium">{metrics.expiredCount} expired</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Memberships</span>
            <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.activeCount}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {metrics.expiringSoon.length} expiring within 14 days
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Monthly Revenue</span>
            <TrendingUp className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatCurrency(metrics.monthRevenue, business.currency)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Today: {formatCurrency(metrics.todayCollection, business.currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Net Profit (All-Time)</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.netProfit >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {formatCurrency(metrics.netProfit, business.currency)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Exp: {formatCurrency(metrics.totalExpenses, business.currency)}
          </div>
        </div>
      </div>

      {/* Secondary Financial & Dues Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('members-expired')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Expired Memberships</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {metrics.expiredCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('finance-pending')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pending Member Fees</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {formatCurrency(metrics.pendingFeesTotal, business.currency)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('finance-expenses')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Monthly Expenses</span>
            <TrendingDown className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatCurrency(metrics.monthExpenses, business.currency)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('finance-revenue')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Verified Revenue</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
            {formatCurrency(metrics.netRevenue, business.currency)}
          </div>
        </button>
      </div>

      {/* Compact Library Seat Status Summary (full map lives in Seat Allocation sidebar page) */}
      {business.category === 'library' && (() => {
        const seatStats = computeLibrarySeatStats(members, settings);
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Seat Status
              </div>
              <button
                type="button"
                onClick={() => onNavigate('library-seats')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Open Seat Allocation
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('library-seats')}
                className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-700 transition-colors"
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Vacant
                </div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {seatStats.vacant}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('library-seats')}
                className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-700 transition-colors"
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Occupied
                </div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  {seatStats.occupied}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('library-seats')}
                className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-700 transition-colors"
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Expiring
                </div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  {seatStats.expiring}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('library-seats')}
                className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-red-400 dark:hover:border-red-700 transition-colors"
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Expired
                </div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-red-700 dark:text-red-400">
                  {seatStats.expired}
                </div>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Main Analytics Chart + Category Operational Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Revenue vs Operating Expenses
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Computed strictly from verified transactions and expense ledger entries
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setChartGranularity('monthly')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  chartGranularity === 'monthly'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setChartGranularity('yearly')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  chartGranularity === 'yearly'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Yearly
              </button>
            </div>
          </div>

          <FinancialChart data={chartSeries} currency={business.currency} />
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {cat.operationalMetricsTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {cat.primarySlotLabel} across {members.length} {cat.memberNounPlural.toLowerCase()}
            </p>
          </div>

          {Object.keys(metrics.slotBreakdown).length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Add {cat.memberNounPlural.toLowerCase()} to view {cat.primarySlotLabel.toLowerCase()}.
            </div>
          ) : (
            <div className="space-y-3">
              {Object.entries(metrics.slotBreakdown)
                .sort((a, b) => b[1] - a[1])
                .map(([slot, count]) => {
                  const pct = members.length ? Math.round((count / members.length) * 100) : 0;
                  return (
                    <div key={slot} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300 truncate pr-2">
                          {slot}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>

      {/* Upcoming Expirations & Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Upcoming Membership Expirations (14 Days)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('members-view')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              View All
            </button>
          </div>
          {metrics.expiringSoon.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No active memberships expiring in the next 14 days.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">{cat.memberNoun}</th>
                    <th className="py-2.5 px-4 font-medium">Plan</th>
                    <th className="py-2.5 px-4 font-medium text-right">Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {metrics.expiringSoon.slice(0, 6).map(({ member, daysLeft }) => (
                    <tr key={member.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {member.fullName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">{member.memberCode} · {member.mobile}</div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        {member.planName}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <div className="text-amber-700 dark:text-amber-400 font-medium">
                          {daysLeft === 0 ? 'Expires today' : `${daysLeft}d left`}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatDateDisplay(member.membershipExpiryDate)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Transactions
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('finance-history')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Full Ledger
            </button>
          </div>
          {recentTransactions.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No payment transactions recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Receipt / Member</th>
                    <th className="py-2.5 px-4 font-medium">Method & Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentTransactions.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {p.memberName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {p.receiptNumber} · {formatDateDisplay(p.paidDate)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="text-slate-700 dark:text-slate-300 capitalize">
                          {p.method.replace('_', ' ')}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            p.status === 'verified'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : p.status === 'pending'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {p.status === 'verified'
                            ? 'Verified'
                            : p.status === 'pending'
                            ? 'Pending Gateway'
                            : p.status === 'refunded'
                            ? 'Refunded'
                            : 'Failed'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(p.netAmount, business.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
