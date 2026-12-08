import { Users } from "lucide-react";
import Avatar from "./Avatar";
import type { TeacherDashboardState } from "./useTeacherDashboard";

export default function PendingStudentsTab({ state }: { state: TeacherDashboardState }) {
  const { pendingStudents, setSelectedProfile, handleAssignSection, ownSections, loading } = state;

  return (
    <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
      <div>
        <h2 className="text-base font-bold text-emerald-400 flex items-center gap-2">
          <Users size={18} />
          <span>Pending Students ({pendingStudents.length})</span>
        </h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Students who have no section yet. Put a student in a section and they take all of its
          subjects, also those of other teachers. Only the Admin can move them to another section
          later.
        </p>
      </div>

      {pendingStudents.length === 0 ? (
        <div className="text-center py-12 bg-[#131b2e] rounded-xl border border-slate-700/60">
          <p className="text-xs text-slate-400">No students are waiting for a section.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {pendingStudents.map((student) => (
            <div
              key={student.id}
              className="bg-[#131b2e] border border-slate-700/60 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm"
            >
              <div
                onClick={() => setSelectedProfile({ kind: "student", student })}
                className="flex items-center gap-3.5 cursor-pointer group"
              >
                <Avatar name={student.name} photoUrl={student.photoUrl} size="w-12 h-12" />
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-white group-hover:text-emerald-300 transition">
                    {student.name}
                  </p>
                  <p className="text-xs text-emerald-400 font-mono font-bold">ID: {student.id}</p>
                </div>
              </div>

              {ownSections.length === 0 ? (
                <p className="text-xs text-amber-300">Create a class first.</p>
              ) : (
                <label className="space-y-1 block">
                  <span className="text-[10px] text-slate-400 font-bold block">Put in section:</span>
                  <select
                    value=""
                    disabled={loading}
                    onChange={(e) => {
                      const section = ownSections.find((s) => s.id === e.target.value);
                      if (section) handleAssignSection(student, section);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#070b14] border border-indigo-500/50 text-xs text-indigo-300 font-bold cursor-pointer"
                  >
                    <option value="">-- Choose Section --</option>
                    {ownSections.map((section) => (
                      <option key={section.id} value={section.id}>
                        {section.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
