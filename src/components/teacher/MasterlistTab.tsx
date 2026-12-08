import { ClipboardList, Search } from "lucide-react";
import Avatar from "./Avatar";
import { ClassStudent, subjectLabel } from "./shared";
import { StudentAttendanceCalendar } from "./StudentAttendanceCalendar";
import type { TeacherDashboardState } from "./useTeacherDashboard";

function StudentLine({ row: { student, cls } }: { row: ClassStudent }) {
  return (
    <div className="flex items-center gap-3">
      <Avatar name={student.name} photoUrl={student.photoUrl} size="w-12 h-12" />
      <div className="space-y-0.5">
        <p className="font-bold text-white text-sm">
          {student.name}
          {student.irregular && (
            <span className="ml-2 px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
              Irregular, from {student.section?.name || "no section"}
            </span>
          )}
        </p>
        <p className="text-xs text-emerald-400 font-mono font-bold">ID: {student.id}</p>
        <p className="text-[11px] text-slate-300">
          Section: <strong className="text-indigo-300">{cls.section.name}</strong> - Subject:{" "}
          <strong className="text-emerald-300">{subjectLabel(cls)}</strong>
        </p>
      </div>
    </div>
  );
}

export default function MasterlistTab({ state }: { state: TeacherDashboardState }) {
  const {
    masterlistSearch,
    setMasterlistSearch,
    masterlistResults,
    openStudent,
    openStudentKey,
    setOpenStudentKey,
    records,
    studentNotes,
    handleSaveStudentNote
  } = state;

  return (
    <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
      <div>
        <h2 className="text-base font-bold text-indigo-400 flex items-center gap-2">
          <ClipboardList size={18} />
          <span>Class Masterlist ({masterlistResults.length})</span>
        </h2>
        <p className="text-slate-400 mt-0.5">
          One line for each student and class. Open a student to see their attendance calendar.
        </p>
      </div>

      <div className="w-full relative">
        <Search size={16} className="absolute left-3.5 top-3 text-slate-400" />
        <input
          type="text"
          value={masterlistSearch}
          onChange={(e) => {
            setMasterlistSearch(e.target.value);
            setOpenStudentKey("");
          }}
          placeholder="Search Section, Subject, Student Name, or Student ID..."
          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white text-xs font-medium focus:outline-none focus:border-indigo-500"
        />
      </div>

      {openStudent ? (
        <div className="bg-[#131b2e] border border-indigo-500/50 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-700/60">
            <StudentLine row={openStudent} />
            {openStudentKey && (
              <button
                type="button"
                onClick={() => setOpenStudentKey("")}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer w-fit"
              >
                Back to the List
              </button>
            )}
          </div>
          <StudentAttendanceCalendar
            key={openStudent.key}
            studentId={openStudent.student.id}
            classId={openStudent.cls.id}
            records={records}
            notes={studentNotes}
            onSaveNote={handleSaveStudentNote}
          />
        </div>
      ) : masterlistResults.length === 0 ? (
        <p className="text-slate-500 italic py-8 text-center">No matching students in your classes.</p>
      ) : (
        <div className="space-y-2.5">
          {masterlistResults.map((row) => (
            <button
              key={row.key}
              type="button"
              onClick={() => setOpenStudentKey(row.key)}
              className="w-full text-left bg-[#131b2e] border border-slate-700/60 hover:border-indigo-400 rounded-xl p-3.5 flex items-center justify-between gap-3 cursor-pointer transition"
            >
              <StudentLine row={row} />
              <span className="px-3 py-1.5 rounded-lg bg-indigo-600/25 text-indigo-300 font-bold text-[11px]">
                Open Calendar
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
