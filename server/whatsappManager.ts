import fs from 'fs';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import type { WhatsAppConnectionStatus, WhatsAppSessionSnapshot } from '../src/types/erp';

const ROOT_DIR = process.cwd();
const SESSIONS_ROOT = path.resolve(ROOT_DIR, '.data', 'whatsapp-sessions');
const VALID_BUSINESS_ID_RE = /^[a-zA-Z0-9_-]{3,100}$/;
const MAX_RECONNECT_ATTEMPTS = 8;
const silentLogger = pino({ level: 'silent' });

type SnapshotListener = (snapshot: WhatsAppSessionSnapshot) => void;

interface TenantSession {
  businessId: string;
  sessionDir: string;
  sock: WASocket | null;
  status: WhatsAppConnectionStatus;
  phoneNumber: string | null;
  displayName: string | null;
  qrDataUrl: string | null;
  qrUpdatedAt: string | null;
  connectedAt: string | null;
  lastError: string | null;
  reconnectAttempt: number;
  updatedAt: string;
  manualDisconnect: boolean;
  connectingPromise: Promise<WhatsAppSessionSnapshot> | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  listeners: Set<SnapshotListener>;
  socketGeneration: number;
}

function ensureSessionsRoot(): void {
  if (!fs.existsSync(SESSIONS_ROOT)) {
    fs.mkdirSync(SESSIONS_ROOT, { recursive: true, mode: 0o700 });
  }
}

function resolveTenantSessionDir(businessId: string): string {
  if (!VALID_BUSINESS_ID_RE.test(businessId)) {
    throw new Error('Invalid business identifier for WhatsApp session.');
  }
  ensureSessionsRoot();
  const resolved = path.resolve(SESSIONS_ROOT, businessId);
  if (!resolved.startsWith(SESSIONS_ROOT + path.sep)) {
    throw new Error('Invalid session path boundary.');
  }
  return resolved;
}

function ensureTenantSessionDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function hasSavedCredsFile(sessionDir: string): boolean {
  try {
    const credsPath = path.join(sessionDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    const raw = fs.readFileSync(credsPath, 'utf-8');
    const parsed = JSON.parse(raw) as { registered?: boolean; me?: { id?: string } };
    return Boolean(parsed?.me?.id || parsed?.registered);
  } catch {
    return false;
  }
}

function formatPhoneFromJid(jid?: string | null): string | null {
  if (!jid) return null;
  const userPart = jid.split('@')[0]?.split(':')[0] || '';
  const digits = userPart.replace(/[^\d]/g, '');
  if (!digits) return null;
  return `+${digits}`;
}

function normalizeRecipientJid(rawPhone: string, countryCode = '+91'): string {
  const cleaned = rawPhone.replace(/[^\d+]/g, '');
  let digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  const cc = countryCode.replace(/[^\d]/g, '') || '91';
  if (digits.length === 10 && !cleaned.startsWith('+')) {
    digits = `${cc}${digits}`;
  }
  if (digits.length < 8 || digits.length > 16) {
    throw new Error('Invalid recipient WhatsApp phone number.');
  }
  return `${digits}@s.whatsapp.net`;
}

function getStatusCodeFromDisconnect(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const maybeBoom = error as { output?: { statusCode?: number } };
  return typeof maybeBoom.output?.statusCode === 'number'
    ? maybeBoom.output.statusCode
    : undefined;
}

class WhatsAppSessionManager {
  private sessions = new Map<string, TenantSession>();
  private cachedWaVersion: [number, number, number] | null = null;
  private versionFetchedAt = 0;

  private getOrCreateRecord(businessId: string): TenantSession {
    const existing = this.sessions.get(businessId);
    if (existing) return existing;

    const sessionDir = resolveTenantSessionDir(businessId);
    const record: TenantSession = {
      businessId,
      sessionDir,
      sock: null,
      status: 'disconnected',
      phoneNumber: null,
      displayName: null,
      qrDataUrl: null,
      qrUpdatedAt: null,
      connectedAt: null,
      lastError: null,
      reconnectAttempt: 0,
      updatedAt: new Date().toISOString(),
      manualDisconnect: false,
      connectingPromise: null,
      reconnectTimer: null,
      listeners: new Set(),
      socketGeneration: 0,
    };
    this.sessions.set(businessId, record);
    return record;
  }

  private toSnapshot(record: TenantSession): WhatsAppSessionSnapshot {
    return {
      businessId: record.businessId,
      status: record.status,
      phoneNumber: record.phoneNumber,
      displayName: record.displayName,
      qrDataUrl: record.qrDataUrl,
      qrUpdatedAt: record.qrUpdatedAt,
      connectedAt: record.connectedAt,
      lastError: record.lastError,
      hasSavedSession: hasSavedCredsFile(record.sessionDir),
      reconnectAttempt: record.reconnectAttempt,
      updatedAt: record.updatedAt,
    };
  }

  private emit(record: TenantSession): void {
    record.updatedAt = new Date().toISOString();
    const snap = this.toSnapshot(record);
    record.listeners.forEach((listener) => {
      try {
        listener(snap);
      } catch {
        // Ignore broken SSE listener cleanup errors
      }
    });
  }

  private clearReconnectTimer(record: TenantSession): void {
    if (record.reconnectTimer) {
      clearTimeout(record.reconnectTimer);
      record.reconnectTimer = null;
    }
  }

  private closeSocketQuietly(record: TenantSession): void {
    if (!record.sock) return;
    const sock = record.sock;
    record.sock = null;
    try {
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('creds.update');
      sock.end(undefined);
    } catch {
      // Safe no-op on already closed socket
    }
  }

  private wipeSessionFiles(record: TenantSession): void {
    try {
      if (fs.existsSync(record.sessionDir)) {
        fs.rmSync(record.sessionDir, { recursive: true, force: true });
      }
    } catch (err) {
      console.error(`Failed to remove session dir for ${record.businessId}:`, err);
    }
  }

  private async getWaVersion(): Promise<[number, number, number] | undefined> {
    const now = Date.now();
    if (this.cachedWaVersion && now - this.versionFetchedAt < 1000 * 60 * 60 * 6) {
      return this.cachedWaVersion;
    }
    try {
      const result = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (result && Array.isArray(result.version)) {
        this.cachedWaVersion = result.version;
        this.versionFetchedAt = now;
        return result.version;
      }
    } catch {
      // Fall back to Baileys bundled protocol version
    }
    return undefined;
  }

  getSnapshot(businessId: string): WhatsAppSessionSnapshot {
    const record = this.getOrCreateRecord(businessId);
    return this.toSnapshot(record);
  }

  subscribe(businessId: string, listener: SnapshotListener): () => void {
    const record = this.getOrCreateRecord(businessId);
    record.listeners.add(listener);
    return () => {
      record.listeners.delete(listener);
    };
  }

  async connect(businessId: string, options?: { isReconnect?: boolean }): Promise<WhatsAppSessionSnapshot> {
    const record = this.getOrCreateRecord(businessId);

    if (record.status === 'connected' && record.sock) {
      return this.toSnapshot(record);
    }
    if (record.connectingPromise) {
      return record.connectingPromise;
    }

    this.clearReconnectTimer(record);
    record.manualDisconnect = false;
    record.lastError = null;
    if (!options?.isReconnect) {
      record.reconnectAttempt = 0;
    }

    const startPromise = this.startSocket(record, Boolean(options?.isReconnect));
    record.connectingPromise = startPromise;
    try {
      return await startPromise;
    } finally {
      if (record.connectingPromise === startPromise) {
        record.connectingPromise = null;
      }
    }
  }

  private async startSocket(
    record: TenantSession,
    isReconnect: boolean
  ): Promise<WhatsAppSessionSnapshot> {
    this.closeSocketQuietly(record);
    const generation = ++record.socketGeneration;

    record.status = isReconnect ? 'reconnecting' : 'initializing';
    record.qrDataUrl = null;
    record.qrUpdatedAt = null;
    this.emit(record);

    try {
      ensureTenantSessionDir(record.sessionDir);
      const { state, saveCreds } = await useMultiFileAuthState(record.sessionDir);
      const version = await this.getWaVersion();

      if (generation !== record.socketGeneration || record.manualDisconnect) {
        return this.toSnapshot(record);
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: silentLogger,
        browser: Browsers.ubuntu('Meridian ERP'),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        connectTimeoutMs: 45_000,
        defaultQueryTimeoutMs: 45_000,
        keepAliveIntervalMs: 25_000,
      });

      record.sock = sock;

      sock.ev.on('creds.update', async () => {
        if (generation !== record.socketGeneration) return;
        try {
          await saveCreds();
        } catch (err) {
          console.error(`Failed saving WhatsApp creds for ${record.businessId}:`, err);
        }
      });

      sock.ev.on('connection.update', async (update) => {
        if (generation !== record.socketGeneration) return;

        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: { dark: '#0f172a', light: '#ffffff' },
            });
            if (generation !== record.socketGeneration || record.manualDisconnect) return;
            record.qrDataUrl = qrDataUrl;
            record.qrUpdatedAt = new Date().toISOString();
            record.status = 'waiting_for_qr';
            record.lastError = null;
            this.emit(record);
          } catch (err) {
            record.lastError =
              err instanceof Error ? err.message : 'Unable to render QR code image.';
            this.emit(record);
          }
        }

        if (connection === 'connecting') {
          if (state.creds.me?.id || state.creds.registered) {
            record.status = isReconnect ? 'reconnecting' : 'authenticating';
            record.qrDataUrl = null;
          } else if (record.status !== 'waiting_for_qr') {
            record.status = 'initializing';
          }
          this.emit(record);
        }

        if (connection === 'open') {
          record.status = 'connected';
          record.qrDataUrl = null;
          record.qrUpdatedAt = null;
          record.lastError = null;
          record.reconnectAttempt = 0;
          record.connectedAt = new Date().toISOString();
          record.phoneNumber = formatPhoneFromJid(sock.user?.id || state.creds.me?.id);
          record.displayName = sock.user?.name || state.creds.me?.name || null;
          this.emit(record);
        }

        if (connection === 'close') {
          record.sock = null;
          const statusCode = getStatusCodeFromDisconnect(lastDisconnect?.error);
          const errorMessage =
            lastDisconnect?.error instanceof Error
              ? lastDisconnect.error.message
              : 'WhatsApp connection closed.';

          if (record.manualDisconnect) {
            record.status = 'disconnected';
            record.qrDataUrl = null;
            record.phoneNumber = null;
            record.displayName = null;
            record.connectedAt = null;
            this.emit(record);
            return;
          }

          if (statusCode === DisconnectReason.loggedOut) {
            this.wipeSessionFiles(record);
            record.status = 'disconnected';
            record.qrDataUrl = null;
            record.qrUpdatedAt = null;
            record.phoneNumber = null;
            record.displayName = null;
            record.connectedAt = null;
            record.reconnectAttempt = 0;
            record.lastError =
              'WhatsApp session was logged out from your phone. Click Connect WhatsApp to link again.';
            this.emit(record);
            return;
          }

          // Stream restart required right after QR scan finishes — reconnect immediately
          if (statusCode === DisconnectReason.restartRequired) {
            record.status = 'authenticating';
            record.qrDataUrl = null;
            this.emit(record);
            record.reconnectTimer = setTimeout(() => {
              void this.connect(record.businessId, { isReconnect: true });
            }, 600);
            return;
          }

          record.status = 'connection_lost';
          record.lastError = errorMessage;
          record.qrDataUrl = null;
          this.emit(record);

          if (record.reconnectAttempt < MAX_RECONNECT_ATTEMPTS) {
            record.reconnectAttempt += 1;
            const delayMs = Math.min(30_000, 1500 * Math.pow(1.8, record.reconnectAttempt - 1));
            record.reconnectTimer = setTimeout(() => {
              if (record.manualDisconnect) return;
              record.status = 'reconnecting';
              this.emit(record);
              void this.connect(record.businessId, { isReconnect: true });
            }, delayMs);
          } else {
            record.lastError =
              'Automatic reconnection stopped after repeated failures. Click Reconnect to try again.';
            this.emit(record);
          }
        }
      });

      return this.toSnapshot(record);
    } catch (err) {
      record.sock = null;
      record.status = 'connection_lost';
      record.lastError =
        err instanceof Error ? err.message : 'Failed to initialize WhatsApp Web session.';
      this.emit(record);
      return this.toSnapshot(record);
    }
  }

  async reconnect(businessId: string): Promise<WhatsAppSessionSnapshot> {
    const record = this.getOrCreateRecord(businessId);
    this.clearReconnectTimer(record);
    record.socketGeneration += 1;
    this.closeSocketQuietly(record);
    record.connectingPromise = null;
    record.reconnectAttempt = 0;
    record.manualDisconnect = false;
    return this.connect(businessId, { isReconnect: hasSavedCredsFile(record.sessionDir) });
  }

  async disconnect(businessId: string): Promise<WhatsAppSessionSnapshot> {
    const record = this.getOrCreateRecord(businessId);
    this.clearReconnectTimer(record);
    record.manualDisconnect = true;
    record.socketGeneration += 1;
    record.connectingPromise = null;

    if (record.sock) {
      const sock = record.sock;
      record.sock = null;
      try {
        await Promise.race([
          sock.logout(),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      } catch {
        // Ignore logout failure if socket already dropped
      }
      try {
        sock.ev.removeAllListeners('connection.update');
        sock.ev.removeAllListeners('creds.update');
        sock.end(undefined);
      } catch {
        // Safe cleanup
      }
    }

    this.wipeSessionFiles(record);
    record.status = 'disconnected';
    record.phoneNumber = null;
    record.displayName = null;
    record.qrDataUrl = null;
    record.qrUpdatedAt = null;
    record.connectedAt = null;
    record.lastError = null;
    record.reconnectAttempt = 0;
    this.emit(record);
    return this.toSnapshot(record);
  }

  async destroyBusinessSession(businessId: string): Promise<void> {
    if (!VALID_BUSINESS_ID_RE.test(businessId)) return;
    await this.disconnect(businessId).catch(() => null);
    this.sessions.delete(businessId);
  }

  async sendMessage(
    businessId: string,
    to: string,
    message: string,
    countryCode = '+91'
  ): Promise<{ providerMessageId: string; normalizedPhone: string }> {
    const record = this.getOrCreateRecord(businessId);
    if (record.status !== 'connected' || !record.sock) {
      throw new Error(
        'WhatsApp Web is not connected for this business. Connect via Settings → WhatsApp Integration first.'
      );
    }
    const jid = normalizeRecipientJid(to, countryCode);
    const trimmed = message.trim().slice(0, 1500);
    if (!trimmed) {
      throw new Error('Message content cannot be empty.');
    }

    const result = await record.sock.sendMessage(jid, { text: trimmed });
    const msgId = result?.key?.id || `waweb_${Date.now().toString(36)}`;
    return {
      providerMessageId: msgId,
      normalizedPhone: jid.split('@')[0] || to,
    };
  }

  async restoreSavedSessions(validBusinessIds: string[]): Promise<void> {
    ensureSessionsRoot();
    const allowedSet = new Set(validBusinessIds);
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const businessId = entry.name;
      if (!VALID_BUSINESS_ID_RE.test(businessId) || !allowedSet.has(businessId)) continue;
      const sessionDir = resolveTenantSessionDir(businessId);
      if (hasSavedCredsFile(sessionDir)) {
        // Stagger reconnects slightly so startup doesn't burst sockets simultaneously
        setTimeout(() => {
          void this.connect(businessId, { isReconnect: true });
        }, 400);
      }
    }
  }

  shutdownAll(): void {
    for (const record of this.sessions.values()) {
      this.clearReconnectTimer(record);
      record.socketGeneration += 1;
      this.closeSocketQuietly(record);
    }
  }
}

export const whatsappManager = new WhatsAppSessionManager();
