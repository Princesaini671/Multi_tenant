import React, { useState } from 'react';
import { Building2, Dumbbell, BookOpen, Layers, UserPlus, X } from 'lucide-react';
import { BUSINESS_CATEGORY_REGISTRY } from '../config/businessCategories';
import type { Business, BusinessCategoryId, CustomerAccount, UserProfile } from '../types/erp';
import { registerBusiness } from '../lib/erpService';

interface Props {
  open: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  onCreated: (biz: Business, customer: CustomerAccount | null) => void;
}

export const BusinessRegistrationModal: React.FC<Props> = ({
  open,
  onClose,
  userProfile,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<BusinessCategoryId>('library');
  const [customCategorySlug, setCustomCategorySlug] = useState('');
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [currency, setCurrency] = useState('INR');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(userProfile.email || '');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [taxId, setTaxId] = useState('');

  // Optional inline customer login creation
  const [createLogin, setCreateLogin] = useState(true);
  const [custDisplayName, setCustDisplayName] = useState('');
  const [custUsername, setCustUsername] = useState('');
  const [custPassword, setCustPassword] = useState('');
  const [custMobile, setCustMobile] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCategory = useCustomCategory
      ? customCategorySlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_')
      : category;

    if (name.trim().length < 2) {
      setError('Business name must be at least 2 characters.');
      return;
    }
    if (!resolvedCategory || resolvedCategory.length < 2) {
      setError('Select or specify a valid business category.');
      return;
    }
    if (createLogin) {
      if (custUsername.trim().length < 3) {
        setError('Customer username must be at least 3 characters.');
        return;
      }
      if (custPassword.length < 6) {
        setError('Customer password must be at least 6 characters.');
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      const { business, customer } = await registerBusiness({
        name: name.trim(),
        category: resolvedCategory,
        phone,
        email,
        address,
        city,
        taxId,
        currency,
        ...(createLogin && custUsername.trim() && custPassword
          ? {
              customerAccount: {
                username: custUsername.trim(),
                password: custPassword,
                displayName: custDisplayName.trim() || `${name.trim()} Admin`,
                email,
                mobile: custMobile.trim() || phone.trim(),
              },
            }
          : {}),
      });
      onCreated(business, customer);
      setName('');
      setPhone('');
      setAddress('');
      setCity('');
      setTaxId('');
      setCustDisplayName('');
      setCustUsername('');
      setCustPassword('');
      setCustMobile('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create business.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-5 h-5 text-blue-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Create New Business Workspace
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Super Admin provisioning · Creates isolated workspace, default plans, templates, and optional customer login
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Business Category
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {Object.values(BUSINESS_CATEGORY_REGISTRY).map((cat) => {
                const selected = !useCustomCategory && category === cat.id;
                const Icon = cat.id === 'library' ? BookOpen : Dumbbell;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setUseCustomCategory(false);
                      setCategory(cat.id);
                    }}
                    className={`text-left p-3.5 rounded-lg border transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-medium text-sm text-slate-900 dark:text-white">
                      <Icon className="w-4 h-4 text-blue-600" />
                      {cat.name}
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {cat.description}
                    </p>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setUseCustomCategory(true)}
                className={`text-left p-3.5 rounded-lg border transition-colors ${
                  useCustomCategory
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 font-medium text-sm text-slate-900 dark:text-white">
                  <Layers className="w-4 h-4 text-blue-600" />
                  Custom Category
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Extensible module for future verticals
                </p>
              </button>
            </div>

            {useCustomCategory && (
              <input
                type="text"
                value={customCategorySlug}
                onChange={(e) => setCustomCategorySlug(e.target.value)}
                placeholder="e.g. coworking, yoga_studio, academy"
                className="mt-2 w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Business Legal / Brand Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  category === 'library'
                    ? 'e.g. Apex Scholars Reading Library'
                    : 'e.g. IronForge Strength & Fitness'
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="AED">AED (د.إ)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Contact Phone
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Business Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Bengaluru"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tax / GST / Registration ID
              </label>
              <input
                type="text"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Street Address
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="123 Commercial Plaza"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Optional Customer Login Provisioning */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={createLogin}
                onChange={(e) => setCreateLogin(e.target.checked)}
                className="rounded border-slate-300"
              />
              <UserPlus className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Create Customer Login Account for this business
              </span>
            </label>

            {createLogin && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Customer Username *
                  </label>
                  <input
                    type="text"
                    required={createLogin}
                    minLength={3}
                    value={custUsername}
                    onChange={(e) => setCustUsername(e.target.value)}
                    placeholder="e.g. apex_library"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Customer Password *
                  </label>
                  <input
                    type="password"
                    required={createLogin}
                    minLength={6}
                    value={custPassword}
                    onChange={(e) => setCustPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Customer Full Name
                  </label>
                  <input
                    type="text"
                    value={custDisplayName}
                    onChange={(e) => setCustDisplayName(e.target.value)}
                    placeholder="Owner / Manager name"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Customer Mobile
                  </label>
                  <input
                    type="text"
                    value={custMobile}
                    onChange={(e) => setCustMobile(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <p className="sm:col-span-2 text-[11px] text-slate-500 dark:text-slate-400">
                  This customer will only be able to sign in to this business dashboard and cannot view other businesses or the Super Admin Panel.
                </p>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60"
            >
              {submitting ? 'Provisioning Workspace...' : 'Create Business'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
