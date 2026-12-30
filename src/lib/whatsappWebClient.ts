import { apiFetch, getAuthToken } from './authClient';
import type { WhatsAppConnectionStatus, WhatsAppSessionSnapshot } from '../types/erp';

export const WHATSAPP_STATUS_LABELS: Record<WhatsAppConnectionStatus, string> = {
  disconnected: 'Disconnected',
  initializing: 'Initializing',
  waiting_for_qr: 'Waiting for QR Scan',
  authenticating: 'Authenticating',
  connected: 'Connected',
  connection_lost: 'Connection Lost',
  reconnecting: 'Reconnecting',
};

export async function fetchWhatsAppStatus(businessId: string): Promise<WhatsAppSessionSnapshot> {
  return apiFetch<WhatsAppSessionSnapshot>(
    `/api/businesses/${encodeURIComponent(businessId)}/whatsapp/status`
  );
}

export async function connectWhatsAppSession(
  businessId: string
): Promise<WhatsAppSessionSnapshot> {
  return apiFetch<WhatsAppSessionSnapshot>(
    `/api/businesses/${encodeURIComponent(businessId)}/whatsapp/connect`,
    { method: 'POST' }
  );
}

export async function reconnectWhatsAppSession(
  businessId: string
): Promise<WhatsAppSessionSnapshot> {
  return apiFetch<WhatsAppSessionSnapshot>(
    `/api/businesses/${encodeURIComponent(businessId)}/whatsapp/reconnect`,
    { method: 'POST' }
  );
}

export async function disconnectWhatsAppSession(
  businessId: string
): Promise<WhatsAppSessionSnapshot> {
  return apiFetch<WhatsAppSessionSnapshot>(
    `/api/businesses/${encodeURIComponent(businessId)}/whatsapp/disconnect`,
    { method: 'POST' }
  );
}

export async function sendWhatsAppWebMessage(
  businessId: string,
  payload: { to: string; message: string; countryCode?: string }
): Promise<{
  ok: boolean;
  providerMode: string;
  deliveryStatus: 'sent' | 'failed';
  providerMessageId?: string;
  normalizedPhone?: string;
  error?: string;
}> {
  const token = getAuthToken();
  const resp = await fetch(`/api/businesses/${encodeURIComponent(businessId)}/whatsapp/send`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  return resp.json();
}

/**
 * Subscribe to a business's isolated real-time WhatsApp Web SSE event stream
 * using fetch() so Authorization Bearer tokens stay strictly in HTTP headers.
 */
export function subscribeWhatsAppEvents(
  businessId: string,
  onSnapshot: (snapshot: WhatsAppSessionSnapshot) => void,
  onError?: (err: Error) => void
): () => void {
  let disposed = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connectStream = async () => {
    if (disposed) return;
    const token = getAuthToken();
    if (!token) return;

    controller = new AbortController();
    try {
      const resp = await fetch(
        `/api/businesses/${encodeURIComponent(businessId)}/whatsapp/events`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
        }
      );

      if (!resp.ok || !resp.body) {
        throw new Error(`WhatsApp stream unavailable (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!disposed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.indexOf('\n\n');
        while (boundaryIdx !== -1) {
          const chunk = buffer.slice(0, boundaryIdx);
          buffer = buffer.slice(boundaryIdx + 2);

          const lines = chunk.split('\n');
          for (const line of lines) {
            if (line.startsWith('data:')) {
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;
              try {
                const parsed = JSON.parse(jsonStr) as WhatsAppSessionSnapshot;
                if (parsed && parsed.businessId === businessId) {
                  onSnapshot(parsed);
                }
              } catch {
                // Ignore malformed partial frame
              }
            }
          }
          boundaryIdx = buffer.indexOf('\n\n');
        }
      }

      if (!disposed) {
        retryTimer = setTimeout(connectStream, 3000);
      }
    } catch (err) {
      if (disposed || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (onError) {
        onError(err instanceof Error ? err : new Error('Event stream disconnected'));
      }
      retryTimer = setTimeout(connectStream, 4000);
    }
  };

  void connectStream();

  return () => {
    disposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (controller) controller.abort();
  };
}
