import type {
  Business,
  BusinessSettings,
  Member,
  Payment,
  UserProfile,
  WhatsAppMessage,
  WhatsAppMessageType,
} from '../types/erp';
import { formatCurrency, formatDateDisplay, generateSafeId } from './formatters';
import { saveWhatsAppMessage, writeAuditLog } from './erpService';
import { sendWhatsAppWebMessage } from './whatsappWebClient';

export const DEFAULT_ADD_MEMBER_TEMPLATE =
  'Welcome to {{business_name}}, {{member_name}}! Your membership ({{member_id}}) for {{plan_name}} is active from {{start_date}} to {{expiry_date}}. Paid: {{amount_paid}} | Balance Due: {{balance_due}}. Thank you for joining us!';

export const DEFAULT_FEE_COLLECTION_TEMPLATE =
  'Hello {{member_name}}, we received your payment of {{amount_paid}} for {{plan_name}} at {{business_name}}. Receipt #: {{receipt_number}} | Date: {{payment_date}} | Balance Due: {{balance_due}}. Thank you!';

export const ADD_MEMBER_PLACEHOLDERS = [
  '{{member_name}}',
  '{{member_id}}',
  '{{business_name}}',
  '{{plan_name}}',
  '{{start_date}}',
  '{{expiry_date}}',
  '{{plan_fee}}',
  '{{amount_paid}}',
  '{{balance_due}}',
] as const;

export const FEE_COLLECTION_PLACEHOLDERS = [
  '{{member_name}}',
  '{{member_id}}',
  '{{business_name}}',
  '{{plan_name}}',
  '{{receipt_number}}',
  '{{amount_paid}}',
  '{{discount}}',
  '{{balance_due}}',
  '{{payment_method}}',
  '{{payment_date}}',
  '{{payment_link}}',
] as const;

function applyTokens(template: string, tokens: Record<string, string>): string {
  return Object.entries(tokens).reduce(
    (acc, [key, value]) => acc.split(key).join(value),
    template
  );
}

export function getAddMemberTemplate(settings: BusinessSettings | null): string {
  const custom = settings?.addMemberWhatsappTemplate?.trim();
  return custom || DEFAULT_ADD_MEMBER_TEMPLATE;
}

export function getFeeCollectionTemplate(settings: BusinessSettings | null): string {
  const custom = settings?.feeCollectionWhatsappTemplate?.trim();
  return custom || DEFAULT_FEE_COLLECTION_TEMPLATE;
}

export function renderAddMemberMessage(
  template: string,
  business: Business,
  member: Pick<
    Member,
    | 'fullName'
    | 'memberCode'
    | 'planName'
    | 'membershipStartDate'
    | 'membershipExpiryDate'
    | 'planFee'
    | 'amountPaid'
    | 'pendingAmount'
  >
): string {
  return applyTokens(template || DEFAULT_ADD_MEMBER_TEMPLATE, {
    '{{member_name}}': member.fullName || 'Member',
    '{{member_id}}': member.memberCode || '-',
    '{{business_name}}': business.name || 'Our Business',
    '{{plan_name}}': member.planName || 'Membership Plan',
    '{{start_date}}': formatDateDisplay(member.membershipStartDate),
    '{{expiry_date}}': formatDateDisplay(member.membershipExpiryDate),
    '{{plan_fee}}': formatCurrency(member.planFee || 0, business.currency),
    '{{amount_paid}}': formatCurrency(member.amountPaid || 0, business.currency),
    '{{balance_due}}': formatCurrency(member.pendingAmount || 0, business.currency),
  });
}

export function renderFeeCollectionMessage(
  template: string,
  business: Business,
  member: Pick<Member, 'fullName' | 'memberCode' | 'planName'>,
  payment: Pick<
    Payment,
    | 'receiptNumber'
    | 'netAmount'
    | 'discount'
    | 'dueAmountAfter'
    | 'method'
    | 'paidDate'
    | 'paymentLinkUrl'
  >
): string {
  return applyTokens(template || DEFAULT_FEE_COLLECTION_TEMPLATE, {
    '{{member_name}}': member.fullName || 'Member',
    '{{member_id}}': member.memberCode || '-',
    '{{business_name}}': business.name || 'Our Business',
    '{{plan_name}}': member.planName || 'Membership Fee',
    '{{receipt_number}}': payment.receiptNumber || '-',
    '{{amount_paid}}': formatCurrency(payment.netAmount || 0, business.currency),
    '{{discount}}': formatCurrency(payment.discount || 0, business.currency),
    '{{balance_due}}': formatCurrency(payment.dueAmountAfter || 0, business.currency),
    '{{payment_method}}': (payment.method || 'cash').replace(/_/g, ' ').toUpperCase(),
    '{{payment_date}}': formatDateDisplay(payment.paidDate),
    '{{payment_link}}': payment.paymentLinkUrl || '',
  }).trim();
}

export interface AutoWhatsAppDispatchParams {
  business: Business;
  settings: BusinessSettings | null;
  userProfile: UserProfile;
  member: Member;
  messageType: WhatsAppMessageType;
  templateName: 'add_member' | 'fee_collection';
  message: string;
  auditModule: string;
}

export async function dispatchTemplateWhatsAppMessage(
  params: AutoWhatsAppDispatchParams
): Promise<{ ok: boolean; error?: string; providerMessageId?: string }> {
  const { business, settings, userProfile, member, messageType, templateName, message, auditModule } =
    params;

  if (settings?.whatsappRequireConsent !== false && !member.whatsappConsent) {
    return {
      ok: false,
      error: `${member.fullName} has not opted in to WhatsApp messages.`,
    };
  }

  const now = new Date().toISOString();
  const msgId = generateSafeId('wa');

  try {
    const result = await sendWhatsAppWebMessage(business.id, {
      to: member.mobile,
      message: message.trim(),
      countryCode: settings?.whatsappCountryCode || '+91',
    });

    const record: WhatsAppMessage = {
      id: msgId,
      businessId: business.id,
      memberId: member.id,
      memberName: member.fullName,
      mobile: member.mobile,
      messageType,
      templateName,
      body: message.trim(),
      deliveryStatus: result.ok ? 'sent' : 'failed',
      providerMessageId: result.providerMessageId || '',
      providerMode: result.providerMode || 'whatsapp_web_qr',
      errorMessage: result.error || '',
      consentVerified: member.whatsappConsent,
      sentByUid: userProfile.uid,
      createdAt: now,
      updatedAt: now,
    };
    await saveWhatsAppMessage(business.id, record);

    await writeAuditLog(
      business.id,
      { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
      result.ok ? 'WHATSAPP_SENT' : 'WHATSAPP_FAILED',
      auditModule,
      `To ${member.fullName} (${member.mobile}) [${templateName}]: ${
        result.ok ? result.providerMessageId || 'sent' : result.error || 'failed'
      }`,
      msgId
    );

    return {
      ok: Boolean(result.ok),
      providerMessageId: result.providerMessageId,
      error: result.error,
    };
  } catch (err) {
    const errText = err instanceof Error ? err.message : 'Unable to send WhatsApp message.';
    return { ok: false, error: errText };
  }
}
