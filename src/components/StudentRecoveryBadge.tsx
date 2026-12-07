import React from 'react';
import { Bell, KeyRound, ShieldAlert } from 'lucide-react';

export interface StudentRecoveryRequest {
  id: string;
  studentId?: string;
  studentCode?: string;
  studentName: string;
  requestType: 'otp_reset' | 'password_reset';
  status: 'pending' | 'approved' | 'resolved';
  otpCode?: string;
  requestedAt: string;
  otpIssuedAt?: string;
  otpExpiresAt?: string; // Valid for 1 week (7 days)
  otpUsedAt?: string | null; // Marked once used (one-time code)
}

export const STUDENT_RECOVERY_REQUESTS_KEY = 'student_password_reset_requests';
export const ONE_WEEK_OTP_MS = 7 * 24 * 60 * 60 * 1000;

export function normalizeStudentKey(val: unknown): string {
  return String(val || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function generateSixDigitOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function getOneWeekExpiryIso(fromMs: number = Date.now()): string {
  return new Date(fromMs + ONE_WEEK_OTP_MS).toISOString();
}

export function isRecoveryOtpExpired(req: StudentRecoveryRequest, nowMs: number = Date.now()): boolean {
  if (!req.otpExpiresAt) return false;
  const expMs = new Date(req.otpExpiresAt).getTime();
  if (Number.isNaN(expMs)) return false;
  return expMs <= nowMs;
}

export function isRecoveryOtpUsed(req: StudentRecoveryRequest): boolean {
  return Boolean(req.otpUsedAt);
}

export function readStudentRecoveryRequests(): StudentRecoveryRequest[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STUDENT_RECOVERY_REQUESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeStudentRecoveryRequests(requests: StudentRecoveryRequest[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STUDENT_RECOVERY_REQUESTS_KEY, JSON.stringify(requests));
    window.dispatchEvent(new CustomEvent('student-recovery-requests-updated'));
  } catch {
    // Ignore storage quota errors
  }
}

function doesRequestMatchStudent(
  req: StudentRecoveryRequest,
  identifiers: { studentId?: unknown; studentCode?: unknown; studentName?: unknown }
): boolean {
  const inputKeys = [identifiers.studentId, identifiers.studentCode, identifiers.studentName]
    .map(normalizeStudentKey)
    .filter(Boolean);
  if (inputKeys.length === 0) return false;

  const reqKeys = [req.studentId, req.studentCode, req.studentName]
    .map(normalizeStudentKey)
    .filter(Boolean);

  return reqKeys.some((rk) => inputKeys.includes(rk));
}

export function upsertStudentRecoveryRequest(input: {
  studentId?: string;
  studentCode?: string;
  studentName: string;
  requestType?: 'otp_reset' | 'password_reset';
}): StudentRecoveryRequest {
  const existing = readStudentRecoveryRequests();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const matchIndex = existing.findIndex((req) => {
    if (req.status !== 'pending') return false;
    return doesRequestMatchStudent(req, input);
  });

  if (matchIndex >= 0) {
    const current = existing[matchIndex];
    const hasValidExistingOtp =
      Boolean(current.otpCode) &&
      !isRecoveryOtpUsed(current) &&
      !isRecoveryOtpExpired(current, nowMs);

    const updated: StudentRecoveryRequest = {
      ...current,
      studentId: input.studentId || current.studentId,
      studentCode: input.studentCode || current.studentCode,
      studentName: input.studentName || current.studentName,
      requestType: input.requestType || current.requestType,
      status: 'pending',
      otpCode: hasValidExistingOtp ? current.otpCode : generateSixDigitOtp(),
      otpIssuedAt: hasValidExistingOtp ? current.otpIssuedAt || current.requestedAt : nowIso,
      otpExpiresAt: hasValidExistingOtp
        ? current.otpExpiresAt || getOneWeekExpiryIso(nowMs)
        : getOneWeekExpiryIso(nowMs),
      otpUsedAt: null,
      requestedAt: nowIso
    };
    const next = [...existing];
    next[matchIndex] = updated;
    writeStudentRecoveryRequests(next);
    return updated;
  }

  const created: StudentRecoveryRequest = {
    id: `stu_req_${nowMs}`,
    studentId: input.studentId || '',
    studentCode: input.studentCode || '',
    studentName: input.studentName.trim(),
    requestType: input.requestType || 'otp_reset',
    status: 'pending',
    otpCode: generateSixDigitOtp(),
    requestedAt: nowIso,
    otpIssuedAt: nowIso,
    otpExpiresAt: getOneWeekExpiryIso(nowMs),
    otpUsedAt: null
  };

  writeStudentRecoveryRequests([created, ...existing]);
  return created;
}

export function findPendingRequestForStudent(
  student: {
    id?: unknown;
    studentCode?: unknown;
    name?: unknown;
    studentName?: unknown;
    username?: unknown;
  },
  requests: StudentRecoveryRequest[]
): StudentRecoveryRequest | undefined {
  const keys = [
    student?.id,
    student?.studentCode,
    student?.name,
    student?.studentName,
    student?.username
  ]
    .map(normalizeStudentKey)
    .filter(Boolean);

  if (keys.length === 0) return undefined;

  return requests.find((req) => {
    if (req.status !== 'pending') return false;
    const reqKeys = [req.studentId, req.studentCode, req.studentName]
      .map(normalizeStudentKey)
      .filter(Boolean);
    return reqKeys.some((rk) => keys.includes(rk));
  });
}

/**
 * Issues/refreshes a 6-digit one-time OTP valid for 1 week (7 days) from now.
 */
export function resolveStudentRecoveryRequest(requestId: string, otpCode?: string): StudentRecoveryRequest | null {
  const existing = readStudentRecoveryRequests();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = getOneWeekExpiryIso(nowMs);
  let resolvedRecord: StudentRecoveryRequest | null = null;

  const next = existing.map((req) => {
    if (req.id !== requestId) return req;
    const updated: StudentRecoveryRequest = {
      ...req,
      status: 'resolved' as const,
      otpCode: otpCode || req.otpCode || generateSixDigitOtp(),
      otpIssuedAt: nowIso,
      otpExpiresAt: expiresIso,
      otpUsedAt: null
    };
    resolvedRecord = updated;
    return updated;
  });

  writeStudentRecoveryRequests(next);
  return resolvedRecord;
}

/**
 * Validates student identifier (ID/code/full name) + 6-digit OTP + 1-week expiration + one-time unused check.
 */
export function verifyStudentRecoveryOtp(
  studentIdOrName: string,
  otpInput: string
): {
  valid: boolean;
  reason?: 'missing' | 'not_found' | 'already_used' | 'expired';
  request?: StudentRecoveryRequest;
} {
  const key = normalizeStudentKey(studentIdOrName);
  const code = String(otpInput || '').trim();

  if (!key || !code) {
    return { valid: false, reason: 'missing' };
  }

  const nowMs = Date.now();
  const requests = readStudentRecoveryRequests();

  const candidates = requests.filter((req) => {
    const matchesStudent = doesRequestMatchStudent(req, {
      studentId: studentIdOrName,
      studentCode: studentIdOrName,
      studentName: studentIdOrName
    });
    return matchesStudent && String(req.otpCode || '').trim() === code;
  });

  if (candidates.length === 0) {
    return { valid: false, reason: 'not_found' };
  }

  const activeCandidate = candidates.find(
    (req) => !isRecoveryOtpUsed(req) && !isRecoveryOtpExpired(req, nowMs)
  );
  if (activeCandidate) {
    return { valid: true, request: activeCandidate };
  }

  const latest = candidates[0];
  if (isRecoveryOtpUsed(latest)) {
    return { valid: false, reason: 'already_used', request: latest };
  }
  if (isRecoveryOtpExpired(latest, nowMs)) {
    return { valid: false, reason: 'expired', request: latest };
  }

  return { valid: false, reason: 'not_found', request: latest };
}

/**
 * Consumes the OTP once password reset completes so it can never be reused.
 */
export function consumeStudentRecoveryOtp(requestId: string): void {
  if (!requestId) return;
  const usedIso = new Date().toISOString();
  const existing = readStudentRecoveryRequests();
  const next = existing.map((req) =>
    req.id === requestId
      ? {
          ...req,
          status: 'resolved' as const,
          otpUsedAt: req.otpUsedAt || usedIso
        }
      : req
  );
  writeStudentRecoveryRequests(next);
}

export function StudentNameExclamationBadge({
  hasRequest,
  label = 'OTP / Password Request'
}: {
  hasRequest: boolean;
  label?: string;
}) {
  if (!hasRequest) return null;

  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-500 text-gray-950 font-black text-xs shadow-sm ring-2 ring-amber-400/40 shrink-0"
    >
      !
    </span>
  );
}

export function StudentRequestCountBadge({ count }: { count: number }) {
  if (count <= 0) return null;

  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-black shadow-sm">
      <Bell size={11} />
      <span>{count}</span>
    </span>
  );
}

export function StudentRecoveryRequestBanner({
  request,
  onGenerateOtp
}: {
  request: StudentRecoveryRequest;
  onGenerateOtp: (req: StudentRecoveryRequest) => void;
}) {
  const used = isRecoveryOtpUsed(request);
  const expired = isRecoveryOtpExpired(request);

  return (
    <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 font-black text-amber-300 uppercase tracking-wider">
          <ShieldAlert size={14} className="text-amber-400 shrink-0" />
          <span>! Requested Password / 6-Digit OTP (1-Week One-Time)</span>
        </div>
        <p className="text-gray-300">
          Requested on {new Date(request.requestedAt).toLocaleString()}
          {request.otpCode ? ` • Code: ${request.otpCode}` : ''}
          {request.otpExpiresAt
            ? ` • Expires: ${new Date(request.otpExpiresAt).toLocaleDateString()}`
            : ''}
        </p>
        {used && (
          <p className="text-rose-300 font-bold">
            One-time code already used — issue a new code if needed.
          </p>
        )}
        {!used && expired && (
          <p className="text-amber-300 font-bold">
            1-week code expired — issue a fresh 1-week one-time code.
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={() => onGenerateOtp(request)}
        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-950 font-black text-xs transition cursor-pointer shrink-0"
      >
        <KeyRound size={14} />
        <span>Issue 1-Week OTP</span>
      </button>
    </div>
  );
}