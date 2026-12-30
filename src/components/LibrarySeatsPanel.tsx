import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Armchair,
  CheckCircle2,
  CreditCard,
  MessageSquare,
  Search,
  Settings2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessSettings,
  Member,
  SidebarRoute,
  UserProfile,
  WhatsAppMessageType,
} from '../types/erp';
import {
  computeEffectiveMemberStatus,
  saveBusinessProfileAndSettings,
  saveMember,
  writeAuditLog,
} from '../lib/erpService';
import { daysBetween, formatCurrency, formatDateDisplay, todayISO } from '../lib/formatters';

interface Props {
  business: Business;
  settings: BusinessSettings | null;
  userProfile?: UserProfile;
  isBusinessAdmin: boolean;
  members: Member[];
  onNavigate: (route: SidebarRoute) => void;
  onQuickWhatsApp?: (member: Member, type?: WhatsAppMessageType) => void;
}

type SeatStatus = 'vacant' | 'occupied' | 'expiring' | 'expired';

interface SeatSlot {
  seatCode: string;
  status: SeatStatus;
  occupants: Member[];
  primaryOccupant: Member | null;
  daysLeft: number | null;
  isCustom: boolean;
}

const STUDY_SHIFTS = [
  'Morning (6 AM - 12 PM)',
  'Afternoon (12 PM - 6 PM)',
  'Evening (6 PM - 11 PM)',
  'Full Day (6 AM - 11 PM)',
  '24x7 Reserved',
];

function formatSeatCode(index: number, prefix: string, total: number): string {
  const padLen = total >= 100 ? 3 : 2;
  const numStr = String(index).padStart(padLen, '0');
  return `${prefix}${numStr}`;
}

function normalizeSeatKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function extractCanonicalSeatKey(raw: string): string {
  const clean = normalizeSeatKey(raw);
  const match = clean.match(/^([A-Z_-]*)0*(\d+)$/);
  if (match) {
    return `${match[1]}${Number(match[2])}`;
  }
  return clean;
}

export interface LibrarySeatStats {
  total: number;
  vacant: number;
  occupied: number;
  expiring: number;
  expired: number;
  occupancyPct: number;
}

export function computeLibrarySeatStats(
  members: Member[],
  settings: BusinessSettings | null
): LibrarySeatStats {
  const totalSeats = Math.max(1, Math.min(500, settings?.totalSeats ?? 40));
  const seatPrefix = settings?.seatPrefix ?? 'S-';
  const today = todayISO();
  const membersBySeat = new Map<string, Member[]>();

  for (const m of members) {
    if (m.status === 'suspended') continue;
    const rawSeat = (m.categoryData?.seatNumber || '').trim();
    if (!rawSeat) continue;
    const key = extractCanonicalSeatKey(rawSeat);
    const list = membersBySeat.get(key) || [];
    list.push(m);
    membersBySeat.set(key, list);
  }

  let occupied = 0;
  let expiring = 0;
  let expired = 0;
  let vacant = 0;

  for (let i = 1; i <= totalSeats; i += 1) {
    const code = formatSeatCode(i, seatPrefix, totalSeats);
    const key = extractCanonicalSeatKey(code);
    const occupants = membersBySeat.get(key) || [];
    if (occupants.length === 0) {
      vacant += 1;
      continue;
    }
    occupied += 1;
    const ranked = [...occupants].sort((a, b) => {
      const sa = computeEffectiveMemberStatus(a) === 'active' ? 0 : 1;
      const sb = computeEffectiveMemberStatus(b) === 'active' ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return (b.membershipExpiryDate || '').localeCompare(a.membershipExpiryDate || '');
    });
    const primary = ranked[0];
    const eff = computeEffectiveMemberStatus(primary);
    if (eff === 'expired') {
      expired += 1;
    } else if (primary.membershipExpiryDate) {
      const daysLeft = daysBetween(today, primary.membershipExpiryDate);
      if (daysLeft >= 0 && daysLeft <= 7) {
        expiring += 1;
      }
    }
  }

  return {
    total: totalSeats,
    vacant,
    occupied,
    expiring,
    expired,
    occupancyPct: totalSeats > 0 ? Math.round((occupied / totalSeats) * 100) : 0,
  };
}

export const LibrarySeatsPanel: React.FC<Props> = ({
  business,
  settings,
  userProfile,
  isBusinessAdmin,
  members,
  onNavigate,
  onQuickWhatsApp,
}) => {
  const totalSeats = Math.max(1, Math.min(500, settings?.totalSeats ?? 40));
  const seatPrefix = settings?.seatPrefix ?? 'S-';
  const today = todayISO();

  const [statusFilter, setStatusFilter] = useState<'all' | SeatStatus>('all');
  const [shiftFilter, setShiftFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Selected seat modal state
  const [selectedSeatCode, setSelectedSeatCode] = useState<string | null>(null);
  const [assignMemberId, setAssignMemberId] = useState('');
  const [assignShift, setAssignShift] = useState(STUDY_SHIFTS[3]);
  const [moveTargetSeat, setMoveTargetSeat] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Configure seats modal state
  const [configOpen, setConfigOpen] = useState(false);
  const [configTotal, setConfigTotal] = useState(String(totalSeats));
  const [configPrefix, setConfigPrefix] = useState(seatPrefix);
  const [savingConfig, setSavingConfig] = useState(false);

  const { seats, customSeats, stats, unassignedMembers, allSeatCodes } = useMemo(() => {
    const membersBySeat = new Map<string, Member[]>();
    const unassigned: Member[] = [];

    for (const m of members) {
      if (m.status === 'suspended') continue;
      const rawSeat = (m.categoryData?.seatNumber || '').trim();
      if (!rawSeat) {
        unassigned.push(m);
        continue;
      }
      const key = extractCanonicalSeatKey(rawSeat);
      const list = membersBySeat.get(key) || [];
      list.push(m);
      membersBySeat.set(key, list);
    }

    const buildSlot = (seatCode: string, occupants: Member[], isCustom: boolean): SeatSlot => {
      if (occupants.length === 0) {
        return {
          seatCode,
          status: 'vacant',
          occupants: [],
          primaryOccupant: null,
          daysLeft: null,
          isCustom,
        };
      }

      // Prioritize active occupants when multiple shift-holders share a desk
      const ranked = [...occupants].sort((a, b) => {
        const sa = computeEffectiveMemberStatus(a) === 'active' ? 0 : 1;
        const sb = computeEffectiveMemberStatus(b) === 'active' ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return (b.membershipExpiryDate || '').localeCompare(a.membershipExpiryDate || '');
      });
      const primary = ranked[0];
      const eff = computeEffectiveMemberStatus(primary);
      let status: SeatStatus = 'occupied';
      let daysLeft: number | null = null;

      if (eff === 'expired') {
        status = 'expired';
        daysLeft = primary.membershipExpiryDate ? daysBetween(today, primary.membershipExpiryDate) : null;
      } else if (primary.membershipExpiryDate) {
        daysLeft = daysBetween(today, primary.membershipExpiryDate);
        if (daysLeft >= 0 && daysLeft <= 7) {
          status = 'expiring';
        }
      }

      return { seatCode, status, occupants: ranked, primaryOccupant: primary, daysLeft, isCustom };
    };

    const usedKeys = new Set<string>();
    const generated: SeatSlot[] = [];
    const codes: string[] = [];

    for (let i = 1; i <= totalSeats; i += 1) {
      const code = formatSeatCode(i, seatPrefix, totalSeats);
      codes.push(code);
      const key = extractCanonicalSeatKey(code);
      usedKeys.add(key);
      generated.push(buildSlot(code, membersBySeat.get(key) || [], false));
    }

    const extras: SeatSlot[] = [];
    for (const [key, list] of membersBySeat.entries()) {
      if (!usedKeys.has(key) && list.length > 0) {
        const displayCode = (list[0].categoryData?.seatNumber || key).trim().toUpperCase();
        codes.push(displayCode);
        extras.push(buildSlot(displayCode, list, true));
      }
    }

    let occupied = 0;
    let expiring = 0;
    let expired = 0;
    let vacant = 0;

    for (const s of generated) {
      if (s.status === 'vacant') vacant += 1;
      else if (s.status === 'expiring') {
        occupied += 1;
        expiring += 1;
      } else if (s.status === 'expired') {
        occupied += 1;
        expired += 1;
      } else {
        occupied += 1;
      }
    }

    return {
      seats: generated,
      customSeats: extras,
      unassignedMembers: unassigned.sort((a, b) => a.fullName.localeCompare(b.fullName)),
      allSeatCodes: codes,
      stats: {
        total: totalSeats,
        occupied,
        vacant,
        expiring,
        expired,
        occupancyPct: totalSeats > 0 ? Math.round((occupied / totalSeats) * 100) : 0,
      },
    };
  }, [members, totalSeats, seatPrefix, today]);

  const filterSeat = (s: SeatSlot): boolean => {
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (shiftFilter !== 'all') {
      if (s.occupants.length === 0) return false;
      const matchesShift = s.occupants.some((m) =>
        (m.categoryData?.studyShift || '').toLowerCase().includes(shiftFilter.toLowerCase())
      );
      if (!matchesShift) return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const seatHit = s.seatCode.toLowerCase().includes(q);
      const memberHit = s.occupants.some(
        (m) =>
          m.fullName.toLowerCase().includes(q) ||
          m.memberCode.toLowerCase().includes(q) ||
          m.mobile.toLowerCase().includes(q)
      );
      if (!seatHit && !memberHit) return false;
    }
    return true;
  };

  const visibleSeats = useMemo(() => seats.filter(filterSeat), [seats, statusFilter, shiftFilter, searchQuery]);
  const visibleCustomSeats = useMemo(
    () => customSeats.filter(filterSeat),
    [customSeats, statusFilter, shiftFilter, searchQuery]
  );

  const selectedSeat = useMemo(() => {
    if (!selectedSeatCode) return null;
    return (
      seats.find((s) => s.seatCode === selectedSeatCode) ||
      customSeats.find((s) => s.seatCode === selectedSeatCode) ||
      null
    );
  }, [selectedSeatCode, seats, customSeats]);

  const openSeatModal = (slot: SeatSlot) => {
    setSelectedSeatCode(slot.seatCode);
    setActionMsg(null);
    setMoveTargetSeat('');
    setAssignMemberId(unassignedMembers[0]?.id || members[0]?.id || '');
    setAssignShift(slot.primaryOccupant?.categoryData?.studyShift || STUDY_SHIFTS[3]);
  };

  const handleAssignSeat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeat || !assignMemberId) return;
    const member = members.find((m) => m.id === assignMemberId);
    if (!member) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const updated: Member = {
        ...member,
        categoryData: {
          ...(member.categoryData || {}),
          seatNumber: selectedSeat.seatCode,
          studyShift: assignShift,
        },
        updatedAt: new Date().toISOString(),
      };
      await saveMember(business.id, updated, false);
      if (userProfile) {
        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'SEAT_ASSIGNED',
          'Library Seats',
          `Assigned seat ${selectedSeat.seatCode} (${assignShift}) to ${member.fullName}`,
          member.id
        );
      }
      setActionMsg({ type: 'ok', text: `Assigned ${selectedSeat.seatCode} to ${member.fullName}.` });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to assign seat.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleReleaseSeat = async (member: Member) => {
    if (!selectedSeat) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const nextData = { ...(member.categoryData || {}) };
      delete nextData.seatNumber;
      const updated: Member = {
        ...member,
        categoryData: nextData,
        updatedAt: new Date().toISOString(),
      };
      await saveMember(business.id, updated, false);
      if (userProfile) {
        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'SEAT_RELEASED',
          'Library Seats',
          `Released seat ${selectedSeat.seatCode} from ${member.fullName}`,
          member.id
        );
      }
      setActionMsg({ type: 'ok', text: `Released seat ${selectedSeat.seatCode}.` });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to release seat.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleMoveSeat = async (member: Member) => {
    const target = moveTargetSeat.trim().toUpperCase();
    if (!target || !selectedSeat) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const updated: Member = {
        ...member,
        categoryData: {
          ...(member.categoryData || {}),
          seatNumber: target,
        },
        updatedAt: new Date().toISOString(),
      };
      await saveMember(business.id, updated, false);
      if (userProfile) {
        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'SEAT_MOVED',
          'Library Seats',
          `Moved ${member.fullName} from ${selectedSeat.seatCode} to ${target}`,
          member.id
        );
      }
      setSelectedSeatCode(target);
      setMoveTargetSeat('');
      setActionMsg({ type: 'ok', text: `Moved ${member.fullName} to seat ${target}.` });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to move seat.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveSeatConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTotal = Math.max(1, Math.min(500, Number(configTotal) || 40));
    const cleanPrefix = configPrefix.trim().toUpperCase().slice(0, 6);
    setSavingConfig(true);
    setActionMsg(null);
    try {
      const nextSettings: BusinessSettings = {
        ...(settings || {
          businessId: business.id,
          paymentGatewayProvider: 'stripe',
          onlinePaymentsEnabled: true,
          updatedAt: new Date().toISOString(),
        }),
        businessId: business.id,
        totalSeats: parsedTotal,
        seatPrefix: cleanPrefix,
        updatedAt: new Date().toISOString(),
      };
      await saveBusinessProfileAndSettings(business, nextSettings);
      if (userProfile) {
        await writeAuditLog(
          business.id,
          { uid: userProfile.uid, email: userProfile.email, name: userProfile.displayName },
          'SEATS_CONFIGURED',
          'Library Seats',
          `Configured reading room capacity to ${parsedTotal} seats (prefix "${cleanPrefix || 'none'}")`,
          business.id
        );
      }
      setConfigOpen(false);
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save seat configuration.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const seatCardClass = (status: SeatStatus): string => {
    if (status === 'occupied') {
      return 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 hover:border-blue-500';
    }
    if (status === 'expiring') {
      return 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 hover:border-amber-500';
    }
    if (status === 'expired') {
      return 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/40 hover:border-red-500';
    }
    return 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-emerald-500 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20';
  };

  const dotClass = (status: SeatStatus): string => {
    if (status === 'occupied') return 'bg-blue-600 dark:bg-blue-400';
    if (status === 'expiring') return 'bg-amber-500';
    if (status === 'expired') return 'bg-red-600 dark:bg-red-400';
    return 'bg-emerald-500';
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Header & Summary */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Armchair className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Reading Room Seat Allocation
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any seat to assign a reader, change shifts, move desks, or release occupancy
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isBusinessAdmin && (
              <button
                type="button"
                onClick={() => {
                  setConfigTotal(String(totalSeats));
                  setConfigPrefix(seatPrefix);
                  setActionMsg(null);
                  setConfigOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Configure Seats ({totalSeats})
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Seats</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {stats.total}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60">
            <div className="text-[11px] text-emerald-700 dark:text-emerald-400">Vacant</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
              {stats.vacant}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/60">
            <div className="text-[11px] text-blue-700 dark:text-blue-400">Occupied</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-700 dark:text-blue-300">
              {stats.occupied}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/60">
            <div className="text-[11px] text-amber-700 dark:text-amber-400">Expiring (7d)</div>
            <div className="text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {stats.expiring}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 col-span-2 sm:col-span-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Occupancy</div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {stats.occupancyPct}%
              </span>
              {stats.expired > 0 && (
                <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
                  {stats.expired} exp
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Filters & Legend */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search seat or reader..."
                className="pl-8 pr-3 py-1.5 w-44 sm:w-52 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="all">All Statuses</option>
              <option value="vacant">Vacant ({stats.vacant})</option>
              <option value="occupied">Occupied</option>
              <option value="expiring">Expiring Soon</option>
              <option value="expired">Expired</option>
            </select>

            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="all">All Shifts</option>
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="evening">Evening</option>
              <option value="full day">Full Day</option>
              <option value="24x7">24x7 Reserved</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Vacant
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400" />
              Occupied
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Expiring
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-600 dark:bg-red-400" />
              Expired
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Seat Grid */}
      <div className="p-5 space-y-5">
        {visibleSeats.length === 0 && visibleCustomSeats.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No seats match the current filter.
          </div>
        ) : (
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2">
            {visibleSeats.map((slot) => (
              <button
                key={slot.seatCode}
                type="button"
                onClick={() => openSeatModal(slot)}
                title={
                  slot.primaryOccupant
                    ? `${slot.seatCode} — ${slot.primaryOccupant.fullName} (${slot.primaryOccupant.categoryData?.studyShift || 'No shift'})`
                    : `${slot.seatCode} — Vacant (click to assign)`
                }
                className={`group text-left p-2 rounded-lg border transition-colors ${seatCardClass(
                  slot.status
                )}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-mono font-semibold tabular-nums text-slate-900 dark:text-white truncate">
                    {slot.seatCode}
                  </span>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass(slot.status)}`} />
                </div>
                <div className="mt-1 text-[10px] truncate text-slate-600 dark:text-slate-400">
                  {slot.primaryOccupant
                    ? slot.occupants.length > 1
                      ? `${slot.primaryOccupant.fullName.split(' ')[0]} +${slot.occupants.length - 1}`
                      : slot.primaryOccupant.fullName.split(' ')[0]
                    : 'Vacant'}
                </div>
              </button>
            ))}
          </div>
        )}

        {visibleCustomSeats.length > 0 && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Additional Assigned Seats (Outside {seatPrefix}01–{formatSeatCode(totalSeats, seatPrefix, totalSeats)})
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2">
              {visibleCustomSeats.map((slot) => (
                <button
                  key={slot.seatCode}
                  type="button"
                  onClick={() => openSeatModal(slot)}
                  className={`text-left p-2 rounded-lg border transition-colors ${seatCardClass(
                    slot.status
                  )}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-mono font-semibold tabular-nums text-slate-900 dark:text-white truncate">
                      {slot.seatCode}
                    </span>
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass(slot.status)}`} />
                  </div>
                  <div className="mt-1 text-[10px] truncate text-slate-600 dark:text-slate-400">
                    {slot.primaryOccupant?.fullName.split(' ')[0] || 'Assigned'}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {unassignedMembers.length > 0 && (
          <div className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong className="font-mono text-slate-800 dark:text-slate-200">
                {unassignedMembers.length}
              </strong>{' '}
              active reader{unassignedMembers.length === 1 ? '' : 's'} currently have no seat assigned.
            </span>
            <button
              type="button"
              onClick={() => onNavigate('members-view')}
              className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
            >
              View Readers Directory
            </button>
          </div>
        )}
      </div>

      {/* MODAL: SEAT DETAILS / ASSIGN / RELEASE / MOVE */}
      {selectedSeat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className={`w-2.5 h-2.5 rounded-full ${dotClass(selectedSeat.status)}`} />
                <div>
                  <h3 className="text-base font-bold font-mono text-slate-900 dark:text-white">
                    Seat {selectedSeat.seatCode}
                  </h3>
                  <div className="text-xs text-slate-500 capitalize">
                    {selectedSeat.status === 'vacant'
                      ? 'Available for assignment'
                      : `${selectedSeat.occupants.length} occupant${selectedSeat.occupants.length === 1 ? '' : 's'} · ${selectedSeat.status}`}
                  </div>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedSeatCode(null)}>
                <X className="w-4 h-4 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {actionMsg && (
                <div
                  className={`flex items-start gap-2 p-2.5 rounded-lg text-xs ${
                    actionMsg.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                  }`}
                >
                  {actionMsg.type === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{actionMsg.text}</span>
                </div>
              )}

              {/* Current Occupants */}
              {selectedSeat.occupants.map((occ) => {
                const eff = computeEffectiveMemberStatus(occ);
                return (
                  <div
                    key={occ.id}
                    className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {occ.fullName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {occ.memberCode} · {occ.mobile}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-medium capitalize ${
                          eff === 'active'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {eff}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <div>
                        <span className="text-slate-400">Shift: </span>
                        {occ.categoryData?.studyShift || 'Unassigned'}
                      </div>
                      <div>
                        <span className="text-slate-400">Plan: </span>
                        {occ.planName}
                      </div>
                      <div>
                        <span className="text-slate-400">Expiry: </span>
                        <span className="font-mono">{formatDateDisplay(occ.membershipExpiryDate)}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Due: </span>
                        <span
                          className={`font-mono font-medium ${
                            occ.pendingAmount > 0 ? 'text-amber-700 dark:text-amber-400' : ''
                          }`}
                        >
                          {formatCurrency(occ.pendingAmount, business.currency)}
                        </span>
                      </div>
                    </div>

                    {/* Move / Quick Actions */}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center gap-2">
                        <select
                          value={moveTargetSeat}
                          onChange={(e) => setMoveTargetSeat(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          <option value="">Move to seat...</option>
                          {allSeatCodes
                            .filter((c) => c !== selectedSeat.seatCode)
                            .map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!moveTargetSeat || actionBusy}
                          onClick={() => handleMoveSeat(occ)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium disabled:opacity-50"
                        >
                          Move
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSeatCode(null);
                            onNavigate('finance-collect');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-blue-600 text-white text-[11px] font-medium"
                        >
                          <CreditCard className="w-3 h-3" />
                          Collect Fee
                        </button>
                        {onQuickWhatsApp && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSeatCode(null);
                              onQuickWhatsApp(occ, eff === 'expired' ? 'expiry_reminder' : 'fee_due');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 text-[11px] font-medium"
                          >
                            <MessageSquare className="w-3 h-3" />
                            WhatsApp
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleReleaseSeat(occ)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <UserMinus className="w-3 h-3" />
                          Release Seat
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Assign Reader Form (for vacant seats OR adding another shift occupant) */}
              <form
                onSubmit={handleAssignSeat}
                className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {selectedSeat.status === 'vacant'
                      ? `Assign Reader to ${selectedSeat.seatCode}`
                      : 'Assign Additional Shift Holder'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSeatCode(null);
                      onNavigate('members-add');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <UserPlus className="w-3 h-3" />
                    New Reader
                  </button>
                </div>

                {members.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Add a reader first to assign this seat.
                  </p>
                ) : (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Select Reader
                      </label>
                      <select
                        required
                        value={assignMemberId}
                        onChange={(e) => setAssignMemberId(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        <option value="">Choose a reader...</option>
                        {unassignedMembers.length > 0 && (
                          <optgroup label="Unassigned Readers">
                            {unassignedMembers.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.fullName} ({m.memberCode})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label="All Readers">
                          {members
                            .filter((m) => !unassignedMembers.some((u) => u.id === m.id))
                            .map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.fullName} ({m.categoryData?.seatNumber || 'No seat'})
                              </option>
                            ))}
                        </optgroup>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Study Shift
                      </label>
                      <select
                        value={assignShift}
                        onChange={(e) => setAssignShift(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        {STUDY_SHIFTS.map((shift) => (
                          <option key={shift} value={shift}>
                            {shift}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="submit"
                      disabled={actionBusy || !assignMemberId}
                      className="w-full py-2 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60"
                    >
                      {actionBusy ? 'Saving...' : `Assign Seat ${selectedSeat.seatCode}`}
                    </button>
                  </>
                )}
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIGURE TOTAL SEATS & PREFIX */}
      {configOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Configure Library Seats
              </h3>
              <button type="button" onClick={() => setConfigOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleSaveSeatConfig} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Total Reading Room Seats (1–500)
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  required
                  value={configTotal}
                  onChange={(e) => setConfigTotal(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Seat Label Prefix (optional)
                </label>
                <input
                  type="text"
                  maxLength={6}
                  value={configPrefix}
                  onChange={(e) => setConfigPrefix(e.target.value)}
                  placeholder="e.g. S-, A-, DESK-"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Preview: {formatSeatCode(1, configPrefix.trim().toUpperCase(), Number(configTotal) || 40)},{' '}
                  {formatSeatCode(2, configPrefix.trim().toUpperCase(), Number(configTotal) || 40)}, …{' '}
                  {formatSeatCode(Math.max(1, Number(configTotal) || 40), configPrefix.trim().toUpperCase(), Number(configTotal) || 40)}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfigOpen(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-60"
                >
                  {savingConfig ? 'Saving...' : 'Save Seat Layout'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
