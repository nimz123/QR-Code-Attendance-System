import React from 'react';
import { Bell, KeyRound, ShieldAlert } from 'lucide-react';

export interface StudentRecoveryRequest {
  id: string;
  studentCode: string;
  studentName: string;
  status: 'pending' | 'approved'; // approved: the admin has issued a code
  otpCode: string;
  otpExpiresAt: string;
  requestedAt: string;
}

export function findRequestForStudent(
  student: { id: string },
  requests: StudentRecoveryRequest[]
): StudentRecoveryRequest | undefined {
  return requests.find((req) => req.studentCode === student.id);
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
  const expired =
    request.status === 'approved' && new Date(request.otpExpiresAt).getTime() <= Date.now();

  return (
    <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 font-black text-amber-300 uppercase tracking-wider">
          <ShieldAlert size={14} className="text-amber-400 shrink-0" />
          <span>Password reset requested</span>
        </div>
        <p className="text-gray-300">
          Requested on {new Date(request.requestedAt).toLocaleString()}
          {request.status === 'approved' ? ` • Code: ${request.otpCode}` : ''}
          {request.status === 'approved'
            ? ` • Expires: ${new Date(request.otpExpiresAt).toLocaleTimeString()}`
            : ''}
        </p>
        {expired && (
          <p className="text-amber-300 font-bold">
            This code has expired. Issue a new one.
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={() => onGenerateOtp(request)}
        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-950 font-black text-xs transition cursor-pointer shrink-0"
      >
        <KeyRound size={14} />
        <span>{request.status === 'approved' ? 'Issue New Code' : 'Issue 15-Minute Code'}</span>
      </button>
    </div>
  );
}