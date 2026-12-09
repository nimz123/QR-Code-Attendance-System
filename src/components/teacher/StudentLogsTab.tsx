import { Printer, Trash2, EyeOff, Eye } from "lucide-react";
import Avatar from "./Avatar";
import { classLabel, normalizeStrictAttendanceStatus, subjectLabel } from "./shared";
import type { TeacherDashboardState } from "./useTeacherDashboard";
import { formatTime } from '../../lib/dates';

export default function StudentLogsTab({ state }: { state: TeacherDashboardState }) {
  const {
    studentLogs,
    handlePrintStudentLogs,
    handleClearStudentLogs,
    studentLogClassId,
    setStudentLogClassId,
    classes,
    expandedStudentLogIds,
    setExpandedStudentLogIds
  } = state;

  return (
    <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <h2 className="text-base font-bold text-indigo-400">
          Student Logs ({studentLogs.length})
        </h2>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrintStudentLogs}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer size={14} />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={handleClearStudentLogs}
            className="px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={14} />
            <span>CLEAR LOGS</span>
          </button>
        </div>
      </div>

      <label className="block sm:max-w-sm">
        <span className="text-[11px] text-slate-400 font-bold block mb-1">Class</span>
        <select
          value={studentLogClassId}
          onChange={(e) => setStudentLogClassId(e.target.value)}
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
        >
          <option value="ALL">All classes</option>
          {classes.map((cls) => (
            <option key={cls.id} value={cls.id}>
              {classLabel(cls)}
            </option>
          ))}
        </select>
      </label>

      {studentLogs.length === 0 ? (
        <p className="text-slate-500 py-8 text-center">No student logs available.</p>
      ) : (
        <div className="space-y-3">
          {studentLogs.map((row) => {
            const isOpen = Boolean(expandedStudentLogIds[row.key]);
            const statusBadge =
              row.status === "Present"
                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                : row.status === "Late" || row.status === "Pending"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                : row.status === "Absent"
                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                : "bg-slate-700/40 text-slate-300 border border-slate-600";

            return (
              <div
                key={row.key}
                className="bg-[#131b2e] border border-slate-700/70 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar name={row.student.name} photoUrl={row.student.photoUrl} />
                    <div className="space-y-0.5">
                      <p className="font-bold text-white text-sm">{row.student.name}</p>
                      <p className="text-[11px] font-mono text-emerald-400 font-bold">
                        ID: {row.student.id}
                      </p>
                      <p className="text-[11px] text-slate-300">
                        Section: <strong className="text-indigo-300">{row.cls.section.name}</strong> •
                        Subject: <strong className="text-emerald-300">{subjectLabel(row.cls)}</strong>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="bg-[#070b14] border border-slate-800 rounded-lg px-3 py-1.5 text-[11px]">
                      <span className="text-slate-400">Time-In: </span>
                      <strong className="text-white font-mono">{formatTime(row.timeIn)}</strong>
                      <span className="mx-2 text-slate-600">|</span>
                      <span className="text-slate-400">Time-Out: </span>
                      <strong className="text-white font-mono">{formatTime(row.timeOut)}</strong>
                    </div>

                    <span
                      className={`px-3 py-1.5 rounded-lg font-black uppercase text-[11px] ${statusBadge}`}
                    >
                      {row.status}
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedStudentLogIds((prev) => ({
                          ...prev,
                          [row.key]: !prev[row.key]
                        }))
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      {isOpen ? (
                        <>
                          <EyeOff size={13} />
                          <span>Hide Details</span>
                        </>
                      ) : (
                        <>
                          <Eye size={13} />
                          <span>Show Details</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="bg-[#070b14] border border-slate-800 rounded-xl p-3 text-[11px] space-y-1.5">
                    <p className="font-bold text-indigo-300">
                      Student Log Details — {row.student.name}
                      {` (${row.student.id})`}
                    </p>
                    <p className="text-slate-300">
                      Section: <strong>{row.cls.section.name}</strong> | Subject:{" "}
                      <strong>{subjectLabel(row.cls)}</strong> | Time-In:{" "}
                      <strong className="font-mono">{formatTime(row.timeIn)}</strong> | Time-Out:{" "}
                      <strong className="font-mono">{formatTime(row.timeOut)}</strong> | Status:{" "}
                      <strong>{row.status}</strong> | Last Date: <strong>{row.lastDate}</strong>
                    </p>
                    {row.logs.length > 0 ? (
                      <div className="pt-1 space-y-1 border-t border-slate-800/80">
                        {row.logs.map((lg) => (
                          <p key={lg.id} className="text-slate-400">
                            Log Type: <strong className="text-slate-200">Time {lg.type}</strong>{" "}
                            - Date: <strong className="text-slate-200">{lg.date || "-----"}</strong>{" "}
                            - Time: <strong className="text-slate-200">{formatTime(lg.time) || "-----"}</strong>{" "}
                            - Status:{" "}
                            <strong className="text-slate-200">
                              {normalizeStrictAttendanceStatus(lg.status)}
                            </strong>
                          </p>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-400 font-semibold">
                        No attendance recorded in this class yet.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
