import type { BusinessCategoryId, PlanBillingCycle, WhatsAppMessageType } from '../types/erp';

export interface CategoryCustomField {
  key: string;
  label: string;
  type: 'text' | 'select';
  placeholder?: string;
  options?: string[];
  showOnIdCard?: boolean;
}

export interface CategoryDefaultPlan {
  name: string;
  billingCycle: PlanBillingCycle;
  durationDays: number;
  price: number;
  description: string;
  features: string[];
}

export interface BusinessCategoryDefinition {
  id: BusinessCategoryId;
  name: string;
  shortLabel: string;
  description: string;
  memberIdPrefix: string;
  receiptPrefix: string;
  memberNoun: string;
  memberNounPlural: string;
  facilityLabel: string;
  customMemberFields: CategoryCustomField[];
  defaultPlans: CategoryDefaultPlan[];
  operationalMetricsTitle: string;
  primarySlotFieldKey: string;
  primarySlotLabel: string;
}

export const BUSINESS_CATEGORY_REGISTRY: Record<string, BusinessCategoryDefinition> = {
  library: {
    id: 'library',
    name: 'Library Management',
    shortLabel: 'Library',
    description: 'Reading rooms, reserved study seats, shift allocations, and scholar memberships.',
    memberIdPrefix: 'LIB',
    receiptPrefix: 'LIB-RCP',
    memberNoun: 'Reader',
    memberNounPlural: 'Readers',
    facilityLabel: 'Reading Room',
    operationalMetricsTitle: 'Study Shift & Seat Allocation',
    primarySlotFieldKey: 'studyShift',
    primarySlotLabel: 'Shift Breakdown',
    customMemberFields: [
      {
        key: 'seatNumber',
        label: 'Seat / Desk Number',
        type: 'text',
        placeholder: 'e.g. A-14',
        showOnIdCard: true,
      },
      {
        key: 'studyShift',
        label: 'Study Shift',
        type: 'select',
        options: ['Morning (6 AM - 12 PM)', 'Afternoon (12 PM - 6 PM)', 'Evening (6 PM - 11 PM)', 'Full Day (6 AM - 11 PM)', '24x7 Reserved'],
        showOnIdCard: true,
      },
      {
        key: 'lockerNumber',
        label: 'Locker Number',
        type: 'text',
        placeholder: 'e.g. L-08',
        showOnIdCard: false,
      },
      {
        key: 'examFocus',
        label: 'Study / Exam Track',
        type: 'text',
        placeholder: 'e.g. Civil Services, Medical, Engineering',
        showOnIdCard: false,
      },
    ],
    defaultPlans: [
      {
        name: 'Half-Day Reading Shift',
        billingCycle: 'monthly',
        durationDays: 30,
        price: 1200,
        description: '6-hour daily reading hall access with Wi-Fi and power outlet.',
        features: ['Dedicated Shift Access', 'High-Speed Wi-Fi', 'RO Drinking Water'],
      },
      {
        name: 'Full-Day Reserved Desk',
        billingCycle: 'quarterly',
        durationDays: 90,
        price: 4800,
        description: '90-day reserved personal study desk with locker facility.',
        features: ['Reserved Desk', 'Personal Locker', 'Full-Day Access'],
      },
      {
        name: 'Half-Yearly Scholar Pass',
        billingCycle: 'half_yearly',
        durationDays: 180,
        price: 8800,
        description: '6-month continuous reserved desk and discussion lounge.',
        features: ['Reserved Desk', 'Locker Included', 'Priority Renewal'],
      },
      {
        name: 'Annual Fellow Membership',
        billingCycle: 'yearly',
        durationDays: 365,
        price: 16000,
        description: 'Full-year unlimited reading room access with private locker.',
        features: ['24x7 Seat Access', 'Private Locker', 'Print Credits'],
      },
    ],
  },
  gym: {
    id: 'gym',
    name: 'Gym Management',
    shortLabel: 'Gym',
    description: 'Strength & conditioning floors, training batches, lockers, and fitness memberships.',
    memberIdPrefix: 'GYM',
    receiptPrefix: 'GYM-RCP',
    memberNoun: 'Member',
    memberNounPlural: 'Members',
    facilityLabel: 'Fitness Center',
    operationalMetricsTitle: 'Training Batch & Goal Distribution',
    primarySlotFieldKey: 'trainingBatch',
    primarySlotLabel: 'Batch Breakdown',
    customMemberFields: [
      {
        key: 'trainingBatch',
        label: 'Preferred Training Batch',
        type: 'select',
        options: ['Early Morning (5:30 AM - 9 AM)', 'Mid-Day (9 AM - 4 PM)', 'Evening Peak (4 PM - 9 PM)', 'All-Access Open Hours'],
        showOnIdCard: true,
      },
      {
        key: 'fitnessGoal',
        label: 'Training Program / Goal',
        type: 'select',
        options: ['Strength & Conditioning', 'Fat Loss & Cardio', 'Athletic Performance', 'General Fitness', 'Personal Training'],
        showOnIdCard: true,
      },
      {
        key: 'lockerNumber',
        label: 'Locker Number',
        type: 'text',
        placeholder: 'e.g. G-22',
        showOnIdCard: false,
      },
      {
        key: 'trainerAssigned',
        label: 'Assigned Coach',
        type: 'text',
        placeholder: 'Coach name (optional)',
        showOnIdCard: false,
      },
    ],
    defaultPlans: [
      {
        name: 'Monthly Floor Access',
        billingCycle: 'monthly',
        durationDays: 30,
        price: 1800,
        description: 'Full access to strength, free weights, and cardio zone.',
        features: ['Strength & Cardio Floor', 'Locker Room Access', 'Initial Assessment'],
      },
      {
        name: 'Quarterly Transformation',
        billingCycle: 'quarterly',
        durationDays: 90,
        price: 4900,
        description: '3-month floor access plus monthly body composition check.',
        features: ['All Floor Equipment', 'Monthly BCA Check', 'Custom Workout Split'],
      },
      {
        name: 'Half-Yearly Performance',
        billingCycle: 'half_yearly',
        durationDays: 180,
        price: 8900,
        description: '6-month training membership with group conditioning sessions.',
        features: ['All-Hours Access', 'Group HIIT Classes', 'Dedicated Locker'],
      },
      {
        name: 'Yearly Elite Membership',
        billingCycle: 'yearly',
        durationDays: 365,
        price: 15500,
        description: 'Annual all-access pass with freeze privileges and priority coaching.',
        features: ['Annual All-Access', '30-Day Membership Freeze', 'Priority Trainer Review'],
      },
    ],
  },
};

export function getCategoryDefinition(categoryId: BusinessCategoryId): BusinessCategoryDefinition {
  if (BUSINESS_CATEGORY_REGISTRY[categoryId]) {
    return BUSINESS_CATEGORY_REGISTRY[categoryId];
  }
  return {
    id: categoryId,
    name: `${categoryId.charAt(0).toUpperCase() + categoryId.slice(1)} Management`,
    shortLabel: categoryId.charAt(0).toUpperCase() + categoryId.slice(1),
    description: 'Extensible multi-tenant membership business module.',
    memberIdPrefix: categoryId.slice(0, 3).toUpperCase() || 'MEM',
    receiptPrefix: 'RCP',
    memberNoun: 'Member',
    memberNounPlural: 'Members',
    facilityLabel: 'Facility',
    operationalMetricsTitle: 'Operational Segment Distribution',
    primarySlotFieldKey: 'segment',
    primarySlotLabel: 'Segment Breakdown',
    customMemberFields: [
      {
        key: 'segment',
        label: 'Membership Segment',
        type: 'text',
        placeholder: 'Standard',
        showOnIdCard: true,
      },
    ],
    defaultPlans: [
      {
        name: 'Monthly Standard',
        billingCycle: 'monthly',
        durationDays: 30,
        price: 1500,
        description: 'Standard 30-day membership plan.',
        features: ['Full Facility Access'],
      },
    ],
  };
}

export const DEFAULT_WHATSAPP_TEMPLATES: Array<{
  name: string;
  messageType: WhatsAppMessageType;
  content: string;
}> = [
  {
    name: 'Upcoming Fee Due Reminder',
    messageType: 'fee_due',
    content:
      'Hello {{member_name}}, your pending membership balance of {{amount}} at {{business_name}} is due. Please complete payment at the desk or via {{payment_link}}.',
  },
  {
    name: 'Membership Expiry Reminder',
    messageType: 'expiry_reminder',
    content:
      'Hello {{member_name}}, your {{plan_name}} membership at {{business_name}} is scheduled to expire on {{expiry_date}}. Renew early to retain uninterrupted access.',
  },
  {
    name: 'Overdue Payment Alert',
    messageType: 'overdue_alert',
    content:
      'Reminder from {{business_name}}: Hi {{member_name}}, an overdue balance of {{amount}} remains on your account. Clear your dues via {{payment_link}} or at reception.',
  },
  {
    name: 'Membership Renewal Confirmation',
    messageType: 'renewal_confirmation',
    content:
      'Thank you {{member_name}}! Your {{plan_name}} membership at {{business_name}} has been renewed and is valid until {{expiry_date}}.',
  },
  {
    name: 'Payment Confirmation Receipt',
    messageType: 'payment_confirmation',
    content:
      'Payment received! Hi {{member_name}}, we confirmed {{amount}} for {{business_name}} (Receipt #{{receipt_number}}). Thank you!',
  },
];
