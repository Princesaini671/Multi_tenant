import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';
import { loginWithPassword } from '../lib/erpService';
import type { UserProfile } from '../types/erp';
import { formatCurrency } from '../lib/formatters';

interface AuthGateProps {
  authError: string | null;
  onAuthenticated: (user: UserProfile) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ authError, onAuthenticated }) => {
  // Sign-In state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!username.trim() || !password) {
      setLocalError('Enter your username and password.');
      return;
    }
    setSubmitting(true);
    try {
      const { user } = await loginWithPassword(username.trim(), password);
      onAuthenticated(user);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Invalid username or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const errMsg = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
        <div className="space-y-2">
          <div className="w-10 h-10 rounded-lg bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Meridian ERP
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Sign in with your username and password to access your authorized workspace.
          </p>
        </div>

        {errMsg && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errMsg}</span>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your username"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Password
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-9 pr-10 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Toggle password visibility"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60 transition-colors"
          >
            <Lock className="w-4 h-4" />
            {submitting ? 'Signing In...' : 'Sign In'}
          </button>

          <p className="text-xs text-center text-slate-500 dark:text-slate-400">
            Customer accounts are issued by the Super Admin inside the management panel.
          </p>
        </form>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Strict Tenant Isolation
          </span>
          <span>Encrypted Credentials</span>
        </div>
      </div>
    </div>
  );
};

interface CheckoutInvoice {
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

export const HostedCheckoutView: React.FC<{ token: string; onClose: () => void }> = ({
  token,
  onClose,
}) => {
  const [loading, setLoading] = useState(true);
  const [invoice, setInvoice] = useState<CheckoutInvoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [method, setMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [processing, setProcessing] = useState(false);
  const [verifiedData, setVerifiedData] = useState<{
    gatewayPaymentId: string;
    gatewaySignature: string;
    verifiedAt: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/payments/checkout-info?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        if (data.valid && data.invoice) {
          setInvoice(data.invoice);
        } else {
          setError(data.error || 'Payment link is invalid or expired.');
        }
      })
      .catch(() => {
        if (active) setError('Unable to reach payment verification server.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleCompletePayment = async () => {
    setProcessing(true);
    setError(null);
    try {
      const resp = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, paymentMethod: method }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.verified) {
        setError(data.error || 'Payment verification failed.');
      } else {
        setVerifiedData({
          gatewayPaymentId: data.gatewayPaymentId,
          gatewaySignature: data.gatewaySignature,
          verifiedAt: data.verifiedAt,
        });
      }
    } catch {
      setError('Network error while verifying payment.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <CreditCard className="w-5 h-5 text-blue-600" />
            <h1 className="text-base font-semibold text-slate-900 dark:text-white">
              Verified Payment Checkout
            </h1>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            Return to ERP
          </button>
        </div>

        {loading && <div className="py-8 text-center text-sm text-slate-500">Verifying payment link...</div>}

        {!loading && error && (
          <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {!loading && invoice && !verifiedData && (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs text-slate-500 dark:text-slate-400">{invoice.businessName}</div>
              <div className="flex items-baseline justify-between">
                <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {invoice.memberName}
                </span>
                <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatCurrency(invoice.amount, invoice.currency)}
                </span>
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Receipt #{invoice.receiptNumber} · Gateway: {invoice.provider.toUpperCase()}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Select Payment Method
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['upi', 'card', 'netbanking'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={`py-2 px-3 rounded-lg border text-xs font-medium transition-colors ${
                      method === m
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : 'NetBanking'}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleCompletePayment}
              disabled={processing}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              {processing ? 'Authorizing Payment...' : `Pay ${formatCurrency(invoice.amount, invoice.currency)}`}
            </button>
          </div>
        )}

        {verifiedData && invoice && (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 space-y-2">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4" />
                Payment Verified by Server
              </div>
              <p className="text-xs text-emerald-800 dark:text-emerald-200">
                Payment reference <span className="font-mono">{verifiedData.gatewayPaymentId}</span> has been cryptographically signed. Copy or confirm this transaction inside Fee Collection / Payment History to sync status.
              </p>
            </div>
            <div className="text-xs font-mono bg-slate-100 dark:bg-slate-800 p-3 rounded-lg break-all text-slate-700 dark:text-slate-300">
              Payment ID: {verifiedData.gatewayPaymentId}
              <br />
              Signature: {verifiedData.gatewaySignature.slice(0, 32)}...
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium"
            >
              Back to Workspace
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
