import React, { useMemo, useState } from 'react';
import { Edit3, PackagePlus, Plus, Trash2, X } from 'lucide-react';
import type {
  AdditionalFacility,
  Business,
  Member,
  UserProfile,
} from '../types/erp';
import { removeFacility, saveFacility, writeAuditLog } from '../lib/erpService';
import { formatCurrency, generateSafeId } from '../lib/formatters';

interface Props {
  business: Business;
  userProfile: UserProfile;
  isBusinessAdmin: boolean;
  facilities: AdditionalFacility[];
  members: Member[];
}

export const FacilitiesView: React.FC<Props> = ({
  business,
  userProfile,
  isBusinessAdmin,
  facilities,
  members,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdditionalFacility | null>(null);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdditionalFacility | null>(null);
  const [deleting, setDeleting] = useState(false);

  const memberCountByFacility = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of members) {
      if (!Array.isArray(m.facilities)) continue;
      for (const f of m.facilities) {
        map.set(f.facilityId, (map.get(f.facilityId) || 0) + 1);
      }
    }
    return map;
  }, [members]);

  const sortedFacilities = useMemo(
    () =>
      [...facilities].sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [facilities]
  );

  const activeCount = facilities.filter((f) => f.active).length;
  const membersUsingAddons = useMemo(
    () => members.filter((m) => Array.isArray(m.facilities) && m.facilities.length > 0).length,
    [members]
  );

  const openModal = (item?: AdditionalFacility) => {
    setError(null);
    setNotice(null);
    if (item) {
      setEditing(item);
      setName(item.name);
      setPrice(String(item.price));
      setDescription(item.description || '');
      setActive(item.active);
    } else {
      setEditing(null);
      setName('');
      setPrice('');
      setDescription('');
      setActive(true);
    }
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const numericPrice = Math.max(0, Number(price) || 0);
    if (trimmedName.length < 2) {
      setError('Facility name must be at least 2 characters.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    const now = new Date().toISOString();
    try {
      const record: AdditionalFacility = {
        id: editing?.id || generateSafeId('fac'),
        businessId: business.id,
        name: trimmedName,
        price: numericPrice,
        description: description.trim(),
        active,
        createdAt: editing?.createdAt || now,
        updatedAt: now,
      };
      await saveFacility(business.id, record, !editing);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        editing ? 'FACILITY_UPDATED' : 'FACILITY_CREATED',
        'Facilities',
        `${record.name} (${formatCurrency(record.price, business.currency)})`,
        record.id
      );
      setModalOpen(false);
      setNotice(
        editing
          ? `"${record.name}" updated.`
          : `"${record.name}" added and available in Add Member & Fee Collection.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save facility.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: AdditionalFacility) => {
    if (!isBusinessAdmin) return;
    setError(null);
    setNotice(null);
    try {
      const updated: AdditionalFacility = {
        ...item,
        active: !item.active,
        updatedAt: new Date().toISOString(),
      };
      await saveFacility(business.id, updated, false);
      setNotice(`"${updated.name}" marked ${updated.active ? 'Active' : 'Inactive'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update facility.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete || !isBusinessAdmin) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      await removeFacility(business.id, confirmDelete.id);
      await writeAuditLog(
        business.id,
        { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
        'FACILITY_DELETED',
        'Facilities',
        `Deleted facility ${confirmDelete.name}`,
        confirmDelete.id
      );
      setNotice(`"${confirmDelete.name}" deleted.`);
      setConfirmDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete facility.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Additional Facilities
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Create optional paid add-ons such as Locker, Parking, Wi-Fi, or AC to auto-calculate during enrollment and fee collection
          </p>
        </div>
        {isBusinessAdmin && (
          <button
            type="button"
            onClick={() => openModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Facility
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Facilities</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {facilities.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Add-ons</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {activeCount}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Members Opted In</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {membersUsingAddons}
          </div>
        </div>
      </div>

      {sortedFacilities.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 mx-auto flex items-center justify-center">
            <PackagePlus className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            No additional facilities yet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Add items like Locker, Reserved Parking, High-Speed Wi-Fi, or Towel Service with their charges so staff can opt them in during registration and fee collection.
          </p>
          {isBusinessAdmin && (
            <button
              type="button"
              onClick={() => openModal()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500"
            >
              <Plus className="w-3.5 h-3.5" />
              Create First Facility
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {sortedFacilities.map((fac) => {
            const optedCount = memberCountByFacility.get(fac.id) || 0;
            return (
              <div
                key={fac.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {fac.name}
                    </h3>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        fac.active
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {fac.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(fac.price, business.currency)}
                  </div>

                  {fac.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {fac.description}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 font-mono tabular-nums">
                    {optedCount} {optedCount === 1 ? 'member' : 'members'}
                  </span>
                  {isBusinessAdmin && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(fac)}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {fac.active ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal(fac)}
                        title="Edit facility"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(fac)}
                        title="Delete facility"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editing ? 'Edit Additional Facility' : 'Add Additional Facility'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Facility Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Locker, Parking, Wi-Fi"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Charge ({business.currency}) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="e.g. 200"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Personal lockable storage cabinet"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                Available for selection in Add Member & Fee Collection
              </label>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Facility'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Delete "{confirmDelete.name}"?
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              This removes the facility from future selections. Existing member records and past payment receipts remain unchanged.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
