import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Unplug,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  Business,
  UserProfile,
  WhatsAppConnectionStatus,
  WhatsAppSessionSnapshot,
} from '../types/erp';
import {
  connectWhatsAppSession,
  disconnectWhatsAppSession,
  fetchWhatsAppStatus,
  reconnectWhatsAppSession,
  subscribeWhatsAppEvents,
  WHATSAPP_STATUS_LABELS,
} from '../lib/whatsappWebClient';
import { writeAuditLog } from '../lib/erpService';
import { formatDateDisplay } from '../lib/formatters';

interface Props {
  business: Business;
  userProfile: UserProfile;
  isBusinessAdmin: boolean;
}

const STATUS_STYLES: Record<
  WhatsAppConnectionStatus,
  { dot: string; text: string; panel: string; pulse?: boolean }
> = {
  disconnected: {
    dot: 'bg-slate-400',
    text: 'text-slate-600 dark:text-slate-400',
    panel: 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60',
  },
  initializing: {
    dot: 'bg-blue-500',
    text: 'text-blue-700 dark:text-blue-400',
    panel: 'border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/30',
    pulse: true,
  },
  waiting_for_qr: {
    dot: 'bg-amber-500',
    text: 'text-amber-700 dark:text-amber-400',
    panel: 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/30',
    pulse: true,
  },
  authenticating: {
    dot: 'bg-blue-600',
    text: 'text-blue-700 dark:text-blue-400',
    panel: 'border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/30',
    pulse: true,
  },
  connected: {
    dot: 'bg-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-400',
    panel: 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/30',
  },
  connection_lost: {
    dot: 'bg-red-500',
    text: 'text-red-700 dark:text-red-400',
    panel: 'border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/30',
  },
  reconnecting: {
    dot: 'bg-amber-500',
    text: 'text-amber-700 dark:text-amber-400',
    panel: 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/30',
    pulse: true,
  },
};

export const WhatsAppWebConnectionCard: React.FC<Props> = ({
  business,
  userProfile,
  isBusinessAdmin,
}) => {
  const [snapshot, setSnapshot] = useState<WhatsAppSessionSnapshot>({
    businessId: business.id,
    status: 'disconnected',
    phoneNumber: null,
    displayName: null,
    qrDataUrl: null,
    qrUpdatedAt: null,
    connectedAt: null,
    lastError: null,
    hasSavedSession: false,
    reconnectAttempt: 0,
    updatedAt: new Date().toISOString(),
  });
  const [actionBusy, setActionBusy] = useState<'connect' | 'reconnect' | 'disconnect' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setActionError(null);

    fetchWhatsAppStatus(business.id)
      .then((snap) => {
        if (active) setSnapshot(snap);
      })
      .catch(() => null);

    const unsubscribe = subscribeWhatsAppEvents(business.id, (snap) => {
      if (active) setSnapshot(snap);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [business.id]);

  const handleConnect = async () => {
    setActionBusy('connect');
    setActionError(null);
    try {
      const snap = await connectWhatsAppSession(business.id);
      setSnapshot(snap);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'WHATSAPP_CONNECT_INITIATED',
        'WhatsApp Integration',
        `Started isolated WhatsApp Web QR session for ${business.name}`,
        business.id
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start WhatsApp session.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleReconnect = async () => {
    setActionBusy('reconnect');
    setActionError(null);
    try {
      const snap = await reconnectWhatsAppSession(business.id);
      setSnapshot(snap);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'WHATSAPP_RECONNECT',
        'WhatsApp Integration',
        `Triggered reconnect for ${business.name} WhatsApp Web session`,
        business.id
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reconnect WhatsApp session.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmDisconnect = async () => {
    setConfirmDisconnectOpen(false);
    setActionBusy('disconnect');
    setActionError(null);
    try {
      const snap = await disconnectWhatsAppSession(business.id);
      setSnapshot(snap);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'WHATSAPP_DISCONNECTED',
        'WhatsApp Integration',
        `Disconnected and cleared isolated WhatsApp Web session for ${business.name}`,
        business.id
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to disconnect WhatsApp session.');
    } finally {
      setActionBusy(null);
    }
  };

  const statusStyle = STATUS_STYLES[snapshot.status];
  const isBusyState =
    snapshot.status === 'initializing' ||
    snapshot.status === 'authenticating' ||
    snapshot.status === 'reconnecting';
  const showConnectBtn =
    snapshot.status === 'disconnected' || snapshot.status === 'connection_lost';
  const showReconnectBtn = snapshot.status !== 'disconnected';
  const showDisconnectBtn = snapshot.status !== 'disconnected';

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <MessageSquare className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              WhatsApp Integration (WhatsApp Web QR)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Link {business.name}&apos;s own WhatsApp account directly via Linked Devices — no official Business API required
            </p>
          </div>
        </div>

        {/* Live Status Indicator */}
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0 self-start sm:self-center">
          <span className="relative flex h-2.5 w-2.5">
            {statusStyle.pulse && (
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${statusStyle.dot}`}
              />
            )}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${statusStyle.dot}`} />
          </span>
          <span className={`text-xs font-semibold ${statusStyle.text}`}>
            {WHATSAPP_STATUS_LABELS[snapshot.status]}
          </span>
        </div>
      </div>

      <div className="p-6 space-y-5">
        {(actionError || snapshot.lastError) && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError || snapshot.lastError}</span>
          </div>
        )}

        {/* Active State Panel */}
        <div className={`p-5 rounded-xl border ${statusStyle.panel}`}>
          {snapshot.status === 'connected' ? (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4" />
                  WhatsApp Account Linked &amp; Active
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                  {snapshot.phoneNumber && (
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900 dark:text-white">
                      <Phone className="w-3.5 h-3.5 text-emerald-600" />
                      {snapshot.phoneNumber}
                    </span>
                  )}
                  {snapshot.displayName && (
                    <span>Account: <strong>{snapshot.displayName}</strong></span>
                  )}
                  {snapshot.connectedAt && (
                    <span className="text-slate-500 dark:text-slate-400">
                      Connected {formatDateDisplay(snapshot.connectedAt)}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 shrink-0">
                <Wifi className="w-4 h-4" />
                Ready to send reminders
              </div>
            </div>
          ) : snapshot.status === 'waiting_for_qr' && snapshot.qrDataUrl ? (
            <div className="flex flex-col md:flex-row items-center gap-6">
              <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-xs shrink-0">
                <img
                  src={snapshot.qrDataUrl}
                  alt={`WhatsApp Web QR code for ${business.name}`}
                  className="w-56 h-56 object-contain"
                />
              </div>
              <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <QrCode className="w-4 h-4 text-amber-600" />
                  Scan QR Code with WhatsApp
                </div>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>Open <strong>WhatsApp</strong> on your business phone.</li>
                  <li>Go to <strong>Settings</strong> (iOS) or <strong>Menu (⋮)</strong> (Android).</li>
                  <li>Tap <strong>Linked Devices</strong> → <strong>Link a Device</strong>.</li>
                  <li>Point your phone camera at this QR code.</li>
                </ol>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  This QR code updates automatically in real time. Once scanned, status changes to <strong>Authenticating</strong> and then <strong>Connected</strong>.
                </p>
              </div>
            </div>
          ) : isBusyState ? (
            <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300 py-2">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {WHATSAPP_STATUS_LABELS[snapshot.status]}...
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {snapshot.status === 'initializing'
                    ? 'Starting isolated WhatsApp Web session and requesting QR code...'
                    : snapshot.status === 'authenticating'
                    ? 'Verifying device link with WhatsApp...'
                    : `Attempting to restore connection${
                        snapshot.reconnectAttempt > 0 ? ` (attempt ${snapshot.reconnectAttempt})` : ''
                      }...`}
                </div>
              </div>
            </div>
          ) : snapshot.status === 'connection_lost' ? (
            <div className="flex items-center gap-3 text-xs text-red-700 dark:text-red-300 py-1">
              <WifiOff className="w-5 h-5 shrink-0" />
              <div>
                <div className="text-sm font-semibold">Connection Lost</div>
                <div className="text-red-600/80 dark:text-red-300/80 mt-0.5">
                  The WhatsApp Web socket dropped. Click <strong>Reconnect</strong> to resume using your saved session, or <strong>Disconnect</strong> to link a different number.
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  No WhatsApp Account Connected
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl leading-relaxed">
                  Click <strong>Connect WhatsApp</strong> to launch a dedicated WhatsApp Web session for this business and scan the QR code from your phone. Your session stays linked across page refreshes and server restarts.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* All 7 State Steps Overview (compact progress reference) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5 text-[11px]">
          {(
            [
              'disconnected',
              'initializing',
              'waiting_for_qr',
              'authenticating',
              'connected',
              'connection_lost',
              'reconnecting',
            ] as WhatsAppConnectionStatus[]
          ).map((st) => {
            const active = snapshot.status === st;
            return (
              <div
                key={st}
                className={`px-2 py-1.5 rounded-md border text-center truncate transition-colors ${
                  active
                    ? 'border-slate-900 dark:border-blue-500 bg-slate-900 dark:bg-blue-600 text-white font-semibold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                {WHATSAPP_STATUS_LABELS[st]}
              </div>
            );
          })}
        </div>

        {/* Controls & Isolation Footer */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              Isolated tenant session (<span className="font-mono">{business.id}</span>) · Saved persistently across refreshes &amp; restarts
            </span>
          </div>

          {isBusinessAdmin ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {showConnectBtn && (
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={handleConnect}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
                >
                  {actionBusy === 'connect' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <QrCode className="w-3.5 h-3.5" />
                  )}
                  Connect WhatsApp
                </button>
              )}

              {showReconnectBtn && (
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={handleReconnect}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                >
                  {actionBusy === 'reconnect' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Reconnect
                </button>
              )}

              {showDisconnectBtn && (
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => setConfirmDisconnectOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 whitespace-nowrap"
                >
                  {actionBusy === 'disconnect' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Unplug className="w-3.5 h-3.5" />
                  )}
                  Disconnect
                </button>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-slate-500">
              Business Admin access required to manage connection.
            </span>
          )}
        </div>
      </div>

      {/* Confirm Disconnect Modal (no window.confirm) */}
      {confirmDisconnectOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Disconnect WhatsApp?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              This will unlink WhatsApp Web from <strong>{business.name}</strong> and permanently remove its saved session credentials on the server. Other businesses are unaffected.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDisconnectOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDisconnect}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Disconnect &amp; Clear Session
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
