import { Printer, Trash2 } from "lucide-react";
import { classLabel } from "./shared";
import type { TeacherDashboardState } from "./useTeacherDashboard";
import { formatTime } from '../../lib/dates';

export default function ScheduleLogsTab({ state }: { state: TeacherDashboardState }) {
  const {
    handlePrintScheduleLogs,
    handleClearAllScheduleLogs,
    classes,
    handleDeleteScheduleLog
  } = state;

  return (
    <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-indigo-400">
          Class Dates
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrintScheduleLogs}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer size={14} />
            <span>Print Schedule Logs</span>
          </button>
          <button
            type="button"
            onClick={handleClearAllScheduleLogs}
            className="px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={14} />
            <span>CLEAR LOGS</span>
          </button>
        </div>
      </div>

      {classes.length === 0 ? (
        <p className="text-xs text-slate-400 py-6 text-center">No classes created yet.</p>
      ) : (
        <div className="space-y-4">
          {classes.map((cls) => {
            return (
              <div
                key={cls.id}
                className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-4 space-y-3"
              >
                <h3 className="text-xs font-bold text-white">{classLabel(cls)}</h3>
                {cls.schedules.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No dates yet. Pick them in the calendar of My Classes.</p>
                ) : (
                  <div className="overflow-x-auto text-xs">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-slate-700 text-slate-400">
                          <th className="pb-2">Date</th>
                          <th className="pb-2">Room</th>
                          <th className="pb-2">Start</th>
                          <th className="pb-2">Cutoff</th>
                          <th className="pb-2">End</th>
                          <th className="pb-2">Note</th>
                          <th className="pb-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {cls.schedules.map((sch) => {
                          return (
                            <tr key={sch.id} className="hover:bg-slate-800/40">
                              <td className="py-2.5 font-bold text-emerald-300">
                                {sch.date}
                              </td>
                              <td className="py-2.5 text-slate-300">
                                {sch.room || cls.room || "N/A"}
                              </td>
                              <td className="py-2.5 text-slate-300">
                                {formatTime(sch.startTime)}
                              </td>
                              <td className="py-2.5 text-amber-300">
                                {formatTime(sch.absentCutoffTime)}
                              </td>
                              <td className="py-2.5 text-slate-300">
                                {formatTime(sch.endTime)}
                              </td>
                              <td className="py-2.5 text-amber-200 font-semibold">
                                {sch.note || "-"}
                              </td>
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteScheduleLog(sch.id)}
                                  className="px-2 py-1 rounded bg-rose-500/10 text-rose-400 text-[10px] font-bold cursor-pointer"
                                >
                                  Delete
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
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
