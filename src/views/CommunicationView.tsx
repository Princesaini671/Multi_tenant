import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  Clock,
  ExternalLink,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessNotification,
  BusinessSettings,
  Member,
  SidebarRoute,
  UserProfile,
  WhatsAppMessage,
  WhatsAppMessageType,
  WhatsAppSessionSnapshot,
  WhatsAppTemplate,
} from '../types/erp';
import {
  fetchWhatsAppStatus,
  sendWhatsAppWebMessage,
  subscribeWhatsAppEvents,
  WHATSAPP_STATUS_LABELS,
} from '../lib/whatsappWebClient';
import {
  computeEffectiveMemberStatus,
  markNotificationRead,
  saveWhatsAppMessage,
  saveWhatsAppTemplate,
  writeAuditLog,
} from '../lib/erpService';
import { daysBetween, formatCurrency, formatDateDisplay, generateSafeId, todayISO } from '../lib/formatters';

interface Props {
  route: 'comm-whatsapp' | 'comm-notifications';
  business: Business;
  settings: BusinessSettings | null;
  userProfile: UserProfile;
  isBusinessAdmin: boolean;
  members: Member[];
  whatsappMessages: WhatsAppMessage[];
  whatsappTemplates: WhatsAppTemplate[];
  notifications: BusinessNotification[];
  preselectedMember?: Member | null;
  preselectedType?: WhatsAppMessageType;
  preselectedLink?: string;
  onNavigate?: (route: SidebarRoute) => void;
}

export const CommunicationView: React.FC<Props> = ({
  route,
  business,
  settings,
  userProfile,
  isBusinessAdmin,
  members,
  whatsappMessages,
  whatsappTemplates,
  notifications,
  preselectedMember,
  preselectedType,
  preselectedLink,
  onNavigate,
}) => {
  const [waSession, setWaSession] = useState<WhatsAppSessionSnapshot | null>(null);
  const [audienceMode, setAudienceMode] = useState<'single' | 'expiring' | 'expired' | 'all'>(
    preselectedMember ? 'single' : 'expiring'
  );
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [bulkProgress, setBulkProgress] = useState<{
    current: number;
    total: number;
    currentName: string;
    sent: number;
    failed: number;
    nextInSeconds: number;
  } | null>(null);
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);
  const cancelBulkRef = useRef(false);

  useEffect(() => {
    return () => {
      cancelBulkRef.current = true;
    };
  }, []);

  const [selectedMemberId, setSelectedMemberId] = useState(
    preselectedMember?.id || members[0]?.id || ''
  );
  const [messageType, setMessageType] = useState<WhatsAppMessageType>(
    preselectedType || 'expiry_reminder'
  );
  const [messageBody, setMessageBody] = useState('');
  const [sending, setSending] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<string | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  // Template modal
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplType, setTplType] = useState<WhatsAppMessageType>('fee_due');
  const [tplContent, setTplContent] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // Notifications filter
  const [notifFilter, setNotifFilter] = useState<'all' | BusinessNotification['type']>('all');

  const today = todayISO();
  const requireConsent = settings?.whatsappRequireConsent !== false;

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) || null,
    [members, selectedMemberId]
  );

  const { expiringMembers, expiredMembers } = useMemo(() => {
    const expiring: Array<Member & { daysDiff: number }> = [];
    const expired: Array<Member & { daysDiff: number }> = [];

    for (const m of members) {
      const eff = computeEffectiveMemberStatus(m);
      if (eff === 'expired') {
        const diff = m.membershipExpiryDate ? daysBetween(today, m.membershipExpiryDate) : -1;
        expired.push({ ...m, daysDiff: diff });
      } else if (eff !== 'suspended' && m.membershipExpiryDate) {
        const diff = daysBetween(today, m.membershipExpiryDate);
        if (diff >= 0 && diff <= 7) {
          expiring.push({ ...m, daysDiff: diff });
        }
      }
    }

    expiring.sort((a, b) => a.daysDiff - b.daysDiff);
    expired.sort((a, b) => b.daysDiff - a.daysDiff);
    return { expiringMembers: expiring, expiredMembers: expired };
  }, [members, today]);

  const audienceMembers = useMemo<Array<Member & { daysDiff: number | null }>>(() => {
    if (audienceMode === 'expiring') return expiringMembers;
    if (audienceMode === 'expired') return expiredMembers;
    if (audienceMode === 'all') {
      return members.map((m) => ({
        ...m,
        daysDiff: m.membershipExpiryDate ? daysBetween(today, m.membershipExpiryDate) : null,
      }));
    }
    return [];
  }, [audienceMode, expiringMembers, expiredMembers, members, today]);

  const eligibleAudienceMembers = useMemo(
    () =>
      audienceMembers.filter(
        (m) => (!requireConsent || m.whatsappConsent) && !excludedIds.has(m.id)
      ),
    [audienceMembers, requireConsent, excludedIds]
  );

  const skippedNoConsentCount = useMemo(
    () => (requireConsent ? audienceMembers.filter((m) => !m.whatsappConsent).length : 0),
    [audienceMembers, requireConsent]
  );

  const dynamicAlerts = useMemo(() => {
    const derived: Array<{
      id: string;
      type: BusinessNotification['type'];
      title: string;
      message: string;
      severity: BusinessNotification['severity'];
      date: string;
      stored?: BusinessNotification;
    }> = [];

    for (const m of members) {
      const eff = computeEffectiveMemberStatus(m);
      if (eff === 'expired') {
        derived.push({
          id: `exp_${m.id}`,
          type: 'expiry',
          title: `Expired Membership: ${m.fullName}`,
          message: `${m.planName} expired on ${formatDateDisplay(m.membershipExpiryDate)} (${m.mobile}).`,
          severity: 'critical',
          date: m.membershipExpiryDate,
        });
      } else if (m.membershipExpiryDate) {
        const diff = daysBetween(today, m.membershipExpiryDate);
        if (diff >= 0 && diff <= (settings?.reminderDaysBeforeExpiry ?? 7)) {
          derived.push({
            id: `soon_${m.id}`,
            type: 'expiry',
            title: `Expiring in ${diff} day(s): ${m.fullName}`,
            message: `${m.planName} expires on ${formatDateDisplay(m.membershipExpiryDate)}.`,
            severity: 'warning',
            date: m.membershipExpiryDate,
          });
        }
      }
      if ((m.pendingAmount || 0) > 0) {
        derived.push({
          id: `due_${m.id}`,
          type: 'fee_due',
          title: `Fee Due: ${m.fullName}`,
          message: `Outstanding balance of ${formatCurrency(m.pendingAmount, business.currency)} (${m.memberCode}).`,
          severity: 'warning',
          date: m.updatedAt,
        });
      }
    }

    for (const n of notifications) {
      derived.push({
        id: n.id,
        type: n.type,
        title: n.title,
        message: n.message,
        severity: n.severity,
        date: n.createdAt,
        stored: n,
      });
    }

    return derived.filter((a) => notifFilter === 'all' || a.type === notifFilter);
  }, [members, notifications, notifFilter, today, settings?.reminderDaysBeforeExpiry, business.currency]);

  useEffect(() => {
    if (preselectedMember) {
      setAudienceMode('single');
      setSelectedMemberId(preselectedMember.id);
    }
  }, [preselectedMember]);

  useEffect(() => {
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
  }, [business.id]);

  const clickToChatHref = useMemo(() => {
    if (!selectedMember || !messageBody.trim()) return '';
    const cleanDigits = selectedMember.mobile.replace(/[^\d]/g, '');
    const cc = (settings?.whatsappCountryCode || '+91').replace(/[^\d]/g, '');
    const target = cleanDigits.length === 10 ? `${cc}${cleanDigits}` : cleanDigits;
    return `https://wa.me/${target}?text=${encodeURIComponent(messageBody.trim())}`;
  }, [selectedMember, messageBody, settings?.whatsappCountryCode]);

  const defaultBodyForAudience = (mode: 'single' | 'expiring' | 'expired' | 'all'): string => {
    if (mode === 'expiring') {
      const tpl = whatsappTemplates.find((t) => t.messageType === 'expiry_reminder' && t.active);
      return (
        tpl?.content ||
        'Hello {{member_name}}, your {{plan_name}} membership ({{member_id}}) at {{business_name}} is expiring on {{expiry_date}}. Please renew before expiry to continue uninterrupted access. Amount due: {{amount}}.'
      );
    }
    if (mode === 'expired') {
      const tpl = whatsappTemplates.find((t) => t.messageType === 'overdue_alert' && t.active);
      return (
        tpl?.content ||
        'Hello {{member_name}}, your {{plan_name}} membership ({{member_id}}) at {{business_name}} expired on {{expiry_date}}. Please renew soon to reactivate your account. Renewal fee: {{amount}}.'
      );
    }
    if (mode === 'all') {
      return 'Hello {{member_name}}, this is an important update from {{business_name}}. Please contact the front desk if you have any questions about your {{plan_name}} membership.';
    }
    const tpl = whatsappTemplates.find((t) => t.messageType === messageType && t.active);
    return tpl?.content || '';
  };

  const renderTemplateForMember = (
    rawContent: string,
    member: Member | null,
    link?: string
  ): string => {
    if (!member) return rawContent;
    return rawContent
      .replace(/\{\{member_name\}\}/g, member.fullName)
      .replace(/\{\{member_id\}\}/g, member.memberCode || '-')
      .replace(/\{\{amount\}\}/g, formatCurrency(member.pendingAmount || member.planFee, business.currency))
      .replace(/\{\{expiry_date\}\}/g, formatDateDisplay(member.membershipExpiryDate))
      .replace(/\{\{plan_name\}\}/g, member.planName)
      .replace(/\{\{business_name\}\}/g, business.name)
      .replace(/\{\{receipt_number\}\}/g, 'LATEST')
      .replace(/\{\{payment_link\}\}/g, link || window.location.origin);
  };

  React.useEffect(() => {
    if (audienceMode === 'single') {
      const targetMember = preselectedMember || selectedMember;
      const tpl = whatsappTemplates.find((t) => t.messageType === messageType && t.active);
      if (tpl && !messageBody) {
        setMessageBody(renderTemplateForMember(tpl.content, targetMember, preselectedLink));
      }
    } else if (!messageBody) {
      setMessageBody(defaultBodyForAudience(audienceMode));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedMember, preselectedType, whatsappTemplates.length]);

  const handleSelectAudience = (mode: 'single' | 'expiring' | 'expired' | 'all') => {
    setAudienceMode(mode);
    setExcludedIds(new Set());
    setDispatchError(null);
    setDispatchNotice(null);
    if (mode === 'expiring') {
      setMessageType('expiry_reminder');
      setMessageBody(defaultBodyForAudience('expiring'));
    } else if (mode === 'expired') {
      setMessageType('overdue_alert');
      setMessageBody(defaultBodyForAudience('expired'));
    } else if (mode === 'all') {
      setMessageType('custom');
      setMessageBody(defaultBodyForAudience('all'));
    } else {
      const tpl = whatsappTemplates.find((t) => t.messageType === messageType && t.active);
      setMessageBody(
        tpl ? renderTemplateForMember(tpl.content, selectedMember, preselectedLink) : ''
      );
    }
  };

  const applyTemplate = (tpl: WhatsAppTemplate) => {
    setMessageType(tpl.messageType);
    if (audienceMode === 'single') {
      setMessageBody(renderTemplateForMember(tpl.content, selectedMember, preselectedLink));
    } else {
      // Keep placeholders intact so each recipient in the selected category gets a personalized message
      setMessageBody(tpl.content);
    }
  };

  const toggleMemberSelection = (memberId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });
  };

  const toggleSelectAllAudience = () => {
    const consentEligible = audienceMembers.filter((m) => !requireConsent || m.whatsappConsent);
    const allChecked = consentEligible.every((m) => !excludedIds.has(m.id));
    if (allChecked) {
      setExcludedIds(new Set(consentEligible.map((m) => m.id)));
    } else {
      setExcludedIds(new Set());
    }
  };

  const handleLogClickToChat = async () => {
    if (!selectedMember) return;
    setDispatchError(null);
    setDispatchNotice(null);
    const now = new Date().toISOString();
    const msgId = generateSafeId('wa');
    const record: WhatsAppMessage = {
      id: msgId,
      businessId: business.id,
      memberId: selectedMember.id,
      memberName: selectedMember.fullName,
      mobile: selectedMember.mobile,
      messageType,
      templateName: messageType,
      body: messageBody.trim(),
      deliveryStatus: 'sent',
      providerMode: 'wa_click_to_chat',
      consentVerified: selectedMember.whatsappConsent,
      sentByUid: userProfile.uid,
      createdAt: now,
      updatedAt: now,
    };
    await saveWhatsAppMessage(business.id, record);
    setDispatchNotice(`Opened WhatsApp Click-to-Chat for ${selectedMember.fullName} and logged dispatch.`);
  };

  const handleDispatchWhatsApp = async () => {
    if (!selectedMember) {
      setDispatchError('Select a member first.');
      return;
    }
    if (settings?.whatsappRequireConsent !== false && !selectedMember.whatsappConsent) {
      setDispatchError(
        `${selectedMember.fullName} has not opted in to WhatsApp reminders. Enable consent on their member profile first.`
      );
      return;
    }
    if (!messageBody.trim()) {
      setDispatchError('Enter a message body.');
      return;
    }

    setSending(true);
    setDispatchError(null);
    setDispatchNotice(null);
    const now = new Date().toISOString();
    const msgId = generateSafeId('wa');

    try {
      const result = await sendWhatsAppWebMessage(business.id, {
        to: selectedMember.mobile,
        message: messageBody.trim(),
        countryCode: settings?.whatsappCountryCode || '+91',
      });

      const record: WhatsAppMessage = {
        id: msgId,
        businessId: business.id,
        memberId: selectedMember.id,
        memberName: selectedMember.fullName,
        mobile: selectedMember.mobile,
        messageType,
        templateName: messageType,
        body: messageBody.trim(),
        deliveryStatus: result.ok ? 'sent' : 'failed',
        providerMessageId: result.providerMessageId || '',
        providerMode: result.providerMode || 'whatsapp_web_qr',
        errorMessage: result.error || '',
        consentVerified: selectedMember.whatsappConsent,
        sentByUid: userProfile.uid,
        createdAt: now,
        updatedAt: now,
      };
      await saveWhatsAppMessage(business.id, record);

      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        result.ok ? 'WHATSAPP_SENT' : 'WHATSAPP_FAILED',
        'WhatsApp Reminders',
        `To ${selectedMember.fullName} (${selectedMember.mobile}): ${result.ok ? result.providerMessageId : result.error}`,
        msgId
      );

      if (result.ok) {
        setDispatchNotice(
          `Sent via linked WhatsApp Web account${result.providerMessageId ? ` (ID: ${result.providerMessageId})` : ''}.`
        );
      } else {
        setDispatchError(
          result.error ||
            'WhatsApp Web is not connected. Link your WhatsApp account under Settings → WhatsApp Integration.'
        );
      }
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : 'Failed to send WhatsApp message');
    } finally {
      setSending(false);
    }
  };

  const handleTriggerBulkSend = () => {
    setDispatchError(null);
    setDispatchNotice(null);
    if (eligibleAudienceMembers.length === 0) {
      setDispatchError('Select at least one eligible student/customer in this category.');
      return;
    }
    if (!messageBody.trim()) {
      setDispatchError('Enter a message body before sending.');
      return;
    }
    if (eligibleAudienceMembers.length > 1) {
      setConfirmBulkOpen(true);
      return;
    }
    void handleExecuteBulkSend();
  };

  const handleExecuteBulkSend = async () => {
    setConfirmBulkOpen(false);
    const targets = [...eligibleAudienceMembers];
    if (targets.length === 0) return;

    const categoryLabel =
      audienceMode === 'expiring'
        ? 'Expiring in 7 Days'
        : audienceMode === 'expired'
        ? 'Expired'
        : 'All Students';

    cancelBulkRef.current = false;
    setSending(true);
    setDispatchError(null);
    setDispatchNotice(null);
    let sentCount = 0;
    let failedCount = 0;
    let stoppedEarly = false;

    setBulkProgress({
      current: 0,
      total: targets.length,
      currentName: targets[0].fullName,
      sent: 0,
      failed: 0,
      nextInSeconds: 0,
    });

    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (cancelBulkRef.current) {
          stoppedEarly = true;
          break;
        }
        const target = targets[i];
        setBulkProgress({
          current: i + 1,
          total: targets.length,
          currentName: target.fullName,
          sent: sentCount,
          failed: failedCount,
          nextInSeconds: 0,
        });

        const personalizedBody = renderTemplateForMember(messageBody.trim(), target);
        const now = new Date().toISOString();
        const msgId = generateSafeId('wa');

        let result: { ok: boolean; providerMessageId?: string; providerMode?: string; error?: string };
        try {
          result = await sendWhatsAppWebMessage(business.id, {
            to: target.mobile,
            message: personalizedBody,
            countryCode: settings?.whatsappCountryCode || '+91',
          });
        } catch (err) {
          result = {
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to send',
          };
        }

        if (result.ok) sentCount += 1;
        else failedCount += 1;

        const record: WhatsAppMessage = {
          id: msgId,
          businessId: business.id,
          memberId: target.id,
          memberName: target.fullName,
          mobile: target.mobile,
          messageType,
          templateName: `bulk_${audienceMode}`,
          body: personalizedBody,
          deliveryStatus: result.ok ? 'sent' : 'failed',
          providerMessageId: result.providerMessageId || '',
          providerMode: result.providerMode || 'whatsapp_web_qr',
          errorMessage: result.error || '',
          consentVerified: target.whatsappConsent,
          sentByUid: userProfile.uid,
          createdAt: now,
          updatedAt: now,
        };
        await saveWhatsAppMessage(business.id, record);

        // Wait 10 seconds one by one before dispatching the next message
        if (i < targets.length - 1) {
          for (let sec = 10; sec > 0; sec -= 1) {
            if (cancelBulkRef.current) {
              stoppedEarly = true;
              break;
            }
            setBulkProgress({
              current: i + 1,
              total: targets.length,
              currentName: targets[i + 1].fullName,
              sent: sentCount,
              failed: failedCount,
              nextInSeconds: sec,
            });
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
          if (stoppedEarly) break;
        }
      }

      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'WHATSAPP_BULK_SENT',
        'WhatsApp Reminders',
        `Category "${categoryLabel}"${stoppedEarly ? ' (stopped early)' : ''}: ${sentCount} sent, ${failedCount} failed, ${skippedNoConsentCount} skipped (no consent)`,
        business.id
      );

      if (stoppedEarly) {
        setDispatchNotice(
          `Stopped sending to ${categoryLabel}: ${sentCount} sent, ${failedCount} failed before stopping.`
        );
      } else if (sentCount > 0 && failedCount === 0) {
        setDispatchNotice(
          `Finished sending to ${categoryLabel}: ${sentCount} sent successfully${
            skippedNoConsentCount > 0 ? ` (${skippedNoConsentCount} skipped — no consent)` : ''
          }.`
        );
      } else if (sentCount > 0) {
        setDispatchNotice(
          `${categoryLabel} complete: ${sentCount} sent, ${failedCount} failed${
            skippedNoConsentCount > 0 ? `, ${skippedNoConsentCount} skipped (no consent)` : ''
          }. Check the Delivery Status Log for details.`
        );
      } else {
        setDispatchError(
          `No messages were delivered (${failedCount} failed). Confirm WhatsApp Web is Connected under Settings → WhatsApp Integration.`
        );
      }
    } finally {
      setBulkProgress(null);
      setSending(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTpl(true);
    const now = new Date().toISOString();
    try {
      const tpl: WhatsAppTemplate = {
        id: generateSafeId('watpl'),
        businessId: business.id,
        name: tplName.trim(),
        messageType: tplType,
        content: tplContent.trim(),
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await saveWhatsAppTemplate(business.id, tpl, true);
      setTplModalOpen(false);
      setTplName('');
      setTplContent('');
    } finally {
      setSavingTpl(false);
    }
  };

  // =========================================================
  // ROUTE: WHATSAPP REMINDERS
  // =========================================================
  if (route === 'comm-whatsapp') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              WhatsApp Reminder System
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Linked WhatsApp Web QR dispatch &amp; consent-verified reminders · {business.name}
            </p>
          </div>
          {isBusinessAdmin && (
            <button
              type="button"
              onClick={() => setTplModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              New Template
            </button>
          )}
        </div>

        {/* Live WhatsApp Web Session Status Bar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <span
              className={`inline-flex h-2.5 w-2.5 rounded-full shrink-0 ${
                waSession?.status === 'connected'
                  ? 'bg-emerald-500'
                  : waSession?.status === 'waiting_for_qr' ||
                    waSession?.status === 'reconnecting'
                  ? 'bg-amber-500 animate-pulse'
                  : waSession?.status === 'initializing' ||
                    waSession?.status === 'authenticating'
                  ? 'bg-blue-500 animate-pulse'
                  : waSession?.status === 'connection_lost'
                  ? 'bg-red-500'
                  : 'bg-slate-400'
              }`}
            />
            <span className="font-semibold text-slate-900 dark:text-white">
              WhatsApp Web:{' '}
              {waSession ? WHATSAPP_STATUS_LABELS[waSession.status] : 'Disconnected'}
            </span>
            {waSession?.phoneNumber && waSession.status === 'connected' && (
              <span className="font-mono text-slate-500 dark:text-slate-400">
                ({waSession.phoneNumber})
              </span>
            )}
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('mgmt-settings')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 self-start sm:self-center"
            >
              <Settings className="w-3.5 h-3.5" />
              {waSession?.status === 'connected' ? 'Manage Connection' : 'Connect in Settings'}
            </button>
          )}
        </div>

        {/* Audience Category Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => handleSelectAudience('expiring')}
            className={`text-left p-4 rounded-xl border transition-colors ${
              audienceMode === 'expiring'
                ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-300 dark:hover:border-amber-800'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-amber-700 dark:text-amber-400">
              <span>Expiring in 7 Days</span>
              <Clock className="w-4 h-4" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
              {expiringMembers.length}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Click to view &amp; send reminders
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectAudience('expired')}
            className={`text-left p-4 rounded-xl border transition-colors ${
              audienceMode === 'expired'
                ? 'border-red-500 bg-red-50/70 dark:bg-red-950/30'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-red-300 dark:hover:border-red-800'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-red-700 dark:text-red-400">
              <span>Expired</span>
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
              {expiredMembers.length}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Click to view &amp; send renewal notices
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectAudience('all')}
            className={`text-left p-4 rounded-xl border transition-colors ${
              audienceMode === 'all'
                ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-300 dark:hover:border-blue-800'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-blue-700 dark:text-blue-400">
              <span>All Students / Customers</span>
              <Users className="w-4 h-4" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
              {members.length}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Click to broadcast to everyone
            </div>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Composer */}
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Compose &amp; Send WhatsApp Messages
              </h2>

              {/* Category Switcher Tabs */}
              <div className="inline-flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium">
                {(
                  [
                    { id: 'expiring', label: `Expiring (${expiringMembers.length})` },
                    { id: 'expired', label: `Expired (${expiredMembers.length})` },
                    { id: 'all', label: `All (${members.length})` },
                    { id: 'single', label: 'Single' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    disabled={sending}
                    onClick={() => handleSelectAudience(tab.id)}
                    className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${
                      audienceMode === tab.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {dispatchError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {dispatchError}
              </div>
            )}
            {dispatchNotice && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
                {dispatchNotice}
              </div>
            )}

            {audienceMode === 'single' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Recipient Member
                    </label>
                    <select
                      value={selectedMemberId}
                      onChange={(e) => setSelectedMemberId(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} ({m.mobile}) {m.whatsappConsent ? '' : '— No Consent'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Message Category
                    </label>
                    <select
                      value={messageType}
                      onChange={(e) => {
                        const t = e.target.value as WhatsAppMessageType;
                        setMessageType(t);
                        const match = whatsappTemplates.find((x) => x.messageType === t && x.active);
                        if (match) {
                          setMessageBody(renderTemplateForMember(match.content, selectedMember, preselectedLink));
                        }
                      }}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="fee_due">Upcoming Fee Due Reminder</option>
                      <option value="expiry_reminder">Membership Expiry Reminder</option>
                      <option value="overdue_alert">Overdue Payment Reminder</option>
                      <option value="renewal_confirmation">Membership Renewal Message</option>
                      <option value="payment_confirmation">Payment Confirmation Message</option>
                      <option value="custom">Custom Message</option>
                    </select>
                  </div>
                </div>

                {selectedMember && (
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      Consent: {selectedMember.whatsappConsent ? 'Opted In' : 'Not Consented'}
                    </span>
                    <span className="font-mono text-slate-500">
                      Due: {formatCurrency(selectedMember.pendingAmount, business.currency)} · Exp:{' '}
                      {formatDateDisplay(selectedMember.membershipExpiryDate)}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {audienceMode === 'expiring'
                      ? `Students/Customers Expiring in Next 7 Days (${audienceMembers.length})`
                      : audienceMode === 'expired'
                      ? `Expired Students/Customers (${audienceMembers.length})`
                      : `All Students/Customers (${audienceMembers.length})`}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Selected to send: <strong className="font-mono text-slate-900 dark:text-white">{eligibleAudienceMembers.length}</strong>
                    {skippedNoConsentCount > 0 ? ` · ${skippedNoConsentCount} without consent` : ''}
                  </span>
                </div>

                {audienceMembers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-lg border border-dashed border-slate-300 dark:border-slate-700">
                    {audienceMode === 'expiring'
                      ? 'No members are expiring within the next 7 days.'
                      : audienceMode === 'expired'
                      ? 'No expired members found.'
                      : 'No members registered yet.'}
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="py-2 px-3 w-8">
                              <input
                                type="checkbox"
                                aria-label="Select all eligible recipients"
                                checked={
                                  audienceMembers.some((m) => !requireConsent || m.whatsappConsent) &&
                                  audienceMembers
                                    .filter((m) => !requireConsent || m.whatsappConsent)
                                    .every((m) => !excludedIds.has(m.id))
                                }
                                onChange={toggleSelectAllAudience}
                              />
                            </th>
                            <th className="py-2 px-3 font-medium">Student / Customer</th>
                            <th className="py-2 px-3 font-medium">Mobile</th>
                            <th className="py-2 px-3 font-medium">Expiry Status</th>
                            <th className="py-2 px-3 font-medium">Consent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {audienceMembers.map((m) => {
                            const blocked = requireConsent && !m.whatsappConsent;
                            const checked = !blocked && !excludedIds.has(m.id);
                            const eff = computeEffectiveMemberStatus(m);
                            return (
                              <tr
                                key={m.id}
                                className={blocked ? 'opacity-60' : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'}
                              >
                                <td className="py-2 px-3">
                                  <input
                                    type="checkbox"
                                    disabled={blocked || sending}
                                    checked={checked}
                                    onChange={() => toggleMemberSelection(m.id)}
                                  />
                                </td>
                                <td className="py-2 px-3">
                                  <div className="font-medium text-slate-900 dark:text-white">
                                    {m.fullName}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500">
                                    {m.memberCode} · {m.planName}
                                  </div>
                                </td>
                                <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                  {m.mobile}
                                </td>
                                <td className="py-2 px-3">
                                  <div
                                    className={`text-[11px] font-medium ${
                                      eff === 'expired'
                                        ? 'text-red-600 dark:text-red-400'
                                        : m.daysDiff !== null && m.daysDiff <= 7
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {eff === 'expired'
                                      ? m.daysDiff !== null
                                        ? `Expired ${Math.abs(m.daysDiff)}d ago`
                                        : 'Expired'
                                      : m.daysDiff === 0
                                      ? 'Expires today'
                                      : m.daysDiff !== null && m.daysDiff > 0 && m.daysDiff <= 7
                                      ? `In ${m.daysDiff} day${m.daysDiff === 1 ? '' : 's'}`
                                      : eff === 'suspended'
                                      ? 'Suspended'
                                      : 'Active'}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500">
                                    {formatDateDisplay(m.membershipExpiryDate)}
                                  </div>
                                </td>
                                <td className="py-2 px-3 text-[11px]">
                                  <span
                                    className={
                                      m.whatsappConsent
                                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                        : 'text-slate-400'
                                    }
                                  >
                                    {m.whatsappConsent ? 'Opted In' : 'No Consent'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Message Content{' '}
                {audienceMode !== 'single' && (
                  <span className="font-normal text-slate-500">
                    (personalized per recipient using {'{{member_name}}'}, {'{{member_id}}'}, {'{{plan_name}}'}, {'{{expiry_date}}'}, {'{{amount}}'}, {'{{business_name}}'})
                  </span>
                )}
              </label>
              <textarea
                rows={4}
                disabled={sending}
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
                placeholder="Type custom message or select a template..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            {audienceMode !== 'single' && eligibleAudienceMembers.length > 0 && messageBody.trim() && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-[10px] font-semibold tracking-wider text-slate-400">
                  PREVIEW FOR {eligibleAudienceMembers[0].fullName.toUpperCase()}
                </div>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {renderTemplateForMember(messageBody.trim(), eligibleAudienceMembers[0])}
                </p>
              </div>
            )}

            {bulkProgress && (
              <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 space-y-2 text-xs text-blue-800 dark:text-blue-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    {bulkProgress.nextInSeconds > 0
                      ? `Sent ${bulkProgress.current} of ${bulkProgress.total} · Next (${bulkProgress.currentName}) in ${bulkProgress.nextInSeconds}s`
                      : `Sending ${bulkProgress.current} of ${bulkProgress.total}: ${bulkProgress.currentName}`}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono">
                      {bulkProgress.sent} sent · {bulkProgress.failed} failed
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        cancelBulkRef.current = true;
                      }}
                      className="px-2 py-0.5 rounded border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      Stop
                    </button>
                  </div>
                </div>
                <progress
                  value={bulkProgress.current}
                  max={bulkProgress.total}
                  className="w-full h-1.5 rounded-full overflow-hidden accent-blue-600 dark:accent-blue-400"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              {audienceMode === 'single' &&
                clickToChatHref &&
                (!requireConsent || selectedMember?.whatsappConsent) && (
                  <a
                    href={clickToChatHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleLogClickToChat()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Send via WhatsApp App / Web
                  </a>
                )}

              {audienceMode === 'single' ? (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleDispatchWhatsApp()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sending ? 'Dispatching...' : 'Send via Linked WhatsApp Web'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={sending || eligibleAudienceMembers.length === 0}
                  onClick={handleTriggerBulkSend}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60"
                >
                  {sending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {sending
                    ? 'Sending Messages...'
                    : audienceMode === 'expiring'
                    ? `Send to Expiring (${eligibleAudienceMembers.length})`
                    : audienceMode === 'expired'
                    ? `Send to Expired (${eligibleAudienceMembers.length})`
                    : `Send to All Students (${eligibleAudienceMembers.length})`}
                </button>
              )}
            </div>
          </div>

          {/* Schedule & Templates */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Schedule & Message Templates
            </h2>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-xs space-y-1 text-slate-600 dark:text-slate-300">
              <div>Expiry notice: {settings?.reminderDaysBeforeExpiry ?? 5} days prior</div>
              <div>Fee due reminder: {settings?.reminderDaysBeforeDue ?? 3} days prior</div>
              <div>Overdue cadence: Every {settings?.overdueReminderIntervalDays ?? 7} days</div>
              <div>Consent enforcement: {requireConsent ? 'Strict' : 'Advisory'}</div>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {whatsappTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 transition-colors"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {tpl.name}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{tpl.content}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Delivery Status Tracking Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Delivery Status Log ({whatsappMessages.length})
            </h2>
          </div>
          {whatsappMessages.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No WhatsApp messages dispatched yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Timestamp</th>
                    <th className="py-2.5 px-4 font-medium">Recipient</th>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium">Message</th>
                    <th className="py-2.5 px-4 font-medium">Delivery Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {whatsappMessages.map((msg) => (
                    <tr key={msg.id}>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                        {formatDateDisplay(msg.createdAt)}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-white">{msg.memberName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{msg.mobile}</div>
                      </td>
                      <td className="py-2.5 px-4 capitalize">{msg.messageType.replace('_', ' ')}</td>
                      <td className="py-2.5 px-4 max-w-xs truncate text-slate-600 dark:text-slate-300">
                        {msg.body}
                      </td>
                      <td className="py-2.5 px-4">
                        <div
                          className={`font-medium capitalize ${
                            msg.deliveryStatus === 'sent' ||
                            msg.deliveryStatus === 'delivered' ||
                            msg.deliveryStatus === 'read'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : msg.deliveryStatus === 'failed'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-600'
                          }`}
                        >
                          {msg.deliveryStatus}
                        </div>
                        {msg.errorMessage && (
                          <div className="text-[11px] text-red-500 truncate max-w-[200px]">
                            {msg.errorMessage}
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

        {tplModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Create WhatsApp Template
                </h3>
                <button type="button" onClick={() => setTplModalOpen(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <form onSubmit={handleSaveTemplate} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Template Name *</label>
                  <input
                    type="text"
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Type</label>
                  <select
                    value={tplType}
                    onChange={(e) => setTplType(e.target.value as WhatsAppMessageType)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="fee_due">Fee Due Reminder</option>
                    <option value="expiry_reminder">Expiry Reminder</option>
                    <option value="overdue_alert">Overdue Alert</option>
                    <option value="renewal_confirmation">Renewal Message</option>
                    <option value="payment_confirmation">Payment Confirmation</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    Content (supports {'{{member_name}}'}, {'{{amount}}'}, {'{{expiry_date}}'}, {'{{business_name}}'})
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={tplContent}
                    onChange={(e) => setTplContent(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setTplModalOpen(false)}
                    className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingTpl}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
                  >
                    {savingTpl ? 'Saving...' : 'Save Template'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        {confirmBulkOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Send WhatsApp Messages?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                This will send personalized WhatsApp messages one by one with a{' '}
                <strong>10-second gap</strong> per message to{' '}
                <strong>{eligibleAudienceMembers.length}</strong>{' '}
                {audienceMode === 'expiring'
                  ? 'member(s) expiring within 7 days'
                  : audienceMode === 'expired'
                  ? 'expired member(s)'
                  : 'student(s)/customer(s)'}
                {skippedNoConsentCount > 0
                  ? ` (${skippedNoConsentCount} without consent will be skipped)`
                  : ''}
                . Estimated time:{' '}
                <strong className="font-mono">
                  {Math.max(0, (eligibleAudienceMembers.length - 1) * 10) >= 60
                    ? `~${Math.ceil(((eligibleAudienceMembers.length - 1) * 10) / 60)} min`
                    : `~${Math.max(0, (eligibleAudienceMembers.length - 1) * 10)} sec`}
                </strong>
                .
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmBulkOpen(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleExecuteBulkSend()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Confirm &amp; Send ({eligibleAudienceMembers.length})
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================
  // ROUTE: NOTIFICATIONS CENTER
  // =========================================================

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Business Notifications & Alerts
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Real-time expiry alerts, pending fee notices, registrations, and payment confirmations
          </p>
        </div>
        <select
          value={notifFilter}
          onChange={(e) => setNotifFilter(e.target.value as typeof notifFilter)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="all">All Notifications</option>
          <option value="expiry">Membership Expirations</option>
          <option value="fee_due">Fee Due Alerts</option>
          <option value="payment_confirmation">Payment Confirmations</option>
          <option value="new_member">New Registrations</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
        {dynamicAlerts.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No notifications match this filter.
          </div>
        ) : (
          dynamicAlerts.map((item) => (
            <div key={item.id} className="p-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <Bell
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    item.severity === 'critical'
                      ? 'text-red-600'
                      : item.severity === 'warning'
                      ? 'text-amber-600'
                      : item.severity === 'success'
                      ? 'text-emerald-600'
                      : 'text-blue-600'
                  }`}
                />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    {item.message}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0 text-xs">
                <span className="font-mono text-slate-400">{formatDateDisplay(item.date)}</span>
                {item.stored && !item.stored.read && (
                  <button
                    type="button"
                    onClick={() => markNotificationRead(business.id, item.stored!.id)}
                    className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
