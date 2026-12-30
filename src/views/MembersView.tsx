import React, { useMemo, useState } from 'react';
import {
  CreditCard,
  Edit3,
  Eye,
  IdCard,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AdditionalFacility,
  Business,
  BusinessSettings,
  Member,
  MembershipPlan,
  Payment,
  PlanBillingCycle,
  SelectedFacility,
  SidebarRoute,
  UserProfile,
  WhatsAppSessionSnapshot,
} from '../types/erp';
import { getCategoryDefinition } from '../config/businessCategories';
import {
  fetchWhatsAppStatus,
  subscribeWhatsAppEvents,
  WHATSAPP_STATUS_LABELS,
} from '../lib/whatsappWebClient';
import {
  dispatchTemplateWhatsAppMessage,
  getAddMemberTemplate,
  renderAddMemberMessage,
} from '../lib/whatsappTemplates';
import {
  computeEffectiveMemberStatus,
  createBusinessNotification,
  removeMember,
  removePlan,
  saveMember,
  savePayment,
  savePlan,
  writeAuditLog,
} from '../lib/erpService';
import {
  addDaysISO,
  compressImageToDataUrl,
  formatCurrency,
  formatDateDisplay,
  generateReceiptNumber,
  generateSafeId,
  todayISO,
} from '../lib/formatters';
import { downloadMemberIdCardPdf, downloadPaymentReceiptPdf } from '../lib/pdfGenerators';

interface Props {
  route: 'members-add' | 'members-view' | 'members-plans' | 'members-expired';
  business: Business;
  settings: BusinessSettings | null;
  userProfile: UserProfile;
  isBusinessAdmin: boolean;
  members: Member[];
  plans: MembershipPlan[];
  facilities: AdditionalFacility[];
  payments: Payment[];
  onNavigate: (route: SidebarRoute) => void;
  onQuickWhatsApp: (member: Member) => void;
}

export const MembersView: React.FC<Props> = ({
  route,
  business,
  settings,
  userProfile,
  isBusinessAdmin,
  members,
  plans,
  facilities,
  payments,
  onNavigate,
  onQuickWhatsApp,
}) => {
  const cat = getCategoryDefinition(business.category);

  // Member search & filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expired' | 'suspended'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'paid' | 'partial' | 'pending' | 'overdue'>('all');
  const [planFilter, setPlanFilter] = useState('all');

  // Add/Edit member state
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [profileMember, setProfileMember] = useState<Member | null>(null);
  const [renewModalMember, setRenewModalMember] = useState<Member | null>(null);

  // Add/Edit form fields
  const [memberCode, setMemberCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [registrationDate, setRegistrationDate] = useState(todayISO());
  const [planId, setPlanId] = useState(plans[0]?.id || '');
  const [membershipStartDate, setMembershipStartDate] = useState(todayISO());
  const [membershipExpiryDate, setMembershipExpiryDate] = useState(
    addDaysISO(todayISO(), plans[0]?.durationDays || 30)
  );
  const [initialPaidAmount, setInitialPaidAmount] = useState<string>('');
  const [initialPayMethod, setInitialPayMethod] = useState<'cash' | 'upi' | 'bank_transfer'>('cash');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [selectedFacilityIds, setSelectedFacilityIds] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [categoryData, setCategoryData] = useState<Record<string, string>>({});
  const [memberSaving, setMemberSaving] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberSuccess, setMemberSuccess] = useState<string | null>(null);
  const [sendWelcomeWhatsApp, setSendWelcomeWhatsApp] = useState(false);
  const [showWelcomePreview, setShowWelcomePreview] = useState(false);
  const [waSession, setWaSession] = useState<WhatsAppSessionSnapshot | null>(null);
  const [waFeedback, setWaFeedback] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null);

  // Renewal / Upgrade / Downgrade modal state
  const [renewPlanId, setRenewPlanId] = useState('');
  const [renewActionType, setRenewActionType] = useState<'renewal' | 'upgrade'>('renewal');
  const [renewStartDate, setRenewStartDate] = useState(todayISO());
  const [renewPaidNow, setRenewPaidNow] = useState('');
  const [renewMethod, setRenewMethod] = useState<'cash' | 'upi' | 'bank_transfer'>('cash');
  const [renewSubmitting, setRenewSubmitting] = useState(false);

  // Plan modal state
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<MembershipPlan | null>(null);
  const [planName, setPlanName] = useState('');
  const [planCycle, setPlanCycle] = useState<PlanBillingCycle>('monthly');
  const [planDuration, setPlanDuration] = useState('30');
  const [planPrice, setPlanPrice] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [planFeaturesText, setPlanFeaturesText] = useState('');
  const [planActive, setPlanActive] = useState(true);
  const [planSaving, setPlanSaving] = useState(false);

  const resetAddForm = () => {
    const nextNum = String(members.length + 1).padStart(4, '0');
    const prefix = business.memberIdPrefix || cat.memberIdPrefix;
    const defaultPlan = plans.find((p) => p.active) || plans[0];
    setEditingMember(null);
    setMemberCode(`${prefix}-${nextNum}`);
    setFullName('');
    setMobile('');
    setEmail('');
    setAddress('');
    setPhotoDataUrl('');
    setRegistrationDate(todayISO());
    setPlanId(defaultPlan?.id || '');
    setMembershipStartDate(todayISO());
    setMembershipExpiryDate(addDaysISO(todayISO(), defaultPlan?.durationDays || 30));
    setInitialPaidAmount(defaultPlan ? String(defaultPlan.price) : '0');
    setSelectedFacilityIds([]);
    setWhatsappConsent(true);
    setNotes('');
    setCategoryData({});
    setMemberError(null);
    setMemberSuccess(null);
    setSendWelcomeWhatsApp(false);
    setShowWelcomePreview(false);
  };

  // Ensure default memberCode and planId on add route
  React.useEffect(() => {
    if (route === 'members-add' && !editingMember && !memberCode) {
      resetAddForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, plans.length]);

  React.useEffect(() => {
    if (route !== 'members-add') return;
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

  const openEditMember = (m: Member) => {
    setEditingMember(m);
    setMemberCode(m.memberCode);
    setFullName(m.fullName);
    setMobile(m.mobile);
    setEmail(m.email || '');
    setAddress(m.address || '');
    setPhotoDataUrl(m.photoDataUrl || '');
    setRegistrationDate(m.registrationDate);
    setPlanId(m.planId);
    setMembershipStartDate(m.membershipStartDate);
    setMembershipExpiryDate(m.membershipExpiryDate);
    setWhatsappConsent(m.whatsappConsent);
    setSelectedFacilityIds(Array.isArray(m.facilities) ? m.facilities.map((f) => f.facilityId) : []);
    setNotes(m.notes || '');
    setCategoryData(m.categoryData || {});
    setMemberError(null);
    setMemberSuccess(null);
  };

  const resolveSelectedFacilities = (ids: string[]): SelectedFacility[] => {
    const result: SelectedFacility[] = [];
    for (const id of ids) {
      const live = facilities.find((f) => f.id === id);
      if (live) {
        result.push({ facilityId: live.id, name: live.name, price: Math.max(0, Number(live.price) || 0) });
        continue;
      }
      const existing = editingMember?.facilities?.find((f) => f.facilityId === id);
      if (existing) result.push(existing);
    }
    return result;
  };

  const selectableFacilities = useMemo(() => {
    const assignedIds = new Set(editingMember?.facilities?.map((f) => f.facilityId) || []);
    return [...facilities]
      .filter((f) => f.active || assignedIds.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [facilities, editingMember]);

  const handleToggleFacilityInForm = (facilityId: string) => {
    const nextIds = selectedFacilityIds.includes(facilityId)
      ? selectedFacilityIds.filter((id) => id !== facilityId)
      : [...selectedFacilityIds, facilityId];
    setSelectedFacilityIds(nextIds);
    if (!editingMember) {
      const chosenPlan = plans.find((p) => p.id === planId);
      const nextFacilitiesTotal = resolveSelectedFacilities(nextIds).reduce(
        (sum, f) => sum + f.price,
        0
      );
      setInitialPaidAmount(String((chosenPlan?.price || 0) + nextFacilitiesTotal));
    }
  };

  const handlePlanChangeInForm = (newPlanId: string, startIso: string) => {
    setPlanId(newPlanId);
    const chosen = plans.find((p) => p.id === newPlanId);
    if (chosen) {
      setMembershipExpiryDate(addDaysISO(startIso, chosen.durationDays));
      if (!editingMember) {
        const currentFacilitiesTotal = resolveSelectedFacilities(selectedFacilityIds).reduce(
          (sum, f) => sum + f.price,
          0
        );
        setInitialPaidAmount(String(chosen.price + currentFacilitiesTotal));
      }
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 260, 75000);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'Unable to process image');
    }
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenPlan = plans.find((p) => p.id === planId);
    if (!chosenPlan) {
      setMemberError('Please select a membership plan first (or create one in Membership Plans).');
      return;
    }
    if (fullName.trim().length < 2 || mobile.trim().length < 6) {
      setMemberError('Full name and valid mobile number are required.');
      return;
    }

    setMemberSaving(true);
    setMemberError(null);
    const now = new Date().toISOString();

    try {
      const chosenFacilities = resolveSelectedFacilities(selectedFacilityIds);
      const facilitiesTotal = chosenFacilities.reduce((sum, f) => sum + f.price, 0);
      const totalFee = chosenPlan.price + facilitiesTotal;

      if (editingMember) {
        const prevFacilitiesKey = (editingMember.facilities || [])
          .map((f) => `${f.facilityId}:${f.price}`)
          .sort()
          .join('|');
        const nextFacilitiesKey = chosenFacilities
          .map((f) => `${f.facilityId}:${f.price}`)
          .sort()
          .join('|');
        const pricingChanged =
          editingMember.planId !== chosenPlan.id || prevFacilitiesKey !== nextFacilitiesKey;
        const nextPlanFee = pricingChanged ? totalFee : editingMember.planFee;
        const nextPending = pricingChanged
          ? Math.max(0, totalFee - editingMember.amountPaid)
          : editingMember.pendingAmount;
        const nextPayStatus: Member['paymentStatus'] =
          nextPending === 0 ? 'paid' : editingMember.amountPaid > 0 ? 'partial' : 'pending';

        const updated: Member = {
          ...editingMember,
          memberCode: memberCode.trim(),
          fullName: fullName.trim(),
          mobile: mobile.trim(),
          email: email.trim(),
          address: address.trim(),
          photoDataUrl,
          registrationDate,
          planId: chosenPlan.id,
          planName: chosenPlan.name,
          membershipStartDate,
          membershipExpiryDate,
          status: membershipExpiryDate < todayISO() ? 'expired' : editingMember.status === 'suspended' ? 'suspended' : 'active',
          planFee: nextPlanFee,
          pendingAmount: nextPending,
          paymentStatus: nextPayStatus,
          facilities: chosenFacilities,
          facilitiesFee: facilitiesTotal,
          whatsappConsent,
          notes: notes.trim(),
          categoryData,
          updatedAt: now,
        };
        await saveMember(business.id, updated, false);
        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'MEMBER_UPDATED',
          'Members',
          `Updated ${updated.fullName} (${updated.memberCode})`,
          updated.id
        );
        setEditingMember(null);
        setMemberSuccess(`${updated.fullName} updated successfully.`);
      } else {
        const id = generateSafeId('mem');
        const paidNow = Math.max(0, Math.min(Number(initialPaidAmount) || 0, totalFee));
        const pendingAmt = Math.max(0, totalFee - paidNow);
        const payStatus: Member['paymentStatus'] =
          pendingAmt === 0 ? 'paid' : paidNow > 0 ? 'partial' : 'pending';

        const newMember: Member = {
          id,
          businessId: business.id,
          memberCode: memberCode.trim() || `${cat.memberIdPrefix}-${members.length + 1}`,
          fullName: fullName.trim(),
          mobile: mobile.trim(),
          email: email.trim(),
          address: address.trim(),
          photoDataUrl,
          registrationDate,
          planId: chosenPlan.id,
          planName: chosenPlan.name,
          membershipStartDate,
          membershipExpiryDate,
          status: membershipExpiryDate < todayISO() ? 'expired' : 'active',
          paymentStatus: payStatus,
          planFee: totalFee,
          amountPaid: paidNow,
          pendingAmount: pendingAmt,
          facilities: chosenFacilities,
          facilitiesFee: facilitiesTotal,
          whatsappConsent,
          notes: notes.trim(),
          categoryData,
          createdByUid: userProfile.uid,
          createdAt: now,
          updatedAt: now,
        };

        await saveMember(business.id, newMember, true);

        if (paidNow > 0) {
          const payId = generateSafeId('pay');
          const receiptNumber = generateReceiptNumber(business.receiptPrefix || cat.receiptPrefix);
          const facilitySummary =
            chosenFacilities.length > 0
              ? ` | Add-ons: ${chosenFacilities.map((f) => f.name).join(', ')}`
              : '';
          const paymentRecord: Payment = {
            id: payId,
            businessId: business.id,
            receiptNumber,
            memberId: newMember.id,
            memberCode: newMember.memberCode,
            memberName: newMember.fullName,
            memberMobile: newMember.mobile,
            planId: chosenPlan.id,
            planName: chosenPlan.name,
            facilities: chosenFacilities,
            facilitiesFee: facilitiesTotal,
            paymentType: 'membership_fee',
            channel: 'manual',
            method: initialPayMethod,
            amount: paidNow,
            discount: 0,
            netAmount: paidNow,
            status: 'verified',
            isPartial: pendingAmt > 0,
            dueAmountAfter: pendingAmt,
            recordedByUid: userProfile.uid,
            recordedByName: userProfile.displayName,
            verifiedAt: now,
            paidDate: todayISO(),
            notes: `Initial registration fee${facilitySummary}`,
            createdAt: now,
            updatedAt: now,
          };
          await savePayment(business.id, paymentRecord, true);
        }

        await createBusinessNotification(business.id, {
          type: 'new_member',
          title: `New ${cat.memberNoun} Registered`,
          message: `${newMember.fullName} (${newMember.memberCode}) enrolled in ${chosenPlan.name}.`,
          severity: 'info',
          relatedEntityId: newMember.id,
        });

        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'MEMBER_CREATED',
          'Members',
          `Registered ${newMember.fullName} (${newMember.memberCode}) on ${chosenPlan.name}`,
          newMember.id
        );

        let waResultNotice: { type: 'ok' | 'warn'; text: string } | null = null;
        if (sendWelcomeWhatsApp) {
          const message = renderAddMemberMessage(
            getAddMemberTemplate(settings),
            business,
            newMember
          );
          const waRes = await dispatchTemplateWhatsAppMessage({
            business,
            settings,
            userProfile,
            member: newMember,
            messageType: 'custom',
            templateName: 'add_member',
            message,
            auditModule: 'Members',
          });
          waResultNotice = waRes.ok
            ? {
                type: 'ok',
                text: `Welcome WhatsApp message sent to ${newMember.mobile}.`,
              }
            : {
                type: 'warn',
                text: `Member saved, but WhatsApp message could not be sent: ${
                  waRes.error || 'Connect WhatsApp in Business Settings.'
                }`,
              };
        }

        resetAddForm();
        setMemberSuccess(`${newMember.fullName} registered (${newMember.memberCode}).`);
        setWaFeedback(waResultNotice);
      }
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'Failed to save member');
    } finally {
      setMemberSaving(false);
    }
  };

  const handleDeleteMember = async (m: Member) => {
    if (!isBusinessAdmin) return;
    await removeMember(business.id, m.id);
    await writeAuditLog(
      business.id,
      { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
      'MEMBER_DELETED',
      'Members',
      `Deleted member ${m.fullName} (${m.memberCode})`,
      m.id
    );
    if (profileMember?.id === m.id) setProfileMember(null);
  };

  const openRenewModal = (m: Member, mode: 'renewal' | 'upgrade' = 'renewal') => {
    setRenewModalMember(m);
    setRenewActionType(mode);
    const chosen = plans.find((p) => p.id === m.planId) || plans[0];
    setRenewPlanId(chosen?.id || '');
    const baseStart = m.membershipExpiryDate >= todayISO() ? addDaysISO(m.membershipExpiryDate, 1) : todayISO();
    setRenewStartDate(baseStart);
    setRenewPaidNow(chosen ? String(chosen.price) : '0');
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewModalMember) return;
    const chosenPlan = plans.find((p) => p.id === renewPlanId);
    if (!chosenPlan) return;
    setRenewSubmitting(true);
    const now = new Date().toISOString();
    try {
      const paidNow = Math.max(0, Number(renewPaidNow) || 0);
      const newPending = Math.max(0, (renewModalMember.pendingAmount || 0) + chosenPlan.price - paidNow);
      const newExpiry = addDaysISO(renewStartDate, chosenPlan.durationDays);
      const updated: Member = {
        ...renewModalMember,
        planId: chosenPlan.id,
        planName: chosenPlan.name,
        membershipStartDate: renewStartDate,
        membershipExpiryDate: newExpiry,
        status: 'active',
        planFee: chosenPlan.price,
        amountPaid: renewModalMember.amountPaid + paidNow,
        pendingAmount: newPending,
        paymentStatus: newPending === 0 ? 'paid' : 'partial',
        updatedAt: now,
      };
      await saveMember(business.id, updated, false);

      if (paidNow > 0) {
        const payId = generateSafeId('pay');
        const receiptNumber = generateReceiptNumber(business.receiptPrefix || cat.receiptPrefix);
        await savePayment(
          business.id,
          {
            id: payId,
            businessId: business.id,
            receiptNumber,
            memberId: updated.id,
            memberCode: updated.memberCode,
            memberName: updated.fullName,
            memberMobile: updated.mobile,
            planId: chosenPlan.id,
            planName: chosenPlan.name,
            paymentType: renewActionType,
            channel: 'manual',
            method: renewMethod,
            amount: paidNow,
            discount: 0,
            netAmount: paidNow,
            status: 'verified',
            isPartial: newPending > 0,
            dueAmountAfter: newPending,
            recordedByUid: userProfile.uid,
            recordedByName: userProfile.displayName,
            verifiedAt: now,
            paidDate: todayISO(),
            notes: `${renewActionType === 'upgrade' ? 'Plan change' : 'Membership renewal'} to ${chosenPlan.name}`,
            createdAt: now,
            updatedAt: now,
          },
          true
        );
      }

      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        renewActionType === 'upgrade' ? 'MEMBERSHIP_UPGRADED' : 'MEMBERSHIP_RENEWED',
        'Members',
        `${updated.fullName} -> ${chosenPlan.name} valid until ${newExpiry}`,
        updated.id
      );

      setRenewModalMember(null);
    } finally {
      setRenewSubmitting(false);
    }
  };

  // Plans CRUD
  const openPlanModal = (existing?: MembershipPlan) => {
    if (existing) {
      setEditingPlan(existing);
      setPlanName(existing.name);
      setPlanCycle(existing.billingCycle);
      setPlanDuration(String(existing.durationDays));
      setPlanPrice(String(existing.price));
      setPlanDesc(existing.description || '');
      setPlanFeaturesText((existing.features || []).join('\n'));
      setPlanActive(existing.active);
    } else {
      setEditingPlan(null);
      setPlanName('');
      setPlanCycle('monthly');
      setPlanDuration('30');
      setPlanPrice('');
      setPlanDesc('');
      setPlanFeaturesText('');
      setPlanActive(true);
    }
    setPlanModalOpen(true);
  };

  const handleCycleChange = (cycle: PlanBillingCycle) => {
    setPlanCycle(cycle);
    if (cycle === 'monthly') setPlanDuration('30');
    else if (cycle === 'quarterly') setPlanDuration('90');
    else if (cycle === 'half_yearly') setPlanDuration('180');
    else if (cycle === 'yearly') setPlanDuration('365');
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanSaving(true);
    const now = new Date().toISOString();
    try {
      const features = planFeaturesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12);

      const planObj: MembershipPlan = {
        id: editingPlan?.id || generateSafeId('plan'),
        businessId: business.id,
        name: planName.trim(),
        billingCycle: planCycle,
        durationDays: Math.max(1, Number(planDuration) || 30),
        price: Math.max(0, Number(planPrice) || 0),
        description: planDesc.trim(),
        features,
        active: planActive,
        createdAt: editingPlan?.createdAt || now,
        updatedAt: now,
      };
      await savePlan(business.id, planObj, !editingPlan);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        editingPlan ? 'PLAN_UPDATED' : 'PLAN_CREATED',
        'Membership Plans',
        `${planObj.name} (${planObj.durationDays} days · ${formatCurrency(planObj.price, business.currency)})`,
        planObj.id
      );
      setPlanModalOpen(false);
    } finally {
      setPlanSaving(false);
    }
  };

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      const effStatus = computeEffectiveMemberStatus(m);
      if (route === 'members-expired' && effStatus !== 'expired') return false;
      if (route === 'members-view' && statusFilter !== 'all' && effStatus !== statusFilter) return false;
      if (paymentFilter !== 'all' && m.paymentStatus !== paymentFilter) return false;
      if (planFilter !== 'all' && m.planId !== planFilter) return false;
      if (q) {
        const hay = `${m.fullName} ${m.memberCode} ${m.mobile} ${m.planName} ${Object.values(m.categoryData || {}).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [members, route, search, statusFilter, paymentFilter, planFilter]);

  const profilePayments = useMemo(() => {
    if (!profileMember) return [];
    return payments.filter((p) => p.memberId === profileMember.id);
  }, [payments, profileMember]);

  // =========================================================
  // ROUTE: MEMBERSHIP PLANS
  // =========================================================
  if (route === 'members-plans') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Membership Plans
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Configure Monthly, Quarterly, Half-Yearly, Yearly, and Custom duration plans for {business.name}
            </p>
          </div>
          {isBusinessAdmin && (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create Custom Plan
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {plans.map((p) => {
            const enrolledCount = members.filter((m) => m.planId === p.id).length;
            return (
              <div
                key={p.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-medium text-blue-600 dark:text-blue-400 capitalize">
                        {p.billingCycle.replace('_', '-')} · {p.durationDays} days
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                        {p.name}
                      </h3>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        p.active
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {p.active ? 'Active' : 'Archived'}
                    </span>
                  </div>

                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(p.price, business.currency)}
                  </div>

                  {p.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {p.description}
                    </p>
                  )}

                  {p.features && p.features.length > 0 && (
                    <ul className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                      {p.features.map((f, i) => (
                        <li key={i}>· {f}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-mono tabular-nums">
                    {enrolledCount} enrolled
                  </span>
                  {isBusinessAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openPlanModal(p)}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => removePlan(business.id, p.id)}
                        className="px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {planModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingPlan ? 'Edit Membership Plan' : 'Create Membership Plan'}
                </h2>
                <button type="button" onClick={() => setPlanModalOpen(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <form onSubmit={handleSavePlan} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Plan Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={planName}
                    onChange={(e) => setPlanName(e.target.value)}
                    placeholder="e.g. Quarterly Reserved Desk"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Billing Cycle
                    </label>
                    <select
                      value={planCycle}
                      onChange={(e) => handleCycleChange(e.target.value as PlanBillingCycle)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="half_yearly">Half-Yearly</option>
                      <option value="yearly">Yearly</option>
                      <option value="custom">Custom</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Duration (Days) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      required
                      value={planDuration}
                      onChange={(e) => setPlanDuration(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Price ({business.currency}) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={planPrice}
                      onChange={(e) => setPlanPrice(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Description
                  </label>
                  <input
                    type="text"
                    value={planDesc}
                    onChange={(e) => setPlanDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Included Features (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={planFeaturesText}
                    onChange={(e) => setPlanFeaturesText(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={planActive}
                    onChange={(e) => setPlanActive(e.target.checked)}
                  />
                  Plan is active for new registrations & renewals
                </label>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPlanModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={planSaving}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                  >
                    {planSaving ? 'Saving...' : 'Save Plan'}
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
  // ROUTE: ADD MEMBER (or inline Edit Member)
  // =========================================================
  if (route === 'members-add' || editingMember) {
    return (
      <div className="max-w-4xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {editingMember ? `Edit ${cat.memberNoun}: ${editingMember.fullName}` : `Register New ${cat.memberNoun}`}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {business.name} · {cat.name}
            </p>
          </div>
          {editingMember ? (
            <button
              type="button"
              onClick={() => setEditingMember(null)}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Back to Directory
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('members-view')}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              View All {cat.memberNounPlural}
            </button>
          )}
        </div>

        {memberError && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {memberError}
          </div>
        )}
        {memberSuccess && (
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
            <span>{memberSuccess}</span>
            <button
              type="button"
              onClick={() => onNavigate('members-view')}
              className="font-semibold underline"
            >
              Open Directory
            </button>
          </div>
        )}
        {waFeedback && (
          <div
            className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
              waFeedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              {waFeedback.text}
            </span>
            {waFeedback.type === 'warn' && (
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

        <form
          onSubmit={handleSaveMember}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
        >
          {/* Photo & Basic Identity */}
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            <div className="shrink-0 space-y-2">
              <div className="w-24 h-24 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center">
                {photoDataUrl ? (
                  <img
                    src={photoDataUrl}
                    alt="Member photograph"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xs text-slate-400 text-center px-2">No Photo</span>
                )}
              </div>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="w-3.5 h-3.5" />
                Upload Photo
                <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 w-full">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Unique Member ID *
                </label>
                <input
                  type="text"
                  required
                  value={memberCode}
                  onChange={(e) => setMemberCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter full name"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Mobile Number *
                </label>
                <input
                  type="text"
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Residential Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Membership Plan & Dates */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Membership Plan *
              </label>
              <select
                value={planId}
                onChange={(e) => handlePlanChangeInForm(e.target.value, membershipStartDate)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.durationDays}d · {formatCurrency(p.price, business.currency)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Registration Date
              </label>
              <input
                type="date"
                value={registrationDate}
                onChange={(e) => setRegistrationDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Membership Start Date
              </label>
              <input
                type="date"
                value={membershipStartDate}
                onChange={(e) => {
                  setMembershipStartDate(e.target.value);
                  handlePlanChangeInForm(planId, e.target.value);
                }}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Membership Expiry Date
              </label>
              <input
                type="date"
                value={membershipExpiryDate}
                onChange={(e) => setMembershipExpiryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            {!editingMember && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Payment Collected ({business.currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={initialPaidAmount}
                    onChange={(e) => setInitialPaidAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={initialPayMethod}
                    onChange={(e) => setInitialPayMethod(e.target.value as 'cash' | 'upi' | 'bank_transfer')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank Transfer</option>
                  </select>
                </div>
              </>
            )}
          </div>

          {/* Additional Facilities (Optional) */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Additional Facilities (Optional)
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('members-facilities')}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Manage Facilities
              </button>
            </div>

            {selectableFacilities.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No additional facilities configured yet. Add items like Locker or Parking from the Additional Facilities sidebar page.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {selectableFacilities.map((fac) => {
                  const checked = selectedFacilityIds.includes(fac.id);
                  return (
                    <label
                      key={fac.id}
                      className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-slate-900 dark:border-blue-500 bg-slate-50 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleFacilityInForm(fac.id)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-900 dark:text-white truncate">
                            {fac.name}
                          </span>
                          <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                            +{formatCurrency(fac.price, business.currency)}
                          </span>
                        </div>
                        {fac.description && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {fac.description}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {(() => {
              const planAmt = plans.find((p) => p.id === planId)?.price || 0;
              const addOnList = resolveSelectedFacilities(selectedFacilityIds);
              const addOnAmt = addOnList.reduce((sum, f) => sum + f.price, 0);
              const totalAmt = planAmt + addOnAmt;
              const paidPreview = editingMember
                ? editingMember.amountPaid
                : Math.max(0, Math.min(Number(initialPaidAmount) || 0, totalAmt));
              const pendingPreview = Math.max(0, totalAmt - paidPreview);
              return (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-400">
                    <span>
                      Plan: <strong className="font-mono text-slate-900 dark:text-white">{formatCurrency(planAmt, business.currency)}</strong>
                    </span>
                    <span>
                      Facilities ({addOnList.length}): <strong className="font-mono text-slate-900 dark:text-white">{formatCurrency(addOnAmt, business.currency)}</strong>
                    </span>
                    <span>
                      Total Fee: <strong className="font-mono text-blue-700 dark:text-blue-400">{formatCurrency(totalAmt, business.currency)}</strong>
                    </span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    Pending: <strong className="font-mono text-amber-700 dark:text-amber-400">{formatCurrency(pendingPreview, business.currency)}</strong>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Category-Specific Fields */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {cat.shortLabel} Allocation & Profile Attributes
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {cat.customMemberFields.map((field) => (
                <div key={field.key}>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {field.label}
                  </label>
                  {field.type === 'select' ? (
                    <select
                      value={categoryData[field.key] || ''}
                      onChange={(e) =>
                        setCategoryData((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    >
                      <option value="">Select {field.label}</option>
                      {field.options?.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={categoryData[field.key] || ''}
                      onChange={(e) =>
                        setCategoryData((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal Notes
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional remarks"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={whatsappConsent}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setWhatsappConsent(checked);
                  if (!checked && settings?.whatsappRequireConsent !== false) {
                    setSendWelcomeWhatsApp(false);
                  }
                }}
              />
              Member consented to receive WhatsApp fee & expiry reminders
            </label>

            {!editingMember && (() => {
              const selectedPlanObj = plans.find((p) => p.id === planId);
              const previewAddOnAmt = resolveSelectedFacilities(selectedFacilityIds).reduce(
                (sum, f) => sum + f.price,
                0
              );
              const previewFee = (selectedPlanObj?.price || 0) + previewAddOnAmt;
              const previewPaid = Math.max(0, Math.min(Number(initialPaidAmount) || 0, previewFee));
              const previewText = renderAddMemberMessage(getAddMemberTemplate(settings), business, {
                fullName: fullName.trim() || 'Student Name',
                memberCode: memberCode.trim() || `${cat.memberIdPrefix}-0001`,
                planName: selectedPlanObj?.name || 'Membership Plan',
                membershipStartDate,
                membershipExpiryDate,
                planFee: previewFee,
                amountPaid: previewPaid,
                pendingAmount: Math.max(0, previewFee - previewPaid),
              });
              const waConnected = waSession?.status === 'connected';
              const consentBlocked = settings?.whatsappRequireConsent !== false && !whatsappConsent;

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
                        checked={sendWelcomeWhatsApp}
                        onChange={(e) => setSendWelcomeWhatsApp(e.target.checked)}
                      />
                      <MessageSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      Send welcome WhatsApp message to this {cat.memberNoun.toLowerCase()}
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
                        onClick={() => setShowWelcomePreview((v) => !v)}
                        className="text-slate-600 dark:text-slate-300 font-medium hover:underline"
                      >
                        {showWelcomePreview ? 'Hide Preview' : 'Preview'}
                      </button>
                    </div>
                  </div>
                  {consentBlocked && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400">
                      Enable WhatsApp consent above to send a welcome message.
                    </p>
                  )}
                  {(showWelcomePreview || sendWelcomeWhatsApp) && (
                    <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {previewText}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => (editingMember ? setEditingMember(null) : resetAddForm())}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              {editingMember ? 'Cancel' : 'Reset Form'}
            </button>
            <button
              type="submit"
              disabled={memberSaving}
              className="px-5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60"
            >
              {memberSaving
                ? 'Saving...'
                : editingMember
                ? 'Save Changes'
                : `Register ${cat.memberNoun}`}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // =========================================================
  // ROUTE: VIEW MEMBERS & EXPIRED MEMBERS
  // =========================================================
  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {route === 'members-expired'
              ? `Expired ${cat.memberNounPlural}`
              : `${cat.memberNounPlural} Directory`}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {filteredMembers.length} of {members.length} records shown · {business.name}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            resetAddForm();
            onNavigate('members-add');
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add {cat.memberNoun}
        </button>
      </div>

      {/* Search & Filters Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search name, ID, mobile...`}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        {route === 'members-view' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="expired">Expired Only</option>
            <option value="suspended">Suspended</option>
          </select>
        )}

        <select
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value as typeof paymentFilter)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
        >
          <option value="all">All Payment Statuses</option>
          <option value="paid">Paid</option>
          <option value="partial">Partial</option>
          <option value="pending">Pending</option>
          <option value="overdue">Overdue</option>
        </select>

        <select
          value={planFilter}
          onChange={(e) => setPlanFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
        >
          <option value="all">All Plans</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {/* Members Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {filteredMembers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {route === 'members-expired'
                ? 'No expired memberships found.'
                : 'No members match your current filters.'}
            </p>
            {members.length === 0 && (
              <button
                type="button"
                onClick={() => onNavigate('members-add')}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
              >
                Register First {cat.memberNoun}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-medium">{cat.memberNoun}</th>
                  <th className="py-3 px-4 font-medium">Plan & Allocation</th>
                  <th className="py-3 px-4 font-medium">Validity</th>
                  <th className="py-3 px-4 font-medium text-right">Fee / Due</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMembers.map((m) => {
                  const eff = computeEffectiveMemberStatus(m);
                  const primarySlot = m.categoryData?.[cat.primarySlotFieldKey];
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {m.photoDataUrl ? (
                              <img
                                src={m.photoDataUrl}
                                alt={m.fullName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              m.fullName.slice(0, 2).toUpperCase()
                            )}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {m.fullName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {m.memberCode} · {m.mobile}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800 dark:text-slate-200">{m.planName}</div>
                        {primarySlot && (
                          <div className="text-[11px] text-slate-500">{primarySlot}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <div>{formatDateDisplay(m.membershipStartDate)}</div>
                        <div className="text-[11px] text-slate-500">
                          to {formatDateDisplay(m.membershipExpiryDate)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-white">
                          {formatCurrency(m.amountPaid, business.currency)}
                        </div>
                        {m.pendingAmount > 0 ? (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400">
                            Due: {formatCurrency(m.pendingAmount, business.currency)}
                          </div>
                        ) : (
                          <div className="text-[11px] text-emerald-600 dark:text-emerald-400">Paid</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-medium capitalize ${
                            eff === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : eff === 'expired'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {eff}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="View Profile"
                            onClick={() => setProfileMember(m)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Download Member ID Card"
                            onClick={() => downloadMemberIdCardPdf(m, business)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <IdCard className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Renew / Upgrade Plan"
                            onClick={() => openRenewModal(m, eff === 'expired' ? 'renewal' : 'upgrade')}
                            className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Edit Member"
                            onClick={() => openEditMember(m)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {isBusinessAdmin && (
                            <button
                              type="button"
                              title="Delete Member"
                              onClick={() => handleDeleteMember(m)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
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

      {/* Member Profile Drawer Modal */}
      {profileMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/50">
          <div className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 p-6 overflow-y-auto space-y-6">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center font-bold text-slate-600 dark:text-slate-300">
                  {profileMember.photoDataUrl ? (
                    <img
                      src={profileMember.photoDataUrl}
                      alt={profileMember.fullName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    profileMember.fullName.slice(0, 2).toUpperCase()
                  )}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {profileMember.fullName}
                  </h2>
                  <p className="text-xs font-mono text-slate-500">
                    {profileMember.memberCode} · {profileMember.mobile}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setProfileMember(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadMemberIdCardPdf(profileMember, business)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <IdCard className="w-3.5 h-3.5" />
                Download ID Card (PDF)
              </button>
              <button
                type="button"
                onClick={() => openRenewModal(profileMember, 'renewal')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Renew / Change Plan
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuickWhatsApp(profileMember);
                  setProfileMember(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium"
              >
                Send WhatsApp Reminder
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-slate-500">Plan</div>
                <div className="font-semibold text-slate-900 dark:text-white">{profileMember.planName}</div>
              </div>
              <div>
                <div className="text-slate-500">Membership Validity</div>
                <div className="font-mono text-slate-900 dark:text-white">
                  {formatDateDisplay(profileMember.membershipStartDate)} - {formatDateDisplay(profileMember.membershipExpiryDate)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Paid / Pending</div>
                <div className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatCurrency(profileMember.amountPaid, business.currency)} /{' '}
                  <span className="text-amber-600">{formatCurrency(profileMember.pendingAmount, business.currency)}</span>
                </div>
              </div>
              <div>
                <div className="text-slate-500">WhatsApp Consent</div>
                <div className="font-medium text-slate-900 dark:text-white">
                  {profileMember.whatsappConsent ? 'Opted In' : 'Not Consented'}
                </div>
              </div>
              {cat.customMemberFields.map((f) => (
                <div key={f.key}>
                  <div className="text-slate-500">{f.label}</div>
                  <div className="font-medium text-slate-900 dark:text-white">
                    {profileMember.categoryData?.[f.key] || '—'}
                  </div>
                </div>
              ))}
              {profileMember.address && (
                <div className="col-span-2">
                  <div className="text-slate-500">Address</div>
                  <div className="text-slate-900 dark:text-white">{profileMember.address}</div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Payment History ({profilePayments.length})
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setProfileMember(null);
                    onNavigate('finance-collect');
                  }}
                  className="text-xs font-medium text-blue-600 hover:underline inline-flex items-center gap-1"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Collect Fee
                </button>
              </div>
              {profilePayments.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No payments recorded for this member.</p>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {profilePayments.map((p) => (
                    <div key={p.id} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-mono font-medium text-slate-900 dark:text-white">
                          {p.receiptNumber}
                        </div>
                        <div className="text-slate-500">
                          {formatDateDisplay(p.paidDate)} · {p.method.replace('_', ' ')} · {p.status}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(p.netAmount, business.currency)}
                        </span>
                        <button
                          type="button"
                          onClick={() => downloadPaymentReceiptPdf(p, business, settings)}
                          className="text-blue-600 hover:underline"
                        >
                          PDF
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Renewal / Upgrade / Downgrade Modal */}
      {renewModalMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Renew / Upgrade / Downgrade Plan
              </h2>
              <button type="button" onClick={() => setRenewModalMember(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleRenewSubmit} className="p-6 space-y-4">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Member: <strong className="text-slate-900 dark:text-white">{renewModalMember.fullName}</strong> ({renewModalMember.memberCode})
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['renewal', 'upgrade'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRenewActionType(t)}
                    className={`py-2 rounded-lg border text-xs font-medium ${
                      renewActionType === t
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {t === 'renewal' ? 'Membership Renewal' : 'Upgrade / Downgrade'}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Plan
                </label>
                <select
                  value={renewPlanId}
                  onChange={(e) => {
                    setRenewPlanId(e.target.value);
                    const p = plans.find((x) => x.id === e.target.value);
                    if (p) setRenewPaidNow(String(p.price));
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.durationDays}d · {formatCurrency(p.price, business.currency)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    New Start Date
                  </label>
                  <input
                    type="date"
                    value={renewStartDate}
                    onChange={(e) => setRenewStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount Collected Now
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={renewPaidNow}
                    onChange={(e) => setRenewPaidNow(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Method
                </label>
                <select
                  value={renewMethod}
                  onChange={(e) => setRenewMethod(e.target.value as 'cash' | 'upi' | 'bank_transfer')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenewModalMember(null)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renewSubmitting}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                >
                  {renewSubmitting ? 'Updating...' : 'Confirm & Update Membership'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
