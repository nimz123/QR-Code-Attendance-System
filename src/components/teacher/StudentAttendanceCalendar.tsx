import { useState, useEffect } from "react";
import {
  AttendanceRecord,
  StudentNote,
  StrictAttendanceStatus,
  normalizeStrictAttendanceStatus
} from "./shared";
import { apiFetch } from "../../lib/api";
import { Calendar, StickyNote } from "lucide-react";
import { formatTime } from '../../lib/dates';

export function StudentAttendanceCalendar({
  studentId,
  classId,
  records,
  notes,
  onSaveNote
}: {
  studentId: string;
  classId?: string; // one subject only
  records: AttendanceRecord[]; // the newest ones, until this student's full history has loaded
  notes: StudentNote[];
  onSaveNote: (note: Omit<StudentNote, "id">) => Promise<string>;
}) {
  const [viewDate, setViewDate] = useState<Date>(() => new Date());
  const [selectedDayDetails, setSelectedDayDetails] = useState<{
    dateKey: string;
    day: number;
    status: StrictAttendanceStatus | "No Record";
    logs: AttendanceRecord[];
  } | null>(null);

  const studentNotesMap = new Map(
    notes.filter((n) => n.studentCode === studentId).map((n) => [n.date, n])
  );
  const [noteError, setNoteError] = useState("");
  const [noteTag, setNoteTag] = useState<string>("Lack");
  const [noteMessage, setNoteMessage] = useState<string>("");

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString("en-US", { month: "long", year: "numeric" });

  const [fullHistory, setFullHistory] = useState<AttendanceRecord[] | null>(null);
  useEffect(() => {
    let active = true;
    apiFetch(`/api/teacher/records?studentCode=${encodeURIComponent(studentId)}`).then(
      ({ ok, data }) => {
        if (active && ok && data?.success) setFullHistory(data.records);
      }
    );
    return () => {
      active = false;
    };
  }, [studentId, records]);

  const matchingLogs = (fullHistory || records).filter(
    (r) => r.studentCode === studentId && (!classId || r.classId === classId)
  );

  const statusByDate = new Map<string, StrictAttendanceStatus>();
  const logsByDate = new Map<string, AttendanceRecord[]>();

  for (const log of matchingLogs) {
    const dKey = String(log?.date || "").slice(0, 10);
    if (!dKey) continue;
    // The Time In stands for the day
    if (log.type !== "Out" || !statusByDate.has(dKey)) {
      statusByDate.set(dKey, normalizeStrictAttendanceStatus(log.status));
    }
    const existingLogs = logsByDate.get(dKey) || [];
    logsByDate.set(dKey, [...existingLogs, log]);
  }

  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  statusByDate.forEach((st) => {
    if (st === "Present") presentCount += 1;
    else if (st === "Late") lateCount += 1;
    else if (st === "Absent") absentCount += 1;
  });

  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<{
    day: number | null;
    dateKey: string;
    status: StrictAttendanceStatus | null;
    hasNote: boolean;
  }> = [];

  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push({ day: null, dateKey: "", status: null, hasNote: false });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const noteEntry = studentNotesMap.get(key);
    cells.push({
      day: d,
      dateKey: key,
      status: statusByDate.get(key) || null,
      hasNote: Boolean(noteEntry && (noteEntry.tag || noteEntry.message))
    });
  }

  const activeSavedNote = selectedDayDetails
    ? studentNotesMap.get(selectedDayDetails.dateKey)
    : undefined;

  const saveStudentDateNote = async (presetTag?: string) => {
    if (!selectedDayDetails) return;
    const tag = presetTag || noteTag || "Note";
    const message = presetTag || noteMessage.trim() || tag;
    setNoteError("");
    setNoteError(
      await onSaveNote({ studentCode: studentId, date: selectedDayDetails.dateKey, tag, message })
    );
  };

  return (
    <div className="w-full bg-[#131b2e] border border-slate-700/70 rounded-xl p-3.5 space-y-3 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Calendar size={15} className="text-indigo-300 shrink-0" />
          <span className="text-xs font-bold text-indigo-300 truncate">
            {monthLabel} — Clickable Calendar
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSelectedDayDetails(null);
              setViewDate(new Date(year, month - 1, 1));
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedDayDetails(null);
              setViewDate(new Date(year, month + 1, 1));
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 py-1.5 px-2">
          <p className="text-[10px] text-emerald-300 font-bold">Present</p>
          <p className="text-sm font-black text-emerald-200">{presentCount}</p>
        </div>
        <div className="rounded-lg bg-amber-500/15 border border-amber-500/30 py-1.5 px-2">
          <p className="text-[10px] text-amber-300 font-bold">Late</p>
          <p className="text-sm font-black text-amber-200">{lateCount}</p>
        </div>
        <div className="rounded-lg bg-rose-500/15 border border-rose-500/30 py-1.5 px-2">
          <p className="text-[10px] text-rose-300 font-bold">Absent</p>
          <p className="text-sm font-black text-rose-200">{absentCount}</p>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px]">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dow) => (
          <div key={dow} className="text-slate-400 font-bold py-1">
            {dow}
          </div>
        ))}
        {cells.map((cell, idx) => {
          const isSelected = selectedDayDetails?.dateKey === cell.dateKey && Boolean(cell.day);
          return (
            <button
              key={idx}
              type="button"
              disabled={!cell.day}
              onClick={() => {
                if (!cell.day) return;
                const existing = studentNotesMap.get(cell.dateKey);
                setNoteError("");
                setNoteTag(existing?.tag || "Lack");
                setNoteMessage(existing?.message || "");
                setSelectedDayDetails({
                  dateKey: cell.dateKey,
                  day: cell.day,
                  status: cell.status || "No Record",
                  logs: logsByDate.get(cell.dateKey) || []
                });
              }}
              className={`h-8 w-full rounded-lg border flex flex-col items-center justify-center tabular-nums transition relative ${
                cell.day
                  ? cell.hasNote
                    ? "bg-amber-500/20 text-amber-200 border-amber-400 font-bold hover:border-amber-300 cursor-pointer"
                    : `bg-[#0d1322] text-slate-200 border-slate-700/80 hover:border-indigo-400 cursor-pointer ${
                        isSelected
                          ? "ring-2 ring-indigo-400 border-indigo-300 font-bold text-white"
                          : ""
                      }`
                  : "border-transparent bg-transparent cursor-default"
              }`}
            >
              <span>{cell.day || ""}</span>
              {cell.hasNote && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 mt-0.5" />
              )}
            </button>
          );
        })}
      </div>

      {selectedDayDetails && (
        <div className="bg-[#070b14] border border-indigo-500/30 rounded-lg p-3 text-[11px] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-white">
              {monthLabel} {selectedDayDetails.day} ({selectedDayDetails.dateKey})
            </span>
            <span className="font-bold text-indigo-300">{selectedDayDetails.status}</span>
          </div>

          {selectedDayDetails.logs.length > 0 ? (
            selectedDayDetails.logs.map((lg) => (
              <p key={lg.id} className="text-slate-300">
                Time {lg.type} at <strong>{formatTime(lg.time) || "-----"}</strong> • Status:{" "}
                <strong>{normalizeStrictAttendanceStatus(lg.status)}</strong>
              </p>
            ))
          ) : (
            <p className="text-slate-400">No attendance logs recorded on this date.</p>
          )}

          <div className="pt-2 border-t border-slate-800 space-y-2">
            <p className="font-bold text-amber-300 flex items-center gap-1">
              <StickyNote size={12} />
              <span>Teacher Message / Notes (Lack or Missing Activities)</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {["Lack", "Missing Activities", "Exam"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setNoteTag(preset);
                    setNoteMessage(preset);
                    saveStudentDateNote(preset);
                  }}
                  className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                    noteTag === preset
                      ? "bg-amber-500 text-black"
                      : "bg-slate-800 text-amber-300 hover:bg-slate-700"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={noteMessage}
                onChange={(e) => setNoteMessage(e.target.value)}
                placeholder="Write message or note (e.g., Lack output, Missing activity)..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#131b2e] border border-slate-700 text-white text-[11px]"
              />
              <button
                type="button"
                onClick={() => saveStudentDateNote()}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] cursor-pointer"
              >
                Save &amp; Notify
              </button>
            </div>
            {noteError && <p className="text-rose-400 text-[10px]">{noteError}</p>}
            {activeSavedNote && (
              <p className="text-emerald-300 text-[10px]">
                Saved ({activeSavedNote.tag}): <strong>{activeSavedNote.message}</strong>
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
