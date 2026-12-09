import { useState } from "react";
import { Printer } from "lucide-react";
import Avatar from "./Avatar";
import PhotoDialog, { type PhotoComparison } from "./PhotoDialog";
import { classLabel, normalizeStrictAttendanceStatus } from "./shared";
import type { TeacherDashboardState } from "./useTeacherDashboard";
import { formatTime } from '../../lib/dates';

export default function RecordsTab({ state }: { state: TeacherDashboardState }) {
  const {
    handlePrintAttendanceRecords,
    recordsClassId,
    setRecordsClassId,
    classes,
    printMonthFilter,
    setPrintMonthFilter,
    records,
    shownRecords,
    classStudents,
    loading,
    handleApproveAttendance
  } = state;
  const [openPhotos, setOpenPhotos] = useState<PhotoComparison | null>(null);

  return (
    <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <h2 className="text-base font-bold text-indigo-400 flex items-center gap-2">
          <span>Attendance Records</span>
          <button
            type="button"
            onClick={handlePrintAttendanceRecords}
            title="Print Attendance Records"
            className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer flex items-center gap-1.5 text-xs font-bold"
          >
            <Printer size={15} />
            <span>Print</span>
          </button>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div>
            <label className="text-[10px] text-slate-400 font-bold block mb-1">
              Class
            </label>
            <select
              value={recordsClassId}
              onChange={(e) => setRecordsClassId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
            >
              <option value="ALL">All classes</option>
              {classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {classLabel(cls)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] text-slate-400 font-bold block mb-1">
              Month to print
            </label>
            <input
              type="month"
              value={printMonthFilter}
              onChange={(e) => setPrintMonthFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
            />
          </div>
        </div>
      </div>

      {shownRecords.length === 0 ? (
        <p className="text-xs text-slate-500 py-8 text-center">
          No attendance records found.
        </p>
      ) : (
        <div className="overflow-x-auto text-xs">
          {records.length >= 500 && (
            <p className="text-slate-400 pb-3">
              Showing the newest 500 records. Print includes the whole month.
            </p>
          )}
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-700 text-slate-400">
                <th className="pb-3">Student</th>
                <th className="pb-3">Section</th>
                <th className="pb-3">Subject</th>
                <th className="pb-3">Type</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Date &amp; Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {shownRecords.map((rec) => {
                const sName = rec.student?.name || "Student";
                const strictStatus = normalizeStrictAttendanceStatus(rec.status);

                const badgeColor =
                  strictStatus === "Late" || strictStatus === "Pending"
                    ? "bg-amber-600/20 text-amber-400 border border-amber-500/30"
                    : strictStatus === "Absent"
                    ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                    : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30";

                return (
                  <tr key={rec.id} className="hover:bg-slate-800/40">
                    <td className="py-3">
                      <div className="flex items-center gap-3">
                        {/* The photo taken at this check-in, so the teacher can see who it was */}
                        {rec.photoUrl ? (
                          <button
                            type="button"
                            title="View larger photos"
                            aria-label={`View larger photos of ${sName}`}
                            onClick={() =>
                              setOpenPhotos({
                                record: rec,
                                profilePhoto: classStudents.find(
                                  (row) => row.student.id === rec.studentCode
                                )?.student.photoUrl
                              })
                            }
                            className="cursor-zoom-in shrink-0"
                          >
                            <Avatar name={sName} photoUrl={rec.photoUrl} size="w-9 h-9" />
                          </button>
                        ) : (
                          <Avatar name={sName} size="w-9 h-9" />
                        )}
                        <div>
                          <p className="font-bold text-white">{sName}</p>
                          <p className="text-[10px] font-mono text-emerald-400">
                            ID: {rec.studentCode}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 text-indigo-300 font-semibold">
                      {rec.sectionName}
                    </td>
                    <td className="py-3 text-emerald-300 font-semibold">{rec.subjectName}</td>
                    <td className="py-3">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-bold">
                        Time {rec.type}
                      </span>
                    </td>
                    <td className="py-3">
                      {rec.type === "Out" ? (
                        <span className="text-slate-500">-</span>
                      ) : (
                        <select
                          value={strictStatus}
                          disabled={loading}
                          title="Change the status"
                          onChange={(e) => handleApproveAttendance(rec.id, e.target.value)}
                          className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${badgeColor}`}
                        >
                          {strictStatus === "Pending" && (
                            <option value="Pending" className="bg-[#0d1322]">
                              Pending
                            </option>
                          )}
                          {["Present", "Late", "Absent"].map((status) => (
                            <option key={status} value={status} className="bg-[#0d1322]">
                              {status}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="py-3 text-slate-300">
                      {rec.date} {formatTime(rec.time)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {openPhotos && <PhotoDialog photos={openPhotos} onClose={() => setOpenPhotos(null)} />}
    </div>
  );
}
