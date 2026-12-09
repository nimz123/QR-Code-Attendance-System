import { useState } from "react";
import Avatar from "./Avatar";
import PhotoDialog, { type PhotoComparison } from "./PhotoDialog";
import type { TeacherDashboardState } from "./useTeacherDashboard";
import { formatTime } from '../../lib/dates';

export default function ApprovalsTab({ state }: { state: TeacherDashboardState }) {
  const {
    pendingApprovalRecords,
    classStudents,
    handleApproveAttendance
  } = state;
  const [openPhotos, setOpenPhotos] = useState<PhotoComparison | null>(null);

  return (
    <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
      <h2 className="text-base font-bold text-indigo-400">Pending Attendance Approvals</h2>
      {pendingApprovalRecords.length === 0 ? (
        <p className="text-xs text-slate-500 py-8 text-center">
          No pending attendance approvals.
        </p>
      ) : (
        <div className="space-y-3">
          {pendingApprovalRecords.map((rec) => {
            const student = classStudents.find((row) => row.student.id === rec.studentCode)?.student;
            const sName = rec.student?.name || "Student";
            return (
              <div
                key={rec.id}
                className="bg-[#131b2e] border border-amber-500/30 rounded-xl p-4 flex flex-col md:flex-row items-center justify-between gap-4 text-xs"
              >
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    title="View larger photos"
                    aria-label={`View larger photos of ${sName}`}
                    onClick={() => setOpenPhotos({ record: rec, profilePhoto: student?.photoUrl })}
                    className="flex gap-2 text-center text-[10px] text-slate-400 hover:text-white cursor-zoom-in"
                  >
                    <div className="space-y-1">
                      <Avatar name={sName} photoUrl={rec.photoUrl} size="w-16 h-16" />
                      <p>Check-in</p>
                    </div>
                    <div className="space-y-1">
                      <Avatar name={sName} photoUrl={student?.photoUrl} size="w-16 h-16" />
                      <p>Profile</p>
                    </div>
                  </button>
                  <div>
                    <p className="font-bold text-white">{sName}</p>
                    <p className="text-[11px] font-mono text-emerald-400">ID: {rec.studentCode}</p>
                    <p className="text-indigo-400">
                      {rec.sectionName} - {rec.subjectName}
                    </p>
                    <p className="text-slate-400">
                      Time In on {rec.date} at {formatTime(rec.time)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleApproveAttendance(rec.id, "Present")}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-white cursor-pointer"
                  >
                    Present
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApproveAttendance(rec.id, "Late")}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 font-bold text-white cursor-pointer"
                  >
                    Late
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApproveAttendance(rec.id, "Absent")}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 font-bold text-white cursor-pointer"
                  >
                    Absent
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {openPhotos && <PhotoDialog photos={openPhotos} onClose={() => setOpenPhotos(null)} />}
    </div>
  );
}
