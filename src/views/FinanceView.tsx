import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Link2,
  MessageSquare,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdditionalFacility,
  Business,
  BusinessSettings,
  Expense,
  ExpenseCategory,
  Member,
  MembershipPlan,
  Payment,
  PaymentChannel,
  PaymentMethod,
  PaymentType,
  SelectedFacility,
  SidebarRoute,
  UserProfile,
  WhatsAppSessionSnapshot,
} from '../types/erp';
import { getCategoryDefinition } from '../config/businessCategories';
import { getAuthToken } from '../lib/authClient';
import {
  fetchWhatsAppStatus,
  subscribeWhatsAppEvents,
  WHATSAPP_STATUS_LABELS,
} from '../lib/whatsappWebClient';
import {
  dispatchTemplateWhatsAppMessage,
  getFeeCollectionTemplate,
  renderFeeCollectionMessage,
} from '../lib/whatsappTemplates';
import {
  computeFinancialSummary,
  createBusinessNotification,
  fetchBusinessFacilities,
  fetchBusinessPlans,
  removeExpense,
  saveExpense,
  saveMember,
  savePayment,
  writeAuditLog,
} from '../lib/erpService';
import {
  addDaysISO,
  daysBetween,
  formatCurrency,
  formatDateDisplay,
  generateReceiptNumber,
  generateSafeId,
  todayISO,
} from '../lib/formatters';
import {
  downloadPaymentReceiptPdf,
  exportReportToPdf,
  exportTableToExcel,
} from '../lib/pdfGenerators';

interface Props {
  route:
    | 'finance-collect'
    | 'finance-history'
    | 'finance-pending'
    | 'finance-revenue'
    | 'finance-expenses'
    | 'finance-pnl';
  business: Business;
  settings: BusinessSettings | null;
  userProfile: UserProfile;
  isBusinessAdmin: boolean;
  members: Member[];
  plans: MembershipPlan[];
  facilities: AdditionalFacility[];
  payments: Payment[];
  expenses: Expense[];
  onNavigate: (route: SidebarRoute) => void;
  onQuickWhatsApp: (member: Member, type: 'fee_due' | 'payment_confirmation', paymentLink?: string) => void;
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = ['Rent', 'Electricity', 'Salary', 'Maintenance', 'Other'];

export const FinanceView: React.FC<Props> = ({
  route,
  business,
  settings,
  userProfile,
  isBusinessAdmin,
  members,
  plans,
  facilities,
  payments,
  expenses,
  onNavigate,
  onQuickWhatsApp,
}) => {
  const cat = getCategoryDefinition(business.category);
  const finSummary = useMemo(
    () => computeFinancialSummary(payments, expenses, members),
    [payments, expenses, members]
  );

  // Fee Collection state
  const [selectedMemberId, setSelectedMemberId] = useState(members[0]?.id || '');
  const [availablePlans, setAvailablePlans] = useState<MembershipPlan[]>(plans);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansFetchError, setPlansFetchError] = useState<string | null>(null);
  const [availableFacilities, setAvailableFacilities] = useState<AdditionalFacility[]>(facilities);
  const [loadingFacilities, setLoadingFacilities] = useState(false);
  const [selectedFacilityIds, setSelectedFacilityIds] = useState<string[]>(
    members[0]?.facilities?.map((f) => f.facilityId) || []
  );
  const [selectedPlanId, setSelectedPlanId] = useState(members[0]?.planId || '');
  const [nextDueDate, setNextDueDate] = useState(members[0]?.membershipExpiryDate || '');
  const [nextDueDateEdited, setNextDueDateEdited] = useState(false);
  const [channel, setChannel] = useState<PaymentChannel>('manual');
  const [manualMethod, setManualMethod] = useState<'cash' | 'upi' | 'bank_transfer'>('cash');
  const [paymentType, setPaymentType] = useState<PaymentType>('membership_fee');
  const [amountInput, setAmountInput] = useState('');
  const [discountInput, setDiscountInput] = useState('0');
  const [paidDate, setPaidDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);
  const [payNotice, setPayNotice] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [payWaNotice, setPayWaNotice] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<Payment | null>(null);
  const [sendFeeWhatsApp, setSendFeeWhatsApp] = useState(false);
  const [showFeePreview, setShowFeePreview] = useState(false);
  const [waSession, setWaSession] = useState<WhatsAppSessionSnapshot | null>(null);
  const fetchingPlansRef = React.useRef(false);
  const fetchingFacilitiesRef = React.useRef(false);

  // Payment History filters & verification modal
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatus, setHistoryStatus] = useState<'all' | 'verified' | 'pending' | 'refunded' | 'failed'>('all');
  const [historyChannel, setHistoryChannel] = useState<'all' | 'manual' | 'online'>('all');
  const [verifyModalPayment, setVerifyModalPayment] = useState<Payment | null>(null);
  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [verifyingOnline, setVerifyingOnline] = useState(false);

  // Expenses state
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('Rent');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayISO());
  const [expMethod, setExpMethod] = useState<'cash' | 'upi' | 'bank_transfer' | 'card'>('bank_transfer');
  const [expVendor, setExpVendor] = useState('');
  const [expRef, setExpRef] = useState('');
  const [expNotes, setExpNotes] = useState('');
  const [expSaving, setExpSaving] = useState(false);
  const [expCategoryFilter, setExpCategoryFilter] = useState<'all' | ExpenseCategory>('all');

  // Revenue / PnL granularity
  const [pnlMode, setPnlMode] = useState<'monthly' | 'yearly'>('monthly');

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) || null,
    [members, selectedMemberId]
  );

  const sortedPlans = useMemo(
    () =>
      [...availablePlans].sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [availablePlans]
  );

  const selectedPlan = useMemo(
    () => availablePlans.find((p) => p.id === selectedPlanId) || null,
    [availablePlans, selectedPlanId]
  );

  const computeNextDueDate = (
    member: Member | null,
    plan: MembershipPlan | null,
    payDateValue: string,
    purpose: PaymentType
  ): string => {
    const safePayDate = payDateValue || todayISO();
    if (!plan) return member?.membershipExpiryDate || '';
    if (purpose === 'partial_settlement' && member?.planId === plan.id && member?.membershipExpiryDate) {
      return member.membershipExpiryDate;
    }
    const duration = Math.max(1, Number(plan.durationDays) || 30);
    const baseDate =
      purpose === 'renewal' &&
      member?.membershipExpiryDate &&
      member.membershipExpiryDate >= safePayDate
        ? addDaysISO(member.membershipExpiryDate, 1)
        : safePayDate;
    return addDaysISO(baseDate, duration);
  };

  const selectableFacilities = useMemo(() => {
    const assignedIds = new Set(selectedMember?.facilities?.map((f) => f.facilityId) || []);
    return [...availableFacilities]
      .filter((f) => f.active || assignedIds.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [availableFacilities, selectedMember]);

  const resolveSelectedFacilities = (ids: string[], member: Member | null = selectedMember): SelectedFacility[] => {
    const result: SelectedFacility[] = [];
    for (const id of ids) {
      const live = availableFacilities.find((f) => f.id === id);
      if (live) {
        result.push({ facilityId: live.id, name: live.name, price: Math.max(0, Number(live.price) || 0) });
        continue;
      }
      const existing = member?.facilities?.find((f) => f.facilityId === id);
      if (existing) result.push(existing);
    }
    return result;
  };

  const selectedFacilities = useMemo(
    () => resolveSelectedFacilities(selectedFacilityIds, selectedMember),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedFacilityIds, availableFacilities, selectedMember]
  );

  const selectedFacilitiesTotal = useMemo(
    () => selectedFacilities.reduce((sum, f) => sum + f.price, 0),
    [selectedFacilities]
  );

  const computeDueAfter = (
    member: Member | null,
    plan: MembershipPlan | null,
    purpose: PaymentType,
    gross: number,
    chosenFacilities: SelectedFacility[] = selectedFacilities
  ): number => {
    const currentPending = Math.max(0, Number(member?.pendingAmount) || 0);
    const planPrice = Math.max(0, Number(plan?.price) || 0);
    const facilitiesPrice = chosenFacilities.reduce((sum, f) => sum + f.price, 0);
    if (plan && (purpose === 'renewal' || purpose === 'upgrade')) {
      return Math.max(0, currentPending + planPrice + facilitiesPrice - gross);
    }
    const existingIds = new Set(member?.facilities?.map((f) => f.facilityId) || []);
    const newAddonsPrice = chosenFacilities
      .filter((f) => !existingIds.has(f.facilityId))
      .reduce((sum, f) => sum + f.price, 0);
    return Math.max(0, currentPending + newAddonsPrice - gross);
  };

  React.useEffect(() => {
    setAvailablePlans(plans);
  }, [plans, business.id]);

  React.useEffect(() => {
    setAvailableFacilities(facilities);
  }, [facilities, business.id]);

  React.useEffect(() => {
    if (!selectedMemberId && members.length > 0) {
      const first = members[0];
      setSelectedMemberId(first.id);
      setAmountInput(String(first.pendingAmount > 0 ? first.pendingAmount : first.planFee || 0));
      setSelectedPlanId(first.planId || '');
      setSelectedFacilityIds(first.facilities?.map((f) => f.facilityId) || []);
      setNextDueDate(first.membershipExpiryDate || '');
      setNextDueDateEdited(false);
    }
  }, [members, selectedMemberId]);

  React.useEffect(() => {
    if (route !== 'finance-collect') return;
    let active = true;
    fetchWhatsAppStatus(business.id)
      .then((snap) => {
        if (active) setWaSession(snap);
      })
      .catch(() => null);
    const unsub = subscribeWhatsAppEvents(business.id, (snap) => {
      if (active) setWaSession(snap);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [route, business.id]);

  const handleFetchMemberships = async () => {
    if (fetchingPlansRef.current) return;
    fetchingPlansRef.current = true;
    setLoadingPlans(true);
    setPlansFetchError(null);
    try {
      const freshPlans = await fetchBusinessPlans(business.id);
      setAvailablePlans(freshPlans);
    } catch (err) {
      setPlansFetchError(err instanceof Error ? err.message : 'Could not fetch memberships.');
    } finally {
      setLoadingPlans(false);
      fetchingPlansRef.current = false;
    }
  };

  const handleFetchFacilities = async () => {
    if (fetchingFacilitiesRef.current) return;
    fetchingFacilitiesRef.current = true;
    setLoadingFacilities(true);
    try {
      const fresh = await fetchBusinessFacilities(business.id);
      setAvailableFacilities(fresh);
    } catch {
      // Keep current list on transient fetch error
    } finally {
      setLoadingFacilities(false);
      fetchingFacilitiesRef.current = false;
    }
  };

  const handleToggleFacilityForPay = (facility: AdditionalFacility) => {
    const adding = !selectedFacilityIds.includes(facility.id);
    const nextIds = adding
      ? [...selectedFacilityIds, facility.id]
      : selectedFacilityIds.filter((id) => id !== facility.id);
    setSelectedFacilityIds(nextIds);
    const nextTotal = resolveSelectedFacilities(nextIds, selectedMember).reduce(
      (sum, f) => sum + f.price,
      0
    );
    if (paymentType === 'renewal' || paymentType === 'upgrade') {
      setAmountInput(String((selectedPlan?.price || 0) + nextTotal));
    } else {
      const currentVal = Number(amountInput) || 0;
      const priceDelta = Math.max(0, Number(facility.price) || 0);
      setAmountInput(String(Math.max(0, currentVal + (adding ? priceDelta : -priceDelta))));
    }
  };

  const handleSelectMemberForPay = (id: string) => {
    setSelectedMemberId(id);
    const m = members.find((x) => x.id === id);
    if (m) {
      const nextPurpose: PaymentType = m.pendingAmount > 0 ? 'partial_settlement' : 'membership_fee';
      const memberPlan = availablePlans.find((p) => p.id === m.planId) || null;
      const memberFacilityIds = Array.isArray(m.facilities) ? m.facilities.map((f) => f.facilityId) : [];
      const memberFacilitiesAmt = resolveSelectedFacilities(memberFacilityIds, m).reduce(
        (sum, f) => sum + f.price,
        0
      );
      setAmountInput(
        String(
          m.pendingAmount > 0
            ? m.pendingAmount
            : m.planFee || (memberPlan?.price || 0) + memberFacilitiesAmt
        )
      );
      setPaymentType(nextPurpose);
      setSelectedPlanId(m.planId || '');
      setSelectedFacilityIds(memberFacilityIds);
      setNextDueDate(
        m.membershipExpiryDate ||
          (memberPlan ? computeNextDueDate(m, memberPlan, paidDate, nextPurpose) : '')
      );
      setNextDueDateEdited(false);
      if (!m.whatsappConsent && settings?.whatsappRequireConsent !== false) {
        setSendFeeWhatsApp(false);
      }
    }
  };

  const handleSelectPlanForPay = (planId: string) => {
    setSelectedPlanId(planId);
    setNextDueDateEdited(false);
    if (!planId) {
      setNextDueDate(selectedMember?.membershipExpiryDate || '');
      return;
    }
    const chosen = availablePlans.find((p) => p.id === planId) || null;
    if (!chosen) return;

    const nextPurpose: PaymentType =
      selectedMember && selectedMember.planId !== chosen.id
        ? 'upgrade'
        : selectedMember &&
          selectedMember.pendingAmount > 0 &&
          (!selectedMember.membershipExpiryDate || selectedMember.membershipExpiryDate >= paidDate)
        ? 'partial_settlement'
        : 'renewal';

    setPaymentType(nextPurpose);
    setAmountInput(
      String(
        nextPurpose === 'partial_settlement' && selectedMember && selectedMember.pendingAmount > 0
          ? selectedMember.pendingAmount
          : chosen.price + selectedFacilitiesTotal
      )
    );
    setNextDueDate(computeNextDueDate(selectedMember, chosen, paidDate, nextPurpose));
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember) {
      setPayError('Select a member first.');
      return;
    }
    const gross = Math.max(0, Number(amountInput) || 0);
    const disc = Math.max(0, Number(discountInput) || 0);
    const net = Math.max(0, gross - disc);
    if (gross <= 0 || net <= 0) {
      setPayError('Net payable amount must be greater than zero.');
      return;
    }

    setSubmittingPay(true);
    setPayError(null);
    setPayNotice(null);
    setPayWaNotice(null);
    const now = new Date().toISOString();
    const payId = generateSafeId('pay');
    const receiptNumber = generateReceiptNumber(business.receiptPrefix || cat.receiptPrefix);

    try {
      if (channel === 'manual') {
        const effectivePlanId = selectedPlan?.id || selectedMember.planId;
        const effectivePlanName = selectedPlan?.name || selectedMember.planName;
        const effectiveDueDate = nextDueDate || selectedMember.membershipExpiryDate;
        const dueAfter = computeDueAfter(selectedMember, selectedPlan, paymentType, gross, selectedFacilities);
        const isPartial = dueAfter > 0;
        const facilityNote =
          selectedFacilities.length > 0
            ? `Facilities: ${selectedFacilities.map((f) => f.name).join(', ')}`
            : '';
        const mergedNotes = [notes.trim(), facilityNote].filter(Boolean).join(' | ');

        const payment: Payment = {
          id: payId,
          businessId: business.id,
          receiptNumber,
          memberId: selectedMember.id,
          memberCode: selectedMember.memberCode,
          memberName: selectedMember.fullName,
          memberMobile: selectedMember.mobile,
          planId: effectivePlanId,
          planName: effectivePlanName,
          facilities: selectedFacilities,
          facilitiesFee: selectedFacilitiesTotal,
          paymentType,
          channel: 'manual',
          method: manualMethod,
          amount: gross,
          discount: disc,
          netAmount: net,
          status: 'verified',
          isPartial,
          dueAmountAfter: dueAfter,
          recordedByUid: userProfile.uid,
          recordedByName: userProfile.displayName,
          verifiedAt: now,
          paidDate,
          notes: mergedNotes,
          createdAt: now,
          updatedAt: now,
        };

        await savePayment(business.id, payment, true);

        const basePlanFee = selectedPlan
          ? selectedPlan.price
          : Math.max(0, (selectedMember.planFee || 0) - (selectedMember.facilitiesFee || 0));
        const updatedMember: Member = {
          ...selectedMember,
          planId: selectedPlan ? selectedPlan.id : selectedMember.planId,
          planName: selectedPlan ? selectedPlan.name : selectedMember.planName,
          planFee:
            paymentType !== 'partial_settlement'
              ? basePlanFee + selectedFacilitiesTotal
              : selectedMember.planFee,
          facilities: selectedFacilities,
          facilitiesFee: selectedFacilitiesTotal,
          membershipExpiryDate: effectiveDueDate,
          status: effectiveDueDate && effectiveDueDate < todayISO() ? 'expired' : 'active',
          amountPaid: selectedMember.amountPaid + net,
          pendingAmount: dueAfter,
          paymentStatus: dueAfter === 0 ? 'paid' : 'partial',
          updatedAt: now,
        };
        await saveMember(business.id, updatedMember, false);

        await createBusinessNotification(business.id, {
          type: 'payment_confirmation',
          title: `Payment Received (${receiptNumber})`,
          message: `Collected ${formatCurrency(net, business.currency)} from ${selectedMember.fullName} via ${manualMethod.toUpperCase()}.`,
          severity: 'success',
          relatedEntityId: payment.id,
        });

        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'PAYMENT_RECORDED_MANUAL',
          'Finance',
          `Receipt ${receiptNumber}: ${formatCurrency(net, business.currency)} from ${selectedMember.fullName}`,
          payment.id
        );

        setLastReceipt(payment);
        setPayNotice(`Verified manual payment recorded (${receiptNumber}).`);
        if (sendFeeWhatsApp) {
          const message = renderFeeCollectionMessage(
            getFeeCollectionTemplate(settings),
            business,
            updatedMember,
            payment
          );
          const waRes = await dispatchTemplateWhatsAppMessage({
            business,
            settings,
            userProfile,
            member: updatedMember,
            messageType: 'payment_confirmation',
            templateName: 'fee_collection',
            message,
            auditModule: 'Finance',
          });
          setPayWaNotice(
            waRes.ok
              ? {
                  type: 'ok',
                  text: `Fee confirmation WhatsApp message sent to ${selectedMember.mobile}.`,
                }
              : {
                  type: 'warn',
                  text: `Payment saved, but WhatsApp message could not be sent: ${
                    waRes.error || 'Connect WhatsApp in Business Settings.'
                  }`,
                }
          );
        }
        setNotes('');
        setDiscountInput('0');
        setSendFeeWhatsApp(false);
      } else {
        // Online Payment Link creation — NEVER mark verified until gateway verifies!
        const idToken = getAuthToken();
        const provider =
          settings?.paymentGatewayProvider && settings.paymentGatewayProvider !== 'manual_only'
            ? settings.paymentGatewayProvider
            : 'stripe';

        const resp = await fetch('/api/payments/create-link', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            businessId: business.id,
            businessName: business.name,
            paymentId: payId,
            receiptNumber,
            memberName: selectedMember.fullName,
            memberMobile: selectedMember.mobile,
            amount: net,
            currency: business.currency,
            provider,
            expiryHours: settings?.paymentLinkExpiryHours || 48,
          }),
        });

        const linkData = await resp.json();
        if (!resp.ok || !linkData.ok) {
          throw new Error(linkData.error || 'Failed to generate online payment link');
        }

        const effectivePlanId = selectedPlan?.id || selectedMember.planId;
        const effectivePlanName = selectedPlan?.name || selectedMember.planName;
        const dueAfter = computeDueAfter(selectedMember, selectedPlan, paymentType, gross, selectedFacilities);
        const noteWithDueDate = [
          notes.trim(),
          selectedPlan && nextDueDate ? `Next due date: ${nextDueDate}` : '',
          selectedFacilities.length > 0
            ? `Facilities: ${selectedFacilities.map((f) => f.name).join(', ')}`
            : '',
        ]
          .filter(Boolean)
          .join(' | ');

        const pendingPayment: Payment = {
          id: payId,
          businessId: business.id,
          receiptNumber,
          memberId: selectedMember.id,
          memberCode: selectedMember.memberCode,
          memberName: selectedMember.fullName,
          memberMobile: selectedMember.mobile,
          planId: effectivePlanId,
          planName: effectivePlanName,
          facilities: selectedFacilities,
          facilitiesFee: selectedFacilitiesTotal,
          paymentType,
          channel: 'online',
          method: 'payment_link',
          amount: gross,
          discount: disc,
          netAmount: net,
          status: 'pending',
          isPartial: dueAfter > 0,
          dueAmountAfter: dueAfter,
          gatewayProvider: linkData.gatewayProvider,
          gatewayOrderId: linkData.gatewayOrderId,
          paymentLinkUrl: linkData.paymentLinkUrl,
          recordedByUid: userProfile.uid,
          recordedByName: userProfile.displayName,
          paidDate,
          notes: noteWithDueDate,
          createdAt: now,
          updatedAt: now,
        };

        await savePayment(business.id, pendingPayment, true);
        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'PAYMENT_LINK_CREATED',
          'Finance',
          `Generated pending online link (${receiptNumber}) for ${selectedMember.fullName}`,
          pendingPayment.id
        );

        setLastReceipt(pendingPayment);
        setPayNotice(
          `Online payment link created (${receiptNumber}). Status remains Pending until gateway verification completes.`
        );
        if (sendFeeWhatsApp) {
          const previewMember = selectedPlan
            ? { ...selectedMember, planName: selectedPlan.name }
            : selectedMember;
          const message = renderFeeCollectionMessage(
            getFeeCollectionTemplate(settings),
            business,
            previewMember,
            pendingPayment
          );
          const waRes = await dispatchTemplateWhatsAppMessage({
            business,
            settings,
            userProfile,
            member: previewMember,
            messageType: 'fee_due',
            templateName: 'fee_collection',
            message: pendingPayment.paymentLinkUrl && !message.includes(pendingPayment.paymentLinkUrl)
              ? `${message}\nPayment Link: ${pendingPayment.paymentLinkUrl}`
              : message,
            auditModule: 'Finance',
          });
          setPayWaNotice(
            waRes.ok
              ? {
                  type: 'ok',
                  text: `Payment link WhatsApp message sent to ${selectedMember.mobile}.`,
                }
              : {
                  type: 'warn',
                  text: `Payment link created, but WhatsApp message could not be sent: ${
                    waRes.error || 'Connect WhatsApp in Business Settings.'
                  }`,
                }
          );
        }
        setSendFeeWhatsApp(false);
      }
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Payment operation failed');
    } finally {
      setSubmittingPay(false);
    }
  };

  const handleVerifyOnlinePayment = async (payment: Payment, tokenOverride?: string) => {
    setVerifyingOnline(true);
    setPayError(null);
    try {
      let token = tokenOverride?.trim() || '';
      if (!token && payment.paymentLinkUrl?.includes('checkoutToken=')) {
        const urlObj = new URL(payment.paymentLinkUrl, window.location.origin);
        token = urlObj.searchParams.get('checkoutToken') || '';
      }

      const resp = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token || undefined,
          gatewaySessionId:
            payment.gatewayProvider === 'stripe' && payment.gatewayOrderId?.startsWith('cs_')
              ? payment.gatewayOrderId
              : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.verified) {
        throw new Error(data.error || 'Gateway verification failed');
      }

      const now = new Date().toISOString();
      const updatedPayment: Payment = {
        ...payment,
        status: 'verified',
        gatewayPaymentId: data.gatewayPaymentId,
        gatewaySignature: data.gatewaySignature,
        verifiedAt: data.verifiedAt,
        updatedAt: now,
      };
      await savePayment(business.id, updatedPayment, false);

      const member = members.find((m) => m.id === payment.memberId);
      if (member) {
        const newPending = Math.max(0, (member.pendingAmount || 0) - payment.amount);
        await saveMember(
          business.id,
          {
            ...member,
            amountPaid: member.amountPaid + payment.netAmount,
            pendingAmount: newPending,
            paymentStatus: newPending === 0 ? 'paid' : 'partial',
            updatedAt: now,
          },
          false
        );
      }

      await createBusinessNotification(business.id, {
        type: 'payment_confirmation',
        title: `Online Payment Verified (${payment.receiptNumber})`,
        message: `Gateway confirmed ${formatCurrency(payment.netAmount, business.currency)} from ${payment.memberName}.`,
        severity: 'success',
        relatedEntityId: payment.id,
      });

      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'ONLINE_PAYMENT_VERIFIED',
        'Finance',
        `Verified ${payment.receiptNumber} (${data.gatewayPaymentId})`,
        payment.id
      );

      setVerifyModalPayment(null);
      setVerifyTokenInput('');
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifyingOnline(false);
    }
  };

  const handleIssueRefund = async (payment: Payment) => {
    if (!isBusinessAdmin || payment.status !== 'verified') return;
    const now = new Date().toISOString();
    // Mark original transaction as 'refunded' so it is excluded from netRevenue without double-counting
    const updated: Payment = {
      ...payment,
      status: 'refunded',
      notes: `${payment.notes ? `${payment.notes} | ` : ''}Refunded on ${todayISO()} by ${userProfile.displayName}`,
      updatedAt: now,
    };
    await savePayment(business.id, updated, false);

    const member = members.find((m) => m.id === payment.memberId);
    if (member) {
      const updatedPaid = Math.max(0, member.amountPaid - payment.netAmount);
      const newPending = member.pendingAmount + payment.amount;
      await saveMember(
        business.id,
        {
          ...member,
          amountPaid: updatedPaid,
          pendingAmount: newPending,
          paymentStatus: updatedPaid === 0 ? 'pending' : 'partial',
          updatedAt: now,
        },
        false
      );
    }

    await writeAuditLog(
      business.id,
      { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
      'PAYMENT_REFUNDED',
      'Finance',
      `Issued refund for ${payment.receiptNumber} (${formatCurrency(payment.netAmount, business.currency)})`,
      payment.id
    );
  };

  // Print receipt directly
  const handlePrintReceipt = (payment: Payment) => {
    const win = window.open('', '_blank', 'width=760,height=840');
    if (!win) {
      downloadPaymentReceiptPdf(payment, business, settings);
      return;
    }
    const html = `<!doctype html><html><head><title>${payment.receiptNumber}</title>
      <style>body{font-family:system-ui,sans-serif;padding:36px;color:#0f172a}
      .hdr{display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:16px;margin-bottom:20px}
      table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border:1px solid #cbd5e1;padding:10px;text-align:left;font-size:13px}
      th{background:#f8fafc}.r{text-align:right}</style></head>
      <body><div class="hdr"><div><h2 style="margin:0">${business.name}</h2>
      <div style="font-size:12px;color:#475569">${business.address || ''} ${business.phone || ''}</div></div>
      <div style="text-align:right"><strong>OFFICIAL RECEIPT</strong><br/>#${payment.receiptNumber}<br/>${formatDateDisplay(payment.paidDate)}</div></div>
      <div><strong>Member:</strong> ${payment.memberName} (${payment.memberCode || ''})<br/>
      <strong>Method:</strong> ${payment.channel.toUpperCase()} / ${payment.method.toUpperCase()} · <strong>Status:</strong> ${payment.status.toUpperCase()}</div>
      <table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>
      <tr><td>${payment.planName || 'Membership Fee'} (${payment.paymentType.replace(/_/g, ' ')})</td><td class="r">${formatCurrency(payment.amount, business.currency)}</td></tr>
      <tr><td>Discount</td><td class="r">- ${formatCurrency(payment.discount, business.currency)}</td></tr>
      <tr><td><strong>Net Paid</strong></td><td class="r"><strong>${formatCurrency(payment.netAmount, business.currency)}</strong></td></tr>
      <tr><td>Balance Due After</td><td class="r">${formatCurrency(payment.dueAmountAfter, business.currency)}</td></tr>
      </tbody></table>
      <p style="margin-top:28px;font-size:12px;color:#64748b">${settings?.receiptFooter || 'Thank you for your payment.'}</p>
      <script>window.onload=()=>window.print()</script></body></html>`;
    win.document.write(html);
    win.document.close();
  };

  // Expense Modal handlers
  const openExpenseModal = (exp?: Expense) => {
    if (exp) {
      setEditingExpense(exp);
      setExpTitle(exp.title);
      setExpCategory(exp.category);
      setExpAmount(String(exp.amount));
      setExpDate(exp.expenseDate);
      setExpMethod(exp.paymentMethod);
      setExpVendor(exp.vendor || '');
      setExpRef(exp.referenceNumber || '');
      setExpNotes(exp.notes || '');
    } else {
      setEditingExpense(null);
      setExpTitle('');
      setExpCategory('Rent');
      setExpAmount('');
      setExpDate(todayISO());
      setExpMethod('bank_transfer');
      setExpVendor('');
      setExpRef('');
      setExpNotes('');
    }
    setExpModalOpen(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setExpSaving(true);
    const now = new Date().toISOString();
    try {
      const exp: Expense = {
        id: editingExpense?.id || generateSafeId('exp'),
        businessId: business.id,
        title: expTitle.trim(),
        category: expCategory,
        amount: Math.max(0, Number(expAmount) || 0),
        expenseDate: expDate,
        paymentMethod: expMethod,
        vendor: expVendor.trim(),
        referenceNumber: expRef.trim(),
        notes: expNotes.trim(),
        recordedByUid: editingExpense?.recordedByUid || userProfile.uid,
        recordedByName: editingExpense?.recordedByName || userProfile.displayName,
        createdAt: editingExpense?.createdAt || now,
        updatedAt: now,
      };
      await saveExpense(business.id, exp, !editingExpense);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        editingExpense ? 'EXPENSE_UPDATED' : 'EXPENSE_RECORDED',
        'Expenses',
        `${exp.category}: ${exp.title} (${formatCurrency(exp.amount, business.currency)})`,
        exp.id
      );
      setExpModalOpen(false);
    } finally {
      setExpSaving(false);
    }
  };

  // =========================================================
  // ROUTE: FEE COLLECTION
  // =========================================================
  if (route === 'finance-collect') {
    return (
      <div className="max-w-5xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Fee Collection System
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Record verified manual collections or generate gateway-verified online payment links
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('finance-history')}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            View Payment History
          </button>
        </div>

        {payError && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {payError}
          </div>
        )}
        {payNotice && (
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
            {payNotice}
          </div>
        )}
        {payWaNotice && (
          <div
            className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
              payWaNotice.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              {payWaNotice.text}
            </span>
            {payWaNotice.type === 'warn' && (
              <button
                type="button"
                onClick={() => onNavigate('mgmt-settings')}
                className="font-semibold underline shrink-0"
              >
                Open Settings
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCollectPayment}
            className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setChannel('manual')}
                className={`py-2 rounded-md text-xs font-medium transition-colors ${
                  channel === 'manual'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                A. Manual Payment (Cash / UPI / Bank)
              </button>
              <button
                type="button"
                onClick={() => setChannel('online')}
                className={`py-2 rounded-md text-xs font-medium transition-colors ${
                  channel === 'online'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                B. Online Payment Link (Gateway)
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Select {cat.memberNoun} *
              </label>
              <select
                value={selectedMemberId}
                onChange={(e) => handleSelectMemberForPay(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                {members.length === 0 && <option value="">No members registered yet</option>}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} ({m.memberCode}) — Due: {formatCurrency(m.pendingAmount, business.currency)}
                  </option>
                ))}
              </select>
            </div>

            {selectedMember && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Current Plan</div>
                  <div className="font-semibold text-slate-900 dark:text-white">{selectedMember.planName}</div>
                </div>
                <div>
                  <div className="text-slate-500">Total Paid</div>
                  <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(selectedMember.amountPaid, business.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Pending Balance</div>
                  <div className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    {formatCurrency(selectedMember.pendingAmount, business.currency)}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Membership Plan
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleFetchMemberships()}
                    disabled={loadingPlans}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingPlans ? 'animate-spin' : ''}`} />
                    {loadingPlans ? 'Fetching...' : 'Refresh'}
                  </button>
                </div>
                <select
                  value={selectedPlanId}
                  onMouseDown={() => void handleFetchMemberships()}
                  onFocus={() => void handleFetchMemberships()}
                  onChange={(e) => handleSelectPlanForPay(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="">
                    {sortedPlans.length === 0
                      ? loadingPlans
                        ? 'Fetching memberships...'
                        : 'Select membership (none found)'
                      : 'Keep current / select membership'}
                  </option>
                  {sortedPlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} — {plan.durationDays} days —{' '}
                      {formatCurrency(plan.price, business.currency)}
                      {plan.active ? '' : ' (Inactive)'}
                    </option>
                  ))}
                </select>
                {plansFetchError && (
                  <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{plansFetchError}</p>
                )}
              </div>

              {selectedPlan ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      Next Due Date *
                    </span>
                  </label>
                  <input
                    type="date"
                    required
                    value={nextDueDate}
                    onChange={(e) => {
                      setNextDueDate(e.target.value);
                      setNextDueDateEdited(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {nextDueDateEdited
                      ? `Custom due date selected (${formatDateDisplay(nextDueDate)})`
                      : `Auto-set from ${selectedPlan.durationDays} day plan — editable`}
                  </p>
                </div>
              ) : (
                <div className="flex items-end">
                  <div className="w-full px-3 py-2 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-xs text-slate-500 dark:text-slate-400">
                    Select a membership to view and edit next due date.
                  </div>
                </div>
              )}

              <div className="sm:col-span-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Additional Facilities (Optional — Auto Calculates Amount)
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleFetchFacilities()}
                      disabled={loadingFacilities}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingFacilities ? 'animate-spin' : ''}`} />
                      {loadingFacilities ? 'Fetching...' : 'Refresh'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('members-facilities')}
                      className="text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:underline"
                    >
                      Manage
                    </button>
                  </div>
                </div>

                {selectableFacilities.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    No additional facilities yet. Add add-ons like Locker or Parking under Additional Facilities in the sidebar.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selectableFacilities.map((fac) => {
                      const checked = selectedFacilityIds.includes(fac.id);
                      return (
                        <label
                          key={fac.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'border-slate-900 dark:border-blue-500 bg-slate-50 dark:bg-blue-950/30'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleFacilityForPay(fac)}
                            />
                            <span className="font-medium text-slate-900 dark:text-white truncate">
                              {fac.name}
                            </span>
                          </span>
                          <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                            +{formatCurrency(fac.price, business.currency)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {(selectedPlan || selectedFacilities.length > 0) && (
                  <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400">
                    <span>
                      Plan: <strong className="font-mono text-slate-900 dark:text-white">{formatCurrency(selectedPlan?.price || 0, business.currency)}</strong>
                    </span>
                    <span>
                      Facilities ({selectedFacilities.length}): <strong className="font-mono text-slate-900 dark:text-white">{formatCurrency(selectedFacilitiesTotal, business.currency)}</strong>
                    </span>
                    <span>
                      Total: <strong className="font-mono text-blue-700 dark:text-blue-400">{formatCurrency((selectedPlan?.price || 0) + selectedFacilitiesTotal, business.currency)}</strong>
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Purpose
                </label>
                <select
                  value={paymentType}
                  onChange={(e) => {
                    const nextPurpose = e.target.value as PaymentType;
                    setPaymentType(nextPurpose);
                    if (selectedPlan && !nextDueDateEdited) {
                      setNextDueDate(
                        computeNextDueDate(selectedMember, selectedPlan, paidDate, nextPurpose)
                      );
                    }
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="membership_fee">Membership Fee</option>
                  <option value="partial_settlement">Pending / Partial Settlement</option>
                  <option value="renewal">Renewal Fee</option>
                  <option value="upgrade">Plan Upgrade Fee</option>
                </select>
              </div>

              {channel === 'manual' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Manual Method
                  </label>
                  <select
                    value={manualMethod}
                    onChange={(e) => setManualMethod(e.target.value as typeof manualMethod)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI (Manual Verification)</option>
                    <option value="bank_transfer">Bank Transfer / NEFT / IMPS</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Gateway Provider
                  </label>
                  <div className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 uppercase font-mono">
                    {settings?.paymentGatewayProvider || 'stripe'}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Amount ({business.currency}) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Discount ({business.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Date
                </label>
                <input
                  type="date"
                  value={paidDate}
                  onChange={(e) => {
                    const nextPaidDate = e.target.value;
                    setPaidDate(nextPaidDate);
                    if (selectedPlan && !nextDueDateEdited) {
                      setNextDueDate(
                        computeNextDueDate(selectedMember, selectedPlan, nextPaidDate, paymentType)
                      );
                    }
                  }}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reference / Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="UTR / Cash counter note"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {selectedMember && (() => {
              const gross = Math.max(0, Number(amountInput) || 0);
              const disc = Math.max(0, Number(discountInput) || 0);
              const net = Math.max(0, gross - disc);
              const dueAfter = computeDueAfter(selectedMember, selectedPlan, paymentType, gross);
              const previewMember = selectedPlan
                ? { ...selectedMember, planName: selectedPlan.name }
                : selectedMember;
              const previewText = renderFeeCollectionMessage(
                getFeeCollectionTemplate(settings),
                business,
                previewMember,
                {
                  receiptNumber: `${business.receiptPrefix || cat.receiptPrefix}-XXXX`,
                  netAmount: net,
                  discount: disc,
                  dueAmountAfter: dueAfter,
                  method: channel === 'manual' ? manualMethod : 'payment_link',
                  paidDate,
                  paymentLinkUrl: '',
                }
              );
              const waConnected = waSession?.status === 'connected';
              const consentBlocked =
                settings?.whatsappRequireConsent !== false && !selectedMember.whatsappConsent;

              return (
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <label
                      className={`flex items-center gap-2 text-xs font-medium ${
                        consentBlocked
                          ? 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                          : 'text-slate-900 dark:text-white cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={consentBlocked}
                        checked={sendFeeWhatsApp}
                        onChange={(e) => setSendFeeWhatsApp(e.target.checked)}
                      />
                      <MessageSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      Send fee collection WhatsApp message to {selectedMember.fullName}
                    </label>
                    <div className="flex items-center gap-3 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                        <span
                          className={`inline-flex h-2 w-2 rounded-full ${
                            waConnected
                              ? 'bg-emerald-500'
                              : waSession?.status === 'waiting_for_qr' ||
                                waSession?.status === 'reconnecting'
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                          }`}
                        />
                        {waSession ? WHATSAPP_STATUS_LABELS[waSession.status] : 'Disconnected'}
                      </span>
                      {!waConnected && (
                        <button
                          type="button"
                          onClick={() => onNavigate('mgmt-settings')}
                          className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                        >
                          Connect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowFeePreview((v) => !v)}
                        className="text-slate-600 dark:text-slate-300 font-medium hover:underline"
                      >
                        {showFeePreview ? 'Hide Preview' : 'Preview'}
                      </button>
                    </div>
                  </div>
                  {consentBlocked && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400">
                      This {cat.memberNoun.toLowerCase()} has not opted in to WhatsApp messages on their profile.
                    </p>
                  )}
                  {(showFeePreview || sendFeeWhatsApp) && (
                    <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {previewText}
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                <div>
                  Net Payable:{' '}
                  <strong className="text-base font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(
                      Math.max(0, (Number(amountInput) || 0) - (Number(discountInput) || 0)),
                      business.currency
                    )}
                  </strong>
                </div>
                {selectedMember && (
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Balance after payment:{' '}
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {formatCurrency(
                        computeDueAfter(
                          selectedMember,
                          selectedPlan,
                          paymentType,
                          Math.max(0, Number(amountInput) || 0)
                        ),
                        business.currency
                      )}
                    </span>
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={submittingPay || !selectedMember}
                className="px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60"
              >
                {submittingPay
                  ? 'Processing...'
                  : channel === 'manual'
                  ? 'Record Verified Payment & Issue Receipt'
                  : 'Generate Online Payment Link'}
              </button>
            </div>
          </form>

          {/* Receipt & Link Output Panel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Receipt & Verification Output
            </h2>
            {!lastReceipt ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Complete a manual fee collection or generate an online payment link to download PDF receipts, print counter slips, or share payment links via WhatsApp.
              </p>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="font-mono font-semibold text-slate-900 dark:text-white">
                    #{lastReceipt.receiptNumber}
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">
                    {lastReceipt.memberName} · {formatCurrency(lastReceipt.netAmount, business.currency)}
                  </div>
                  <div
                    className={`font-medium ${
                      lastReceipt.status === 'verified' ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  >
                    Status: {lastReceipt.status === 'verified' ? 'Verified' : 'Pending Gateway Verification'}
                  </div>
                </div>

                {lastReceipt.paymentLinkUrl && (
                  <div className="space-y-2">
                    <div className="text-slate-500">Online Payment Link</div>
                    <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] break-all">
                      {lastReceipt.paymentLinkUrl}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(lastReceipt.paymentLinkUrl || '')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 font-medium"
                      >
                        <Copy className="w-3 h-3" />
                        Copy Link
                      </button>
                      <a
                        href={lastReceipt.paymentLinkUrl}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-blue-300 text-blue-600 font-medium"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Open Checkout
                      </a>
                      {lastReceipt.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleVerifyOnlinePayment(lastReceipt)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 text-white font-medium"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Verify Gateway Status
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => downloadPaymentReceiptPdf(lastReceipt, business, settings)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PDF Receipt
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintReceipt(lastReceipt)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-medium"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print
                  </button>
                  {selectedMember && (
                    <button
                      type="button"
                      onClick={() =>
                        onQuickWhatsApp(
                          selectedMember,
                          lastReceipt.status === 'verified' ? 'payment_confirmation' : 'fee_due',
                          lastReceipt.paymentLinkUrl
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-700 dark:text-emerald-400 font-medium"
                    >
                      Share via WhatsApp
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================
  // ROUTE: PAYMENT HISTORY
  // =========================================================
  if (route === 'finance-history') {
    const filtered = payments.filter((p) => {
      if (historyStatus !== 'all' && p.status !== historyStatus) return false;
      if (historyChannel !== 'all' && p.channel !== historyChannel) return false;
      if (historySearch.trim()) {
        const q = historySearch.toLowerCase();
        const hay = `${p.receiptNumber} ${p.memberName} ${p.memberCode || ''} ${p.method}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Transaction & Payment History
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {filtered.length} transactions · Verified revenue: {formatCurrency(finSummary.netRevenue, business.currency)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('finance-collect')}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
          >
            Collect New Fee
          </button>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search receipt #, member..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <select
            value={historyChannel}
            onChange={(e) => setHistoryChannel(e.target.value as typeof historyChannel)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          >
            <option value="all">All Channels</option>
            <option value="manual">Manual</option>
            <option value="online">Online Gateway</option>
          </select>
          <select
            value={historyStatus}
            onChange={(e) => setHistoryStatus(e.target.value as typeof historyStatus)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          >
            <option value="all">All Statuses</option>
            <option value="verified">Verified</option>
            <option value="pending">Pending Gateway</option>
            <option value="refunded">Refunded</option>
            <option value="failed">Failed</option>
          </select>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No payment records match your filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 font-medium">Receipt</th>
                    <th className="py-3 px-4 font-medium">{cat.memberNoun}</th>
                    <th className="py-3 px-4 font-medium">Channel & Method</th>
                    <th className="py-3 px-4 font-medium text-right">Net Amount</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-mono">
                        <div className="font-semibold text-slate-900 dark:text-white">{p.receiptNumber}</div>
                        <div className="text-[11px] text-slate-500">{formatDateDisplay(p.paidDate)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-white">{p.memberName}</div>
                        <div className="text-[11px] text-slate-500">{p.planName || p.paymentType}</div>
                      </td>
                      <td className="py-3 px-4 capitalize">
                        <div className="text-slate-800 dark:text-slate-200">
                          {p.channel} · {p.method.replace('_', ' ')}
                        </div>
                        <div className="text-[11px] text-slate-500">By {p.recordedByName}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(p.netAmount, business.currency)}
                        </div>
                        {p.isPartial && (
                          <div className="text-[11px] text-amber-600">
                            Partial · Due {formatCurrency(p.dueAmountAfter, business.currency)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-medium">
                        <span
                          className={
                            p.status === 'verified'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : p.status === 'pending'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {p.status === 'verified'
                            ? 'Verified'
                            : p.status === 'pending'
                            ? 'Pending'
                            : p.status === 'refunded'
                            ? 'Refunded'
                            : 'Failed'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {p.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => setVerifyModalPayment(p)}
                              title="Verify Online Payment"
                              className="px-2 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-medium"
                            >
                              Verify
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => downloadPaymentReceiptPdf(p, business, settings)}
                            title="Download PDF Receipt"
                            className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintReceipt(p)}
                            title="Print Receipt"
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {isBusinessAdmin && p.status === 'verified' && (
                            <button
                              type="button"
                              onClick={() => handleIssueRefund(p)}
                              title="Issue Refund"
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {verifyModalPayment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Verify Gateway Payment
                </h3>
                <button type="button" onClick={() => setVerifyModalPayment(null)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Receipt <span className="font-mono">{verifyModalPayment.receiptNumber}</span> · Amount{' '}
                <strong className="font-mono">{formatCurrency(verifyModalPayment.netAmount, business.currency)}</strong>
              </p>
              {verifyModalPayment.paymentLinkUrl && (
                <a
                  href={verifyModalPayment.paymentLinkUrl}
                  className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:underline"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Open Checkout Link
                </a>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Optional Verification Token Override
                </label>
                <input
                  type="text"
                  value={verifyTokenInput}
                  onChange={(e) => setVerifyTokenInput(e.target.value)}
                  placeholder="Uses payment link token automatically if blank"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVerifyModalPayment(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={verifyingOnline}
                  onClick={() => handleVerifyOnlinePayment(verifyModalPayment, verifyTokenInput)}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white"
                >
                  {verifyingOnline ? 'Verifying...' : 'Verify with Gateway'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================
  // ROUTE: PENDING FEES & DUE RECORDS
  // =========================================================
  if (route === 'finance-pending') {
    const dueMembers = members.filter((m) => (m.pendingAmount || 0) > 0);
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Pending Fees & Due Payment Records
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {dueMembers.length} accounts with outstanding balance · Total due:{' '}
              <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                {formatCurrency(finSummary.pendingFeesTotal, business.currency)}
              </span>
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {dueMembers.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              All registered members have zero pending balances.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 font-medium">{cat.memberNoun}</th>
                    <th className="py-3 px-4 font-medium">Plan</th>
                    <th className="py-3 px-4 font-medium text-right">Plan Fee</th>
                    <th className="py-3 px-4 font-medium text-right">Paid</th>
                    <th className="py-3 px-4 font-medium text-right">Pending Due</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dueMembers.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{m.fullName}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {m.memberCode} · {m.mobile}
                        </div>
                      </td>
                      <td className="py-3 px-4">{m.planName}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(m.planFee, business.currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(m.amountPaid, business.currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                        {formatCurrency(m.pendingAmount, business.currency)}
                      </td>
                      <td className="py-3 px-4 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectMemberForPay(m.id);
                            onNavigate('finance-collect');
                          }}
                          className="px-2.5 py-1 rounded-md bg-slate-900 dark:bg-blue-600 text-white text-[11px] font-medium"
                        >
                          Collect Due
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuickWhatsApp(m, 'fee_due')}
                          className="px-2.5 py-1 rounded-md border border-emerald-300 text-emerald-700 dark:text-emerald-400 text-[11px] font-medium"
                        >
                          WhatsApp Due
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
    );
  }

  // =========================================================
  // ROUTE: REVENUE ANALYTICS
  // =========================================================
  if (route === 'finance-revenue') {
    const today = todayISO();
    const weekRev = payments
      .filter((p) => p.status === 'verified' && p.paymentType !== 'refund' && daysBetween(p.paidDate, today) <= 7 && daysBetween(p.paidDate, today) >= 0)
      .reduce((s, p) => s + p.netAmount, 0);
    const yearPrefix = today.slice(0, 4);
    const yearRev = payments
      .filter((p) => p.status === 'verified' && p.paymentType !== 'refund' && p.paidDate.startsWith(yearPrefix))
      .reduce((s, p) => s + p.netAmount, 0);

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Revenue Ledger</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Verified daily, weekly, monthly, and yearly revenue breakdown
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              exportReportToPdf(
                'Revenue Report',
                business.name,
                ['Receipt #', 'Date', 'Member', 'Method', 'Status', 'Net Amount'],
                payments
                  .filter((p) => p.status === 'verified')
                  .map((p) => [p.receiptNumber, p.paidDate, p.memberName, p.method, p.status, p.netAmount]),
                [`Total Net Revenue: ${formatCurrency(finSummary.netRevenue, business.currency)}`]
              )
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Download Revenue PDF
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            ['Today', finSummary.todayCollection],
            ['Last 7 Days', weekRev],
            ['This Month', finSummary.monthRevenue],
            [`Year ${yearPrefix}`, yearRev],
          ].map(([label, val]) => (
            <div
              key={String(label)}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(Number(val), business.currency)}
              </div>
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Revenue by Payment Method
          </h2>
          {Object.keys(finSummary.revenueByMethod).length === 0 ? (
            <p className="text-xs text-slate-500">No verified payments recorded yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {Object.entries(finSummary.revenueByMethod).map(([method, amount]) => (
                <div
                  key={method}
                  className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40"
                >
                  <div className="text-xs uppercase text-slate-500 font-medium">
                    {method.replace('_', ' ')}
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(amount, business.currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================
  // ROUTE: EXPENSES
  // =========================================================
  if (route === 'finance-expenses') {
    const filteredExpenses = expenses.filter(
      (e) => expCategoryFilter === 'all' || e.category === expCategoryFilter
    );

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Operating Expenses
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Total recorded expenses:{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(finSummary.totalExpenses, business.currency)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => openExpenseModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
          >
            <Plus className="w-4 h-4" />
            Add Expense
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {EXPENSE_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setExpCategoryFilter(expCategoryFilter === c ? 'all' : c)}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                expCategoryFilter === c
                  ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="text-xs text-slate-500">{c}</div>
              <div className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(finSummary.expensesByCategory[c] || 0, business.currency)}
              </div>
            </button>
          ))}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredExpenses.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No expense records found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Expense Title</th>
                    <th className="py-3 px-4 font-medium">Category</th>
                    <th className="py-3 px-4 font-medium">Method / Vendor</th>
                    <th className="py-3 px-4 font-medium text-right">Amount</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExpenses.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-mono">{formatDateDisplay(e.expenseDate)}</td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">{e.title}</td>
                      <td className="py-3 px-4">{e.category}</td>
                      <td className="py-3 px-4 text-slate-500">
                        {e.paymentMethod.replace('_', ' ')} {e.vendor ? `· ${e.vendor}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(e.amount, business.currency)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isBusinessAdmin && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openExpenseModal(e)}
                              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeExpense(business.id, e.id)}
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

        {expModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingExpense ? 'Edit Expense' : 'Record Expense'}
                </h2>
                <button type="button" onClick={() => setExpModalOpen(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <form onSubmit={handleSaveExpense} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    placeholder="e.g. Monthly Commercial Rent"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Category
                    </label>
                    <select
                      value={expCategory}
                      onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {EXPENSE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Amount ({business.currency}) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Expense Date
                    </label>
                    <input
                      type="date"
                      value={expDate}
                      onChange={(e) => setExpDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Payment Method
                    </label>
                    <select
                      value={expMethod}
                      onChange={(e) => setExpMethod(e.target.value as typeof expMethod)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="card">Card</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Vendor / Payee
                    </label>
                    <input
                      type="text"
                      value={expVendor}
                      onChange={(e) => setExpVendor(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Bill / Ref #
                    </label>
                    <input
                      type="text"
                      value={expRef}
                      onChange={(e) => setExpRef(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setExpModalOpen(false)}
                    className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={expSaving}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                  >
                    {expSaving ? 'Saving...' : 'Save Expense'}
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
  // ROUTE: PROFIT & LOSS STATEMENT
  // =========================================================
  const periodKeys = Array.from(
    new Set([
      ...payments.map((p) => (pnlMode === 'monthly' ? p.paidDate.slice(0, 7) : p.paidDate.slice(0, 4))),
      ...expenses.map((e) => (pnlMode === 'monthly' ? e.expenseDate.slice(0, 7) : e.expenseDate.slice(0, 4))),
    ])
  )
    .filter(Boolean)
    .sort()
    .reverse();

  const pnlRows = periodKeys.map((period) => {
    const rev = payments
      .filter((p) => p.status === 'verified' && p.paidDate.startsWith(period))
      .reduce((s, p) => s + (p.paymentType === 'refund' ? -p.netAmount : p.netAmount), 0);
    const exp = expenses
      .filter((e) => e.expenseDate.startsWith(period))
      .reduce((s, e) => s + e.amount, 0);
    return { period, revenue: Math.max(0, rev), expenses: exp, netProfit: Math.max(0, rev) - exp };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Profit & Loss Statement
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Verified revenue minus operating expenses · Zero double-counting of refunds or partial installments
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportTableToExcel(
                `${business.name}_PnL_${pnlMode}`,
                'Profit & Loss',
                pnlRows.map((r) => ({
                  Period: r.period,
                  Verified_Revenue: r.revenue,
                  Operating_Expenses: r.expenses,
                  Net_Profit: r.netProfit,
                }))
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() =>
              exportReportToPdf(
                `Profit & Loss (${pnlMode})`,
                business.name,
                ['Period', 'Verified Revenue', 'Operating Expenses', 'Net Profit'],
                pnlRows.map((r) => [r.period, r.revenue, r.expenses, r.netProfit]),
                [
                  `Total Net Revenue: ${formatCurrency(finSummary.netRevenue, business.currency)}`,
                  `Total Expenses: ${formatCurrency(finSummary.totalExpenses, business.currency)}`,
                  `Net Profit: ${formatCurrency(finSummary.netProfit, business.currency)}`,
                ]
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Download P&L PDF
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500">Total Verified Revenue</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
            {formatCurrency(finSummary.netRevenue, business.currency)}
          </div>
          {finSummary.markedRefundedTotal > 0 && (
            <div className="mt-1 text-[11px] text-slate-500 font-mono">
              Excluded refunded: {formatCurrency(finSummary.markedRefundedTotal, business.currency)}
            </div>
          )}
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500">Total Operating Expenses</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatCurrency(finSummary.totalExpenses, business.currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500">Net Profit</div>
          <div
            className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
              finSummary.netProfit >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatCurrency(finSummary.netProfit, business.currency)}
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Period Breakdown
          </h2>
          <div className="inline-flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setPnlMode('monthly')}
              className={`px-3 py-1 rounded-md text-xs font-medium ${
                pnlMode === 'monthly'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setPnlMode('yearly')}
              className={`px-3 py-1 rounded-md text-xs font-medium ${
                pnlMode === 'yearly'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Yearly
            </button>
          </div>
        </div>
        {pnlRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No financial periods recorded yet.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 font-medium">Period</th>
                <th className="py-3 px-4 font-medium text-right">Verified Revenue</th>
                <th className="py-3 px-4 font-medium text-right">Operating Expenses</th>
                <th className="py-3 px-4 font-medium text-right">Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {pnlRows.map((r) => (
                <tr key={r.period}>
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{r.period}</td>
                  <td className="py-3 px-4 text-right text-blue-700 dark:text-blue-400">
                    {formatCurrency(r.revenue, business.currency)}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-700 dark:text-slate-300">
                    {formatCurrency(r.expenses, business.currency)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-semibold ${
                      r.netProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {formatCurrency(r.netProfit, business.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
