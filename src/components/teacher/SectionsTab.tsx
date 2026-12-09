import {
  Users,
  Calendar,
  CheckSquare,
  Square,
  ToggleRight,
  ToggleLeft,
  Clock
} from "lucide-react";
import { useState } from "react";
import Avatar from "./Avatar";
import { TeacherClass, classLabel, normalizeStrictAttendanceStatus, subjectLabel } from "./shared";
import { NEW_SECTION, type TeacherDashboardState } from "./useTeacherDashboard";
import { formatTime } from '../../lib/dates';

// The class list, and the irregular students who differ from their section
function ClassDetails({ cls, state }: { cls: TeacherClass; state: TeacherDashboardState }) {
  const { recordsOf, setSelectedProfile, handleSetTaking, loading } = state;
  const [studentCode, setStudentCode] = useState("");

  return (
    <div className="space-y-3 pt-2">
      <h4 className="text-xs font-bold text-slate-300 uppercase">
        {classLabel(cls)} ({cls.students.length} Students)
      </h4>
      {cls.students.length === 0 && (
        <p className="text-xs text-slate-500 italic">No students in this class yet.</p>
      )}
      <div className="space-y-2">
        {cls.students.map((student) => {
          const logs = recordsOf(student.id, cls.id);
          const latest = logs.find((r) => r.type === "In") || logs[0];
          return (
            <div
              key={student.id}
              className="bg-[#070b14] border border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div
                onClick={() => setSelectedProfile({ kind: "student", student, cls })}
                className="flex items-center gap-3 cursor-pointer group"
              >
                <Avatar name={student.name} photoUrl={student.photoUrl} size="w-10 h-10" />
                <div>
                  <p className="font-bold text-white group-hover:text-indigo-300 transition">
                    {student.name}
                    {student.irregular && (
                      <span className="ml-2 px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                        Irregular, from {student.section?.name || "no section"}
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-emerald-400 font-mono font-bold">
                    ID: {student.id}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Log:{" "}
                    <strong className="text-slate-200">
                      {latest
                        ? `${normalizeStrictAttendanceStatus(latest.status)} (${latest.date} ${formatTime(latest.time)})`
                        : "No log yet"}
                    </strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  const question = `Remove ${student.name} from ${classLabel(cls)}? They will no longer be marked absent in this class.`;
                  if (window.confirm(question)) handleSetTaking(cls, student.id, false);
                }}
                className="px-2 py-1 rounded bg-rose-500/10 text-rose-400 text-[10px] font-bold cursor-pointer w-fit"
              >
                {student.irregular ? "Remove from this class" : "Not taking this subject"}
              </button>
            </div>
          );
        })}
      </div>

      {cls.notTaking.length > 0 && (
        <div className="space-y-1.5 text-xs">
          <p className="font-bold text-slate-400">
            In {cls.section.name}, but not taking this subject:
          </p>
          {cls.notTaking.map((student) => (
            <div key={student.id} className="flex items-center gap-3 text-slate-300">
              <span>
                {student.name} ({student.id})
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleSetTaking(cls, student.id, true)}
                className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-400 text-[10px] font-bold cursor-pointer"
              >
                Put back
              </button>
            </div>
          ))}
        </div>
      )}

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await handleSetTaking(cls, studentCode, true)) setStudentCode("");
        }}
        className="flex flex-wrap items-end gap-2 text-xs"
      >
        <label>
          <span className="text-slate-400 font-bold block mb-1">
            Add an irregular student from another section
          </span>
          <input
            type="text"
            inputMode="numeric"
            required
            pattern="\d{6}"
            title="The 6-digit student ID"
            placeholder="6-digit student ID"
            value={studentCode}
            onChange={(e) => setStudentCode(e.target.value.trim())}
            className="px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-white"
          />
        </label>
        <button
          type="submit"
          disabled={loading}
          className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer"
        >
          Add to this class
        </button>
      </form>
    </div>
  );
}

export default function SectionsTab({ state }: { state: TeacherDashboardState }) {
  const {
    handleCreateClass,
    classForm,
    setClassForm,
    allSections,
    assignedSubjects,
    subjectNames,
    loading,
    pendingStudents,
    classStudents,
    classes,
    setMultiDateMode,
    multiDateMode,
    selectedDates,
    calMonthLabel,
    setCalMonthDate,
    calYear,
    calMonth,
    calendarMonthCells,
    scheduleByDate,
    handleToggleCalendarDate,
    calendarClass,
    setSelectedCalendarClassId,
    setScheduleTimeIn,
    setScheduleTimeOut,
    scheduleCutoffTime,
    setScheduleCutoffTime,
    scheduleTimeIn,
    scheduleTimeOut,
    setScheduleNoteInput,
    scheduleNoteInput,
    handleSaveDates,
    setSelectedProfile,
    handleToggleApproval,
    startAddingDate,
    handleDeleteClass,
    toggleClassDetails,
    expandedClasses,
    addingDateClassId,
    handleAddDate,
    newDateForm,
    setNewDateForm,
    setAddingDateClassId
  } = state;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-indigo-400">Create a Class</h2>
          <p className="text-xs text-slate-400">
            A class is your subject in one section. If another teacher already made the section,
            choose it from the list: you get the same students.
          </p>
          <form onSubmit={handleCreateClass} className="space-y-3 text-xs">
            <div>
              <label className="text-slate-400 font-bold block mb-1">Section</label>
              <select
                value={classForm.sectionId}
                onChange={(e) => setClassForm({ ...classForm, sectionId: e.target.value })}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
              >
                <option value="">-- Choose Section --</option>
                <option value={NEW_SECTION}>+ New section</option>
                {allSections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.name}
                  </option>
                ))}
              </select>
              {classForm.sectionId === NEW_SECTION && (
                <input
                  type="text"
                  placeholder="Name of the new section"
                  required
                  value={classForm.sectionName}
                  onChange={(e) => setClassForm({ ...classForm, sectionName: e.target.value })}
                  className="mt-2 w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold"
                />
              )}
            </div>

            <div>
              <label className="text-slate-400 font-bold block mb-1">
                Subject (assigned by the Admin)
              </label>
              <select
                value={classForm.subjectId}
                onChange={(e) =>
                  setClassForm({ ...classForm, subjectId: e.target.value })
                }
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-indigo-300 font-bold cursor-pointer"
              >
                <option value="">-- Choose Subject --</option>
                {assignedSubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-slate-400 font-bold block mb-1">Room</label>
                <input
                  type="text"
                  placeholder="Enter room"
                  required
                  value={classForm.room}
                  onChange={(e) => setClassForm({ ...classForm, room: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 font-bold block mb-1">First Date</label>
                <input
                  type="date"
                  required
                  value={classForm.date}
                  onChange={(e) => setClassForm({ ...classForm, date: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-slate-400 font-bold block mb-1">Start Time</label>
                <input
                  type="time"
                  required
                  value={classForm.startTime}
                  onChange={(e) =>
                    setClassForm({ ...classForm, startTime: e.target.value })
                  }
                  className="w-full px-2 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 font-bold block mb-1">Late Cutoff</label>
                <input
                  type="time"
                  required
                  value={classForm.absentCutoffTime}
                  onChange={(e) =>
                    setClassForm({ ...classForm, absentCutoffTime: e.target.value })
                  }
                  className="w-full px-2 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 font-bold block mb-1">End Time</label>
                <input
                  type="time"
                  required
                  value={classForm.endTime}
                  onChange={(e) =>
                    setClassForm({ ...classForm, endTime: e.target.value })
                  }
                  className="w-full px-2 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
            >
              {loading ? "Please wait..." : "Create Class"}
            </button>
          </form>
        </div>

        <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <h2 className="text-base font-bold text-emerald-400 flex items-center gap-2">
              <Users size={18} />
              <span>Pending Students &amp; Class Masterlist</span>
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              A new student waits in <strong>Pending Students</strong> until a teacher or the Admin
              puts them in a section. They then take all subjects of that section. For irregular
              students, open a class below.
            </p>
          </div>

          <div className="bg-[#131b2e] p-4 rounded-xl border border-slate-700/60 space-y-2">
            <p className="text-xs font-bold text-indigo-300">Quick Summary:</p>
            <p className="text-[11px] text-slate-300">
              Your Subjects ({subjectNames.length}):{" "}
              <strong className="text-indigo-300">{subjectNames.join(", ") || "None"}</strong>
            </p>
            <p className="text-[11px] text-slate-300">
              Pending Students:{" "}
              <strong className="text-amber-300">{pendingStudents.length}</strong> | Class
              Masterlist:{" "}
              <strong className="text-emerald-400">{classStudents.length}</strong>
            </p>
          </div>
        </div>
      </div>

      <div className="bg-[#0d1322] border border-indigo-500/30 rounded-2xl p-5 space-y-4 text-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <div>
            <h2 className="text-base font-bold text-indigo-300 flex items-center gap-2">
              <Calendar size={18} />
              <span>Class Dates</span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Choose a class, pick its dates, then save the hours and an optional note. Students can
              check in only on dates saved here.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMultiDateMode((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer border ${
                multiDateMode
                  ? "bg-indigo-600/30 text-indigo-200 border-indigo-400/50"
                  : "bg-[#131b2e] text-slate-400 border-slate-700"
              }`}
            >
              {multiDateMode ? <CheckSquare size={14} /> : <Square size={14} />}
              <span>Multi-Date Select ({selectedDates.length})</span>
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] font-bold text-slate-400 block">
            Class
          </span>
          <div className="flex flex-wrap gap-2">
            {classes.length === 0 ? (
              <span className="text-slate-500 italic">No classes yet.</span>
            ) : (
              classes.map((cls) => (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => setSelectedCalendarClassId(cls.id)}
                  className={`px-3.5 py-2 rounded-xl font-bold transition cursor-pointer border ${
                    calendarClass?.id === cls.id
                      ? "bg-indigo-600 text-white border-indigo-400 shadow-md"
                      : "bg-[#131b2e] text-indigo-300 border-slate-700 hover:border-indigo-400"
                  }`}
                >
                  {classLabel(cls)}
                </button>
              ))
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
          <div className="lg:col-span-7 bg-[#131b2e] border border-slate-700/70 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-indigo-300 text-xs">{calMonthLabel}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCalMonthDate(new Date(calYear, calMonth - 1, 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  onClick={() => setCalMonthDate(new Date(calYear, calMonth + 1, 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px]">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dow) => (
                <div key={dow} className="text-slate-400 font-bold py-1">
                  {dow}
                </div>
              ))}
              {calendarMonthCells.map((cell, idx) => {
                const isPicked = Boolean(cell.day && selectedDates.includes(cell.dateKey));
                const schedule = scheduleByDate.get(cell.dateKey);
                const isHighlighted = Boolean(schedule);
                const dateNoteText = schedule?.note;

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!cell.day}
                    onClick={() => cell.day && handleToggleCalendarDate(cell.dateKey)}
                    title={dateNoteText ? `${cell.dateKey}: ${dateNoteText}` : cell.dateKey}
                    className={`h-10 w-full rounded-lg border flex flex-col items-center justify-center tabular-nums transition ${
                      cell.day
                        ? isPicked
                          ? "bg-indigo-600 text-white border-indigo-300 font-black ring-2 ring-indigo-400 cursor-pointer"
                          : isHighlighted
                          ? "bg-amber-500/25 text-amber-200 border-amber-400 font-bold hover:border-amber-300 cursor-pointer"
                          : "bg-[#0d1322] text-slate-200 border-slate-700/80 hover:border-indigo-400 cursor-pointer"
                        : "border-transparent bg-transparent cursor-default"
                    }`}
                  >
                    <span>{cell.day || ""}</span>
                    {isHighlighted && (
                      <span className="text-[8px] leading-none font-bold text-amber-300 truncate max-w-[90%]">
                        {dateNoteText || "Sched"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 pt-1">
              <span>
                Selected Dates:{" "}
                <strong className="text-indigo-300">
                  {selectedDates.length > 0 ? selectedDates.join(", ") : "None"}
                </strong>
              </span>
              <span className="text-amber-300 font-semibold">
                Highlighted = class date
              </span>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#131b2e] border border-slate-700/70 rounded-xl p-4 space-y-3">
            <p className="text-slate-400">
              Class:{" "}
              <strong className="text-white">
                {calendarClass ? classLabel(calendarClass) : "None"}
              </strong>
            </p>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-slate-400 font-bold block mb-1">
                  Start Time
                </label>
                <input
                  type="time"
                  value={scheduleTimeIn}
                  onChange={(e) => setScheduleTimeIn(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-indigo-500/50 text-white font-mono font-bold cursor-pointer"
                />
              </div>
              <div>
                <label className="text-slate-400 font-bold block mb-1">
                  End Time
                </label>
                <input
                  type="time"
                  value={scheduleTimeOut}
                  onChange={(e) => setScheduleTimeOut(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-indigo-500/50 text-white font-mono font-bold cursor-pointer"
                />
              </div>
              <div className="col-span-2">
                <label className="text-slate-400 font-bold block mb-1">Late Cutoff</label>
                <input
                  type="time"
                  value={scheduleCutoffTime}
                  onChange={(e) => setScheduleCutoffTime(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-indigo-500/50 text-white font-mono font-bold cursor-pointer"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Until the cutoff: Present. After it: Late. Never checked in: Absent. Use the note
                  &quot;No Class&quot; for a day without class.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-400 font-bold block">
                Notes (Exam, Exam Week, Midterm, or Custom)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {["Exam", "Exam Week", "Midterm", "No Class"].map((presetNote) => (
                  <button
                    key={presetNote}
                    type="button"
                    onClick={() => setScheduleNoteInput(presetNote)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                      scheduleNoteInput === presetNote
                        ? "bg-amber-500 text-black"
                        : "bg-[#070b14] text-amber-300 border border-slate-700 hover:border-amber-400"
                    }`}
                  >
                    {presetNote}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={scheduleNoteInput}
                onChange={(e) => setScheduleNoteInput(e.target.value)}
                placeholder="Type custom note (e.g., Quiz, Lab Activity, Midterm)..."
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-white font-semibold"
              />
            </div>

            <button
              type="button"
              onClick={handleSaveDates}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
            >
              Save Dates
            </button>
          </div>
        </div>
      </div>

      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-bold text-indigo-400">
          My Classes ({classes.length})
        </h2>

        {classes.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No classes created yet.</p>
        ) : (
          <div className="space-y-4">
            {classes.map((cls) => {
              return (
                <div
                  key={cls.id}
                  className="bg-[#131b2e] border border-slate-700/60 rounded-2xl p-4 space-y-4 shadow-md"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-700/60">
                    <div
                      onClick={() => {
                        setSelectedProfile({ kind: "class", cls });
                        setSelectedCalendarClassId(cls.id);
                      }}
                      className="cursor-pointer group"
                    >
                      <h3 className="text-sm font-bold text-white flex flex-wrap items-center gap-2 group-hover:text-indigo-300 transition">
                        <span>Section: {cls.section.name}</span>
                        <span className="text-indigo-400">• Subject: {subjectLabel(cls)}</span>
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Students:{" "}
                        <strong className="text-emerald-400">{cls.students.length}</strong> |
                        Room: <strong className="text-slate-200">{cls.room || "N/A"}</strong>{" "}
                        | Time:{" "}
                        <strong className="text-indigo-300">
                          {formatTime(cls.startTime)} - {formatTime(cls.endTime)}
                        </strong>{" "}
                        | Absent after:{" "}
                        <strong className="text-amber-300">{formatTime(cls.absentCutoffTime)}</strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        title="When ON, each Time In waits until you approve it"
                        onClick={() => handleToggleApproval(cls)}
                        className="px-3 py-1.5 rounded-xl bg-[#0d1322] border border-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        {cls.requireTeacherApproval ? (
                          <>
                            <ToggleRight size={20} className="text-emerald-400" />
                            <span className="text-emerald-400">Approval ON</span>
                          </>
                        ) : (
                          <>
                            <ToggleLeft size={20} className="text-slate-400" />
                            <span className="text-slate-400">Approval OFF</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => startAddingDate(cls)}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600/25 text-indigo-300 border border-indigo-500/30 text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Clock size={14} />
                        <span>+ Add Date</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteClass(cls)}
                        className="px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 text-xs font-bold cursor-pointer"
                      >
                        Delete
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleClassDetails(cls)}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold cursor-pointer"
                      >
                        {expandedClasses[cls.id] ? "Hide Students" : "View Students"}
                      </button>
                    </div>
                  </div>

                  {addingDateClassId === cls.id && (
                    <form
                      onSubmit={(e) => handleAddDate(e, cls)}
                      className="bg-[#070b14] border border-indigo-500/30 rounded-xl p-4 space-y-3"
                    >
                      <h4 className="text-xs font-bold text-indigo-300">
                        Add a date to {classLabel(cls)} ({formatTime(cls.startTime)} - {formatTime(cls.endTime)})
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div>
                          <label className="text-slate-400 block mb-1">Date</label>
                          <input
                            type="date"
                            required
                            value={newDateForm.date}
                            onChange={(e) =>
                              setNewDateForm({ ...newDateForm, date: e.target.value })
                            }
                            className="w-full px-2 py-1.5 rounded-lg bg-[#131b2e] border border-slate-700"
                          />
                        </div>
                        <div>
                          <label className="text-slate-400 block mb-1">Room</label>
                          <input
                            type="text"
                            required
                            value={newDateForm.room}
                            onChange={(e) =>
                              setNewDateForm({ ...newDateForm, room: e.target.value })
                            }
                            className="w-full px-2 py-1.5 rounded-lg bg-[#131b2e] border border-slate-700"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAddingDateClassId(null)}
                          className="px-3 py-1 rounded bg-slate-800 text-xs font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-3 py-1 rounded bg-indigo-600 text-xs font-bold text-white cursor-pointer"
                        >
                          Save Date
                        </button>
                      </div>
                    </form>
                  )}

                  {expandedClasses[cls.id] && <ClassDetails cls={cls} state={state} />}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
