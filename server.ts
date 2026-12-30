import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_WHATSAPP_TEMPLATES, getCategoryDefinition } from './src/config/businessCategories';
import type {
  AdditionalFacility,
  AuditLog,
  Business,
  BusinessNotification,
  BusinessSettings,
  Expense,
  Member,
  MembershipPlan,
  Payment,
  StaffMember,
  WhatsAppMessage,
  WhatsAppTemplate,
} from './src/types/erp';
import { whatsappManager } from './server/whatsappManager';

dotenv.config();

const PORT = 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, '.data');
const DATA_FILE = path.join(DATA_DIR, 'erp-store.json');

// Ephemeral fallback secrets in memory when env vars are unset
const EPHEMERAL_PAYMENT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getPaymentSigningSecret(): string {
  return process.env.PAYMENT_SIGNING_SECRET?.trim() || EPHEMERAL_PAYMENT_SECRET;
}

function getSessionSigningSecret(): string {
  return process.env.SESSION_SECRET?.trim() || EPHEMERAL_SESSION_SECRET;
}

// =========================================================
// PASSWORD HASHING (scrypt + random salt + timingSafeEqual)
// =========================================================
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(crypto.createHash('sha256').update(a).digest());
  const bufB = Buffer.from(crypto.createHash('sha256').update(b).digest());
  return crypto.timingSafeEqual(bufA, bufB);
}

// =========================================================
// PERSISTENT MULTI-TENANT SERVER DATASTORE
// =========================================================
interface StoredSuperAdmin {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredCustomerAccount {
  id: string;
  username: string;
  displayName: string;
  email: string;
  mobile?: string;
  role: 'admin' | 'employee';
  businessId: string;
  passwordHash: string;
  status: 'active' | 'disabled';
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface BusinessWorkspaceData {
  settings: BusinessSettings;
  members: Member[];
  plans: MembershipPlan[];
  facilities: AdditionalFacility[];
  payments: Payment[];
  expenses: Expense[];
  staff: StaffMember[];
  whatsappMessages: WhatsAppMessage[];
  whatsappTemplates: WhatsAppTemplate[];
  notifications: BusinessNotification[];
  auditLogs: AuditLog[];
}

interface PersistedStore {
  superAdmin: StoredSuperAdmin | null;
  customerAccounts: StoredCustomerAccount[];
  businesses: Business[];
  workspaces: Record<string, BusinessWorkspaceData>;
}

const DEFAULT_STORE: PersistedStore = {
  superAdmin: null,
  customerAccounts: [],
  businesses: [],
  workspaces: {},
};

let store: PersistedStore = loadStore();

function loadStore(): PersistedStore {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      return {
        superAdmin: parsed.superAdmin || null,
        customerAccounts: Array.isArray(parsed.customerAccounts) ? parsed.customerAccounts : [],
        businesses: Array.isArray(parsed.businesses) ? parsed.businesses : [],
        workspaces: parsed.workspaces && typeof parsed.workspaces === 'object' ? parsed.workspaces : {},
      };
    }
  } catch (err) {
    console.error('Failed to read datastore, starting fresh:', err);
  }
  return structuredClone(DEFAULT_STORE);
}

function saveStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error('Failed to persist datastore:', err);
  }
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function isEnvSuperAdminConfigured(): boolean {
  return Boolean(process.env.SUPER_ADMIN_PASSWORD?.trim());
}

function getEnvSuperAdminUsername(): string {
  return process.env.SUPER_ADMIN_USERNAME?.trim() || 'Prince9991110';
}

function isSuperAdminConfigured(): boolean {
  return isEnvSuperAdminConfigured() || Boolean(store.superAdmin?.passwordHash);
}

function verifySuperAdminCredentials(username: string, password: string): StoredSuperAdmin | null {
  const cleanUser = username.trim();
  const envPass = process.env.SUPER_ADMIN_PASSWORD?.trim();
  if (envPass) {
    const envUser = getEnvSuperAdminUsername();
    if (
      timingSafeTextEqual(cleanUser.toLowerCase(), envUser.toLowerCase()) &&
      timingSafeTextEqual(password, envPass)
    ) {
      const now = new Date().toISOString();
      return {
        uid: 'super_admin_owner',
        username: envUser,
        displayName: 'Platform Owner',
        email: store.superAdmin?.email || 'owner@meridianerp.local',
        passwordHash: '',
        createdAt: store.superAdmin?.createdAt || now,
        updatedAt: now,
      };
    }
    return null;
  }

  if (store.superAdmin) {
    if (
      timingSafeTextEqual(cleanUser.toLowerCase(), store.superAdmin.username.toLowerCase()) &&
      verifyPasswordHash(password, store.superAdmin.passwordHash)
    ) {
      return store.superAdmin;
    }
  }
  return null;
}

// =========================================================
// SESSION TOKENS (HMAC-SHA256 Bearer Tokens, Memory-Only on Client)
// =========================================================
interface SessionPayload {
  uid: string;
  username: string;
  role: 'super_admin' | 'admin' | 'employee';
  businessId?: string;
  exp: number;
}

const revokedTokenIds = new Set<string>();

function createSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const full = {
    ...payload,
    jti: crypto.randomBytes(8).toString('hex'),
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const dataB64 = Buffer.from(JSON.stringify(full), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(dataB64)
    .digest('base64url');
  return `${dataB64}.${sig}`;
}

function verifySessionToken(token: string): (SessionPayload & { jti?: string }) | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [dataB64, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSigningSecret())
      .update(dataB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(
      Buffer.from(dataB64, 'base64url').toString('utf-8')
    ) as SessionPayload & { jti?: string };
    if (!payload.exp || Date.now() > payload.exp) return null;
    if (payload.jti && revokedTokenIds.has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

interface SessionUser {
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'admin' | 'employee';
  businessId?: string;
  businessName?: string;
  createdAt: string;
  updatedAt: string;
}

interface AuthenticatedRequest extends Request {
  user?: SessionUser;
  tokenJti?: string;
}

function resolveSessionUser(payload: SessionPayload): SessionUser | null {
  if (payload.role === 'super_admin') {
    const now = new Date().toISOString();
    return {
      uid: 'super_admin_owner',
      username: isEnvSuperAdminConfigured()
        ? getEnvSuperAdminUsername()
        : store.superAdmin?.username || payload.username,
      email: store.superAdmin?.email || 'owner@meridianerp.local',
      displayName: store.superAdmin?.displayName || 'Platform Owner',
      role: 'super_admin',
      createdAt: store.superAdmin?.createdAt || now,
      updatedAt: store.superAdmin?.updatedAt || now,
    };
  }

  const acct = store.customerAccounts.find((a) => a.id === payload.uid);
  if (!acct || acct.status !== 'active') return null;
  const biz = store.businesses.find((b) => b.id === acct.businessId);
  if (!biz) return null;

  return {
    uid: acct.id,
    username: acct.username,
    email: acct.email,
    displayName: acct.displayName,
    role: acct.role,
    businessId: acct.businessId,
    businessName: biz.name,
    createdAt: acct.createdAt,
    updatedAt: acct.updatedAt,
  };
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }
  const user = resolveSessionUser(payload);
  if (!user) {
    res.status(401).json({ error: 'Account inactive or no longer exists' });
    return;
  }
  req.user = user;
  req.tokenJti = payload.jti;
  next();
}

function requireSuperAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'super_admin') {
      res.status(403).json({ error: 'Super Admin access required' });
      return;
    }
    next();
  });
}

function canAccessBusiness(user: SessionUser, businessId: string): boolean {
  if (user.role === 'super_admin') return true;
  return user.businessId === businessId;
}

function canAdminBusiness(user: SessionUser, businessId: string): boolean {
  if (user.role === 'super_admin') return true;
  return user.businessId === businessId && user.role === 'admin';
}

function publicCustomer(a: StoredCustomerAccount) {
  const biz = store.businesses.find((b) => b.id === a.businessId);
  return {
    id: a.id,
    username: a.username,
    displayName: a.displayName,
    email: a.email,
    mobile: a.mobile || '',
    role: a.role,
    businessId: a.businessId,
    businessName: biz?.name || 'Unknown Business',
    status: a.status,
    lastLoginAt: a.lastLoginAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

function ensureWorkspace(businessId: string): BusinessWorkspaceData {
  if (!store.workspaces[businessId]) {
    const biz = store.businesses.find((b) => b.id === businessId);
    const cat = getCategoryDefinition(biz?.category || 'library');
    store.workspaces[businessId] = {
      settings: {
        businessId,
        receiptHeader: cat.name,
        receiptFooter: 'Thank you for your membership. Keep this receipt for your records.',
        receiptShowLogo: true,
        receiptShowAddress: true,
        autoExpireGraceDays: 3,
        reminderDaysBeforeExpiry: 5,
        reminderDaysBeforeDue: 3,
        overdueReminderIntervalDays: 7,
        autoSendPaymentReceiptWhatsApp: false,
        whatsappRequireConsent: true,
        whatsappCountryCode: '+91',
        whatsappSenderDisplay: biz?.phone || '',
        paymentGatewayProvider: 'stripe',
        onlinePaymentsEnabled: true,
        convenienceFeePercent: 0,
        paymentLinkExpiryHours: 48,
        upiVpa: '',
        bankAccountSummary: '',
        updatedAt: new Date().toISOString(),
      },
      members: [],
      plans: [],
      facilities: [],
      payments: [],
      expenses: [],
      staff: [],
      whatsappMessages: [],
      whatsappTemplates: [],
      notifications: [],
      auditLogs: [],
    };
  }
  if (!Array.isArray(store.workspaces[businessId].facilities)) {
    store.workspaces[businessId].facilities = [];
  }
  return store.workspaces[businessId];
}

function createBusinessRecord(
  params: {
    name: string;
    category: string;
    phone?: string;
    email?: string;
    address?: string;
    city?: string;
    taxId?: string;
    currency: string;
  },
  actor: SessionUser
): Business {
  const now = new Date().toISOString();
  const businessId = generateId('biz');
  const catDef = getCategoryDefinition(params.category);

  const business: Business = {
    id: businessId,
    name: params.name.trim().slice(0, 160),
    category: params.category.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'library',
    status: 'active',
    ownerUid: actor.uid,
    ownerEmail: actor.email,
    phone: (params.phone || '').trim().slice(0, 32),
    email: (params.email || actor.email).trim().slice(0, 200),
    address: (params.address || '').trim().slice(0, 400),
    city: (params.city || '').trim().slice(0, 100),
    taxId: (params.taxId || '').trim().slice(0, 64),
    currency: (params.currency || 'INR').trim().slice(0, 10),
    memberIdPrefix: catDef.memberIdPrefix,
    receiptPrefix: catDef.receiptPrefix,
    createdAt: now,
    updatedAt: now,
  };

  const settings: BusinessSettings = {
    businessId,
    receiptHeader: catDef.name,
    receiptFooter: 'Thank you for your membership. Keep this receipt for your records.',
    receiptShowLogo: true,
    receiptShowAddress: true,
    autoExpireGraceDays: 3,
    reminderDaysBeforeExpiry: 5,
    reminderDaysBeforeDue: 3,
    overdueReminderIntervalDays: 7,
    autoSendPaymentReceiptWhatsApp: false,
    whatsappRequireConsent: true,
    whatsappCountryCode: '+91',
    whatsappSenderDisplay: business.phone || '',
    paymentGatewayProvider: 'stripe',
    onlinePaymentsEnabled: true,
    convenienceFeePercent: 0,
    paymentLinkExpiryHours: 48,
    upiVpa: '',
    bankAccountSummary: '',
    updatedAt: now,
  };

  const plans: MembershipPlan[] = catDef.defaultPlans.map((tpl) => ({
    id: generateId('plan'),
    businessId,
    name: tpl.name,
    billingCycle: tpl.billingCycle,
    durationDays: tpl.durationDays,
    price: tpl.price,
    description: tpl.description,
    features: tpl.features,
    active: true,
    createdAt: now,
    updatedAt: now,
  }));

  const whatsappTemplates: WhatsAppTemplate[] = DEFAULT_WHATSAPP_TEMPLATES.map((tpl) => ({
    id: generateId('watpl'),
    businessId,
    name: tpl.name,
    messageType: tpl.messageType,
    content: tpl.content,
    active: true,
    createdAt: now,
    updatedAt: now,
  }));

  const initialLog: AuditLog = {
    id: generateId('log'),
    businessId,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorName: actor.displayName,
    action: 'BUSINESS_REGISTERED',
    module: 'Super Admin Panel',
    targetId: businessId,
    details: `Registered ${business.name} under ${catDef.name}`,
    createdAt: now,
  };

  store.businesses.unshift(business);
  store.workspaces[businessId] = {
    settings,
    members: [],
    plans,
    facilities: [],
    payments: [],
    expenses: [],
    staff: [],
    whatsappMessages: [],
    whatsappTemplates,
    notifications: [],
    auditLogs: [initialLog],
  };

  return business;
}

function computeBusinessFinancials(ws: BusinessWorkspaceData) {
  let grossRev = 0;
  let refunds = 0;
  for (const p of ws.payments) {
    if (p.status !== 'verified') continue;
    if (p.paymentType === 'refund') refunds += Number(p.netAmount) || 0;
    else grossRev += Number(p.netAmount) || 0;
  }
  const verifiedRevenue = Math.max(0, grossRev - refunds);
  const totalExpenses = ws.expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const pendingFees = ws.members.reduce((s, m) => s + (Number(m.pendingAmount) || 0), 0);
  const today = todayISO();
  let activeMemberCount = 0;
  let expiredMemberCount = 0;
  for (const m of ws.members) {
    if (m.status === 'suspended') continue;
    if (m.membershipExpiryDate && m.membershipExpiryDate < today) expiredMemberCount += 1;
    else activeMemberCount += 1;
  }
  return {
    verifiedRevenue,
    totalExpenses,
    netProfit: verifiedRevenue - totalExpenses,
    pendingFees,
    activeMemberCount,
    expiredMemberCount,
  };
}

function upsertById<T extends { id: string }>(arr: T[], item: T): void {
  const idx = arr.findIndex((x) => x.id === item.id);
  if (idx >= 0) {
    arr[idx] = item;
  } else {
    arr.unshift(item);
  }
}

// =========================================================
// PAYMENT LINK SIGNING HELPERS
// =========================================================
interface SignedPaymentLinkPayload {
  businessId: string;
  businessName: string;
  paymentId: string;
  receiptNumber: string;
  memberName: string;
  amount: number;
  currency: string;
  provider: string;
  exp: number;
}

function signPaymentToken(payload: SignedPaymentLinkPayload): string {
  const dataB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getPaymentSigningSecret())
    .update(dataB64)
    .digest('base64url');
  return `${dataB64}.${sig}`;
}

function verifyPaymentToken(token: string): SignedPaymentLinkPayload {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new Error('Invalid payment token format');
  }
  const [dataB64, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getPaymentSigningSecret())
    .update(dataB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new Error('Payment token signature mismatch');
  }
  const payload = JSON.parse(
    Buffer.from(dataB64, 'base64url').toString('utf-8')
  ) as SignedPaymentLinkPayload;
  if (Date.now() > payload.exp) {
    throw new Error('Payment link has expired');
  }
  return payload;
}

function normalizeWhatsAppPhone(rawPhone: string, countryCode = '+91'): string {
  const digits = rawPhone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) {
    return digits.slice(1);
  }
  const cleanCountry = countryCode.replace(/[^\d]/g, '') || '91';
  if (digits.length === 10) {
    return `${cleanCountry}${digits}`;
  }
  return digits;
}

// =========================================================
// EXPRESS SERVER
// =========================================================
async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // ---------------------------------------------------------
  // AUTH ROUTES (Username & Password — No Google Login)
  // ---------------------------------------------------------
  app.get('/api/auth/status', (_req, res) => {
    const envConfigured = isEnvSuperAdminConfigured();
    res.json({
      configured: isSuperAdminConfigured(),
      needsBootstrap: false,
      envOverrideActive: envConfigured,
    });
  });

  // First-run owner setup endpoint disabled (use SUPER_ADMIN_USERNAME / SUPER_ADMIN_PASSWORD secrets)
  app.post('/api/auth/bootstrap', (_req, res) => {
    res.status(403).json({
      error:
        'First-time owner setup is disabled. Configure SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD in environment Secrets.',
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body as { username?: string; password?: string };
    const cleanUser = (username || '').trim();
    const cleanPass = password || '';

    if (!cleanUser || !cleanPass) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    // 1. Check Super Admin first
    const sa = verifySuperAdminCredentials(cleanUser, cleanPass);
    if (sa) {
      const token = createSessionToken({
        uid: sa.uid,
        username: sa.username,
        role: 'super_admin',
      });
      const user: SessionUser = {
        uid: sa.uid,
        username: sa.username,
        email: sa.email,
        displayName: sa.displayName,
        role: 'super_admin',
        createdAt: sa.createdAt,
        updatedAt: sa.updatedAt,
      };
      res.json({ token, user });
      return;
    }

    // 2. Check Customer / Staff Accounts
    const acct = store.customerAccounts.find(
      (a) => a.username.toLowerCase() === cleanUser.toLowerCase()
    );
    if (!acct) {
      if (!isSuperAdminConfigured()) {
        res.status(503).json({
          error:
            'Super Admin credentials are not configured yet. Set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD in environment Secrets.',
        });
        return;
      }
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    if (!verifyPasswordHash(cleanPass, acct.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    if (acct.status !== 'active') {
      res.status(403).json({
        error: 'This account has been disabled by the Super Admin. Contact your platform owner.',
      });
      return;
    }

    const biz = store.businesses.find((b) => b.id === acct.businessId);
    if (!biz) {
      res.status(403).json({
        error: 'No business workspace is linked to this account. Contact the Super Admin.',
      });
      return;
    }

    acct.lastLoginAt = new Date().toISOString();
    acct.updatedAt = acct.lastLoginAt;
    saveStore();

    const token = createSessionToken({
      uid: acct.id,
      username: acct.username,
      role: acct.role,
      businessId: acct.businessId,
    });

    const user: SessionUser = {
      uid: acct.id,
      username: acct.username,
      email: acct.email,
      displayName: acct.displayName,
      role: acct.role,
      businessId: acct.businessId,
      businessName: biz.name,
      createdAt: acct.createdAt,
      updatedAt: acct.updatedAt,
    };

    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.tokenJti) {
      revokedTokenIds.add(req.tokenJti);
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!currentPassword || !newPassword || newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be 6–128 characters.' });
      return;
    }

    if (req.user?.role === 'super_admin') {
      if (isEnvSuperAdminConfigured()) {
        res.status(400).json({
          error: 'Super Admin password is managed by SUPER_ADMIN_PASSWORD in environment Secrets.',
        });
        return;
      }
      if (!store.superAdmin || !verifyPasswordHash(currentPassword, store.superAdmin.passwordHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      store.superAdmin.passwordHash = hashPassword(newPassword);
      store.superAdmin.updatedAt = new Date().toISOString();
      saveStore();
      res.json({ ok: true });
      return;
    }

    const acct = store.customerAccounts.find((a) => a.id === req.user?.uid);
    if (!acct || !verifyPasswordHash(currentPassword, acct.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    acct.passwordHash = hashPassword(newPassword);
    acct.updatedAt = new Date().toISOString();
    saveStore();
    res.json({ ok: true });
  });

  // ---------------------------------------------------------
  // SUPER ADMIN PANEL ROUTES (strictly super_admin only)
  // ---------------------------------------------------------
  app.get('/api/admin/overview', requireSuperAdmin, (_req, res) => {
    let totalMembers = 0;
    let totalRevenue = 0;
    let totalExpenses = 0;
    const categoryCounts: Record<string, number> = {};

    const summaries = store.businesses.map((biz) => {
      const ws = ensureWorkspace(biz.id);
      const fin = computeBusinessFinancials(ws);
      const customerCount = store.customerAccounts.filter((a) => a.businessId === biz.id).length;

      totalMembers += ws.members.length;
      totalRevenue += fin.verifiedRevenue;
      totalExpenses += fin.totalExpenses;
      categoryCounts[biz.category] = (categoryCounts[biz.category] || 0) + 1;

      return {
        business: biz,
        memberCount: ws.members.length,
        activeMemberCount: fin.activeMemberCount,
        expiredMemberCount: fin.expiredMemberCount,
        customerCount,
        verifiedRevenue: fin.verifiedRevenue,
        totalExpenses: fin.totalExpenses,
        netProfit: fin.netProfit,
        pendingFees: fin.pendingFees,
      };
    });

    res.json({
      totalBusinesses: store.businesses.length,
      activeBusinesses: store.businesses.filter((b) => b.status === 'active').length,
      suspendedBusinesses: store.businesses.filter((b) => b.status === 'suspended').length,
      totalCustomers: store.customerAccounts.length,
      totalMembers,
      totalRevenue,
      totalExpenses,
      totalNetProfit: totalRevenue - totalExpenses,
      categoryCounts,
      businesses: summaries,
    });
  });

  app.get('/api/admin/businesses', requireSuperAdmin, (_req, res) => {
    res.json({ businesses: store.businesses });
  });

  app.post('/api/admin/businesses', requireSuperAdmin, (req: AuthenticatedRequest, res: Response) => {
    const {
      name,
      category,
      phone,
      email,
      address,
      city,
      taxId,
      currency,
      customerAccount,
    } = req.body as {
      name?: string;
      category?: string;
      phone?: string;
      email?: string;
      address?: string;
      city?: string;
      taxId?: string;
      currency?: string;
      customerAccount?: {
        username?: string;
        password?: string;
        displayName?: string;
        email?: string;
        mobile?: string;
      };
    };

    if (!name || name.trim().length < 2) {
      res.status(400).json({ error: 'Business name must be at least 2 characters.' });
      return;
    }
    if (!category || category.trim().length < 2) {
      res.status(400).json({ error: 'Valid business category is required.' });
      return;
    }

    // Validate optional inline customer login creation before mutating store
    if (customerAccount?.username?.trim()) {
      const cu = customerAccount.username.trim();
      const cp = customerAccount.password || '';
      if (cu.length < 3 || cu.length > 64 || !/^[a-zA-Z0-9_.-]+$/.test(cu)) {
        res.status(400).json({
          error: 'Customer username must be 3–64 characters (letters, numbers, _, ., -).',
        });
        return;
      }
      if (cp.length < 6 || cp.length > 128) {
        res.status(400).json({ error: 'Customer password must be at least 6 characters.' });
        return;
      }
      const saUser = isEnvSuperAdminConfigured()
        ? getEnvSuperAdminUsername().toLowerCase()
        : (store.superAdmin?.username || '').toLowerCase();
      if (
        cu.toLowerCase() === saUser ||
        store.customerAccounts.some((a) => a.username.toLowerCase() === cu.toLowerCase())
      ) {
        res.status(409).json({ error: `Username "${cu}" is already taken.` });
        return;
      }
    }

    const business = createBusinessRecord(
      {
        name,
        category,
        phone,
        email,
        address,
        city,
        taxId,
        currency: currency || 'INR',
      },
      req.user!
    );

    let createdCustomer = null;
    if (customerAccount?.username?.trim() && customerAccount.password) {
      const now = new Date().toISOString();
      const acct: StoredCustomerAccount = {
        id: generateId('usr'),
        username: customerAccount.username.trim(),
        displayName: (customerAccount.displayName || `${business.name} Admin`).trim().slice(0, 120),
        email: (customerAccount.email || business.email || '').trim().slice(0, 200),
        mobile: (customerAccount.mobile || business.phone || '').trim().slice(0, 24),
        role: 'admin',
        businessId: business.id,
        passwordHash: hashPassword(customerAccount.password),
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      store.customerAccounts.unshift(acct);
      createdCustomer = publicCustomer(acct);
    }

    saveStore();
    res.status(201).json({ business, customer: createdCustomer });
  });

  app.patch('/api/admin/businesses/:businessId', requireSuperAdmin, (req, res) => {
    const biz = store.businesses.find((b) => b.id === req.params.businessId);
    if (!biz) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }
    const { name, status, phone, email, city, address, taxId, currency } = req.body as Partial<Business>;
    if (typeof name === 'string' && name.trim().length >= 2) biz.name = name.trim().slice(0, 160);
    if (status === 'active' || status === 'suspended') biz.status = status;
    if (typeof phone === 'string') biz.phone = phone.trim().slice(0, 32);
    if (typeof email === 'string') biz.email = email.trim().slice(0, 200);
    if (typeof city === 'string') biz.city = city.trim().slice(0, 100);
    if (typeof address === 'string') biz.address = address.trim().slice(0, 400);
    if (typeof taxId === 'string') biz.taxId = taxId.trim().slice(0, 64);
    if (typeof currency === 'string' && currency.trim()) biz.currency = currency.trim().slice(0, 10);
    biz.updatedAt = new Date().toISOString();
    saveStore();
    res.json({ business: biz });
  });

  app.delete('/api/admin/businesses/:businessId', requireSuperAdmin, (req, res) => {
    const businessId = req.params.businessId;
    const idx = store.businesses.findIndex((b) => b.id === businessId);
    if (idx < 0) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }
    store.businesses.splice(idx, 1);
    delete store.workspaces[businessId];
    store.customerAccounts = store.customerAccounts.filter((a) => a.businessId !== businessId);
    saveStore();
    void whatsappManager.destroyBusinessSession(businessId);
    res.json({ ok: true });
  });

  // Customer Login Account Management (Super Admin Only)
  app.get('/api/admin/customers', requireSuperAdmin, (_req, res) => {
    res.json({ customers: store.customerAccounts.map(publicCustomer) });
  });

  app.post('/api/admin/customers', requireSuperAdmin, (req, res) => {
    const { username, password, displayName, email, mobile, role, businessId } = req.body as {
      username?: string;
      password?: string;
      displayName?: string;
      email?: string;
      mobile?: string;
      role?: 'admin' | 'employee';
      businessId?: string;
    };

    const cleanUser = (username || '').trim();
    const cleanPass = password || '';
    if (cleanUser.length < 3 || cleanUser.length > 64 || !/^[a-zA-Z0-9_.-]+$/.test(cleanUser)) {
      res.status(400).json({
        error: 'Username must be 3–64 characters using letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (cleanPass.length < 6 || cleanPass.length > 128) {
      res.status(400).json({ error: 'Password must be 6–128 characters.' });
      return;
    }
    if (!businessId || !store.businesses.some((b) => b.id === businessId)) {
      res.status(400).json({ error: 'Select a valid registered business.' });
      return;
    }

    const saUser = isEnvSuperAdminConfigured()
      ? getEnvSuperAdminUsername().toLowerCase()
      : (store.superAdmin?.username || '').toLowerCase();
    if (
      cleanUser.toLowerCase() === saUser ||
      store.customerAccounts.some((a) => a.username.toLowerCase() === cleanUser.toLowerCase())
    ) {
      res.status(409).json({ error: `Username "${cleanUser}" is already in use.` });
      return;
    }

    const now = new Date().toISOString();
    const acct: StoredCustomerAccount = {
      id: generateId('usr'),
      username: cleanUser,
      displayName: (displayName || cleanUser).trim().slice(0, 120),
      email: (email || '').trim().slice(0, 200),
      mobile: (mobile || '').trim().slice(0, 24),
      role: role === 'employee' ? 'employee' : 'admin',
      businessId,
      passwordHash: hashPassword(cleanPass),
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    store.customerAccounts.unshift(acct);
    saveStore();
    res.status(201).json({ customer: publicCustomer(acct) });
  });

  app.patch('/api/admin/customers/:accountId', requireSuperAdmin, (req, res) => {
    const acct = store.customerAccounts.find((a) => a.id === req.params.accountId);
    if (!acct) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const { displayName, email, mobile, role, status, businessId, newPassword } = req.body as {
      displayName?: string;
      email?: string;
      mobile?: string;
      role?: 'admin' | 'employee';
      status?: 'active' | 'disabled';
      businessId?: string;
      newPassword?: string;
    };

    if (typeof displayName === 'string' && displayName.trim()) {
      acct.displayName = displayName.trim().slice(0, 120);
    }
    if (typeof email === 'string') acct.email = email.trim().slice(0, 200);
    if (typeof mobile === 'string') acct.mobile = mobile.trim().slice(0, 24);
    if (role === 'admin' || role === 'employee') acct.role = role;
    if (status === 'active' || status === 'disabled') acct.status = status;
    if (businessId && store.businesses.some((b) => b.id === businessId)) {
      acct.businessId = businessId;
    }
    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be 6–128 characters.' });
        return;
      }
      acct.passwordHash = hashPassword(newPassword);
    }
    acct.updatedAt = new Date().toISOString();
    saveStore();
    res.json({ customer: publicCustomer(acct) });
  });

  app.delete('/api/admin/customers/:accountId', requireSuperAdmin, (req, res) => {
    const idx = store.customerAccounts.findIndex((a) => a.id === req.params.accountId);
    if (idx < 0) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    store.customerAccounts.splice(idx, 1);
    saveStore();
    res.json({ ok: true });
  });

  // ---------------------------------------------------------
  // TENANT-ISOLATED WORKSPACE ROUTES
  // ---------------------------------------------------------
  app.get('/api/businesses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.role === 'super_admin') {
      res.json({ businesses: store.businesses });
      return;
    }
    const assigned = store.businesses.filter((b) => b.id === req.user?.businessId);
    res.json({ businesses: assigned });
  });

  app.get(
    '/api/businesses/:businessId/workspace',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAccessBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Access denied to this business workspace.' });
        return;
      }
      const business = store.businesses.find((b) => b.id === businessId);
      if (!business) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      const ws = ensureWorkspace(businessId);
      res.json({ business, ...ws });
    }
  );

  app.put(
    '/api/businesses/:businessId/profile',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAdminBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Business admin permission required.' });
        return;
      }
      const bizIdx = store.businesses.findIndex((b) => b.id === businessId);
      if (bizIdx < 0) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      const { business, settings } = req.body as {
        business: Partial<Business>;
        settings: Partial<BusinessSettings>;
      };
      const existing = store.businesses[bizIdx];
      const now = new Date().toISOString();
      store.businesses[bizIdx] = {
        ...existing,
        name: typeof business?.name === 'string' && business.name.trim() ? business.name.trim().slice(0, 160) : existing.name,
        phone: typeof business?.phone === 'string' ? business.phone.slice(0, 32) : existing.phone,
        email: typeof business?.email === 'string' ? business.email.slice(0, 200) : existing.email,
        address: typeof business?.address === 'string' ? business.address.slice(0, 400) : existing.address,
        city: typeof business?.city === 'string' ? business.city.slice(0, 100) : existing.city,
        taxId: typeof business?.taxId === 'string' ? business.taxId.slice(0, 64) : existing.taxId,
        logoDataUrl: typeof business?.logoDataUrl === 'string' ? business.logoDataUrl.slice(0, 120000) : existing.logoDataUrl,
        memberIdPrefix: typeof business?.memberIdPrefix === 'string' ? business.memberIdPrefix.slice(0, 16) : existing.memberIdPrefix,
        receiptPrefix: typeof business?.receiptPrefix === 'string' ? business.receiptPrefix.slice(0, 16) : existing.receiptPrefix,
        updatedAt: now,
      };
      const ws = ensureWorkspace(businessId);
      ws.settings = {
        ...ws.settings,
        ...settings,
        addMemberWhatsappTemplate:
          typeof settings?.addMemberWhatsappTemplate === 'string'
            ? settings.addMemberWhatsappTemplate.slice(0, 1500)
            : ws.settings.addMemberWhatsappTemplate,
        feeCollectionWhatsappTemplate:
          typeof settings?.feeCollectionWhatsappTemplate === 'string'
            ? settings.feeCollectionWhatsappTemplate.slice(0, 1500)
            : ws.settings.feeCollectionWhatsappTemplate,
        businessId,
        updatedAt: now,
      };
      saveStore();
      res.json({ business: store.businesses[bizIdx], settings: ws.settings });
    }
  );

  // Members
  app.post('/api/businesses/:businessId/members', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const member = req.body as Member;
    if (!member?.id || !member?.fullName) {
      res.status(400).json({ error: 'Invalid member payload.' });
      return;
    }
    const safeMember: Member = { ...member, id: sanitizeId(member.id), businessId };
    upsertById(ws.members, safeMember);
    saveStore();
    res.json({ member: safeMember });
  });

  app.delete('/api/businesses/:businessId/members/:memberId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    ws.members = ws.members.filter((m) => m.id !== req.params.memberId);
    saveStore();
    res.json({ ok: true });
  });

  // Plans
  app.post('/api/businesses/:businessId/plans', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const plan = req.body as MembershipPlan;
    if (!plan?.id || !plan?.name) {
      res.status(400).json({ error: 'Invalid plan payload.' });
      return;
    }
    const safePlan: MembershipPlan = { ...plan, id: sanitizeId(plan.id), businessId };
    upsertById(ws.plans, safePlan);
    saveStore();
    res.json({ plan: safePlan });
  });

  app.delete('/api/businesses/:businessId/plans/:planId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    ws.plans = ws.plans.filter((p) => p.id !== req.params.planId);
    saveStore();
    res.json({ ok: true });
  });

  // Additional Facilities
  app.post('/api/businesses/:businessId/facilities', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const facility = req.body as AdditionalFacility;
    if (!facility?.id || !facility?.name || typeof facility.name !== 'string' || !facility.name.trim()) {
      res.status(400).json({ error: 'Invalid facility payload.' });
      return;
    }
    const now = new Date().toISOString();
    const safeFacility: AdditionalFacility = {
      id: sanitizeId(facility.id),
      businessId,
      name: facility.name.trim().slice(0, 120),
      price: Math.max(0, Number(facility.price) || 0),
      description: typeof facility.description === 'string' ? facility.description.trim().slice(0, 400) : '',
      active: facility.active !== false,
      createdAt: typeof facility.createdAt === 'string' && facility.createdAt ? facility.createdAt : now,
      updatedAt: now,
    };
    upsertById(ws.facilities, safeFacility);
    saveStore();
    res.json({ facility: safeFacility });
  });

  app.delete('/api/businesses/:businessId/facilities/:facilityId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    ws.facilities = ws.facilities.filter((f) => f.id !== req.params.facilityId);
    saveStore();
    res.json({ ok: true });
  });

  // Payments
  app.post('/api/businesses/:businessId/payments', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const payment = req.body as Payment;
    if (!payment?.id || !payment?.receiptNumber) {
      res.status(400).json({ error: 'Invalid payment payload.' });
      return;
    }
    const safePayment: Payment = { ...payment, id: sanitizeId(payment.id), businessId };
    upsertById(ws.payments, safePayment);
    saveStore();
    res.json({ payment: safePayment });
  });

  // Expenses
  app.post('/api/businesses/:businessId/expenses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const expense = req.body as Expense;
    if (!expense?.id || !expense?.title) {
      res.status(400).json({ error: 'Invalid expense payload.' });
      return;
    }
    const safeExpense: Expense = { ...expense, id: sanitizeId(expense.id), businessId };
    upsertById(ws.expenses, safeExpense);
    saveStore();
    res.json({ expense: safeExpense });
  });

  app.delete('/api/businesses/:businessId/expenses/:expenseId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    ws.expenses = ws.expenses.filter((e) => e.id !== req.params.expenseId);
    saveStore();
    res.json({ ok: true });
  });

  // Staff
  app.post('/api/businesses/:businessId/staff', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const staffItem = req.body as StaffMember;
    if (!staffItem?.id || !staffItem?.fullName) {
      res.status(400).json({ error: 'Invalid staff payload.' });
      return;
    }
    const safeStaff: StaffMember = { ...staffItem, id: sanitizeId(staffItem.id), businessId };
    upsertById(ws.staff, safeStaff);
    saveStore();
    res.json({ staff: safeStaff });
  });

  app.delete('/api/businesses/:businessId/staff/:staffId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    ws.staff = ws.staff.filter((s) => s.id !== req.params.staffId);
    saveStore();
    res.json({ ok: true });
  });

  // WhatsApp messages & templates
  app.post('/api/businesses/:businessId/whatsappMessages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const msg = req.body as WhatsAppMessage;
    const safeMsg: WhatsAppMessage = { ...msg, id: sanitizeId(msg.id || generateId('wa')), businessId };
    upsertById(ws.whatsappMessages, safeMsg);
    saveStore();
    res.json({ message: safeMsg });
  });

  app.post('/api/businesses/:businessId/whatsappTemplates', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const tpl = req.body as WhatsAppTemplate;
    const safeTpl: WhatsAppTemplate = { ...tpl, id: sanitizeId(tpl.id || generateId('watpl')), businessId };
    upsertById(ws.whatsappTemplates, safeTpl);
    saveStore();
    res.json({ template: safeTpl });
  });

  // Notifications
  app.post('/api/businesses/:businessId/notifications', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const notif = req.body as BusinessNotification;
    const safeNotif: BusinessNotification = { ...notif, id: sanitizeId(notif.id || generateId('notif')), businessId };
    upsertById(ws.notifications, safeNotif);
    saveStore();
    res.json({ notification: safeNotif });
  });

  app.patch(
    '/api/businesses/:businessId/notifications/:notifId/read',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAccessBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      const ws = ensureWorkspace(businessId);
      const target = ws.notifications.find((n) => n.id === req.params.notifId);
      if (target) {
        target.read = true;
        saveStore();
      }
      res.json({ ok: true });
    }
  );

  // Append-only Audit Logs
  app.post('/api/businesses/:businessId/auditLogs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const log = req.body as AuditLog;
    const safeLog: AuditLog = {
      ...log,
      id: sanitizeId(log.id || generateId('log')),
      businessId,
      actorUid: req.user!.uid,
      actorEmail: req.user!.email,
      actorName: req.user!.displayName,
      createdAt: new Date().toISOString(),
    };
    ws.auditLogs.unshift(safeLog);
    if (ws.auditLogs.length > 500) {
      ws.auditLogs = ws.auditLogs.slice(0, 500);
    }
    saveStore();
    res.json({ log: safeLog });
  });

  // Restore backup scoped strictly to one business
  app.post('/api/businesses/:businessId/restore', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const businessId = req.params.businessId;
    if (!canAdminBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const ws = ensureWorkspace(businessId);
    const parsed = req.body as {
      plans?: MembershipPlan[];
      facilities?: AdditionalFacility[];
      members?: Member[];
      expenses?: Expense[];
    };
    const now = new Date().toISOString();
    let restoredCount = 0;

    if (Array.isArray(parsed.plans)) {
      for (const p of parsed.plans) {
        if (!p?.id || !p?.name) continue;
        upsertById(ws.plans, { ...p, id: sanitizeId(p.id), businessId, updatedAt: now });
        restoredCount += 1;
      }
    }
    if (Array.isArray(parsed.facilities)) {
      for (const f of parsed.facilities) {
        if (!f?.id || !f?.name) continue;
        upsertById(ws.facilities, {
          ...f,
          id: sanitizeId(f.id),
          businessId,
          price: Math.max(0, Number(f.price) || 0),
          active: f.active !== false,
          updatedAt: now,
        });
        restoredCount += 1;
      }
    }
    if (Array.isArray(parsed.members)) {
      for (const m of parsed.members) {
        if (!m?.id || !m?.fullName) continue;
        upsertById(ws.members, {
          ...m,
          id: sanitizeId(m.id),
          businessId,
          createdByUid: req.user!.uid,
          updatedAt: now,
        });
        restoredCount += 1;
      }
    }
    if (Array.isArray(parsed.expenses)) {
      for (const e of parsed.expenses) {
        if (!e?.id || !e?.title) continue;
        upsertById(ws.expenses, {
          ...e,
          id: sanitizeId(e.id),
          businessId,
          recordedByUid: req.user!.uid,
          updatedAt: now,
        });
        restoredCount += 1;
      }
    }
    saveStore();
    res.json({ ok: true, restoredCount });
  });

  // ---------------------------------------------------------
  // INTEGRATIONS STATUS, WHATSAPP WEB (MULTI-TENANT) & PAYMENTS
  // ---------------------------------------------------------
  app.get('/api/integrations/status', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const reqBusinessId =
      typeof req.query.businessId === 'string' ? req.query.businessId : req.user?.businessId;
    let whatsappWebStatus: string = 'disconnected';
    let whatsappPhone: string | null = null;
    if (reqBusinessId && canAccessBusiness(req.user!, reqBusinessId)) {
      try {
        const snap = whatsappManager.getSnapshot(reqBusinessId);
        whatsappWebStatus = snap.status;
        whatsappPhone = snap.phoneNumber;
      } catch {
        // Safe fallback if invalid ID
      }
    }
    res.json({
      whatsappMode: 'whatsapp_web_qr',
      whatsappWebStatus,
      whatsappPhone,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      razorpayConfigured: Boolean(
        process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim()
      ),
      paymentSigningConfigured: Boolean(process.env.PAYMENT_SIGNING_SECRET?.trim()),
    });
  });

  // Get current WhatsApp Web session snapshot (tenant-isolated)
  app.get(
    '/api/businesses/:businessId/whatsapp/status',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAccessBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Access denied to this business WhatsApp session.' });
        return;
      }
      if (!store.businesses.some((b) => b.id === businessId)) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      try {
        res.json(whatsappManager.getSnapshot(businessId));
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid business ID.' });
      }
    }
  );

  // Real-time SSE stream for a single business's WhatsApp Web QR & connection states
  app.get(
    '/api/businesses/:businessId/whatsapp/events',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAccessBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Access denied to this business WhatsApp session.' });
        return;
      }
      if (!store.businesses.some((b) => b.id === businessId)) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const sendSnapshot = (snap: unknown) => {
        res.write(`data: ${JSON.stringify(snap)}\n\n`);
      };

      try {
        sendSnapshot(whatsappManager.getSnapshot(businessId));
      } catch (err) {
        res.write(
          `event: error\ndata: ${JSON.stringify({
            error: err instanceof Error ? err.message : 'Invalid session',
          })}\n\n`
        );
        res.end();
        return;
      }

      const unsubscribe = whatsappManager.subscribe(businessId, sendSnapshot);
      const heartbeat = setInterval(() => {
        res.write(': heartbeat\n\n');
      }, 25_000);

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    }
  );

  // Start / initialize WhatsApp Web QR session (admin of that business or super_admin)
  app.post(
    '/api/businesses/:businessId/whatsapp/connect',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAdminBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Business admin permission required to connect WhatsApp.' });
        return;
      }
      if (!store.businesses.some((b) => b.id === businessId)) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      try {
        const snapshot = await whatsappManager.connect(businessId);
        res.json(snapshot);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to start WhatsApp Web session.',
        });
      }
    }
  );

  // Force reconnect existing WhatsApp Web session
  app.post(
    '/api/businesses/:businessId/whatsapp/reconnect',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAdminBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Business admin permission required to reconnect WhatsApp.' });
        return;
      }
      if (!store.businesses.some((b) => b.id === businessId)) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      try {
        const snapshot = await whatsappManager.reconnect(businessId);
        res.json(snapshot);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to reconnect WhatsApp Web session.',
        });
      }
    }
  );

  // Disconnect & wipe isolated WhatsApp Web session for one business only
  app.post(
    '/api/businesses/:businessId/whatsapp/disconnect',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAdminBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Business admin permission required to disconnect WhatsApp.' });
        return;
      }
      if (!store.businesses.some((b) => b.id === businessId)) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      try {
        const snapshot = await whatsappManager.disconnect(businessId);
        res.json(snapshot);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to disconnect WhatsApp Web session.',
        });
      }
    }
  );

  // Send message strictly through the requesting business's linked WhatsApp Web session
  app.post(
    '/api/businesses/:businessId/whatsapp/send',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const businessId = req.params.businessId;
      if (!canAccessBusiness(req.user!, businessId)) {
        res.status(403).json({ error: 'Access denied to this business WhatsApp session.' });
        return;
      }
      if (!store.businesses.some((b) => b.id === businessId)) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const { to, message, countryCode } = req.body as {
        to?: string;
        message?: string;
        countryCode?: string;
      };

      if (!to || typeof to !== 'string' || to.trim().length < 6) {
        res.status(400).json({ error: 'Valid recipient mobile number is required.' });
        return;
      }
      if (!message || typeof message !== 'string' || message.trim().length < 2) {
        res.status(400).json({ error: 'Message body is required.' });
        return;
      }

      try {
        const sent = await whatsappManager.sendMessage(
          businessId,
          to,
          message,
          countryCode || '+91'
        );
        res.json({
          ok: true,
          providerMode: 'whatsapp_web',
          deliveryStatus: 'sent',
          providerMessageId: sent.providerMessageId,
          normalizedPhone: sent.normalizedPhone,
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          providerMode: 'whatsapp_web',
          deliveryStatus: 'failed',
          error: err instanceof Error ? err.message : 'Failed to send via WhatsApp Web.',
        });
      }
    }
  );

  // Backwards-compatible send endpoint routed through tenant WhatsApp Web session
  app.post('/api/whatsapp/send', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { businessId: bodyBizId, to, message, countryCode } = req.body as {
      businessId?: string;
      to?: string;
      message?: string;
      countryCode?: string;
    };
    const businessId = bodyBizId || req.user?.businessId;
    if (!businessId || !canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Authorized businessId is required to send WhatsApp messages.' });
      return;
    }
    if (!to || typeof to !== 'string' || to.trim().length < 6) {
      res.status(400).json({ error: 'Valid recipient mobile number is required.' });
      return;
    }
    if (!message || typeof message !== 'string' || message.trim().length < 2) {
      res.status(400).json({ error: 'Message body is required.' });
      return;
    }
    try {
      const sent = await whatsappManager.sendMessage(
        businessId,
        to,
        message,
        countryCode || '+91'
      );
      res.json({
        ok: true,
        providerMode: 'whatsapp_web',
        deliveryStatus: 'sent',
        providerMessageId: sent.providerMessageId,
        normalizedPhone: sent.normalizedPhone,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        providerMode: 'whatsapp_web',
        deliveryStatus: 'failed',
        error: err instanceof Error ? err.message : 'Failed to send via WhatsApp Web.',
      });
    }
  });

  app.post('/api/payments/create-link', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const {
      businessId,
      businessName,
      paymentId,
      receiptNumber,
      memberName,
      memberMobile,
      amount,
      currency,
      provider,
      expiryHours,
    } = req.body as {
      businessId?: string;
      businessName?: string;
      paymentId?: string;
      receiptNumber?: string;
      memberName?: string;
      memberMobile?: string;
      amount?: number;
      currency?: string;
      provider?: string;
      expiryHours?: number;
    };

    if (!businessId || !canAccessBusiness(req.user!, businessId)) {
      res.status(403).json({ error: 'Access denied to this business.' });
      return;
    }
    if (!paymentId || !receiptNumber || typeof amount !== 'number' || amount <= 0) {
      res.status(400).json({ error: 'Invalid payment link parameters.' });
      return;
    }

    const validHours = Math.min(Math.max(Number(expiryHours) || 48, 1), 720);
    const origin =
      process.env.APP_URL?.replace(/\/$/, '') ||
      `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;

    const signedPayload: SignedPaymentLinkPayload = {
      businessId,
      businessName: businessName || 'Meridian Business',
      paymentId,
      receiptNumber,
      memberName: memberName || 'Member',
      amount,
      currency: currency || 'INR',
      provider: provider || 'stripe',
      exp: Date.now() + validHours * 3600 * 1000,
    };
    const signedToken = signPaymentToken(signedPayload);
    const hostedCheckoutUrl = `${origin}/?checkoutToken=${encodeURIComponent(signedToken)}`;

    if (provider === 'stripe' && process.env.STRIPE_SECRET_KEY?.trim()) {
      try {
        const stripeParams = new URLSearchParams();
        stripeParams.set('mode', 'payment');
        stripeParams.set(
          'success_url',
          `${origin}/?checkoutSuccess=1&session_id={CHECKOUT_SESSION_ID}&paymentId=${encodeURIComponent(
            paymentId
          )}&businessId=${encodeURIComponent(businessId)}`
        );
        stripeParams.set('cancel_url', `${origin}/?checkoutCancelled=1`);
        stripeParams.set('line_items[0][price_data][currency]', (currency || 'INR').toLowerCase());
        stripeParams.set(
          'line_items[0][price_data][product_data][name]',
          `${businessName || 'Membership'} · ${receiptNumber}`
        );
        stripeParams.set('line_items[0][price_data][unit_amount]', String(Math.round(amount * 100)));
        stripeParams.set('line_items[0][quantity]', '1');

        const stripeResp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY.trim()}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: stripeParams.toString(),
        });
        const stripeData = (await stripeResp.json()) as {
          id?: string;
          url?: string;
        };
        if (stripeResp.ok && stripeData.url && stripeData.id) {
          res.json({
            ok: true,
            gatewayProvider: 'stripe',
            gatewayOrderId: stripeData.id,
            paymentLinkUrl: stripeData.url,
            hostedVerifyToken: signedToken,
          });
          return;
        }
      } catch {
        // Fall through to signed hosted verification link
      }
    }

    if (
      provider === 'razorpay' &&
      process.env.RAZORPAY_KEY_ID?.trim() &&
      process.env.RAZORPAY_KEY_SECRET?.trim()
    ) {
      try {
        const authBasic = Buffer.from(
          `${process.env.RAZORPAY_KEY_ID.trim()}:${process.env.RAZORPAY_KEY_SECRET.trim()}`
        ).toString('base64');
        const rzpResp = await fetch('https://api.razorpay.com/v1/payment_links', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authBasic}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: Math.round(amount * 100),
            currency: (currency || 'INR').toUpperCase(),
            description: `${businessName || 'Membership'} (${receiptNumber})`,
            customer: {
              name: memberName || 'Member',
              contact: memberMobile || undefined,
            },
            callback_url: hostedCheckoutUrl,
            callback_method: 'get',
          }),
        });
        const rzpData = (await rzpResp.json()) as {
          id?: string;
          short_url?: string;
        };
        if (rzpResp.ok && rzpData.short_url && rzpData.id) {
          res.json({
            ok: true,
            gatewayProvider: 'razorpay',
            gatewayOrderId: rzpData.id,
            paymentLinkUrl: rzpData.short_url,
            hostedVerifyToken: signedToken,
          });
          return;
        }
      } catch {
        // Fall through to signed hosted verification link
      }
    }

    const orderId = `ord_${crypto.randomBytes(6).toString('hex')}`;
    res.json({
      ok: true,
      gatewayProvider: provider || 'hosted_gateway',
      gatewayOrderId: orderId,
      paymentLinkUrl: hostedCheckoutUrl,
      hostedVerifyToken: signedToken,
    });
  });

  app.post('/api/payments/verify', async (req: Request, res: Response) => {
    const { token, gatewaySessionId, paymentMethod } = req.body as {
      token?: string;
      gatewaySessionId?: string;
      paymentMethod?: string;
    };

    try {
      if (gatewaySessionId && process.env.STRIPE_SECRET_KEY?.trim()) {
        const stripeResp = await fetch(
          `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(gatewaySessionId)}`,
          {
            headers: {
              Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY.trim()}`,
            },
          }
        );
        const session = (await stripeResp.json()) as {
          payment_status?: string;
          payment_intent?: string;
          id?: string;
        };
        if (!stripeResp.ok || session.payment_status !== 'paid') {
          res.status(400).json({ verified: false, error: 'Stripe payment has not settled yet.' });
          return;
        }
        res.json({
          verified: true,
          gatewayPaymentId: session.payment_intent || session.id,
          gatewaySignature: crypto
            .createHmac('sha256', getPaymentSigningSecret())
            .update(String(session.id))
            .digest('hex'),
          verifiedAt: new Date().toISOString(),
        });
        return;
      }

      if (!token || typeof token !== 'string') {
        res.status(400).json({ verified: false, error: 'Verification token is required.' });
        return;
      }

      const payload = verifyPaymentToken(token);
      const gatewayPaymentId = `pay_${crypto.randomBytes(8).toString('hex')}`;
      const signature = crypto
        .createHmac('sha256', getPaymentSigningSecret())
        .update(`${payload.paymentId}:${gatewayPaymentId}:${payload.amount}`)
        .digest('hex');

      res.json({
        verified: true,
        businessId: payload.businessId,
        paymentId: payload.paymentId,
        receiptNumber: payload.receiptNumber,
        amount: payload.amount,
        method: paymentMethod || 'payment_link',
        gatewayPaymentId,
        gatewaySignature: signature,
        verifiedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(400).json({
        verified: false,
        error: err instanceof Error ? err.message : 'Verification failed',
      });
    }
  });

  app.get('/api/payments/checkout-info', (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (!token) {
      res.status(400).json({ error: 'Missing token' });
      return;
    }
    try {
      const payload = verifyPaymentToken(token);
      res.json({ valid: true, invoice: payload });
    } catch (err) {
      res.status(400).json({
        valid: false,
        error: err instanceof Error ? err.message : 'Invalid token',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian ERP server listening on http://0.0.0.0:${PORT}`);
    // Restore persisted multi-tenant WhatsApp Web sessions on boot
    void whatsappManager.restoreSavedSessions(store.businesses.map((b) => b.id));
  });

  const handleShutdown = () => {
    whatsappManager.shutdownAll();
    server.close(() => process.exit(0));
  };
  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);
}

startServer();
