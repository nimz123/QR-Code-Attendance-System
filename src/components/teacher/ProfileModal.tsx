import Avatar from "./Avatar";
import { classLabel, subjectLabel } from "./shared";
import { StudentAttendanceCalendar } from "./StudentAttendanceCalendar";
import type { TeacherDashboardState } from "./useTeacherDashboard";
import { formatTime } from '../../lib/dates';

export default function ProfileModal({ state }: { state: TeacherDashboardState }) {
  const {
    selectedProfile,
    setSelectedProfile,
    teacher,
    subjectNames,
    classes,
    records,
    studentNotes,
    handleSaveStudentNote
  } = state;
  if (!selectedProfile) return null;

  return (
    <div
      onClick={() => setSelectedProfile(null)}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[#0d1322] border border-slate-700 rounded-2xl p-5 w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 text-xs shadow-2xl"
      >
        {selectedProfile.kind === "teacher" && (
          <>
            <div className="flex items-center gap-3">
              <Avatar name={teacher.name} photoUrl={teacher.photoUrl} size="w-16 h-16" />
              <div>
                <h3 className="text-sm font-black text-white">{teacher.name}</h3>
                <p className="text-slate-400">{teacher.email}</p>
              </div>
            </div>
            <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1.5">
              <p className="text-slate-300">
                Subjects:{" "}
                <strong className="text-indigo-300 font-bold">
                  {subjectNames.join(", ") || "No subjects assigned"}
                </strong>
              </p>
              <p className="text-slate-300">
                Classes:{" "}
                <strong className="text-emerald-400 font-bold">
                  {classes.map(classLabel).join(", ") || "No classes yet"}
                </strong>
              </p>
            </div>
          </>
        )}

        {selectedProfile.kind === "student" && (
          <>
            <div className="flex items-center gap-3">
              <Avatar
                name={selectedProfile.student.name}
                photoUrl={selectedProfile.student.photoUrl}
                size="w-16 h-16"
              />
              <div>
                <h3 className="text-sm font-black text-white">{selectedProfile.student.name}</h3>
                <p className="text-xs text-emerald-400 font-mono font-bold">
                  ID: {selectedProfile.student.id}
                </p>
                <p className="text-slate-400 mt-0.5">
                  Section:{" "}
                  <strong className="text-indigo-300">
                    {selectedProfile.student.section?.name || "Unassigned"}
                  </strong>
                </p>
                {selectedProfile.cls && (
                  <p className="text-slate-400">
                    Class:{" "}
                    <strong className="text-emerald-300">{classLabel(selectedProfile.cls)}</strong>
                  </p>
                )}
              </div>
            </div>

            <StudentAttendanceCalendar
              key={selectedProfile.student.id}
              studentId={selectedProfile.student.id}
              classId={selectedProfile.cls?.id}
              records={records}
              notes={studentNotes}
              onSaveNote={handleSaveStudentNote}
            />
          </>
        )}

        {selectedProfile.kind === "class" && (
          <>
            <div>
              <h3 className="text-sm font-black text-white">
                Section: {selectedProfile.cls.section.name}
              </h3>
              <p className="text-indigo-300 font-bold mt-0.5">
                Subject: {subjectLabel(selectedProfile.cls)}
              </p>
            </div>
            <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1 text-slate-300">
              <p>
                Room: <strong>{selectedProfile.cls.room || "N/A"}</strong>
              </p>
              <p>
                Usual hours:{" "}
                <strong>
                  {formatTime(selectedProfile.cls.startTime)} - {formatTime(selectedProfile.cls.endTime)}
                </strong>
              </p>
              <p>
                Late after: <strong>{formatTime(selectedProfile.cls.absentCutoffTime)}</strong>
              </p>
            </div>
          </>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setSelectedProfile(null)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
