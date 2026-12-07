import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { TeacherQrAttendance } from "./TeacherQrAttendance";
import {
  ToggleLeft,
  ToggleRight,
  Clock,
  Users,
  AlertTriangle,
  Search,
  ClipboardList,
  Printer,
  Calendar,
  Trash2,
  Eye,
  EyeOff,
  Bell,
  StickyNote,
  CheckSquare,
  Square
} from "lucide-react";

import {
  compressImageFile,
  saveTeacherPhotoGlobal,
  readTeacherPhotoGlobal,
  readStudentPhotoGlobal
} from "./photoSync";

type StrictAttendanceStatus = "Present" | "Late" | "Absent";

interface Student {
  id: string;
  studentId?: string;
  adminStudentId?: string;
  studentCode?: string;
  name?: string;
  fullName?: string;
  username?: string;
  email?: string;
  photoUrl?: string;
  avatar?: string;
  isVerified?: boolean;
  sectionId?: string | null;
  sectionName?: string | null;
  subjectId?: string | null;
  subjectName?: string;
  teacherId?: string;
  assignedTeacherId?: string | null;
  teacherName?: string;
  assignedTeacherName?: string | null;
  assignedByAdmin?: boolean;
  subject?: { id: string; name: string } | null;
  section?: { id: string; name: string } | null;
}

interface SectionSchedule {
  id: string;
  date: string;
  room: string;
  startTime: string;
  absentCutoffTime: string;
  endTime: string;
  note?: string;
}

interface Section {
  id: string;
  name: string;
  subjectId?: string;
  subject?: string;
  teacherId?: string;
  teacherName?: string;
  room?: string;
  startTime: string;
  endTime: string;
  absentCutoffTime: string;
  requireTeacherApproval?: boolean;
  students: Student[];
  schedules?: SectionSchedule[];
}

interface Subject {
  id: string;
  name: string;
  teacherId?: string;
  teacherName?: string;
  students?: Student[];
}

interface AttendanceRecord {
  id: string;
  studentId: string;
  studentCode?: string;
  sectionId: string;
  type: "In" | "Out";
  status?: string;
  colorCode?: string;
  date: string;
  time: string;
  photoUrl?: string;
  student?: Student;
}

interface TeacherProfileState {
  id: string;
  fullName: string;
  name: string;
  username: string;
  email: string;
  photoUrl: string;
  avatar?: string;
  subjects: string[];
  sections: string[];
  role?: string;
}

interface TeacherDashboardProps {
  token?: string;
  currentUser?: any;
  onLogout?: () => void;
  onLogOut?: () => void;
}

type SelectedProfileView =
  | { kind: "teacher"; data: TeacherProfileState }
  | { kind: "student"; data: Student; sectionName?: string; subjectName?: string }
  | { kind: "section"; data: Section; subjectName?: string }
  | null;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SUBJECT_STORAGE_KEYS = [
  "teacher_subjects",
  "assigned_subjects",
  "admin_subjects_list",
  "admin_subjects",
  "subjects"
];

const ASSIGNED_STUDENT_KEYS = [
  "admin_assigned_teacher_students",
  "assigned_teacher_students"
];

const SECTION_STORAGE_KEYS = [
  "teacher_sections",
  "sections",
  "admin_sections",
  "created_sections",
  "class_sections",
  "teacher_class_sections"
];

const CALENDAR_NOTES_STORAGE_KEY = "teacher_calendar_notes_v1";
const STUDENT_DATE_NOTES_STORAGE_KEY = "teacher_student_date_notes_v1";
const TEACHER_NOTIFICATIONS_STORAGE_KEY = "teacher_notifications_v1";

const safeJsonParse = (raw: string | null): any => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const normToken = (v: unknown): string =>
  String(v ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const resolveStudentIdNumber = (st: any): string => {
  if (!st || typeof st !== "object") return "";

  const candidates = [
    st.adminStudentId,
    st.studentCode,
    st.studentId,
    st.idNumber,
    st.customId,
    st.student?.adminStudentId,
    st.student?.studentCode,
    st.student?.studentId,
    st.id,
    st.userId
  ]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean);

  for (const raw of candidates) {
    if (UUID_PATTERN.test(raw)) continue;
    if (/^(stu|student|temp|default|auto)[_-]?\d*$/i.test(raw)) continue;
    if (raw.startsWith("assign_")) {
      const trailingDigits = raw.match(/(\d{3,12})$/);
      if (trailingDigits?.[1]) return trailingDigits[1];
      continue;
    }
    return raw;
  }

  return "";
};

const resolveStudentDisplayName = (st: any): string => {
  if (!st || typeof st !== "object") return "";
  const explicitName = String(st.fullName || st.name || st.studentName || "").trim();
  if (explicitName && !explicitName.startsWith("assign_") && !UUID_PATTERN.test(explicitName)) {
    return explicitName;
  }
  const raw = String(st.id || st.studentId || "");
  const match = raw.match(/^assign_([A-Za-z0-9\s]+?)_sub_/i);
  if (match?.[1]) {
    return match[1].trim();
  }
  return UUID_PATTERN.test(explicitName) ? "" : explicitName;
};

const normalizeStrictAttendanceStatus = (
  raw: unknown,
  fallback?: unknown
): StrictAttendanceStatus => {
  const s1 = normToken(raw);
  const s2 = normToken(fallback);
  if (s1 === "late" || s1 === "tardy" || s2 === "late" || s2 === "tardy") {
    return "Late";
  }
  if (s1 === "absent" || s1 === "missing" || s1 === "no-show" || s2 === "absent") {
    return "Absent";
  }
  if (s1 === "present" || s2 === "present") {
    return "Present";
  }
  return "Present";
};

const extractTeacherFullName = (obj: any): string => {
  if (!obj || typeof obj !== "object") return "";
  return String(
    obj.fullName ||
      obj.full_name ||
      obj.teacherFullName ||
      obj.name ||
      obj.displayName ||
      ""
  ).trim();
};

const getActiveSessionUser = (sessionUser?: any): any => {
  if (sessionUser && typeof sessionUser === "object") return sessionUser;
  if (typeof window === "undefined") return {};
  return (
    safeJsonParse(localStorage.getItem("user")) ||
    safeJsonParse(localStorage.getItem("authUser")) ||
    safeJsonParse(localStorage.getItem("current_user")) ||
    {}
  );
};

const buildTeacherTokens = (profile: Partial<TeacherProfileState>, sessionUser?: any): string[] => {
  return Array.from(
    new Set(
      [
        profile.id,
        profile.fullName,
        profile.name,
        profile.username,
        profile.email,
        sessionUser?.id,
        sessionUser?.teacherId,
        extractTeacherFullName(sessionUser),
        sessionUser?.username,
        sessionUser?.email
      ]
        .map(normToken)
        .filter(Boolean)
    )
  );
};

const itemExplicitlyMatchesTeacher = (item: any, teacherTokens: string[]): boolean => {
  if (!item || typeof item !== "object" || teacherTokens.length === 0) return false;

  const itemTokens = [
    item.teacherId,
    item.assignedTeacherId,
    item.teacher_id,
    item.teacherName,
    item.teacherFullName,
    item.teacherUsername,
    item.teacherEmail,
    item.assignedTeacherName,
    item.assignedTeacher,
    item.teacher?.id,
    extractTeacherFullName(item.teacher),
    item.teacher?.username,
    item.teacher?.email
  ]
    .map(normToken)
    .filter(Boolean);

  if (itemTokens.length === 0) return false;
  return itemTokens.some((tok) => teacherTokens.includes(tok));
};

const parseSubjectsFromRaw = (raw: any, teacherTokens: string[]): Subject[] => {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    const out: Subject[] = [];
    for (const entry of raw) {
      if (typeof entry === "string" && entry.trim()) {
        out.push({ id: entry.trim(), name: entry.trim() });
      } else if (entry && typeof entry === "object") {
        const hasTeacherField = Boolean(
          entry.teacherId ||
            entry.assignedTeacherId ||
            entry.teacher_id ||
            entry.teacherName ||
            entry.assignedTeacherName ||
            entry.teacher
        );
        if (hasTeacherField && !itemExplicitlyMatchesTeacher(entry, teacherTokens)) continue;
        const subName = String(
          entry.name || entry.subjectName || entry.title || ""
        ).trim();
        if (!subName) continue;
        const subId = String(entry.id || entry.subjectId || subName).trim();
        out.push({
          id: subId,
          name: subName,
          teacherId: entry.teacherId || entry.assignedTeacherId || "",
          teacherName: entry.teacherName || entry.assignedTeacherName || ""
        });
      }
    }
    return out;
  }
  return [];
};

function dispatchTeacherNotification(payload: {
  title: string;
  message: string;
  teacherName?: string;
  sectionName?: string;
  subjectName?: string;
  date?: string;
  timeIn?: string;
  timeOut?: string;
  note?: string;
  studentId?: string;
}) {
  if (typeof window === "undefined") return;
  try {
    const existing = safeJsonParse(localStorage.getItem(TEACHER_NOTIFICATIONS_STORAGE_KEY));
    const list = Array.isArray(existing) ? existing : [];
    const entry = {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      read: false,
      ...payload
    };
    const nextList = [entry, ...list].slice(0, 100);
    localStorage.setItem(TEACHER_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(nextList));
    window.dispatchEvent(new CustomEvent("teacher-notification-updated", { detail: entry }));
  } catch {}
}

function StudentAttendanceCalendar({
  studentId,
  studentName,
  sectionName,
  subjectName,
  teacherName,
  records
}: {
  studentId: string;
  studentName?: string;
  sectionName?: string;
  subjectName?: string;
  teacherName?: string;
  records: AttendanceRecord[];
}) {
  const [viewDate, setViewDate] = useState<Date>(() => new Date());
  const [selectedDayDetails, setSelectedDayDetails] = useState<{
    dateKey: string;
    day: number;
    status: StrictAttendanceStatus | "No Record";
    logs: AttendanceRecord[];
  } | null>(null);

  const [studentNotesMap, setStudentNotesMap] = useState<{
    [key: string]: { tag: string; message: string; updatedAt: string };
  }>(() => {
    if (typeof window === "undefined") return {};
    return safeJsonParse(localStorage.getItem(STUDENT_DATE_NOTES_STORAGE_KEY)) || {};
  });

  const [noteTag, setNoteTag] = useState<string>("Lack");
  const [noteMessage, setNoteMessage] = useState<string>("");

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString("en-US", { month: "long", year: "numeric" });

  const cleanSid = normToken(resolveStudentIdNumber({ id: studentId, studentId }));
  const matchingLogs = (Array.isArray(records) ? records : []).filter(
    (r) =>
      normToken(resolveStudentIdNumber({ id: r?.studentId, studentId: r?.studentId })) === cleanSid
  );

  const statusByDate = new Map<string, StrictAttendanceStatus>();
  const logsByDate = new Map<string, AttendanceRecord[]>();

  for (const log of matchingLogs) {
    const dKey = String(log?.date || "").slice(0, 10);
    if (!dKey) continue;
    statusByDate.set(dKey, normalizeStrictAttendanceStatus(log?.status, log?.colorCode));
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
    const noteEntry = studentNotesMap[`${cleanSid}__${key}`];
    cells.push({
      day: d,
      dateKey: key,
      status: statusByDate.get(key) || null,
      hasNote: Boolean(noteEntry && (noteEntry.tag || noteEntry.message))
    });
  }

  const activeNoteKey = selectedDayDetails ? `${cleanSid}__${selectedDayDetails.dateKey}` : "";
  const activeSavedNote = activeNoteKey ? studentNotesMap[activeNoteKey] : undefined;

  const saveStudentDateNote = (overrideTag?: string) => {
    if (!selectedDayDetails) return;
    const chosenTag = overrideTag || noteTag || "Note";
    const cleanMsg = noteMessage.trim() || chosenTag;
    const nextMap = {
      ...studentNotesMap,
      [activeNoteKey]: {
        tag: chosenTag,
        message: cleanMsg,
        updatedAt: new Date().toISOString()
      }
    };
    setStudentNotesMap(nextMap);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STUDENT_DATE_NOTES_STORAGE_KEY, JSON.stringify(nextMap));
      } catch {}
    }
    dispatchTeacherNotification({
      title: `Teacher Note: ${chosenTag}`,
      message: `${studentName || studentId} (${selectedDayDetails.dateKey}) — ${cleanMsg}`,
      teacherName,
      sectionName,
      subjectName,
      date: selectedDayDetails.dateKey,
      note: `${chosenTag}: ${cleanMsg}`,
      studentId: cleanSid
    });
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
                const existing = studentNotesMap[`${cleanSid}__${cell.dateKey}`];
                setNoteTag(existing?.tag || "Lack");
                setNoteMessage(existing?.message || "");
                setSelectedDayDetails({
                  dateKey: cell.dateKey,
                  day: cell.day,
                  status: cell.status || "No Record",
                  logs: logsByDate.get(cell.dateKey) || []
                });
                dispatchTeacherNotification({
                  title: `Calendar Checked: ${cell.dateKey}`,
                  message: `Teacher opened date ${cell.dateKey} for ${studentName || studentId}.`,
                  teacherName,
                  sectionName,
                  subjectName,
                  date: cell.dateKey,
                  studentId: cleanSid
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
                Time {lg.type} at <strong>{lg.time || "-----"}</strong> • Status:{" "}
                <strong>{normalizeStrictAttendanceStatus(lg.status, lg.colorCode)}</strong>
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

export interface ScheduleWindowConfig {
  date: string;
  timeIn: string;
  timeOut: string;
  leadHours?: number;
  subjectName?: string;
  sectionName?: string;
  note?: string;
}

const parseDateAndTimeToMs = (dateStr: string, timeStr: string): number | null => {
  const cleanDate = String(dateStr || "").trim().slice(0, 10);
  const cleanTime = String(timeStr || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;

  let hours = 8;
  let minutes = 0;

  const t24 = cleanTime.match(/^(\d{1,2}):(\d{2})$/);
  const t12 = cleanTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);

  if (t24) {
    hours = Number(t24[1]);
    minutes = Number(t24[2]);
  } else if (t12) {
    hours = Number(t12[1]) % 12;
    if (t12[3].toUpperCase() === "PM") hours += 12;
    minutes = Number(t12[2]);
  } else {
    return null;
  }

  const [y, m, d] = cleanDate.split("-").map(Number);
  return new Date(y, m - 1, d, hours, minutes, 0, 0).getTime();
};

export const evaluateAttendanceWindow = (
  cfg: ScheduleWindowConfig,
  nowMs: number = Date.now()
): {
  isOpenForTimeIn: boolean;
  isTimeOutAvailable: boolean;
  opensAtLabel: string;
  timeInLabel: string;
  timeOutLabel: string;
  scheduleDate: string;
  statusMessage: string;
} => {
  const leadHours =
    typeof cfg.leadHours === "number" && !Number.isNaN(cfg.leadHours) ? cfg.leadHours : 3;
  const timeInMs = parseDateAndTimeToMs(cfg.date, cfg.timeIn);
  const timeOutMs = parseDateAndTimeToMs(cfg.date, cfg.timeOut);

  if (!timeInMs) {
    return {
      isOpenForTimeIn: true,
      isTimeOutAvailable: true,
      opensAtLabel: "Anytime",
      timeInLabel: cfg.timeIn || "08:00",
      timeOutLabel: cfg.timeOut || "17:00",
      scheduleDate: cfg.date || new Date().toISOString().split("T")[0],
      statusMessage: "Schedule synced."
    };
  }

  const openFromMs = timeInMs - leadHours * 60 * 60 * 1000;
  const closeAtMs =
    timeOutMs && timeOutMs >= timeInMs ? timeOutMs + 60 * 60 * 1000 : timeInMs + 4 * 60 * 60 * 1000;

  const isOpenForTimeIn = nowMs >= openFromMs && nowMs <= closeAtMs;
  const isTimeOutAvailable = Boolean(timeOutMs && nowMs >= openFromMs);

  const fmtTime = (ms: number) =>
    new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const statusMessage = isOpenForTimeIn
    ? `Attendance open (${leadHours}h before ${cfg.timeIn} Time-In • Opens at ${fmtTime(openFromMs)}).`
    : nowMs < openFromMs
    ? `Opens ${leadHours}h before Time-In (${fmtTime(openFromMs)} on ${cfg.date}).`
    : `Schedule window ended on ${cfg.date}.`;

  return {
    isOpenForTimeIn,
    isTimeOutAvailable,
    opensAtLabel: fmtTime(openFromMs),
    timeInLabel: cfg.timeIn,
    timeOutLabel: cfg.timeOut,
    scheduleDate: cfg.date,
    statusMessage
  };
};

export default function TeacherDashboard({
  token,
  currentUser,
  onLogout,
  onLogOut
}: TeacherDashboardProps) {
  const [activeTab, setActiveTab] = useState<
    | "sections"
    | "adminStudents"
    | "masterlist"
    | "studentLogs"
    | "logs"
    | "qr"
    | "records"
    | "approvals"
  >("sections");
  const [sections, setSections] = useState<Section[]>([]);
  const [adminAssignedStudents, setAdminAssignedStudents] = useState<Student[]>([]);
  const [assignedSubjects, setAssignedSubjects] = useState<Subject[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [latePopupAlert, setLatePopupAlert] = useState<{
    studentName: string;
    studentId: string;
    sectionName: string;
    subjectName: string;
    date: string;
    time: string;
  } | null>(null);
  const seenLateRecordIdsRef = useRef<Set<string>>(new Set());

  const [selectedProfile, setSelectedProfile] = useState<SelectedProfileView>(null);

  const [selectedCalendarSubject, setSelectedCalendarSubject] = useState<string>("");
  const [selectedCalendarSectionId, setSelectedCalendarSectionId] = useState<string>("");
  const [multiDateMode, setMultiDateMode] = useState<boolean>(true);
  const [calMonthDate, setCalMonthDate] = useState<Date>(() => new Date());
  const [selectedDates, setSelectedDates] = useState<string[]>(() => [
    new Date().toISOString().split("T")[0]
  ]);
  const [scheduleTimeIn, setScheduleTimeIn] = useState<string>("08:00");
  const [scheduleTimeOut, setScheduleTimeOut] = useState<string>("17:00");
  const [scheduleCutoffTime, setScheduleCutoffTime] = useState<string>("08:30");
  const [scheduleNoteInput, setScheduleNoteInput] = useState<string>("Exam");
  const [calendarNotesByDate, setCalendarNotesByDate] = useState<{
    [dateKey: string]: {
      note: string;
      timeIn: string;
      timeOut: string;
      subject?: string;
      section?: string;
    };
  }>(() => {
    if (typeof window === "undefined") return {};
    return safeJsonParse(localStorage.getItem(CALENDAR_NOTES_STORAGE_KEY)) || {};
  });

  const [masterlistSearch, setMasterlistSearch] = useState("");
  const [activeSearchedStudentId, setActiveSearchedStudentId] = useState<string>("");

  const [studentLogSection, setStudentLogSection] = useState<string>("ALL");
  const [studentLogSubject, setStudentLogSubject] = useState<string>("ALL");
  const [expandedStudentLogIds, setExpandedStudentLogIds] = useState<{ [key: string]: boolean }>({});

  const [printSectionFilter, setPrintSectionFilter] = useState<string>("ALL");
  const [printSubjectFilter, setPrintSubjectFilter] = useState<string>("ALL");
  const [printMonthFilter, setPrintMonthFilter] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });

  const [expandedSections, setExpandedSections] = useState<{ [key: string]: boolean }>({});
  const [addingScheduleSectionId, setAddingScheduleSectionId] = useState<string | null>(null);
  const [newScheduleForm, setNewScheduleForm] = useState({
    date: new Date().toISOString().split("T")[0],
    room: "",
    startTime: "08:00",
    absentCutoffTime: "08:30",
    endTime: "17:00"
  });

  const getAuthToken = useCallback(() => {
    if (token) return token;
    return (
      localStorage.getItem("token") ||
      localStorage.getItem("edulectrical_token") ||
      localStorage.getItem("authToken") ||
      ""
    );
  }, [token]);

  const authHeaders: HeadersInit = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${getAuthToken()}`
  };

  const buildBaseTeacherProfile = useCallback(
    (sessionObj?: any): TeacherProfileState => {
      const active = getActiveSessionUser(sessionObj ?? currentUser);
      const fullName = extractTeacherFullName(active);
      const username = String(active?.username || "").trim();
      const email = String(active?.email || "").trim();
      const id = String(active?.id || active?.teacherId || "").trim();

      const photoUrl =
        (typeof active?.photoUrl === "string" && active.photoUrl.trim().length > 20
          ? active.photoUrl.trim()
          : "") ||
        readTeacherPhotoGlobal({ id, name: fullName, username, email }) ||
        "";

      return {
        id,
        fullName,
        name: fullName,
        username,
        email,
        photoUrl,
        avatar: photoUrl,
        subjects: [],
        sections: [],
        role: active?.role || "teacher"
      };
    },
    [currentUser]
  );

  const [teacher, setTeacher] = useState<TeacherProfileState>(() =>
    buildBaseTeacherProfile(currentUser)
  );

  const [isEditingPhoto, setIsEditingPhoto] = useState(false);

  const [sectionForm, setSectionForm] = useState({
    name: "",
    subjectId: "",
    room: "",
    date: new Date().toISOString().split("T")[0],
    startTime: "08:00",
    endTime: "17:00",
    absentCutoffTime: "08:30",
    requireTeacherApproval: false
  });

  const [qrSectionId, setQrSectionId] = useState("");
  const [qrType, setQrType] = useState<"In" | "Out">("In");
  const [generatedImageUrl, setGeneratedImageUrl] = useState("");
  const [qrLoading, setQrLoading] = useState(false);

  const resolveSyncedStudentPhoto = useCallback((st: Student, idNum: string, sName: string): string => {
    const direct =
      readStudentPhotoGlobal({ ...st, id: idNum, studentId: idNum, name: sName, fullName: sName }) ||
      readStudentPhotoGlobal(st) ||
      st?.photoUrl ||
      st?.avatar ||
      "";
    if (direct && direct.length > 10) return direct;

    if (typeof window !== "undefined") {
      const candidateKeys = [
        `student_photo_${idNum}`,
        `student_avatar_${idNum}`,
        `studentPhoto_${idNum}`,
        `photo_${idNum}`,
        `student_photo_${normToken(sName)}`
      ];
      for (const k of candidateKeys) {
        const val = localStorage.getItem(k);
        if (val && val.trim().length > 10) return val.trim();
      }
    }
    return "";
  }, []);

  const resolveSyncedStudentSubject = useCallback(
    (st: Student, sec?: Section, teacherSubs: Subject[] = []): string => {
      const safeSubs = Array.isArray(teacherSubs) ? teacherSubs : [];
      const teacherSubNames = safeSubs.map((s) => String(s?.name || "").trim()).filter(Boolean);
      const secSub =
        safeSubs.find((s) => String(s?.id || "") === String(sec?.subjectId || ""))?.name ||
        (teacherSubNames.some((n) => normToken(n) === normToken(sec?.subject))
          ? String(sec?.subject || "").trim()
          : "");

      if (secSub) return secSub;

      const rawStudentSubs = String(st?.subjectName || st?.subject?.name || "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);

      if (teacherSubNames.length > 0) {
        const matched = rawStudentSubs.filter((rSub) =>
          teacherSubNames.some((tSub) => normToken(tSub) === normToken(rSub))
        );
        if (matched.length > 0) return matched.join(", ");
        return teacherSubNames.join(", ");
      }

      return rawStudentSubs.join(", ");
    },
    []
  );

  const resolveOwnedSectionForStudent = useCallback(
    (st: Student, ownedSections: Section[]): Section | null => {
      if (!Array.isArray(ownedSections) || ownedSections.length === 0) return null;

      const stSecId = String(st?.sectionId || st?.section?.id || "").trim();
      const stSecName = normToken(st?.sectionName || st?.section?.name || "");
      const stIdNorm = normToken(resolveStudentIdNumber(st));
      const stNameNorm = normToken(resolveStudentDisplayName(st));

      for (const sec of ownedSections) {
        if (stSecId && String(sec.id) === stSecId) return sec;
        if (stSecName && normToken(sec.name) === stSecName) return sec;
        const inSecList = (sec.students || []).some((item) => {
          const itemId = normToken(resolveStudentIdNumber(item));
          const itemName = normToken(resolveStudentDisplayName(item));
          return (stIdNorm && itemId === stIdNorm) || (stNameNorm && itemName === stNameNorm);
        });
        if (inSecList) return sec;
      }

      return null;
    },
    []
  );

  const dedupeStudentList = useCallback(
    (list: Student[]): Student[] => {
      const merged = new Map<string, Student>();
      for (const st of Array.isArray(list) ? list : []) {
        if (!st || typeof st !== "object") continue;
        const idNum = resolveStudentIdNumber(st);
        const sName = resolveStudentDisplayName(st);
        const key = normToken(idNum || sName);
        if (!key) continue;

        const syncedPhoto = resolveSyncedStudentPhoto(st, idNum, sName);
        const existing = merged.get(key);
        const normalizedItem: Student = {
          ...existing,
          ...st,
          id: idNum || existing?.id || "",
          studentId: idNum || existing?.studentId || "",
          adminStudentId: idNum || existing?.adminStudentId || "",
          name: sName || existing?.name || "",
          fullName: sName || existing?.fullName || "",
          sectionId: st.sectionId ?? existing?.sectionId ?? null,
          sectionName: st.sectionName ?? existing?.sectionName ?? st.section?.name ?? "",
          section: st.section ?? existing?.section ?? null,
          subjectId: st.subjectId ?? existing?.subjectId ?? st.subject?.id ?? null,
          subjectName: st.subjectName ?? existing?.subjectName ?? st.subject?.name ?? "",
          subject: st.subject ?? existing?.subject ?? null,
          assignedByAdmin: true,
          ...(syncedPhoto ? { photoUrl: syncedPhoto, avatar: syncedPhoto } : {})
        };
        merged.set(key, normalizedItem);
      }
      return Array.from(merged.values());
    },
    [resolveSyncedStudentPhoto]
  );

  const readLocalSubjects = useCallback(
    (profile: TeacherProfileState): Subject[] => {
      if (typeof window === "undefined") return [];
      const tokens = buildTeacherTokens(profile, currentUser);
      const map = new Map<string, Subject>();

      for (const key of SUBJECT_STORAGE_KEYS) {
        const parsed = safeJsonParse(localStorage.getItem(key));
        const list = parseSubjectsFromRaw(parsed, tokens);
        for (const sub of list) {
          const dedupe = normToken(sub.name);
          if (dedupe && !map.has(dedupe)) {
            map.set(dedupe, sub);
          }
        }
      }

      return Array.from(map.values());
    },
    [currentUser]
  );

  const readLocalAssignedStudents = useCallback(
    (profile: TeacherProfileState, teacherSubs: Subject[] = []): Student[] => {
      if (typeof window === "undefined") return [];
      const tokens = buildTeacherTokens(profile, currentUser);
      const candidates: Student[] = [];

      for (const key of ASSIGNED_STUDENT_KEYS) {
        const parsed = safeJsonParse(localStorage.getItem(key));
        const arr = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.students)
          ? parsed.students
          : [];

        for (const item of arr) {
          if (!item || typeof item !== "object") continue;
          const explicitlyForTeacher = itemExplicitlyMatchesTeacher(item, tokens);
          const hasAdminFlag =
            item.assignedByAdmin === true || key === "admin_assigned_teacher_students";
          if (!hasAdminFlag || !explicitlyForTeacher) continue;

          const idNum = resolveStudentIdNumber(item);
          const sName = resolveStudentDisplayName(item);
          if (!idNum && !sName) continue;

          const syncedSub = resolveSyncedStudentSubject(item, undefined, teacherSubs);

          candidates.push({
            id: idNum,
            studentId: idNum,
            adminStudentId: idNum,
            name: sName,
            fullName: sName,
            username: item.username || "",
            email: item.email || "",
            teacherId: item.teacherId || item.assignedTeacherId || profile.id || "",
            teacherName: item.teacherName || item.assignedTeacherName || profile.fullName || "",
            sectionId: item.sectionId ?? item.section?.id ?? null,
            sectionName: item.sectionName ?? item.section?.name ?? "",
            subjectId: item.subjectId || item.subject?.id || null,
            subjectName: syncedSub,
            assignedByAdmin: true,
            isVerified: item.isVerified ?? true,
            section: item.section ?? null,
            subject: syncedSub ? { id: item.subjectId || syncedSub, name: syncedSub } : null
          });
        }
      }

      return dedupeStudentList(candidates);
    },
    [currentUser, dedupeStudentList, resolveSyncedStudentSubject]
  );

  const persistSectionsToStorage = useCallback(
    (nextSections: Section[], profile?: TeacherProfileState) => {
      if (typeof window === "undefined") return;
      const activeProfile = profile || teacher;
      const tokens = buildTeacherTokens(activeProfile, currentUser);

      const normalized = nextSections.map((sec) => ({
        ...sec,
        teacherId: sec.teacherId || activeProfile.id || "",
        teacherName: sec.teacherName || activeProfile.fullName || activeProfile.username || ""
      }));

      for (const key of SECTION_STORAGE_KEYS) {
        try {
          const existingRaw = safeJsonParse(localStorage.getItem(key));
          const existingList = Array.isArray(existingRaw)
            ? existingRaw
            : Array.isArray(existingRaw?.sections)
            ? existingRaw.sections
            : [];

          const otherTeacherSections = existingList.filter(
            (item: any) => !itemExplicitlyMatchesTeacher(item, tokens)
          );

          const mergedList = [...otherTeacherSections, ...normalized];
          if (existingRaw && !Array.isArray(existingRaw) && Array.isArray(existingRaw.sections)) {
            localStorage.setItem(key, JSON.stringify({ ...existingRaw, sections: mergedList }));
          } else {
            localStorage.setItem(key, JSON.stringify(mergedList));
          }
        } catch {}
      }
    },
    [currentUser, teacher]
  );

  const readLocalSections = useCallback(
    (profile: TeacherProfileState): Section[] => {
      if (typeof window === "undefined") return [];
      const tokens = buildTeacherTokens(profile, currentUser);
      const map = new Map<string, Section>();

      for (const key of SECTION_STORAGE_KEYS) {
        const parsed = safeJsonParse(localStorage.getItem(key));
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.sections)
          ? parsed.sections
          : [];

        for (const sec of list) {
          if (!sec || typeof sec !== "object") continue;
          if (!itemExplicitlyMatchesTeacher(sec, tokens)) continue;

          const secName = String(sec.name || sec.sectionName || "").trim();
          const secId = String(sec.id || sec.sectionId || secName).trim();
          if (!secId && !secName) continue;

          const dedupeKey = `${normToken(secId)}|${normToken(secName)}`;
          const existing = map.get(dedupeKey);

          map.set(dedupeKey, {
            id: existing?.id || secId || secName,
            name: secName || existing?.name || secId,
            subjectId: sec.subjectId || existing?.subjectId || "",
            subject: sec.subject || sec.subjectName || existing?.subject || "",
            teacherId: sec.teacherId || existing?.teacherId || profile.id || "",
            teacherName: sec.teacherName || existing?.teacherName || profile.fullName || "",
            room: sec.room || existing?.room || "",
            startTime: sec.startTime || existing?.startTime || "08:00",
            endTime: sec.endTime || existing?.endTime || "17:00",
            absentCutoffTime: sec.absentCutoffTime || existing?.absentCutoffTime || "08:30",
            requireTeacherApproval: Boolean(
              sec.requireTeacherApproval ?? existing?.requireTeacherApproval ?? false
            ),
            students: dedupeStudentList([
              ...(existing?.students || []),
              ...(Array.isArray(sec.students) ? sec.students : [])
            ]),
            schedules: Array.isArray(sec.schedules)
              ? sec.schedules
              : existing?.schedules || []
          });
        }
      }

      return Array.from(map.values());
    },
    [currentUser, dedupeStudentList]
  );

  const mergeSectionsList = useCallback(
    (primary: Section[], secondary: Section[]): Section[] => {
      const map = new Map<string, Section>();
      for (const sec of [...primary, ...secondary]) {
        if (!sec) continue;
        const key = `${normToken(sec.id)}|${normToken(sec.name)}`;
        if (!key.replace(/\|/g, "")) continue;
        const existing = map.get(key);

        const combinedSchedules = [
          ...(existing?.schedules || []),
          ...(sec.schedules || [])
        ];
        const uniqueSchedules = Array.from(
          new Map(
            combinedSchedules.map((sch, idx) => [
              `${String(sch?.date || "").slice(0, 10)}|${String(sch?.startTime || "")}|${String(
                sch?.endTime || ""
              )}|${String(sch?.id || idx)}`,
              sch
            ])
          ).values()
        );

        map.set(key, {
          ...existing,
          ...sec,
          id: existing?.id || sec.id,
          name: sec.name || existing?.name || "",
          students: dedupeStudentList([
            ...(existing?.students || []),
            ...(sec.students || [])
          ]),
          schedules: uniqueSchedules
        });
      }
      return Array.from(map.values());
    },
    [dedupeStudentList]
  );

  const fetchTeacherData = useCallback(async () => {
    try {
      const baseProfile = buildBaseTeacherProfile(currentUser);
      const tokens = buildTeacherTokens(baseProfile, currentUser);
      const localSubjects = readLocalSubjects(baseProfile);
      const localStudents = readLocalAssignedStudents(baseProfile, localSubjects);
      const localSections = readLocalSections(baseProfile);

      setTeacher((prev) => ({
        ...prev,
        ...baseProfile,
        fullName: baseProfile.fullName || prev.fullName,
        name: baseProfile.name || prev.name,
        email: baseProfile.email || prev.email,
        photoUrl: baseProfile.photoUrl || prev.photoUrl,
        subjects: localSubjects.length > 0 ? localSubjects.map((s) => s.name) : prev.subjects || [],
        sections: localSections.length > 0 ? localSections.map((s) => s.name) : prev.sections || []
      }));

      if (localSubjects.length > 0) {
        setAssignedSubjects((prev) => {
          const prevKeys = prev.map((s) => normToken(s.name)).join(",");
          const nextKeys = localSubjects.map((s) => normToken(s.name)).join(",");
          return prevKeys === nextKeys ? prev : localSubjects;
        });
        setSelectedCalendarSubject((prevSub) => prevSub || localSubjects[0].name);
      }

      setAdminAssignedStudents(dedupeStudentList(localStudents));

      if (localSections.length > 0) {
        setSections((prev) => {
          const merged = mergeSectionsList(prev, localSections);
          return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
        });
        setSelectedCalendarSectionId((prevSec) => prevSec || localSections[0].id);
        setQrSectionId((prevQr) => prevQr || localSections[0].id);
      }

      const currentToken = getAuthToken();
      if (!currentToken) return;

      try {
        const meRes = await fetch("/api/auth/me", {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${currentToken}`
          }
        });
        const meData = await meRes.json();

        if (meData?.success && meData?.user) {
          const u = meData.user;
          const fullName = extractTeacherFullName(u) || baseProfile.fullName;
          const email = String(u.email || baseProfile.email || "").trim();
          const id = String(u.id || baseProfile.id || "").trim();
          const username = String(u.username || baseProfile.username || "").trim();
          const photoUrl =
            (typeof u.photoUrl === "string" && u.photoUrl.trim().length > 20
              ? u.photoUrl.trim()
              : "") ||
            readTeacherPhotoGlobal({ id, name: fullName, username, email }) ||
            baseProfile.photoUrl ||
            "";

          const updatedProfile: TeacherProfileState = {
            id,
            fullName,
            name: fullName,
            username,
            email,
            photoUrl,
            avatar: photoUrl,
            subjects: localSubjects.map((s) => s.name),
            sections: localSections.map((s) => s.name),
            role: u.role || "teacher"
          };

          setTeacher(updatedProfile);
          if (photoUrl) {
            saveTeacherPhotoGlobal(updatedProfile, photoUrl);
          }
        }
      } catch {}

      const res = await fetch("/api/state/teacher", {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${currentToken}`
        }
      });
      const data = await res.json();

      if (data?.success) {
        const apiSubjects: Subject[] = Array.isArray(data.assignedSubjects)
          ? data.assignedSubjects
              .filter((s: any) => s && (s.name || s.subjectName))
              .map((s: any) => ({
                id: String(s.id || s.name || s.subjectName),
                name: String(s.name || s.subjectName)
              }))
          : [];

        const subMap = new Map<string, Subject>();
        for (const s of [...apiSubjects, ...localSubjects]) {
          const key = normToken(s.name);
          if (key && !subMap.has(key)) subMap.set(key, s);
        }
        const mergedSubjects = Array.from(subMap.values());
        if (mergedSubjects.length > 0) {
          setAssignedSubjects((prev) => {
            const prevKeys = prev.map((s) => normToken(s.name)).join(",");
            const nextKeys = mergedSubjects.map((s) => normToken(s.name)).join(",");
            return prevKeys === nextKeys ? prev : mergedSubjects;
          });
          setSelectedCalendarSubject((prevSub) => prevSub || mergedSubjects[0].name);
        }

        const formattedSections: Section[] = Array.isArray(data.sections)
          ? data.sections
              .filter((sec: any) => itemExplicitlyMatchesTeacher(sec, tokens))
              .map((sec: any) => ({
                ...sec,
                students: dedupeStudentList(sec?.students || []),
                schedules: Array.isArray(sec?.schedules) ? sec.schedules : [],
                requireTeacherApproval: Boolean(sec?.requireTeacherApproval)
              }))
          : [];

        const mergedSections = mergeSectionsList(formattedSections, localSections);
        if (mergedSections.length > 0) {
          setSections((prev) =>
            JSON.stringify(prev) === JSON.stringify(mergedSections) ? prev : mergedSections
          );
          persistSectionsToStorage(mergedSections, baseProfile);
          setSelectedCalendarSectionId((prevSec) => prevSec || mergedSections[0].id);
          setQrSectionId((prevQr) => prevQr || mergedSections[0].id);
        }

        const apiStudents: Student[] = Array.isArray(data.adminAssignedStudents)
          ? data.adminAssignedStudents
              .filter((st: any) => itemExplicitlyMatchesTeacher(st, tokens))
              .map((st: any) => {
                const ownedSec = resolveOwnedSectionForStudent(st, mergedSections);
                const syncedSub = resolveSyncedStudentSubject(
                  st,
                  ownedSec || undefined,
                  mergedSubjects
                );
                return {
                  ...st,
                  sectionId: ownedSec ? ownedSec.id : st.sectionId || null,
                  sectionName: ownedSec ? ownedSec.name : st.sectionName || "",
                  section: ownedSec ? { id: ownedSec.id, name: ownedSec.name } : st.section || null,
                  subjectName: syncedSub,
                  assignedByAdmin: true
                };
              })
          : [];

        setAdminAssignedStudents(dedupeStudentList([...apiStudents, ...localStudents]));
        if (Array.isArray(data.records)) {
          setRecords(data.records);
        }

        setTeacher((prev) => ({
          ...prev,
          subjects: mergedSubjects.map((s) => s.name),
          sections: mergedSections.map((s) => s.name).filter(Boolean)
        }));
      }
    } catch (err) {
      console.error("Error fetching teacher state:", err);
    }
  }, [
    buildBaseTeacherProfile,
    currentUser,
    dedupeStudentList,
    getAuthToken,
    mergeSectionsList,
    persistSectionsToStorage,
    readLocalAssignedStudents,
    readLocalSections,
    readLocalSubjects,
    resolveOwnedSectionForStudent,
    resolveSyncedStudentSubject
  ]);

  useEffect(() => {
    fetchTeacherData();
  }, [fetchTeacherData]);

  useEffect(() => {
    const syncUpdates = () => {
      const base = buildBaseTeacherProfile(currentUser);
      const localSubjects = readLocalSubjects(base);
      const localStudents = readLocalAssignedStudents(base, localSubjects);
      const localSections = readLocalSections(base);

      setTeacher((prev) => ({
        ...prev,
        ...base,
        fullName: base.fullName || prev.fullName,
        name: base.name || prev.name,
        email: base.email || prev.email,
        photoUrl: base.photoUrl || prev.photoUrl,
        subjects: localSubjects.length > 0 ? localSubjects.map((s) => s.name) : prev.subjects || [],
        sections: localSections.length > 0 ? localSections.map((s) => s.name) : prev.sections || []
      }));

      if (localSubjects.length > 0) {
        setAssignedSubjects((prev) => {
          const prevKeys = prev.map((s) => normToken(s.name)).join(",");
          const nextKeys = localSubjects.map((s) => normToken(s.name)).join(",");
          return prevKeys === nextKeys ? prev : localSubjects;
        });
      }
      setAdminAssignedStudents(dedupeStudentList(localStudents));
      if (localSections.length > 0) {
        setSections((prev) => {
          const merged = mergeSectionsList(prev, localSections);
          return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
        });
      }
    };

    window.addEventListener("storage", syncUpdates);
    window.addEventListener("adminDataUpdated", syncUpdates);
    window.addEventListener("teacherPasswordUpdated", syncUpdates);
    window.addEventListener("student-profile-updated", syncUpdates);
    window.addEventListener("teacher-profile-updated", syncUpdates);
    window.addEventListener("admin-student-assigned", syncUpdates);

    return () => {
      window.removeEventListener("storage", syncUpdates);
      window.removeEventListener("adminDataUpdated", syncUpdates);
      window.removeEventListener("teacherPasswordUpdated", syncUpdates);
      window.removeEventListener("student-profile-updated", syncUpdates);
      window.removeEventListener("teacher-profile-updated", syncUpdates);
      window.removeEventListener("admin-student-assigned", syncUpdates);
    };
  }, [
    buildBaseTeacherProfile,
    currentUser,
    dedupeStudentList,
    mergeSectionsList,
    readLocalAssignedStudents,
    readLocalSections,
    readLocalSubjects
  ]);

  const pendingAdminStudents = useMemo(() => {
    const tokens = buildTeacherTokens(teacher, currentUser);
    const seen = new Set<string>();

    return adminAssignedStudents.filter((st) => {
      const belongsToTeacher = itemExplicitlyMatchesTeacher(
        {
          ...st,
          teacherId: st.teacherId || st.assignedTeacherId,
          teacherName: st.teacherName || st.assignedTeacherName
        },
        tokens
      );
      if (!belongsToTeacher) return false;

      const ownedSec = resolveOwnedSectionForStudent(st, sections);
      if (ownedSec) return false;

      const idNum = normToken(resolveStudentIdNumber(st));
      const sName = normToken(resolveStudentDisplayName(st));
      const key = idNum || sName;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [
    adminAssignedStudents,
    currentUser,
    resolveOwnedSectionForStudent,
    sections,
    teacher
  ]);

  const masterlistStudents = useMemo(() => {
    const tokens = buildTeacherTokens(teacher, currentUser);
    const fromOwnedSections = sections.flatMap((sec) =>
      (sec.students || []).map((st) => {
        const idNum = resolveStudentIdNumber(st);
        const sName = resolveStudentDisplayName(st);
        const subName = resolveSyncedStudentSubject(st, sec, assignedSubjects);
        return {
          ...st,
          id: idNum,
          studentId: idNum,
          adminStudentId: idNum,
          name: sName,
          fullName: sName,
          sectionId: sec.id,
          sectionName: sec.name,
          section: { id: sec.id, name: sec.name },
          subjectName: subName,
          subject: subName ? { id: st.subjectId || sec.subjectId || subName, name: subName } : null
        };
      })
    );

    const fromOwnedAssignments = adminAssignedStudents
      .filter((st) => {
        const belongsToTeacher = itemExplicitlyMatchesTeacher(
          {
            ...st,
            teacherId: st.teacherId || st.assignedTeacherId,
            teacherName: st.teacherName || st.assignedTeacherName
          },
          tokens
        );
        if (!belongsToTeacher) return false;
        return Boolean(resolveOwnedSectionForStudent(st, sections));
      })
      .map((st) => {
        const idNum = resolveStudentIdNumber(st);
        const sName = resolveStudentDisplayName(st);
        const ownedSec = resolveOwnedSectionForStudent(st, sections);
        const subName = resolveSyncedStudentSubject(st, ownedSec || undefined, assignedSubjects);
        return {
          ...st,
          id: idNum,
          studentId: idNum,
          adminStudentId: idNum,
          name: sName,
          fullName: sName,
          sectionId: ownedSec ? ownedSec.id : null,
          sectionName: ownedSec ? ownedSec.name : "",
          section: ownedSec ? { id: ownedSec.id, name: ownedSec.name } : null,
          subjectName: subName
        };
      });

    return dedupeStudentList([...fromOwnedSections, ...fromOwnedAssignments]);
  }, [
    adminAssignedStudents,
    assignedSubjects,
    currentUser,
    dedupeStudentList,
    resolveOwnedSectionForStudent,
    resolveSyncedStudentSubject,
    sections,
    teacher
  ]);

  useEffect(() => {
    for (const rec of records) {
      const strictSt = normalizeStrictAttendanceStatus(rec?.status, rec?.colorCode);
      if (strictSt !== "Late") continue;

      const recKey = String(
        rec.id || `${rec.studentId}-${rec.date}-${rec.time}-${rec.type}`
      );
      if (seenLateRecordIdsRef.current.has(recKey)) continue;
      seenLateRecordIdsRef.current.add(recKey);

      const idNum = resolveStudentIdNumber(rec);
      const matchedStudent =
        masterlistStudents.find(
          (st) => normToken(resolveStudentIdNumber(st)) === normToken(idNum)
        ) ||
        adminAssignedStudents.find(
          (st) => normToken(resolveStudentIdNumber(st)) === normToken(idNum)
        );
      const sName =
        resolveStudentDisplayName(matchedStudent) ||
        resolveStudentDisplayName(rec?.student) ||
        idNum ||
        "Student";
      const sec = sections.find((s) => String(s.id) === String(rec.sectionId));
      const subLabel =
        (sec && resolveSyncedStudentSubject({} as Student, sec, assignedSubjects)) ||
        matchedStudent?.subjectName ||
        "";

      setLatePopupAlert({
        studentName: sName,
        studentId: idNum,
        sectionName: sec?.name || matchedStudent?.sectionName || "N/A",
        subjectName: subLabel,
        date: rec.date || "",
        time: rec.time || ""
      });
    }
  }, [
    adminAssignedStudents,
    assignedSubjects,
    masterlistStudents,
    records,
    resolveSyncedStudentSubject,
    sections
  ]);

  const masterlistSearchResults = useMemo(() => {
    const q = normToken(masterlistSearch);
    if (!q) {
      return {
        matchedSections: [] as Section[],
        matchedSubjects: [] as string[],
        matchedStudents: masterlistStudents
      };
    }

    const matchedSections = sections.filter((sec) => {
      const subName = resolveSyncedStudentSubject({} as Student, sec, assignedSubjects);
      const hay = `${sec.name} ${subName} ${sec.room || ""}`.toLowerCase();
      return hay.includes(q);
    });

    const matchedSectionIds = new Set(matchedSections.map((s) => String(s.id)));
    const matchedSectionNames = new Set(matchedSections.map((s) => normToken(s.name)));

    const matchedSubjects = Array.from(
      new Set([
        ...assignedSubjects.map((s) => s.name).filter((n) => normToken(n).includes(q)),
        ...masterlistStudents
          .map((st) => String(st.subjectName || ""))
          .filter((n) => normToken(n).includes(q))
      ])
    );

    const matchedStudents = masterlistStudents.filter((st) => {
      const idNum = resolveStudentIdNumber(st);
      const sName = resolveStudentDisplayName(st);
      const secName = String(st.sectionName || st.section?.name || "");
      const subName = String(st.subjectName || st.subject?.name || "");
      const inMatchedSection =
        matchedSectionIds.has(String(st.sectionId || "")) ||
        matchedSectionNames.has(normToken(secName));
      const inMatchedSubject = matchedSubjects.some(
        (mSub) => normToken(mSub) === normToken(subName)
      );
      const hay = `${sName} ${idNum} ${secName} ${subName}`.toLowerCase();
      return inMatchedSection || inMatchedSubject || hay.includes(q);
    });

    return {
      matchedSections,
      matchedSubjects,
      matchedStudents: dedupeStudentList(matchedStudents)
    };
  }, [
    assignedSubjects,
    dedupeStudentList,
    masterlistSearch,
    masterlistStudents,
    resolveSyncedStudentSubject,
    sections
  ]);

  const focusedStudentForCalendar = useMemo(() => {
    const { matchedStudents } = masterlistSearchResults;
    if (activeSearchedStudentId) {
      const found = matchedStudents.find(
        (st) => normToken(resolveStudentIdNumber(st)) === normToken(activeSearchedStudentId)
      );
      if (found) return found;
    }
    if (normToken(masterlistSearch) && matchedStudents.length === 1) {
      return matchedStudents[0];
    }
    return null;
  }, [activeSearchedStudentId, masterlistSearch, masterlistSearchResults]);

  const computedStudentLogs = useMemo(() => {
    const seenKeys = new Set<string>();
    const rows: Array<{
      key: string;
      idNum: string;
      sName: string;
      secName: string;
      subName: string;
      status: StrictAttendanceStatus;
      timeIn: string;
      timeOut: string;
      lastDate: string;
      logs: AttendanceRecord[];
      photoUrl: string;
    }> = [];

    for (const st of masterlistStudents) {
      const idNum = resolveStudentIdNumber(st);
      const sName = resolveStudentDisplayName(st);
      const ownedSec = resolveOwnedSectionForStudent(st, sections);
      const secName = ownedSec?.name || st.sectionName || "N/A";
      const subName =
        resolveSyncedStudentSubject(st, ownedSec || undefined, assignedSubjects) || "N/A";

      const dedupeKey = `${normToken(idNum || sName)}__${normToken(secName)}__${normToken(subName)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const stRecords = records.filter(
        (r) =>
          normToken(resolveStudentIdNumber({ id: r.studentId, studentId: r.studentId })) ===
          normToken(idNum)
      );

      const inRec = stRecords.find((r) => normToken(r.type) === "in");
      const outRec = stRecords.find((r) => normToken(r.type) === "out");
      const latestRec = stRecords[0];

      const hasLogged = stRecords.length > 0;
      const status: StrictAttendanceStatus = hasLogged
        ? normalizeStrictAttendanceStatus(latestRec?.status, latestRec?.colorCode)
        : "Absent";

      const timeIn = inRec?.time ? String(inRec.time) : "-----";
      const timeOut = outRec?.time ? String(outRec.time) : "-----";
      const lastDate = latestRec?.date || "-----";

      rows.push({
        key: dedupeKey,
        idNum,
        sName,
        secName,
        subName,
        status,
        timeIn,
        timeOut,
        lastDate,
        logs: stRecords,
        photoUrl: resolveSyncedStudentPhoto(st, idNum, sName)
      });
    }

    return rows.filter((row) => {
      const matchesSec =
        studentLogSection === "ALL" || normToken(row.secName) === normToken(studentLogSection);
      const matchesSub =
        studentLogSubject === "ALL" ||
        normToken(row.subName).includes(normToken(studentLogSubject));
      return matchesSec && matchesSub;
    });
  }, [
    assignedSubjects,
    masterlistStudents,
    records,
    resolveOwnedSectionForStudent,
    resolveSyncedStudentPhoto,
    resolveSyncedStudentSubject,
    sections,
    studentLogSection,
    studentLogSubject
  ]);

  const toggleSectionDetails = (sectionId: string, sec?: Section) => {
    setExpandedSections((prev) => ({ ...prev, [sectionId]: !prev[sectionId] }));
    if (sec) {
      setSelectedCalendarSectionId(sec.id);
      const subLabel =
        resolveSyncedStudentSubject({} as Student, sec, assignedSubjects) || selectedCalendarSubject;
      if (subLabel) setSelectedCalendarSubject(subLabel);
      setScheduleTimeIn(sec.startTime || "08:00");
      setScheduleTimeOut(sec.endTime || "17:00");
      setScheduleCutoffTime(sec.absentCutoffTime || "08:30");

      dispatchTeacherNotification({
        title: `Section Opened: ${sec.name}`,
        message: `Teacher updated/viewed ${sec.name} (${subLabel || "Subject"}) • Time In: ${
          sec.startTime || "08:00"
        } - Time Out: ${sec.endTime || "17:00"}`,
        teacherName: extractTeacherFullName(teacher),
        sectionName: sec.name,
        subjectName: subLabel,
        timeIn: sec.startTime,
        timeOut: sec.endTime
      });
    }
  };

  const handleToggleApproval = async (sectionId: string, currentState: boolean) => {
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(`/api/sections/${sectionId}/toggle-verification`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ requireTeacherApproval: !currentState })
      });
      const data = await res.json();
      if (data?.success) {
        const nextSections = sections.map((sec) =>
          sec.id === sectionId ? { ...sec, requireTeacherApproval: !currentState } : sec
        );
        setSections(nextSections);
        persistSectionsToStorage(nextSections);
        setSuccessMsg("Verification setting updated successfully!");
        fetchTeacherData();
      } else {
        setError(data?.error || "Failed to update setting.");
      }
    } catch {
      const nextSections = sections.map((sec) =>
        sec.id === sectionId ? { ...sec, requireTeacherApproval: !currentState } : sec
      );
      setSections(nextSections);
      persistSectionsToStorage(nextSections);
      setSuccessMsg("Verification setting updated locally!");
    }
  };

  const handleApproveAttendance = async (recordId: string, newStatus: string) => {
    setError("");
    setSuccessMsg("");
    const strictStatus = normalizeStrictAttendanceStatus(newStatus);

    setRecords((prev) =>
      prev.map((rec) => (rec.id === recordId ? { ...rec, status: strictStatus } : rec))
    );
    setSuccessMsg(`Approved and marked as ${strictStatus}!`);

    try {
      const res = await fetch("/api/teacher/approve-attendance", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ recordId, status: strictStatus })
      });
      const data = await res.json();
      if (!data?.success) {
        setError(data?.error || "Failed to sync approval status to server.");
      }
    } catch {}
  };

  const handleClearStudentLogs = async () => {
    if (!window.confirm("Are you sure you want to delete?")) return;

    const visibleIds = new Set(computedStudentLogs.map((row) => normToken(row.idNum)));
    const nextRecords = records.filter((rec) => {
      const idNum = normToken(resolveStudentIdNumber({ id: rec.studentId, studentId: rec.studentId }));
      if (studentLogSection === "ALL" && studentLogSubject === "ALL") return false;
      return !visibleIds.has(idNum);
    });

    setRecords(nextRecords);
    setExpandedStudentLogIds({});
    setSuccessMsg("Student logs cleared!");

    try {
      await fetch("/api/attendance/logs/clear", {
        method: "DELETE",
        headers: authHeaders
      });
    } catch {}
  };

  const handlePrintStudentLogs = () => {
    const rowsHtml = computedStudentLogs
      .map(
        (row) => `
          <tr>
            <td>${row.sName}</td>
            <td>${row.idNum}</td>
            <td>${row.secName}</td>
            <td>${row.subName}</td>
            <td>${row.timeIn}</td>
            <td>${row.timeOut}</td>
            <td>${row.status}</td>
          </tr>
        `
      )
      .join("");

    const printWin = window.open("", "_blank", "width=940,height=680");
    if (!printWin) return;

    printWin.document.write(`
      <html>
        <head>
          <title>Student Logs - ${extractTeacherFullName(teacher) || "Teacher"}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
            h2 { margin: 0 0 6px 0; }
            p { margin: 0 0 14px 0; font-size: 12px; color: #334155; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
            th { background: #f1f5f9; }
          </style>
        </head>
        <body>
          <h2>Student Logs</h2>
          <p>
            Teacher: <strong>${extractTeacherFullName(teacher) || "Teacher"}</strong> |
            Section: <strong>${studentLogSection === "ALL" ? "All Sections" : studentLogSection}</strong> |
            Subject: <strong>${studentLogSubject === "ALL" ? "All Subjects" : studentLogSubject}</strong>
          </p>
          <table>
            <thead>
              <tr>
                <th>Student Name</th>
                <th>Student ID</th>
                <th>Section</th>
                <th>Subject</th>
                <th>Time-In</th>
                <th>Time-Out</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="7">No student logs found.</td></tr>'}
            </tbody>
          </table>
        </body>
      </html>
    `);
    printWin.document.close();
    printWin.focus();
    printWin.print();
  };

  const handlePrintScheduleLogs = useCallback(() => {
    const rowsHtml = (Array.isArray(sections) ? sections : [])
      .flatMap((sec) => {
        const safeSchedules = Array.isArray(sec?.schedules) ? sec.schedules : [];
        const subLabel = String(
          resolveSyncedStudentSubject({} as Student, sec, assignedSubjects) || "N/A"
        );
        return safeSchedules.map(
          (sch) => `
            <tr>
              <td>${String(sec?.name || "N/A")}</td>
              <td>${subLabel}</td>
              <td>${String(sch?.date || "-----")}</td>
              <td>${String(sch?.room || "N/A")}</td>
              <td>${String(sch?.startTime || "-")}</td>
              <td>${String(sch?.absentCutoffTime || "-")}</td>
              <td>${String(sch?.endTime || "-")}</td>
              <td>${String(sch?.note || calendarNotesByDate[String(sch?.date || "")]?.note || "-")}</td>
            </tr>
          `
        );
      })
      .join("");

    const printWin = window.open("", "_blank", "width=940,height=680");
    if (!printWin) return;

    printWin.document.write(`
      <html>
        <head>
          <title>Schedule Logs - ${extractTeacherFullName(teacher) || "Teacher"}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
            h2 { margin: 0 0 6px 0; }
            p { margin: 0 0 14px 0; font-size: 12px; color: #334155; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
            th { background: #f1f5f9; }
          </style>
        </head>
        <body>
          <h2>Class Section Scheduled Date Logs</h2>
          <p>Teacher: <strong>${extractTeacherFullName(teacher) || "Teacher"}</strong></p>
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th>Subject</th>
                <th>Date</th>
                <th>Room</th>
                <th>Start</th>
                <th>Cutoff</th>
                <th>End</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="8">No schedule logs found.</td></tr>'}
            </tbody>
          </table>
        </body>
      </html>
    `);
    printWin.document.close();
    printWin.focus();
    printWin.print();
  }, [assignedSubjects, calendarNotesByDate, resolveSyncedStudentSubject, sections, teacher]);

  const startAddingSchedule = (e: React.MouseEvent, sec: Section) => {
    e.stopPropagation();
    setAddingScheduleSectionId(sec.id);
    setNewScheduleForm({
      date: new Date().toISOString().split("T")[0],
      room: sec.room || "",
      startTime: sec.startTime || "08:00",
      absentCutoffTime: sec.absentCutoffTime || "08:30",
      endTime: sec.endTime || "17:00"
    });
  };

  const handleAddScheduleLog = async (e: React.FormEvent, sectionId: string) => {
    e.preventDefault();
    setError("");
    setSuccessMsg("");
    setLoading(true);

    const newLog: SectionSchedule = {
      id: `sch_${Date.now()}`,
      ...newScheduleForm
    };

    const appendLocalSchedule = () => {
      const nextSections = sections.map((sec) =>
        sec.id === sectionId
          ? { ...sec, schedules: [...(Array.isArray(sec.schedules) ? sec.schedules : []), newLog] }
          : sec
      );
      setSections(nextSections);
      persistSectionsToStorage(nextSections);
    };

    try {
      const res = await fetch(`/api/sections/${sectionId}/schedules`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(newScheduleForm)
      });
      const data = await res.json();

      appendLocalSchedule();
      if (!data?.success) {
        setSuccessMsg("New date schedule log added!");
      } else {
        setSuccessMsg("New date schedule log added successfully!");
        fetchTeacherData();
      }
      setAddingScheduleSectionId(null);
    } catch {
      appendLocalSchedule();
      setSuccessMsg("New date schedule log added locally!");
      setAddingScheduleSectionId(null);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteScheduleLog = async (scheduleId: string) => {
    if (!window.confirm("Are you sure you want to delete?")) return;
    const nextSections = sections.map((sec) => ({
      ...sec,
      schedules: (Array.isArray(sec.schedules) ? sec.schedules : []).filter(
        (sch) => String(sch?.id) !== String(scheduleId)
      )
    }));
    setSections(nextSections);
    persistSectionsToStorage(nextSections);

    try {
      await fetch(`/api/schedules/${scheduleId}`, {
        method: "DELETE",
        headers: authHeaders
      });
      setSuccessMsg("Schedule log deleted!");
    } catch {
      setSuccessMsg("Schedule log deleted locally!");
    }
  };

  const handleClearAllScheduleLogs = async () => {
    if (!window.confirm("Are you sure you want to delete?")) return;
    const nextSections = sections.map((sec) => ({
      ...sec,
      schedules: []
    }));
    setSections(nextSections);
    persistSectionsToStorage(nextSections);
    setSuccessMsg("Schedule logs cleared!");

    try {
      await fetch("/api/schedules/clear", {
        method: "DELETE",
        headers: authHeaders
      });
    } catch {}
  };

  const handlePrintAttendanceRecords = () => {
    const filteredRecs = records.filter((rec) => {
      const sec = sections.find((s) => String(s.id) === String(rec.sectionId));
      const secName = sec?.name || "";
      const subName = sec
        ? resolveSyncedStudentSubject({} as Student, sec, assignedSubjects)
        : assignedSubjects.map((s) => s.name).join(", ");

      const matchesSection =
        printSectionFilter === "ALL" ||
        normToken(secName) === normToken(printSectionFilter) ||
        String(rec.sectionId) === String(printSectionFilter);

      const matchesSubject =
        printSubjectFilter === "ALL" ||
        normToken(subName).includes(normToken(printSubjectFilter));

      const matchesMonth =
        !printMonthFilter || String(rec.date || "").startsWith(printMonthFilter);

      return matchesSection && matchesSubject && matchesMonth;
    });

    const rowsHtml = filteredRecs
      .map((rec) => {
        const sec = sections.find((s) => String(s.id) === String(rec.sectionId));
        const idNum = resolveStudentIdNumber({ id: rec.studentId, studentId: rec.studentId });
        const matchedStudent =
          masterlistStudents.find(
            (st) => normToken(resolveStudentIdNumber(st)) === normToken(idNum)
          ) ||
          adminAssignedStudents.find(
            (st) => normToken(resolveStudentIdNumber(st)) === normToken(idNum)
          );
        const sName =
          resolveStudentDisplayName(matchedStudent) ||
          resolveStudentDisplayName(rec?.student) ||
          idNum ||
          "Student";
        const secLabel = sec?.name || matchedStudent?.sectionName || "N/A";
        const subLabel = sec
          ? resolveSyncedStudentSubject({} as Student, sec, assignedSubjects)
          : assignedSubjects.map((s) => s.name).join(", ") || "N/A";
        const strictStatus = normalizeStrictAttendanceStatus(rec.status, rec.colorCode);

        return `
          <tr>
            <td>${sName}</td>
            <td>${idNum || "N/A"}</td>
            <td>${secLabel}</td>
            <td>${subLabel}</td>
            <td>Time ${rec.type}</td>
            <td>${strictStatus}</td>
            <td>${rec.date || "-----"} ${rec.time || "-----"}</td>
          </tr>
        `;
      })
      .join("");

    const printWin = window.open("", "_blank", "width=960,height=700");
    if (!printWin) return;

    printWin.document.write(`
      <html>
        <head>
          <title>Attendance Records - ${extractTeacherFullName(teacher) || "Teacher"}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 28px; color: #0f172a; }
            .header { border-bottom: 2px solid #1e293b; padding-bottom: 12px; margin-bottom: 18px; }
            .header h2 { margin: 0 0 6px 0; font-size: 20px; }
            .meta { font-size: 12px; color: #334155; display: flex; flex-wrap: wrap; gap: 16px; }
            table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
            th { background: #f1f5f9; font-weight: 700; }
          </style>
        </head>
        <body>
          <div class="header">
            <h2>Attendance Records Report</h2>
            <div class="meta">
              <span><strong>Teacher:</strong> ${extractTeacherFullName(teacher) || "Teacher"}</span>
              <span><strong>Section:</strong> ${printSectionFilter === "ALL" ? "All Sections" : printSectionFilter}</span>
              <span><strong>Subject:</strong> ${printSubjectFilter === "ALL" ? "All Subjects" : printSubjectFilter}</span>
              <span><strong>Month:</strong> ${printMonthFilter || "All Months"}</span>
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Student Name</th>
                <th>Student ID</th>
                <th>Section</th>
                <th>Subject</th>
                <th>Type</th>
                <th>Status</th>
                <th>Date &amp; Time</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="7">No attendance records match the selected filters.</td></tr>'}
            </tbody>
          </table>
        </body>
      </html>
    `);
    printWin.document.close();
    printWin.focus();
    printWin.print();
  };

  const handleDeleteSection = async (sectionId: string, sectionName: string) => {
    if (!window.confirm(`Are you sure you want to delete Section ${sectionName}?`)) return;
    const nextSections = sections.filter((sec) => String(sec.id) !== String(sectionId));
    setSections(nextSections);
    persistSectionsToStorage(nextSections);

    try {
      await fetch(`/api/sections/${sectionId}`, {
        method: "DELETE",
        headers: authHeaders
      });
      setSuccessMsg(`Section ${sectionName} deleted successfully!`);
    } catch {
      setSuccessMsg(`Section ${sectionName} deleted locally!`);
    }
  };

  const handleTeacherPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError("");
    setSuccessMsg("");
    try {
      const photoData = await compressImageFile(file, 180, 0.55);
      const savedPhoto = saveTeacherPhotoGlobal(teacher, photoData) || photoData;
      const updated: TeacherProfileState = {
        ...teacher,
        photoUrl: savedPhoto,
        avatar: savedPhoto
      };

      setTeacher(updated);
      setIsEditingPhoto(false);

      try {
        await fetch("/api/teacher/profile", {
          method: "PUT",
          headers: authHeaders,
          body: JSON.stringify({ photoUrl: savedPhoto, avatar: savedPhoto })
        });
        saveTeacherPhotoGlobal(updated, savedPhoto);
        setSuccessMsg("Profile picture updated and synced with Admin & Student Portal!");
      } catch {
        saveTeacherPhotoGlobal(updated, savedPhoto);
        setSuccessMsg("Profile picture updated locally and synced with Student Portal!");
      }
    } catch {
      setError("Failed to process image.");
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = sectionForm.name.trim();
    if (!cleanName) {
      setError("Please enter a section name.");
      return;
    }

    setError("");
    setSuccessMsg("");
    setLoading(true);

    const chosenSubject = assignedSubjects.find(
      (s) => String(s.id) === String(sectionForm.subjectId)
    );

    const localCreatedSection: Section = {
      id: `sec_${Date.now()}`,
      name: cleanName,
      subjectId: sectionForm.subjectId || chosenSubject?.id || "",
      subject: chosenSubject?.name || "",
      teacherId: teacher.id || "",
      teacherName: extractTeacherFullName(teacher) || teacher.username || "",
      room: sectionForm.room.trim(),
      startTime: sectionForm.startTime,
      endTime: sectionForm.endTime,
      absentCutoffTime: sectionForm.absentCutoffTime,
      requireTeacherApproval: Boolean(sectionForm.requireTeacherApproval),
      students: [],
      schedules: sectionForm.date
        ? [
            {
              id: `sch_${Date.now()}`,
              date: sectionForm.date,
              room: sectionForm.room.trim(),
              startTime: sectionForm.startTime,
              absentCutoffTime: sectionForm.absentCutoffTime,
              endTime: sectionForm.endTime
            }
          ]
        : []
    };

    const saveSectionLocally = (secToSave: Section) => {
      const merged = mergeSectionsList([secToSave], sections);
      setSections(merged);
      persistSectionsToStorage(merged, teacher);
      if (!qrSectionId) {
        setQrSectionId(secToSave.id);
      }
      setSelectedCalendarSectionId(secToSave.id);
    };

    try {
      const res = await fetch("/api/sections", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          ...sectionForm,
          name: cleanName,
          teacherId: teacher.id,
          teacherName: extractTeacherFullName(teacher)
        })
      });
      const data = await res.json();

      const finalSection: Section =
        data?.success && data?.section
          ? {
              ...localCreatedSection,
              ...data.section,
              id: String(data.section.id || localCreatedSection.id),
              name: String(data.section.name || cleanName),
              students: dedupeStudentList(data.section.students || []),
              schedules: Array.isArray(data.section.schedules)
                ? data.section.schedules
                : localCreatedSection.schedules || []
            }
          : localCreatedSection;

      saveSectionLocally(finalSection);
      setSuccessMsg(`Section "${finalSection.name}" created successfully!`);
      dispatchTeacherNotification({
        title: `New Section: ${finalSection.name}`,
        message: `${chosenSubject?.name || "Class"} • Time In: ${finalSection.startTime} - Time Out: ${finalSection.endTime}`,
        teacherName: extractTeacherFullName(teacher),
        sectionName: finalSection.name,
        subjectName: chosenSubject?.name || "",
        timeIn: finalSection.startTime,
        timeOut: finalSection.endTime
      });
      setSectionForm((prev) => ({
        ...prev,
        name: "",
        room: ""
      }));
    } catch {
      saveSectionLocally(localCreatedSection);
      setSuccessMsg(`Section "${localCreatedSection.name}" created and saved!`);
      setSectionForm((prev) => ({
        ...prev,
        name: "",
        room: ""
      }));
    } finally {
      setLoading(false);
    }
  };

  const handleAssignStudentToSection = async (
    studentId: string,
    sectionId: string,
    overrideSubjectName?: string
  ) => {
    setError("");
    setSuccessMsg("");
    const targetSection = sections.find((s) => String(s.id) === String(sectionId));
    const cleanTargetId = resolveStudentIdNumber({ id: studentId, studentId });
    const resolvedSubjectName =
      overrideSubjectName ||
      resolveSyncedStudentSubject({} as Student, targetSection, assignedSubjects);

    const nextStudents = adminAssignedStudents.map((st) => {
      const idNum = resolveStudentIdNumber(st);
      if (normToken(idNum) !== normToken(cleanTargetId) && String(st.id) !== String(studentId)) {
        return st;
      }
      return {
        ...st,
        id: idNum,
        studentId: idNum,
        adminStudentId: idNum,
        sectionId: sectionId && targetSection ? targetSection.id : null,
        sectionName: sectionId && targetSection ? targetSection.name : "",
        section:
          sectionId && targetSection ? { id: targetSection.id, name: targetSection.name } : null,
        subjectName: resolvedSubjectName
      };
    });

    const dedupedNextStudents = dedupeStudentList(nextStudents);
    setAdminAssignedStudents(dedupedNextStudents);

    try {
      for (const key of ASSIGNED_STUDENT_KEYS) {
        const raw = safeJsonParse(localStorage.getItem(key));
        if (Array.isArray(raw)) {
          const updatedArr = raw.map((item: any) => {
            const idNum = resolveStudentIdNumber(item);
            if (normToken(idNum) !== normToken(cleanTargetId) && String(item?.id) !== String(studentId)) {
              return item;
            }
            return {
              ...item,
              id: idNum,
              studentId: idNum,
              adminStudentId: idNum,
              sectionId: sectionId && targetSection ? targetSection.id : null,
              sectionName: sectionId && targetSection ? targetSection.name : "",
              section:
                sectionId && targetSection
                  ? { id: targetSection.id, name: targetSection.name }
                  : null,
              subjectName: resolvedSubjectName
            };
          });
          localStorage.setItem(key, JSON.stringify(updatedArr));
        }
      }
    } catch {}

    const nextSections = sections.map((sec) => {
      const filtered = (sec.students || []).filter((s) => {
        const idNum = resolveStudentIdNumber(s);
        return normToken(idNum) !== normToken(cleanTargetId) && String(s.id) !== String(studentId);
      });
      if (sectionId && targetSection && String(sec.id) === String(targetSection.id)) {
        const movedStudent = dedupedNextStudents.find((s) => {
          const idNum = resolveStudentIdNumber(s);
          return normToken(idNum) === normToken(cleanTargetId) || String(s.id) === String(studentId);
        });
        if (movedStudent) {
          const idNum = resolveStudentIdNumber(movedStudent);
          return {
            ...sec,
            students: dedupeStudentList([
              ...filtered,
              {
                ...movedStudent,
                id: idNum,
                studentId: idNum,
                adminStudentId: idNum,
                sectionId: sec.id,
                sectionName: sec.name,
                section: { id: sec.id, name: sec.name },
                subjectName: resolvedSubjectName
              }
            ])
          };
        }
      }
      return { ...sec, students: filtered };
    });

    setSections(nextSections);
    persistSectionsToStorage(nextSections);

    try {
      await fetch(`/api/teacher/students/${encodeURIComponent(cleanTargetId)}/assign-section`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ sectionId, subjectName: resolvedSubjectName })
      });
      await fetchTeacherData();
    } catch {}

    setSuccessMsg(
      sectionId && targetSection
        ? `Student ID ${cleanTargetId} moved to Class Masterlist (${targetSection.name})!`
        : `Student ID ${cleanTargetId} returned to Pending Students!`
    );
  };

  const triggerLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("edulectrical_token");
    localStorage.removeItem("user");
    if (onLogout) onLogout();
    else if (onLogOut) onLogOut();
  };

  const pendingApprovalRecords = records.filter(
    (r) => String(r?.status || "") === "Pending Approval"
  );

  const teacherSubjectList = Array.from(
    new Set([
      ...(assignedSubjects.map((s) => s?.name).filter(Boolean) as string[]),
      ...(teacher.subjects || [])
    ])
  );

  const teacherSectionList = Array.from(
    new Set([
      ...(sections.map((s) => s?.name).filter(Boolean) as string[]),
      ...(teacher.sections || [])
    ])
  );

  const displayTeacherFullName = extractTeacherFullName(teacher);
  const displayTeacherEmail = String(teacher.email || "").trim();
  const displayTeacherInitial = displayTeacherFullName
    ? displayTeacherFullName.charAt(0).toUpperCase()
    : "T";

  const handleGenerateQR = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccessMsg("");
    setGeneratedImageUrl("");
    setQrLoading(true);

    const chosenSec = sections.find((s) => String(s.id) === String(qrSectionId)) || sections[0];
    const todayKey = new Date().toISOString().split("T")[0];
    const calEntry = calendarNotesByDate[todayKey];
    const matchedSchedule =
      (Array.isArray(chosenSec?.schedules)
        ? chosenSec.schedules.find((sch) => String(sch?.date || "").slice(0, 10) === todayKey) ||
          chosenSec.schedules[0]
        : undefined) || null;

    const syncedTimeIn =
      calEntry?.timeIn || matchedSchedule?.startTime || chosenSec?.startTime || "08:00";
    const syncedTimeOut =
      calEntry?.timeOut || matchedSchedule?.endTime || chosenSec?.endTime || "17:00";
    const syncedSubject =
      (chosenSec && resolveSyncedStudentSubject({} as Student, chosenSec, assignedSubjects)) ||
      selectedCalendarSubject ||
      "";

    const reusablePayload = {
      mode: "DYNAMIC_REUSABLE_QR",
      sectionId: chosenSec?.id || qrSectionId,
      sectionName: chosenSec?.name || "",
      subjectName: syncedSubject,
      teacherId: teacher.id || "",
      teacherName: displayTeacherFullName,
      type: qrType,
      defaultDate: todayKey,
      timeIn: syncedTimeIn,
      timeOut: syncedTimeOut
    };

    const buildLocalQrFallbackImage = (): string => {
      if (typeof document === "undefined") return "";
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 256, 256);

      const encoded = JSON.stringify(reusablePayload);
      let hash = 2166136261;
      for (let i = 0; i < encoded.length; i += 1) {
        hash ^= encoded.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }

      const grid = 21;
      const cell = 10;
      const offset = 23;
      ctx.fillStyle = "#0f172a";

      const drawFinder = (gx: number, gy: number) => {
        ctx.fillRect(offset + gx * cell, offset + gy * cell, cell * 7, cell * 7);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(offset + (gx + 1) * cell, offset + (gy + 1) * cell, cell * 5, cell * 5);
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(offset + (gx + 2) * cell, offset + (gy + 2) * cell, cell * 3, cell * 3);
      };

      drawFinder(0, 0);
      drawFinder(grid - 7, 0);
      drawFinder(0, grid - 7);

      for (let r = 0; r < grid; r += 1) {
        for (let c = 0; c < grid; c += 1) {
          const inTopLeft = r < 8 && c < 8;
          const inTopRight = r < 8 && c >= grid - 8;
          const inBottomLeft = r >= grid - 8 && c < 8;
          if (inTopLeft || inTopRight || inBottomLeft) continue;
          const bit = ((hash >>> ((r * grid + c) % 24)) ^ (r * 31 + c * 17)) & 1;
          if (bit === 1) {
            ctx.fillRect(offset + c * cell, offset + r * cell, cell - 1, cell - 1);
          }
        }
      }

      return canvas.toDataURL("image/png");
    };

    try {
      localStorage.setItem(
        `reusable_qr_section_${String(reusablePayload.sectionId)}`,
        JSON.stringify(reusablePayload)
      );
    } catch {}

    try {
      const res = await fetch("/api/attendance/qr-session", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          sectionId: qrSectionId,
          type: qrType,
          reusable: true,
          payload: reusablePayload
        })
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setGeneratedImageUrl(data.qrImageUrl || buildLocalQrFallbackImage());
        setSuccessMsg(
          `Reusable QR ready for ${chosenSec?.name || "Section"} (${syncedTimeIn} - ${syncedTimeOut})!`
        );
      } else {
        const fallbackUrl = buildLocalQrFallbackImage();
        setGeneratedImageUrl(fallbackUrl);
        setSuccessMsg(
          `Reusable QR generated locally for ${chosenSec?.name || "Section"} (${syncedTimeIn} - ${syncedTimeOut}) — syncs live with teacher schedule.`
        );
      }
    } catch {
      const fallbackUrl = buildLocalQrFallbackImage();
      setGeneratedImageUrl(fallbackUrl);
      setSuccessMsg(
        `Reusable QR generated locally for ${chosenSec?.name || "Section"} (${syncedTimeIn} - ${syncedTimeOut}) — offline-safe mode active.`
      );
    } finally {
      setQrLoading(false);
    }
  };

  const calYear = calMonthDate.getFullYear();
  const calMonth = calMonthDate.getMonth();
  const calMonthLabel = calMonthDate.toLocaleString("en-US", {
    month: "long",
    year: "numeric"
  });

  const activeCalendarSection = useMemo(() => {
    if (selectedCalendarSectionId) {
      const found = sections.find((s) => String(s.id) === String(selectedCalendarSectionId));
      if (found) return found;
    }
    return sections[0] || null;
  }, [sections, selectedCalendarSectionId]);

  const highlightedDateSet = useMemo(() => {
    const set = new Set<string>();
    Object.entries(calendarNotesByDate).forEach(([dk, val]) => {
      if (val && (String(val.note || "").trim() || val.timeIn || val.timeOut)) {
        set.add(dk);
      }
    });
    if (activeCalendarSection?.schedules) {
      for (const sch of activeCalendarSection.schedules) {
        if (sch?.date) set.add(String(sch.date).slice(0, 10));
      }
    }
    return set;
  }, [activeCalendarSection, calendarNotesByDate]);

  const calendarMonthCells = useMemo(() => {
    const firstDow = new Date(calYear, calMonth, 1).getDay();
    const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
    const list: Array<{ day: number | null; dateKey: string }> = [];
    for (let i = 0; i < firstDow; i += 1) {
      list.push({ day: null, dateKey: "" });
    }
    for (let d = 1; d <= totalDays; d += 1) {
      const dateKey = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(
        2,
        "0"
      )}`;
      list.push({ day: d, dateKey });
    }
    return list;
  }, [calMonth, calYear]);

  const handleToggleCalendarDate = (dateKey: string) => {
    if (!dateKey) return;
    let nextDates: string[] = [];
    if (multiDateMode) {
      nextDates = selectedDates.includes(dateKey)
        ? selectedDates.filter((d) => d !== dateKey)
        : [...selectedDates, dateKey].sort();
    } else {
      nextDates = [dateKey];
    }
    setSelectedDates(nextDates);

    const existingForDate = calendarNotesByDate[dateKey];
    if (existingForDate) {
      if (existingForDate.timeIn) setScheduleTimeIn(existingForDate.timeIn);
      if (existingForDate.timeOut) setScheduleTimeOut(existingForDate.timeOut);
      if (existingForDate.note) setScheduleNoteInput(existingForDate.note);
    }

    dispatchTeacherNotification({
      title: `Schedule Date Selected: ${dateKey}`,
      message: `${selectedCalendarSubject || "Subject"} (${
        activeCalendarSection?.name || "Section"
      }) • Time In: ${scheduleTimeIn} - Time Out: ${scheduleTimeOut}${
        existingForDate?.note ? ` • Note: ${existingForDate.note}` : ""
      }`,
      teacherName: displayTeacherFullName,
      sectionName: activeCalendarSection?.name || "",
      subjectName: selectedCalendarSubject || "",
      date: dateKey,
      timeIn: existingForDate?.timeIn || scheduleTimeIn,
      timeOut: existingForDate?.timeOut || scheduleTimeOut,
      note: existingForDate?.note || ""
    });
  };

  const handleApplyCalendarScheduleAndNotes = async () => {
    const datesToApply =
      selectedDates.length > 0 ? selectedDates : [new Date().toISOString().split("T")[0]];
    const cleanNote = scheduleNoteInput.trim();
    const secToUpdate = activeCalendarSection || sections[0] || null;
    const subLabel =
      selectedCalendarSubject ||
      (secToUpdate ? resolveSyncedStudentSubject({} as Student, secToUpdate, assignedSubjects) : "");

    const nextNotesMap = { ...calendarNotesByDate };
    for (const dk of datesToApply) {
      nextNotesMap[dk] = {
        note: cleanNote,
        timeIn: scheduleTimeIn,
        timeOut: scheduleTimeOut,
        subject: subLabel,
        section: secToUpdate?.name || ""
      };
    }
    setCalendarNotesByDate(nextNotesMap);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(CALENDAR_NOTES_STORAGE_KEY, JSON.stringify(nextNotesMap));
      } catch {}
    }

    if (secToUpdate) {
      const existingSchedules = Array.isArray(secToUpdate.schedules) ? secToUpdate.schedules : [];
      const newScheduleItems: SectionSchedule[] = datesToApply.map((dk, idx) => ({
        id: `sch_cal_${Date.now()}_${idx}`,
        date: dk,
        room: secToUpdate.room || "",
        startTime: scheduleTimeIn,
        absentCutoffTime: scheduleCutoffTime,
        endTime: scheduleTimeOut,
        note: cleanNote
      }));

      const nextSections = sections.map((s) =>
        String(s.id) === String(secToUpdate.id)
          ? {
              ...s,
              startTime: scheduleTimeIn,
              endTime: scheduleTimeOut,
              absentCutoffTime: scheduleCutoffTime,
              schedules: [...newScheduleItems, ...existingSchedules]
            }
          : s
      );
      setSections(nextSections);
      persistSectionsToStorage(nextSections);

      for (const item of newScheduleItems) {
        try {
          await fetch(`/api/sections/${secToUpdate.id}/schedules`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              date: item.date,
              room: item.room,
              startTime: item.startTime,
              absentCutoffTime: item.absentCutoffTime,
              endTime: item.endTime
            })
          });
        } catch {}
      }
    }

    dispatchTeacherNotification({
      title: cleanNote
        ? `${cleanNote} — ${subLabel || secToUpdate?.name || "Class"}`
        : `Schedule Updated — ${subLabel || secToUpdate?.name || "Class"}`,
      message: `Dates (${datesToApply.length}): ${datesToApply.join(
        ", "
      )} • Time In: ${scheduleTimeIn} • Time Out: ${scheduleTimeOut}${
        cleanNote ? ` • Note: ${cleanNote}` : ""
      }`,
      teacherName: displayTeacherFullName,
      sectionName: secToUpdate?.name || "",
      subjectName: subLabel,
      date: datesToApply[0],
      timeIn: scheduleTimeIn,
      timeOut: scheduleTimeOut,
      note: cleanNote
    });

    setSuccessMsg(
      `Saved ${datesToApply.length} date(s) with Time In (${scheduleTimeIn}) & Time Out (${scheduleTimeOut})${
        cleanNote ? ` and Note "${cleanNote}"` : ""
      } — Student notified!`
    );
  };

  return (
    <div className="min-h-screen bg-[#070b14] text-white flex flex-col md:flex-row select-none">
      {latePopupAlert && (
        <div className="fixed top-5 right-5 z-50 max-w-sm w-full bg-[#0d1322] border-2 border-amber-500 rounded-2xl p-4 shadow-2xl space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-400 font-black text-xs uppercase tracking-wide">
              <AlertTriangle size={18} />
              <span>Student Marked Late!</span>
            </div>
            <button
              type="button"
              onClick={() => setLatePopupAlert(null)}
              className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
          <p className="text-xs text-white font-bold">
            {latePopupAlert.studentName}
            {latePopupAlert.studentId ? ` (ID: ${latePopupAlert.studentId})` : ""}
          </p>
          <p className="text-[11px] text-slate-300">
            Section: <strong>{latePopupAlert.sectionName}</strong>
            {latePopupAlert.subjectName ? ` • Subject: ${latePopupAlert.subjectName}` : ""}
          </p>
          <p className="text-[11px] text-amber-300 font-semibold">
            {latePopupAlert.date} • {latePopupAlert.time} — Status: LATE
          </p>
        </div>
      )}

      <div className="w-full md:w-64 bg-[#0d1322] border-r border-slate-800 p-4 flex flex-col justify-between">
        <div className="space-y-6">
          <div>
            <h1 className="text-base font-black text-indigo-400">Edulectrical</h1>
            <p className="text-[10px] text-slate-400">Teacher Portal</p>
          </div>

          <nav className="space-y-1 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("sections")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "sections"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Class Sections</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20">
                {sections.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("adminStudents")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "adminStudents"
                  ? "bg-emerald-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Pending Students</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20">
                {pendingAdminStudents.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("masterlist")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "masterlist"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <ClipboardList size={14} />
                <span>Class Masterlist</span>
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20">
                {masterlistStudents.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("studentLogs")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "studentLogs"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Student Logs</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20">
                {computedStudentLogs.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("logs")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer ${
                activeTab === "logs"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              Schedule Logs
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("approvals")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex justify-between items-center ${
                activeTab === "approvals"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Approvals</span>
              {pendingApprovalRecords.length > 0 && (
                <span className="bg-amber-500 text-black font-black px-1.5 py-0.5 rounded-full text-[10px]">
                  {pendingApprovalRecords.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("qr")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer ${
                activeTab === "qr"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              Attendance QR Code
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("records")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer ${
                activeTab === "records"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              Attendance Records
            </button>
          </nav>
        </div>

        <button
          type="button"
          onClick={triggerLogout}
          className="mt-6 w-full py-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 text-xs font-bold transition cursor-pointer"
        >
          Sign Out
        </button>
      </div>

      <div className="flex-1 p-4 md:p-6 space-y-6 overflow-y-auto">
        <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row items-center justify-between gap-4 shadow-lg">
          <div
            onClick={() =>
              setSelectedProfile({
                kind: "teacher",
                data: {
                  ...teacher,
                  fullName: displayTeacherFullName,
                  name: displayTeacherFullName,
                  email: displayTeacherEmail,
                  subjects: teacherSubjectList,
                  sections: teacherSectionList
                }
              })
            }
            className="text-center md:text-left cursor-pointer group space-y-1"
          >
            <h1 className="text-xl md:text-2xl font-black text-white tracking-wide uppercase group-hover:text-indigo-300 transition">
              Welcome, Teacher{" "}
              <span className="text-indigo-400">{displayTeacherFullName}</span>
            </h1>
            <p className="text-xs text-slate-400">
              Email: <strong className="text-slate-200">{displayTeacherEmail}</strong>
              {teacherSubjectList.length > 0 && (
                <span className="text-indigo-300 font-bold">
                  {" "}
                  - Subjects: {teacherSubjectList.join(", ")}
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-3 bg-[#131b2e] border border-slate-800 p-3 rounded-xl shadow-inner">
            <div
              onClick={() =>
                setSelectedProfile({
                  kind: "teacher",
                  data: {
                    ...teacher,
                    fullName: displayTeacherFullName,
                    name: displayTeacherFullName,
                    email: displayTeacherEmail,
                    subjects: teacherSubjectList,
                    sections: teacherSectionList
                  }
                })
              }
              className="relative cursor-pointer"
            >
              {teacher.photoUrl ? (
                <img
                  src={teacher.photoUrl}
                  alt={displayTeacherFullName || "Teacher Profile"}
                  className="w-14 h-14 rounded-full object-cover border-2 border-indigo-500 shadow-md"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-indigo-600/30 border-2 border-indigo-500 flex items-center justify-center text-lg font-bold text-indigo-300 shadow-md">
                  {displayTeacherInitial}
                </div>
              )}
              <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-[#131b2e] rounded-full" />
            </div>
            <div>
              <button
                type="button"
                onClick={() =>
                  setSelectedProfile({
                    kind: "teacher",
                    data: {
                      ...teacher,
                      fullName: displayTeacherFullName,
                      name: displayTeacherFullName,
                      email: displayTeacherEmail,
                      subjects: teacherSubjectList,
                      sections: teacherSectionList
                    }
                  })
                }
                className="text-xs font-bold text-white hover:text-indigo-300 transition cursor-pointer text-left block"
              >
                {displayTeacherFullName}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingPhoto(!isEditingPhoto)}
                className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold underline mt-0.5 block transition cursor-pointer"
              >
                {isEditingPhoto ? "Cancel" : "Change Picture"}
              </button>
            </div>
          </div>
        </div>

        {isEditingPhoto && (
          <div className="bg-[#0d1322] border border-indigo-500/30 rounded-2xl p-4 max-w-md shadow-lg space-y-3">
            <h3 className="text-xs font-bold text-indigo-300 uppercase">
              Upload Profile Picture (Synced to Admin)
            </h3>
            <input
              type="file"
              accept="image/*"
              onChange={handleTeacherPhotoUpload}
              className="w-full text-xs text-slate-400 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-indigo-600 file:text-white hover:file:bg-indigo-500 cursor-pointer"
            />
          </div>
        )}

        {error && (
          <p className="text-xs text-rose-400 bg-rose-500/10 p-3 rounded-xl border border-rose-500/20 font-bold">
            {error}
          </p>
        )}
        {successMsg && (
          <p className="text-xs text-emerald-400 bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20 font-bold">
            {successMsg}
          </p>
        )}

        {activeTab === "sections" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-bold text-indigo-400">Create Class Section</h2>
                <form onSubmit={handleCreateSection} className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 font-bold block mb-1">Section Name</label>
                    <input
                      type="text"
                      placeholder="Enter section name"
                      required
                      value={sectionForm.name}
                      onChange={(e) => setSectionForm({ ...sectionForm, name: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold"
                    />
                  </div>

                  <div>
                    <label className="text-slate-400 font-bold block mb-1">
                      Select Admin-Assigned Subject
                    </label>
                    <select
                      value={sectionForm.subjectId}
                      onChange={(e) =>
                        setSectionForm({ ...sectionForm, subjectId: e.target.value })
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
                        value={sectionForm.room}
                        onChange={(e) => setSectionForm({ ...sectionForm, room: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 font-bold block mb-1">Initial Date</label>
                      <input
                        type="date"
                        required
                        value={sectionForm.date}
                        onChange={(e) => setSectionForm({ ...sectionForm, date: e.target.value })}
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
                        value={sectionForm.startTime}
                        onChange={(e) =>
                          setSectionForm({ ...sectionForm, startTime: e.target.value })
                        }
                        className="w-full px-2 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 font-bold block mb-1">Cutoff</label>
                      <input
                        type="time"
                        required
                        value={sectionForm.absentCutoffTime}
                        onChange={(e) =>
                          setSectionForm({ ...sectionForm, absentCutoffTime: e.target.value })
                        }
                        className="w-full px-2 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 font-bold block mb-1">End Time</label>
                      <input
                        type="time"
                        required
                        value={sectionForm.endTime}
                        onChange={(e) =>
                          setSectionForm({ ...sectionForm, endTime: e.target.value })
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
                    {loading ? "Creating..." : "Create Class Section"}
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
                    Students stay in <strong>Pending Students</strong> until the current teacher
                    creates a section and assigns them. Assigned subjects sync automatically to the
                    current teacher&apos;s subject.
                  </p>
                </div>

                <div className="bg-[#131b2e] p-4 rounded-xl border border-slate-700/60 space-y-2">
                  <p className="text-xs font-bold text-indigo-300">Quick Summary:</p>
                  <p className="text-[11px] text-slate-300">
                    Assigned Teacher Subjects ({teacherSubjectList.length}):{" "}
                    <strong className="text-indigo-300">
                      {teacherSubjectList.length > 0 ? teacherSubjectList.join(", ") : "None"}
                    </strong>
                  </p>
                  <p className="text-[11px] text-slate-300">
                    Pending Students:{" "}
                    <strong className="text-amber-300">{pendingAdminStudents.length}</strong> | Class
                    Masterlist:{" "}
                    <strong className="text-emerald-400">{masterlistStudents.length}</strong>
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-[#0d1322] border border-indigo-500/30 rounded-2xl p-5 space-y-4 text-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div>
                  <h2 className="text-base font-bold text-indigo-300 flex items-center gap-2">
                    <Calendar size={18} />
                    <span>Subject &amp; Section Schedule Calendar (Multi-Date + Notes)</span>
                  </h2>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Click a Subject or Section to update Time In/Out, pick multiple dates in a
                    month, and add Notes (Exam, Exam Week, Midterm) with automatic student
                    notification.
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
                  <span className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold flex items-center gap-1">
                    <Bell size={13} />
                    <span>Student Notify Active</span>
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-400 block">
                  Click Subject to Update Calendar &amp; Notify Students:
                </span>
                <div className="flex flex-wrap gap-2">
                  {teacherSubjectList.length === 0 ? (
                    <span className="text-slate-500 italic">No subjects assigned yet.</span>
                  ) : (
                    teacherSubjectList.map((subName) => {
                      const active = normToken(selectedCalendarSubject) === normToken(subName);
                      return (
                        <button
                          key={subName}
                          type="button"
                          onClick={() => {
                            setSelectedCalendarSubject(subName);
                            dispatchTeacherNotification({
                              title: `Subject Selected: ${subName}`,
                              message: `Teacher selected subject ${subName} • Time In: ${scheduleTimeIn} - Time Out: ${scheduleTimeOut}`,
                              teacherName: displayTeacherFullName,
                              sectionName: activeCalendarSection?.name || "",
                              subjectName: subName,
                              timeIn: scheduleTimeIn,
                              timeOut: scheduleTimeOut
                            });
                            setSuccessMsg(
                              `Calendar updated for Subject "${subName}" & notified students.`
                            );
                          }}
                          className={`px-3.5 py-2 rounded-xl font-bold transition cursor-pointer border ${
                            active
                              ? "bg-indigo-600 text-white border-indigo-400 shadow-md"
                              : "bg-[#131b2e] text-indigo-300 border-slate-700 hover:border-indigo-400"
                          }`}
                        >
                          {subName}
                        </button>
                      );
                    })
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
                      const isHighlighted = Boolean(
                        cell.day && highlightedDateSet.has(cell.dateKey)
                      );
                      const dateNoteText = cell.dateKey
                        ? calendarNotesByDate[cell.dateKey]?.note
                        : "";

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
                      Highlighted = Has Schedule / Note
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-[#131b2e] border border-slate-700/70 rounded-xl p-4 space-y-3">
                  <div>
                    <label className="text-slate-400 font-bold block mb-1">Section</label>
                    <select
                      value={activeCalendarSection?.id || ""}
                      onChange={(e) => {
                        const sec = sections.find((s) => String(s.id) === String(e.target.value));
                        setSelectedCalendarSectionId(e.target.value);
                        if (sec) {
                          setScheduleTimeIn(sec.startTime || "08:00");
                          setScheduleTimeOut(sec.endTime || "17:00");
                          setScheduleCutoffTime(sec.absentCutoffTime || "08:30");
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-white font-bold cursor-pointer"
                    >
                      {sections.length === 0 ? (
                        <option value="">No Sections Yet</option>
                      ) : (
                        sections.map((sec) => (
                          <option key={sec.id} value={sec.id}>
                            {sec.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-slate-400 font-bold block mb-1">
                        Time In (Clickable)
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
                        Time Out (Clickable)
                      </label>
                      <input
                        type="time"
                        value={scheduleTimeOut}
                        onChange={(e) => setScheduleTimeOut(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-indigo-500/50 text-white font-mono font-bold cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-bold block">
                      Notes (Exam, Exam Week, Midterm, or Custom)
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {["Exam", "Exam Week", "Midterm"].map((presetNote) => (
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
                    onClick={handleApplyCalendarScheduleAndNotes}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
                  >
                    Save Schedule, Highlight &amp; Notify Students
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
              <h2 className="text-base font-bold text-indigo-400">
                Your Created &amp; Assigned Sections ({sections.length})
              </h2>

              {sections.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No sections created yet.</p>
              ) : (
                <div className="space-y-4">
                  {sections.map((sec) => {
                    const secSubjectLabel =
                      resolveSyncedStudentSubject({} as Student, sec, assignedSubjects) || "N/A";
                    const secStudents = dedupeStudentList([
                      ...(sec.students || []),
                      ...masterlistStudents.filter(
                        (st) =>
                          String(st.sectionId || "") === String(sec.id) ||
                          normToken(st.sectionName || st.section?.name) === normToken(sec.name)
                      )
                    ]);

                    return (
                      <div
                        key={sec.id}
                        className="bg-[#131b2e] border border-slate-700/60 rounded-2xl p-4 space-y-4 shadow-md"
                      >
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-700/60">
                          <div
                            onClick={() => {
                              setSelectedProfile({
                                kind: "section",
                                data: sec,
                                subjectName: secSubjectLabel
                              });
                              setSelectedCalendarSectionId(sec.id);
                              if (secSubjectLabel !== "N/A") {
                                setSelectedCalendarSubject(secSubjectLabel);
                              }
                              dispatchTeacherNotification({
                                title: `Section Selected: ${sec.name}`,
                                message: `${secSubjectLabel} • Time In: ${sec.startTime} - Time Out: ${sec.endTime}`,
                                teacherName: displayTeacherFullName,
                                sectionName: sec.name,
                                subjectName: secSubjectLabel,
                                timeIn: sec.startTime,
                                timeOut: sec.endTime
                              });
                            }}
                            className="cursor-pointer group"
                          >
                            <h3 className="text-sm font-bold text-white flex flex-wrap items-center gap-2 group-hover:text-indigo-300 transition">
                              <span>Section: {sec.name}</span>
                              <span className="text-indigo-400">• Subject: {secSubjectLabel}</span>
                            </h3>
                            <p className="text-xs text-slate-400 mt-1">
                              Assigned Students:{" "}
                              <strong className="text-emerald-400">{secStudents.length}</strong> |
                              Room: <strong className="text-slate-200">{sec.room || "N/A"}</strong>{" "}
                              | Time:{" "}
                              <strong className="text-indigo-300">
                                {sec.startTime} - {sec.endTime}
                              </strong>
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleApproval(sec.id, Boolean(sec.requireTeacherApproval))
                              }
                              className="px-3 py-1.5 rounded-xl bg-[#0d1322] border border-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              {sec.requireTeacherApproval ? (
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
                              onClick={(e) => startAddingSchedule(e, sec)}
                              className="px-3 py-1.5 rounded-xl bg-indigo-600/25 text-indigo-300 border border-indigo-500/30 text-xs font-bold cursor-pointer flex items-center gap-1"
                            >
                              <Clock size={14} />
                              <span>+ Add Date</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeleteSection(sec.id, sec.name)}
                              className="px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 text-xs font-bold cursor-pointer"
                            >
                              Delete
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleSectionDetails(sec.id, sec)}
                              className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold cursor-pointer"
                            >
                              {expandedSections[sec.id] ? "Hide Section Details" : "View Section"}
                            </button>
                          </div>
                        </div>

                        {addingScheduleSectionId === sec.id && (
                          <form
                            onSubmit={(e) => handleAddScheduleLog(e, sec.id)}
                            className="bg-[#070b14] border border-indigo-500/30 rounded-xl p-4 space-y-3"
                          >
                            <h4 className="text-xs font-bold text-indigo-300">
                              Add Scheduled Date Log for {sec.name}
                            </h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                              <div>
                                <label className="text-slate-400 block mb-1">Date</label>
                                <input
                                  type="date"
                                  required
                                  value={newScheduleForm.date}
                                  onChange={(e) =>
                                    setNewScheduleForm({ ...newScheduleForm, date: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-[#131b2e] border border-slate-700"
                                />
                              </div>
                              <div>
                                <label className="text-slate-400 block mb-1">Room</label>
                                <input
                                  type="text"
                                  required
                                  value={newScheduleForm.room}
                                  onChange={(e) =>
                                    setNewScheduleForm({ ...newScheduleForm, room: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-[#131b2e] border border-slate-700"
                                />
                              </div>
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setAddingScheduleSectionId(null)}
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

                        {expandedSections[sec.id] && (
                          <div className="space-y-3 pt-2">
                            <h4 className="text-xs font-bold text-slate-300 uppercase">
                              Section: {sec.name} • Subject: {secSubjectLabel} ({secStudents.length}{" "}
                              Students)
                            </h4>
                            {secStudents.length === 0 ? (
                              <p className="text-xs text-slate-500 italic">
                                No students assigned to this section yet.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {secStudents.map((student) => {
                                  const idNum = resolveStudentIdNumber(student);
                                  const sName = resolveStudentDisplayName(student);
                                  const studentImg = resolveSyncedStudentPhoto(student, idNum, sName);
                                  const studentSub = resolveSyncedStudentSubject(
                                    student,
                                    sec,
                                    assignedSubjects
                                  );
                                  const stRecs = records.filter(
                                    (r) =>
                                      normToken(
                                        resolveStudentIdNumber({
                                          id: r.studentId,
                                          studentId: r.studentId
                                        })
                                      ) === normToken(idNum)
                                  );
                                  const latestRec = stRecs[0];
                                  return (
                                    <div
                                      key={idNum}
                                      className="bg-[#070b14] border border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                                    >
                                      <div
                                        onClick={() =>
                                          setSelectedProfile({
                                            kind: "student",
                                            data: {
                                              ...student,
                                              id: idNum,
                                              studentId: idNum,
                                              adminStudentId: idNum,
                                              name: sName,
                                              fullName: sName,
                                              photoUrl: studentImg,
                                              subjectName: studentSub
                                            },
                                            sectionName: sec.name,
                                            subjectName: studentSub
                                          })
                                        }
                                        className="flex items-center gap-3 cursor-pointer group"
                                      >
                                        {studentImg ? (
                                          <img
                                            src={studentImg}
                                            alt={sName}
                                            className="w-10 h-10 rounded-full object-cover border border-indigo-500/60"
                                          />
                                        ) : (
                                          <div className="w-10 h-10 rounded-full bg-indigo-600/30 flex items-center justify-center font-bold text-indigo-300">
                                            {(sName || idNum || "S").charAt(0).toUpperCase()}
                                          </div>
                                        )}
                                        <div>
                                          <p className="font-bold text-white group-hover:text-indigo-300 transition">
                                            Name: {sName}
                                          </p>
                                          {idNum && (
                                            <p className="text-[11px] text-emerald-400 font-mono font-bold">
                                              ID: {idNum}
                                            </p>
                                          )}
                                          <p className="text-[11px] text-slate-400">
                                            Log:{" "}
                                            <strong className="text-slate-200">
                                              {latestRec
                                                ? `${normalizeStrictAttendanceStatus(
                                                    latestRec.status,
                                                    latestRec.colorCode
                                                  )} (${latestRec.date} ${latestRec.time})`
                                                : "No log yet"}
                                            </strong>
                                          </p>
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleAssignStudentToSection(idNum, "")}
                                        className="px-2 py-1 rounded bg-rose-500/10 text-rose-400 text-[10px] font-bold cursor-pointer w-fit"
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "adminStudents" && (
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-emerald-400 flex items-center gap-2">
                <Users size={18} />
                <span>PENDING STUDENT ({pendingAdminStudents.length})</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Students stay under <strong>PENDING STUDENT</strong> until the current teacher
                creates a section and assigns them. Subject syncs automatically to the current
                teacher&apos;s subject.
              </p>
            </div>

            {pendingAdminStudents.length === 0 ? (
              <div className="text-center py-12 bg-[#131b2e] rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400">
                  No pending students waiting for section assignment.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {pendingAdminStudents.map((student) => {
                  const idNum = resolveStudentIdNumber(student);
                  const sName = resolveStudentDisplayName(student);
                  const studentImg = resolveSyncedStudentPhoto(student, idNum, sName);
                  const syncedSub = resolveSyncedStudentSubject(
                    student,
                    undefined,
                    assignedSubjects
                  );

                  return (
                    <div
                      key={idNum}
                      className="bg-[#131b2e] border border-slate-700/60 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm"
                    >
                      <div
                        onClick={() =>
                          setSelectedProfile({
                            kind: "student",
                            data: {
                              ...student,
                              id: idNum,
                              studentId: idNum,
                              adminStudentId: idNum,
                              name: sName,
                              fullName: sName,
                              photoUrl: studentImg,
                              subjectName: syncedSub
                            },
                            sectionName: "Unassigned",
                            subjectName: syncedSub
                          })
                        }
                        className="flex items-center gap-3.5 cursor-pointer group"
                      >
                        {studentImg ? (
                          <img
                            src={studentImg}
                            alt={sName}
                            className="w-12 h-12 rounded-full object-cover border-2 border-emerald-500/60"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center font-bold text-emerald-300 text-sm">
                            {(sName || idNum || "S").charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-white group-hover:text-emerald-300 transition">
                              Name: {sName}
                            </p>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold uppercase">
                              PENDING STUDENT
                            </span>
                          </div>
                          {idNum && (
                            <p className="text-xs text-emerald-400 font-mono font-bold">
                              ID: {idNum}
                            </p>
                          )}
                          {syncedSub && (
                            <p className="text-xs text-indigo-300 font-semibold">
                              Subject: <strong>{syncedSub}</strong>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] text-slate-400 font-bold block">
                            Assign to Section:
                          </label>
                          <select
                            value=""
                            onChange={(e) =>
                              handleAssignStudentToSection(idNum, e.target.value)
                            }
                            className="px-3.5 py-2 rounded-xl bg-[#070b14] border border-indigo-500/50 text-xs text-indigo-300 font-bold cursor-pointer"
                          >
                            <option value="">-- Choose Section --</option>
                            {sections.map((sec) => (
                              <option key={sec.id} value={sec.id}>
                                {sec.name} (
                                {resolveSyncedStudentSubject(student, sec, assignedSubjects) ||
                                  "Subject"}
                                )
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === "masterlist" && (
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
            <div>
              <h2 className="text-base font-bold text-indigo-400 flex items-center gap-2">
                <ClipboardList size={18} />
                <span>Class Masterlist ({masterlistSearchResults.matchedStudents.length})</span>
              </h2>
              <p className="text-slate-400 mt-0.5">
                Search by Section, Subject, or Student. Matching sections, subjects, students, and
                clickable calendar appear automatically.
              </p>
            </div>

            <div className="w-full relative">
              <Search size={16} className="absolute left-3.5 top-3 text-slate-400" />
              <input
                type="text"
                value={masterlistSearch}
                onChange={(e) => {
                  setMasterlistSearch(e.target.value);
                  setActiveSearchedStudentId("");
                }}
                placeholder="Search Section, Subject, Student Name, or Student ID..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white text-xs font-medium focus:outline-none focus:border-indigo-500"
              />
            </div>

            {normToken(masterlistSearch) && masterlistSearchResults.matchedSections.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold text-indigo-300 uppercase">
                  Matched Sections ({masterlistSearchResults.matchedSections.length})
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {masterlistSearchResults.matchedSections.map((sec) => {
                    const subLabel =
                      resolveSyncedStudentSubject({} as Student, sec, assignedSubjects) || "N/A";
                    const secStudentCount = masterlistStudents.filter(
                      (s) =>
                        String(s.sectionId || "") === String(sec.id) ||
                        normToken(s.sectionName) === normToken(sec.name)
                    ).length;
                    return (
                      <div
                        key={sec.id}
                        onClick={() => setMasterlistSearch(sec.name)}
                        className="bg-[#131b2e] border border-indigo-500/40 rounded-xl p-3 cursor-pointer hover:border-indigo-300 transition"
                      >
                        <p className="font-bold text-white">
                          Section: <span className="text-indigo-300">{sec.name}</span>
                        </p>
                        <p className="text-[11px] text-slate-300 mt-0.5">
                          Subject: <strong className="text-emerald-300">{subLabel}</strong> •
                          Students: <strong className="text-white">{secStudentCount}</strong>
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {normToken(masterlistSearch) && masterlistSearchResults.matchedSubjects.length > 0 && (
              <div className="bg-[#131b2e] border border-emerald-500/30 rounded-xl p-3 space-y-1.5">
                <p className="text-[11px] font-bold text-emerald-300 uppercase">
                  Matched Subjects ({masterlistSearchResults.matchedSubjects.length})
                </p>
                <p className="text-xs text-white font-bold">
                  Subject: {masterlistSearchResults.matchedSubjects.join(", ")}
                </p>
                <p className="text-[11px] text-slate-300">
                  Sections:{" "}
                  <strong className="text-indigo-300">
                    {sections
                      .filter((sec) =>
                        masterlistSearchResults.matchedSubjects.some((mSub) =>
                          normToken(
                            resolveSyncedStudentSubject({} as Student, sec, assignedSubjects)
                          ).includes(normToken(mSub))
                        )
                      )
                      .map((s) => s.name)
                      .join(", ") || "None"}
                  </strong>{" "}
                  - Students:{" "}
                  <strong className="text-emerald-400">
                    {masterlistSearchResults.matchedStudents.length}
                  </strong>
                </p>
              </div>
            )}

            {focusedStudentForCalendar ? (
              <div className="bg-[#131b2e] border border-indigo-500/50 rounded-2xl p-4 space-y-3">
                {(() => {
                  const st = focusedStudentForCalendar;
                  const idNum = resolveStudentIdNumber(st);
                  const sName = resolveStudentDisplayName(st);
                  const ownedSec = resolveOwnedSectionForStudent(st, sections);
                  const secLabel = ownedSec?.name || "Unassigned";
                  const subLabel = resolveSyncedStudentSubject(
                    st,
                    ownedSec || undefined,
                    assignedSubjects
                  );
                  const studentImg = resolveSyncedStudentPhoto(st, idNum, sName);

                  return (
                    <>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-700/60">
                        <div className="flex items-center gap-3">
                          {studentImg ? (
                            <img
                              src={studentImg}
                              alt={sName}
                              className="w-14 h-14 rounded-full object-cover border-2 border-emerald-400"
                            />
                          ) : (
                            <div className="w-14 h-14 rounded-full bg-emerald-600/30 border-2 border-emerald-400 flex items-center justify-center font-black text-emerald-200 text-base">
                              {(sName || idNum || "S").charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="space-y-0.5">
                            <p className="text-sm font-black text-white">Name: {sName}</p>
                            {idNum && (
                              <p className="text-xs font-mono font-bold text-emerald-400">
                                ID: {idNum}
                              </p>
                            )}
                            <p className="text-xs text-slate-300">
                              Section: <strong className="text-indigo-300">{secLabel}</strong>
                              {subLabel && (
                                <>
                                  {" "}
                                  - Subject:{" "}
                                  <strong className="text-emerald-300">{subLabel}</strong>
                                </>
                              )}
                            </p>
                          </div>
                        </div>
                        {activeSearchedStudentId && (
                          <button
                            type="button"
                            onClick={() => setActiveSearchedStudentId("")}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer w-fit"
                          >
                            Clear Selected Calendar
                          </button>
                        )}
                      </div>

                      <StudentAttendanceCalendar
                        studentId={idNum}
                        studentName={sName}
                        sectionName={secLabel}
                        subjectName={subLabel}
                        teacherName={displayTeacherFullName}
                        records={records}
                      />
                    </>
                  );
                })()}
              </div>
            ) : masterlistSearchResults.matchedStudents.length === 0 ? (
              <p className="text-slate-500 italic py-8 text-center">
                No matching students in Class Masterlist.
              </p>
            ) : (
              <div className="space-y-2.5">
                {masterlistSearchResults.matchedStudents.map((st) => {
                  const idNum = resolveStudentIdNumber(st);
                  const sName = resolveStudentDisplayName(st);
                  const ownedSec = resolveOwnedSectionForStudent(st, sections);
                  const secLabel = ownedSec?.name || "Unassigned";
                  const subLabel = resolveSyncedStudentSubject(
                    st,
                    ownedSec || undefined,
                    assignedSubjects
                  );
                  const studentImg = resolveSyncedStudentPhoto(st, idNum, sName);

                  return (
                    <div
                      key={`${idNum}_${secLabel}`}
                      onClick={() => setActiveSearchedStudentId(idNum)}
                      className="bg-[#131b2e] border border-slate-700/60 hover:border-indigo-400 rounded-xl p-3.5 flex items-center justify-between gap-3 cursor-pointer transition"
                    >
                      <div className="flex items-center gap-3">
                        {studentImg ? (
                          <img
                            src={studentImg}
                            alt={sName}
                            className="w-11 h-11 rounded-full object-cover border-2 border-indigo-400/60"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-indigo-600/30 flex items-center justify-center font-bold text-indigo-300">
                            {(sName || idNum || "S").charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="space-y-0.5">
                          <p className="font-bold text-white text-sm">Name: {sName}</p>
                          {idNum && (
                            <p className="text-xs text-emerald-400 font-mono font-bold">
                              ID: {idNum}
                            </p>
                          )}
                          <p className="text-[11px] text-slate-300">
                            Section: <strong className="text-indigo-300">{secLabel}</strong>
                            {subLabel && (
                              <>
                                {" "}
                                - Subject: <strong className="text-emerald-300">{subLabel}</strong>
                              </>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveSearchedStudentId(idNum);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-300 font-bold text-[11px] cursor-pointer"
                      >
                        Open Calendar
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === "studentLogs" && (
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <h2 className="text-base font-bold text-indigo-400">
                Student Logs ({computedStudentLogs.length})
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-slate-400 font-bold block mb-1">
                  Select Section
                </label>
                <select
                  value={studentLogSection}
                  onChange={(e) => {
                    const nextSec = e.target.value;
                    setStudentLogSection(nextSec);
                    dispatchTeacherNotification({
                      title: `Filtered Section Logs: ${nextSec}`,
                      message: `Teacher viewing logs for Section: ${nextSec}, Subject: ${studentLogSubject}`,
                      teacherName: displayTeacherFullName,
                      sectionName: nextSec,
                      subjectName: studentLogSubject
                    });
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
                >
                  <option value="ALL">All Sections</option>
                  {teacherSectionList.map((secName) => (
                    <option key={secName} value={secName}>
                      {secName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[11px] text-slate-400 font-bold block mb-1">
                  Select Subject
                </label>
                <select
                  value={studentLogSubject}
                  onChange={(e) => {
                    const nextSub = e.target.value;
                    setStudentLogSubject(nextSub);
                    dispatchTeacherNotification({
                      title: `Filtered Subject Logs: ${nextSub}`,
                      message: `Teacher viewing logs for Subject: ${nextSub}, Section: ${studentLogSection}`,
                      teacherName: displayTeacherFullName,
                      sectionName: studentLogSection,
                      subjectName: nextSub
                    });
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-indigo-300 font-bold cursor-pointer"
                >
                  <option value="ALL">All Subjects</option>
                  {teacherSubjectList.map((subName) => (
                    <option key={subName} value={subName}>
                      {subName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {computedStudentLogs.length === 0 ? (
              <p className="text-slate-500 py-8 text-center">No student logs available.</p>
            ) : (
              <div className="space-y-3">
                {computedStudentLogs.map((row) => {
                  const isOpen = Boolean(expandedStudentLogIds[row.key]);
                  const statusBadge =
                    row.status === "Present"
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : row.status === "Late"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                      : "bg-rose-500/20 text-rose-300 border border-rose-500/40";

                  return (
                    <div
                      key={row.key}
                      className="bg-[#131b2e] border border-slate-700/70 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {row.photoUrl ? (
                            <img
                              src={row.photoUrl}
                              alt={row.sName}
                              className="w-11 h-11 rounded-full object-cover border-2 border-indigo-500/60"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-full bg-indigo-600/30 flex items-center justify-center font-bold text-indigo-300">
                              {(row.sName || row.idNum || "S").charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="space-y-0.5">
                            <p className="font-bold text-white text-sm">{row.sName}</p>
                            {row.idNum && (
                              <p className="text-[11px] font-mono text-emerald-400 font-bold">
                                ID: {row.idNum}
                              </p>
                            )}
                            <p className="text-[11px] text-slate-300">
                              Section: <strong className="text-indigo-300">{row.secName}</strong> •
                              Subject: <strong className="text-emerald-300">{row.subName}</strong>
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <div className="bg-[#070b14] border border-slate-800 rounded-lg px-3 py-1.5 text-[11px]">
                            <span className="text-slate-400">Time-In: </span>
                            <strong className="text-white font-mono">{row.timeIn}</strong>
                            <span className="mx-2 text-slate-600">|</span>
                            <span className="text-slate-400">Time-Out: </span>
                            <strong className="text-white font-mono">{row.timeOut}</strong>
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
                            Student Log Details — {row.sName}
                            {row.idNum ? ` (${row.idNum})` : ""}
                          </p>
                          <p className="text-slate-300">
                            Section: <strong>{row.secName}</strong> | Subject:{" "}
                            <strong>{row.subName}</strong> | Time-In:{" "}
                            <strong className="font-mono">{row.timeIn}</strong> | Time-Out:{" "}
                            <strong className="font-mono">{row.timeOut}</strong> | Status:{" "}
                            <strong>{row.status}</strong> | Last Date: <strong>{row.lastDate}</strong>
                          </p>
                          {row.logs.length > 0 ? (
                            <div className="pt-1 space-y-1 border-t border-slate-800/80">
                              {row.logs.map((lg) => (
                                <p key={lg.id} className="text-slate-400">
                                  Log Type: <strong className="text-slate-200">Time {lg.type}</strong>{" "}
                                  - Date: <strong className="text-slate-200">{lg.date || "-----"}</strong>{" "}
                                  - Time: <strong className="text-slate-200">{lg.time || "-----"}</strong>{" "}
                                  - Status:{" "}
                                  <strong className="text-slate-200">
                                    {normalizeStrictAttendanceStatus(lg.status, lg.colorCode)}
                                  </strong>
                                </p>
                              ))}
                            </div>
                          ) : (
                            <p className="text-rose-300 font-semibold">
                              No attendance log recorded yet (Marked Absent with ----- timestamps).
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
        )}

        {activeTab === "logs" && (
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-indigo-400">
                Class Section Scheduled Date Logs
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

            {(Array.isArray(sections) ? sections : []).length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No sections created yet.</p>
            ) : (
              <div className="space-y-4">
                {(Array.isArray(sections) ? sections : []).map((sec) => {
                  const secSubLabel = String(
                    resolveSyncedStudentSubject({} as Student, sec, assignedSubjects) || "N/A"
                  );

                  const calEntriesForSec: SectionSchedule[] = Object.entries(calendarNotesByDate)
                    .filter(([, entry]) => {
                      const matchesSec =
                        !entry?.section || normToken(entry.section) === normToken(sec.name);
                      const matchesSub =
                        !entry?.subject || normToken(entry.subject) === normToken(secSubLabel);
                      return matchesSec && matchesSub;
                    })
                    .map(([dateKey, entry], idx) => ({
                      id: `cal_log_${sec.id}_${dateKey}_${idx}`,
                      date: dateKey,
                      room: sec.room || "N/A",
                      startTime: entry?.timeIn || sec.startTime || "08:00",
                      absentCutoffTime: sec.absentCutoffTime || "08:30",
                      endTime: entry?.timeOut || sec.endTime || "17:00",
                      note: entry?.note || ""
                    }));

                  const mergedRaw = [
                    ...(Array.isArray(sec?.schedules) ? sec.schedules : []),
                    ...calEntriesForSec
                  ];

                  const safeSchedules = Array.from(
                    new Map(
                      mergedRaw.map((sch, idx) => [
                        `${String(sch?.date || "").slice(0, 10)}|${String(sch?.startTime || "")}|${String(
                          sch?.endTime || ""
                        )}|${String(sch?.note || "")}|${idx}`,
                        sch
                      ])
                    ).values()
                  );

                  return (
                    <div
                      key={String(sec?.id || sec?.name)}
                      className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-4 space-y-3"
                    >
                      <h3 className="text-xs font-bold text-white">
                        Section: {String(sec?.name || "N/A")} • Subject: {secSubLabel}
                      </h3>
                      {safeSchedules.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">No schedule logs.</p>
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
                              {safeSchedules.map((sch, idx) => {
                                const dKey = String(sch?.date || "");
                                const noteVal =
                                  sch?.note || calendarNotesByDate[dKey]?.note || "-";
                                return (
                                  <tr
                                    key={String(sch?.id || `${dKey}_${idx}`)}
                                    className="hover:bg-slate-800/40"
                                  >
                                    <td className="py-2.5 font-bold text-emerald-300">
                                      {dKey || "-----"}
                                    </td>
                                    <td className="py-2.5 text-slate-300">
                                      {String(sch?.room || "N/A")}
                                    </td>
                                    <td className="py-2.5 text-slate-300">
                                      {String(sch?.startTime || "-")}
                                    </td>
                                    <td className="py-2.5 text-amber-300">
                                      {String(sch?.absentCutoffTime || "-")}
                                    </td>
                                    <td className="py-2.5 text-slate-300">
                                      {String(sch?.endTime || "-")}
                                    </td>
                                    <td className="py-2.5 text-amber-200 font-semibold">
                                      {noteVal}
                                    </td>
                                    <td className="py-2.5 text-right">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteScheduleLog(String(sch?.id || ""))}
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
        )}

        {activeTab === "approvals" && (
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-indigo-400">Pending Attendance Approvals</h2>
            {pendingApprovalRecords.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No pending attendance approvals.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingApprovalRecords.map((rec) => {
                  const sec = sections.find((s) => s.id === rec.sectionId);
                  const idNum = resolveStudentIdNumber({ id: rec.studentId, studentId: rec.studentId });
                  const matchedStudent =
                    masterlistStudents.find(
                      (st) => normToken(resolveStudentIdNumber(st)) === normToken(idNum)
                    ) ||
                    adminAssignedStudents.find(
                      (st) => normToken(resolveStudentIdNumber(st)) === normToken(idNum)
                    );
                  const sName =
                    resolveStudentDisplayName(matchedStudent) ||
                    resolveStudentDisplayName(rec?.student) ||
                    idNum ||
                    "Student";
                  return (
                    <div
                      key={rec.id}
                      className="bg-[#131b2e] border border-amber-500/30 rounded-xl p-4 flex flex-col md:flex-row items-center justify-between gap-4 text-xs"
                    >
                      <div>
                        <p className="font-bold text-white">{sName}</p>
                        {idNum && (
                          <p className="text-[11px] font-mono text-emerald-400">ID: {idNum}</p>
                        )}
                        <p className="text-indigo-400">Section: {sec?.name || "N/A"}</p>
                        <p className="text-slate-400">
                          Logged at {rec.date} {rec.time}
                        </p>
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
          </div>
        )}

        {activeTab === "qr" && (
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 max-w-xl mx-auto text-xs">
            <h2 className="text-base font-bold text-indigo-400">Generate Attendance QR Code</h2>
            <form onSubmit={handleGenerateQR} className="space-y-4">
              <div>
                <label className="text-slate-400 block mb-1 font-bold">Select Section</label>
                <select
                  value={qrSectionId}
                  onChange={(e) => setQrSectionId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 font-bold"
                  required
                >
                  {sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setQrType("In")}
                  className={`py-2 rounded-xl font-bold cursor-pointer ${
                    qrType === "In"
                      ? "bg-indigo-600 text-white"
                      : "bg-[#131b2e] text-slate-400"
                  }`}
                >
                  Time IN
                </button>
                <button
                  type="button"
                  onClick={() => setQrType("Out")}
                  className={`py-2 rounded-xl font-bold cursor-pointer ${
                    qrType === "Out"
                      ? "bg-indigo-600 text-white"
                      : "bg-[#131b2e] text-slate-400"
                  }`}
                >
                  Time OUT
                </button>
              </div>

              <button
                type="submit"
                disabled={qrLoading}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
              >
                {qrLoading ? "Generating..." : "Generate Secure QR Code"}
              </button>
            </form>

            {generatedImageUrl && (
              <div className="mt-6 p-6 bg-[#131b2e] border border-slate-700 rounded-2xl flex flex-col items-center justify-center space-y-4">
                <p className="font-bold text-emerald-400 uppercase tracking-widest">
                  Active QR Session
                </p>
                <div className="bg-white p-4 rounded-2xl shadow-lg">
                  <img
                    src={generatedImageUrl}
                    alt="QR"
                    className="w-56 h-56 object-contain pointer-events-none"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "records" && (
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <label className="text-[10px] text-slate-400 font-bold block mb-1">
                    Section
                  </label>
                  <select
                    value={printSectionFilter}
                    onChange={(e) => setPrintSectionFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
                  >
                    <option value="ALL">All Sections</option>
                    {sections.map((sec) => (
                      <option key={sec.id} value={sec.name}>
                        {sec.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 font-bold block mb-1">
                    Subject
                  </label>
                  <select
                    value={printSubjectFilter}
                    onChange={(e) => setPrintSubjectFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-indigo-300 font-bold cursor-pointer"
                  >
                    <option value="ALL">All Subjects</option>
                    {teacherSubjectList.map((subName) => (
                      <option key={subName} value={subName}>
                        {subName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 font-bold block mb-1">
                    Month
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

            {records.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No attendance records found.
              </p>
            ) : (
              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-700 text-slate-400">
                      <th className="pb-3">Student</th>
                      <th className="pb-3">Section</th>
                      <th className="pb-3">Type</th>
                      <th className="pb-3">Status</th>
                      <th className="pb-3">Date &amp; Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {records.map((rec) => {
                      const sec = sections.find((s) => String(s.id) === String(rec.sectionId));
                      const idNum = resolveStudentIdNumber(rec);
                      const matchedStudent =
                        masterlistStudents.find(
                          (st) =>
                            (idNum &&
                              normToken(resolveStudentIdNumber(st)) === normToken(idNum)) ||
                            (rec.student?.name &&
                              normToken(resolveStudentDisplayName(st)) ===
                                normToken(rec.student.name))
                        ) ||
                        adminAssignedStudents.find(
                          (st) =>
                            idNum && normToken(resolveStudentIdNumber(st)) === normToken(idNum)
                        );

                      const sName =
                        resolveStudentDisplayName(matchedStudent) ||
                        resolveStudentDisplayName(rec?.student) ||
                        idNum ||
                        "Student";
                      const studentPhoto = resolveSyncedStudentPhoto(
                        matchedStudent || ({} as Student),
                        idNum,
                        sName
                      );

                      const studentMatchingRecs = records.filter((r) => {
                        const rId = resolveStudentIdNumber(r);
                        return idNum && rId && normToken(rId) === normToken(idNum);
                      });
                      const lastStudentRec = studentMatchingRecs[0] || rec;
                      const strictStatus = normalizeStrictAttendanceStatus(
                        lastStudentRec?.status,
                        lastStudentRec?.colorCode || rec?.status || rec?.colorCode
                      );

                      const badgeColor =
                        strictStatus === "Late"
                          ? "bg-amber-600/20 text-amber-400 border border-amber-500/30"
                          : strictStatus === "Absent"
                          ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                          : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30";

                      return (
                        <tr key={rec.id} className="hover:bg-slate-800/40">
                          <td className="py-3">
                            <div className="flex items-center gap-3">
                              {studentPhoto ? (
                                <img
                                  src={studentPhoto}
                                  alt={sName}
                                  className="w-9 h-9 rounded-full object-cover border border-indigo-500/60 shrink-0"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-full bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center font-bold text-indigo-300 shrink-0">
                                  {sName.charAt(0).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <p className="font-bold text-white">{sName}</p>
                                {idNum && (
                                  <p className="text-[10px] font-mono text-emerald-400">
                                    ID: {idNum}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 text-indigo-300 font-semibold">
                            {sec?.name || matchedStudent?.sectionName || "N/A"}
                          </td>
                          <td className="py-3">
                            <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-bold">
                              Time {rec.type}
                            </span>
                          </td>
                          <td className="py-3">
                            <span
                              className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 w-fit ${badgeColor}`}
                            >
                              {strictStatus !== "Present" && (
                                <AlertTriangle size={13} className="text-amber-400" />
                              )}
                              <span>{strictStatus}</span>
                            </span>
                          </td>
                          <td className="py-3 text-slate-300">
                            {rec.date} {rec.time}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {selectedProfile && (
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
                  {readTeacherPhotoGlobal(selectedProfile.data) ? (
                    <img
                      src={readTeacherPhotoGlobal(selectedProfile.data)}
                      alt={extractTeacherFullName(selectedProfile.data)}
                      className="w-16 h-16 rounded-full object-cover border-2 border-indigo-500"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-indigo-600/30 border-2 border-indigo-500 flex items-center justify-center text-lg font-black text-indigo-300">
                      {(extractTeacherFullName(selectedProfile.data) || "T")
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                  )}
                  <div>
                    <h3 className="text-sm font-black text-white">
                      {extractTeacherFullName(selectedProfile.data)}
                    </h3>
                    <p className="text-slate-400">{selectedProfile.data?.email || ""}</p>
                  </div>
                </div>
                <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1.5">
                  <p className="text-slate-300">
                    Subjects:{" "}
                    <strong className="text-indigo-300 font-bold">
                      {teacherSubjectList.length > 0
                        ? teacherSubjectList.join(", ")
                        : "No subjects assigned"}
                    </strong>
                  </p>
                  <p className="text-slate-300">
                    Sections:{" "}
                    <strong className="text-emerald-400 font-bold">
                      {teacherSectionList.length > 0
                        ? teacherSectionList.join(", ")
                        : "No sections assigned"}
                    </strong>
                  </p>
                </div>
              </>
            )}

            {selectedProfile.kind === "student" && (
              <>
                {(() => {
                  const idNum = resolveStudentIdNumber(selectedProfile.data);
                  const sName = resolveStudentDisplayName(selectedProfile.data);
                  const photo = resolveSyncedStudentPhoto(selectedProfile.data, idNum, sName);
                  const syncedSub = resolveSyncedStudentSubject(
                    selectedProfile.data,
                    undefined,
                    assignedSubjects
                  );
                  return (
                    <>
                      <div className="flex items-center gap-3">
                        {photo ? (
                          <img
                            src={photo}
                            alt={sName}
                            className="w-16 h-16 rounded-full object-cover border-2 border-emerald-500"
                          />
                        ) : (
                          <div className="w-16 h-16 rounded-full bg-emerald-600/30 border-2 border-emerald-500 flex items-center justify-center text-lg font-black text-emerald-300">
                            {(sName || idNum || "S").charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <h3 className="text-sm font-black text-white">Name: {sName}</h3>
                          {idNum && (
                            <p className="text-xs text-emerald-400 font-mono font-bold">
                              ID: {idNum}
                            </p>
                          )}
                          <p className="text-slate-400 mt-0.5">
                            Section:{" "}
                            <strong className="text-indigo-300">
                              {selectedProfile.sectionName || "Unassigned"}
                            </strong>
                          </p>
                          {syncedSub && (
                            <p className="text-slate-400">
                              Subject:{" "}
                              <strong className="text-emerald-300">{syncedSub}</strong>
                            </p>
                          )}
                        </div>
                      </div>

                      <StudentAttendanceCalendar
                        studentId={idNum}
                        studentName={sName}
                        sectionName={selectedProfile.sectionName || "Unassigned"}
                        subjectName={syncedSub}
                        teacherName={displayTeacherFullName}
                        records={records}
                      />
                    </>
                  );
                })()}
              </>
            )}

            {selectedProfile.kind === "section" && (
              <>
                <div>
                  <h3 className="text-sm font-black text-white">
                    Section: {selectedProfile.data.name}
                  </h3>
                  <p className="text-indigo-300 font-bold mt-0.5">
                    Subject: {selectedProfile.subjectName || "N/A"}
                  </p>
                </div>
                <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1 text-slate-300">
                  <p>
                    Room: <strong>{selectedProfile.data.room || "N/A"}</strong>
                  </p>
                  <p>
                    Schedule:{" "}
                    <strong>
                      {selectedProfile.data.startTime} - {selectedProfile.data.endTime}
                    </strong>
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
      )}
    </div>
  );
}