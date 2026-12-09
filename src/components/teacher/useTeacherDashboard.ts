import React, { useState, useRef, useCallback, useMemo, useEffect } from "react";
import {
  AttendanceRecord,
  ClassStudent,
  Named,
  SelectedProfileView,
  StrictAttendanceStatus,
  Student,
  StudentNote,
  TeacherClass,
  TeacherDashboardProps,
  TeacherProfileState,
  classLabel,
  normToken,
  normalizeStrictAttendanceStatus,
  printTable,
  subjectLabel
} from "./shared";
import { localDate, formatTime } from "../../lib/dates";
import { compressImageFile } from "../photoSync";
import { apiFetch } from "../../lib/api";
import { useServerRefresh } from "../../hooks/useServerRefresh";

export const NEW_SECTION = "new";

// All data and actions of the screen; the components next to this file only show them
export function useTeacherDashboard({ onLogout, onLogOut }: TeacherDashboardProps) {
  const [activeTab, setActiveTab] = useState<
    | "sections"
    | "adminStudents"
    | "masterlist"
    | "studentLogs"
    | "logs"
    | "tablet"
    | "records"
    | "approvals"
  >("sections");
  const [classes, setClasses] = useState<TeacherClass[]>([]);
  const [allSections, setAllSections] = useState<Named[]>([]);
  const [pendingStudents, setPendingStudents] = useState<Student[]>([]);
  const [assignedSubjects, setAssignedSubjects] = useState<Named[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [studentNotes, setStudentNotes] = useState<StudentNote[]>([]);
  const [teacher, setTeacher] = useState<TeacherProfileState>({
    id: "",
    name: "",
    username: "",
    email: "",
    photoUrl: ""
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [isEditingPhoto, setIsEditingPhoto] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<SelectedProfileView>(null);

  const [latePopupAlert, setLatePopupAlert] = useState<AttendanceRecord | null>(null);
  const seenLateRecordIdsRef = useRef<Set<string>>(new Set());

  const [selectedCalendarClassId, setSelectedCalendarClassId] = useState("");
  const [multiDateMode, setMultiDateMode] = useState<boolean>(true);
  const [calMonthDate, setCalMonthDate] = useState<Date>(() => new Date());
  const [selectedDates, setSelectedDates] = useState<string[]>(() => [localDate()]);
  const [scheduleTimeIn, setScheduleTimeIn] = useState("08:00");
  const [scheduleTimeOut, setScheduleTimeOut] = useState("17:00");
  const [scheduleCutoffTime, setScheduleCutoffTime] = useState("08:30");
  const [scheduleNoteInput, setScheduleNoteInput] = useState("");

  const [masterlistSearch, setMasterlistSearch] = useState("");
  const [openStudentKey, setOpenStudentKey] = useState("");
  const [studentLogClassId, setStudentLogClassId] = useState("ALL");
  const [expandedStudentLogIds, setExpandedStudentLogIds] = useState<Record<string, boolean>>({});
  const [recordsClassId, setRecordsClassId] = useState("ALL");
  const [printMonthFilter, setPrintMonthFilter] = useState(() => localDate().slice(0, 7));

  const [expandedClasses, setExpandedClasses] = useState<Record<string, boolean>>({});
  const [addingDateClassId, setAddingDateClassId] = useState<string | null>(null);
  const [newDateForm, setNewDateForm] = useState({ date: localDate(), room: "" });
  const [classForm, setClassForm] = useState({
    sectionId: "",
    sectionName: "",
    subjectId: "",
    room: "",
    date: localDate(),
    startTime: "08:00",
    endTime: "17:00",
    absentCutoffTime: "08:30"
  });

  // Everything on this screen comes from the server
  const fetchTeacherData = useCallback(async () => {
    const { ok, data } = await apiFetch("/api/state/teacher");
    if (!ok || !data?.success) {
      setLoadError(data?.error || "Could not load your data from the server.");
      return;
    }
    setLoadError("");
    if (data.teacher) setTeacher(data.teacher);
    setAssignedSubjects(data.assignedSubjects);
    setAllSections(data.sections);
    setClasses(data.classes);
    setPendingStudents(data.pendingStudents);
    setRecords(data.records);
    setStudentNotes(data.studentNotes);

    // Keep the current choice only while it still exists
    const exists = (id: string) => data.classes.some((c: TeacherClass) => c.id === id);
    const keepFilter = (prev: string) => (exists(prev) ? prev : "ALL");
    setSelectedCalendarClassId((prev) => (exists(prev) ? prev : data.classes[0]?.id || ""));
    setStudentLogClassId(keepFilter);
    setRecordsClassId(keepFilter);
  }, []);

  useServerRefresh(fetchTeacherData);

  // Saves on the server, then reloads. Nothing changes on screen if the save fails.
  const saveChange = async (
    endpoint: string,
    method: string,
    body: unknown,
    successText: string
  ): Promise<any | null> => {
    setError("");
    setSuccessMsg("");
    setLoading(true);
    const { ok, data } = await apiFetch(endpoint, { method, body: JSON.stringify(body) });
    setLoading(false);
    if (!ok || !data?.success) {
      setError(data?.error || "The change was not saved. Please try again.");
      return null;
    }
    await fetchTeacherData();
    setSuccessMsg(successText);
    return data;
  };

  // Returns an error message, or "" when saved
  const handleSaveStudentNote = async (note: Omit<StudentNote, "id">): Promise<string> => {
    const { ok, data } = await apiFetch("/api/teacher/student-notes", {
      method: "PUT",
      body: JSON.stringify(note)
    });
    if (!ok || !data?.success) return data?.error || "The note was not saved.";
    await fetchTeacherData();
    return "";
  };

  const classStudents = useMemo<ClassStudent[]>(
    () =>
      classes.flatMap((cls) =>
        cls.students.map((student) => ({ key: `${cls.id}_${student.id}`, student, cls }))
      ),
    [classes]
  );

  // Sections where this teacher has a class
  const ownSections = useMemo<Named[]>(
    () => [...new Map(classes.map((c) => [c.section.id, c.section])).values()],
    [classes]
  );

  useEffect(() => {
    // Today only, so old late arrivals do not pop up every time the page opens. Newest last.
    const today = localDate();
    for (const rec of [...records].reverse()) {
      if (rec.date !== today || rec.status !== "Late") continue;
      if (seenLateRecordIdsRef.current.has(rec.id)) continue;
      seenLateRecordIdsRef.current.add(rec.id);
      setLatePopupAlert(rec);
    }
  }, [records]);

  const masterlistResults = useMemo(() => {
    const q = normToken(masterlistSearch);
    return classStudents.filter(({ student, cls }) =>
      normToken(`${student.name} ${student.id} ${classLabel(cls)} ${cls.room || ""}`).includes(q)
    );
  }, [classStudents, masterlistSearch]);

  const openStudent =
    classStudents.find((row) => row.key === openStudentKey) ||
    (normToken(masterlistSearch) && masterlistResults.length === 1 ? masterlistResults[0] : null);

  const recordsOf = useCallback(
    (studentCode: string, classId: string) =>
      records.filter((r) => r.studentCode === studentCode && r.classId === classId),
    [records]
  );

  const studentLogs = useMemo(
    () =>
      classStudents
        .filter(({ cls }) => studentLogClassId === "ALL" || cls.id === studentLogClassId)
        .map((row) => {
          const logs = recordsOf(row.student.id, row.cls.id);
          const lastDate = logs[0]?.date || "";
          const lastDay = logs.filter((r) => r.date === lastDate);
          const inRec = lastDay.find((r) => r.type === "In");
          const status: StrictAttendanceStatus | "No record" = logs.length
            ? normalizeStrictAttendanceStatus((inRec || logs[0]).status)
            : "No record";
          return {
            ...row,
            logs,
            lastDate: lastDate || "-----",
            status,
            timeIn: inRec?.time || "-----",
            timeOut: lastDay.find((r) => r.type === "Out")?.time || "-----"
          };
        }),
    [classStudents, recordsOf, studentLogClassId]
  );

  const classNameOf = (id: string) => {
    const cls = classes.find((c) => c.id === id);
    return cls ? classLabel(cls) : "All classes";
  };

  const toggleClassDetails = (cls: TeacherClass) => {
    setExpandedClasses((prev) => ({ ...prev, [cls.id]: !prev[cls.id] }));
    setSelectedCalendarClassId(cls.id);
  };

  const handleToggleApproval = (cls: TeacherClass) =>
    saveChange(
      `/api/classes/${cls.id}/approval`,
      "PUT",
      { requireTeacherApproval: !cls.requireTeacherApproval },
      cls.requireTeacherApproval
        ? `Check-ins for ${classLabel(cls)} no longer wait for your approval.`
        : `Check-ins for ${classLabel(cls)} now wait for your approval.`
    );

  const handleApproveAttendance = (recordId: string, status: string) =>
    saveChange(
      "/api/teacher/approve-attendance",
      "POST",
      { recordId, status },
      `Marked as ${status}!`
    );

  const handleClearStudentLogs = async () => {
    const isFiltered = studentLogClassId !== "ALL";
    const question = isFiltered
      ? `Permanently delete ALL attendance records of ${classNameOf(studentLogClassId)}?`
      : "Permanently delete ALL attendance records of your classes?";
    if (!window.confirm(question)) return;

    const saved = await saveChange(
      "/api/attendance/logs/clear",
      "DELETE",
      isFiltered ? { classIds: [studentLogClassId] } : {},
      "Student logs cleared!"
    );
    if (saved) setExpandedStudentLogIds({});
  };

  const handlePrintStudentLogs = () => {
    const win = window.open("", "_blank", "width=940,height=680");
    if (!win) return;
    printTable(win, {
      title: "Student Logs",
      details: { Teacher: teacher.name, Class: classNameOf(studentLogClassId) },
      headers: ["Student Name", "Student ID", "Section", "Subject", "Date", "Time-In", "Time-Out", "Status"],
      rows: studentLogs.map((row) => [
        row.student.name,
        row.student.id,
        row.cls.section.name,
        subjectLabel(row.cls),
        row.lastDate,
        formatTime(row.timeIn),
        formatTime(row.timeOut),
        row.status
      ]),
      empty: "No student logs found."
    });
  };

  const handlePrintScheduleLogs = () => {
    const win = window.open("", "_blank", "width=940,height=680");
    if (!win) return;
    printTable(win, {
      title: "Class Schedule",
      details: { Teacher: teacher.name },
      headers: ["Section", "Subject", "Date", "Room", "Start", "Cutoff", "End", "Notes"],
      rows: classes.flatMap((cls) =>
        cls.schedules.map((sch) => [
          cls.section.name,
          subjectLabel(cls),
          sch.date,
          sch.room || cls.room || "N/A",
          formatTime(sch.startTime),
          formatTime(sch.absentCutoffTime),
          formatTime(sch.endTime),
          sch.note || "-"
        ])
      ),
      empty: "No class dates found."
    });
  };

  const inRecordsFilter = (rec: AttendanceRecord) =>
    recordsClassId === "ALL" || rec.classId === recordsClassId;

  const handlePrintAttendanceRecords = async () => {
    // Opened before the request, or the browser would block it as a pop-up
    const win = window.open("", "_blank", "width=960,height=700");
    if (!win) return;

    // The screen holds the newest records only; a month's report needs all of them
    let toPrint = records;
    if (printMonthFilter) {
      const { ok, data } = await apiFetch(`/api/teacher/records?month=${printMonthFilter}`);
      if (!ok || !data?.success) {
        win.close();
        setError(data?.error || "Could not load the records to print.");
        return;
      }
      toPrint = data.records;
    }
    printTable(win, {
      title: "Attendance Records Report",
      details: {
        Teacher: teacher.name,
        Class: classNameOf(recordsClassId),
        Month: printMonthFilter || "Newest records"
      },
      headers: ["Student Name", "Student ID", "Section", "Subject", "Type", "Status", "Date & Time"],
      rows: toPrint
        .filter(inRecordsFilter)
        .map((rec) => [
          rec.student?.name || "Student",
          rec.studentCode,
          rec.sectionName,
          rec.subjectName,
          `Time ${rec.type}`,
          rec.type === "Out" ? "-" : normalizeStrictAttendanceStatus(rec.status),
          `${rec.date} ${formatTime(rec.time) || "-----"}`
        ]),
      empty: "No attendance records match the selected filters."
    });
  };

  const startAddingDate = (cls: TeacherClass) => {
    setAddingDateClassId(cls.id);
    setNewDateForm({ date: localDate(), room: cls.room || "" });
  };

  const handleAddDate = async (e: React.FormEvent, cls: TeacherClass) => {
    e.preventDefault();
    const saved = await saveChange(
      `/api/classes/${cls.id}/schedules`,
      "PUT",
      {
        dates: [newDateForm.date],
        room: newDateForm.room,
        startTime: cls.startTime,
        absentCutoffTime: cls.absentCutoffTime,
        endTime: cls.endTime
      },
      `${newDateForm.date} added to ${classLabel(cls)}.`
    );
    if (saved) setAddingDateClassId(null);
  };

  const handleDeleteScheduleLog = (scheduleId: string) => {
    if (!window.confirm("Delete this class date?")) return;
    saveChange(`/api/schedules/${scheduleId}`, "DELETE", {}, "Class date deleted!");
  };

  const handleClearAllScheduleLogs = () => {
    if (!window.confirm("Permanently delete ALL dates of your classes?")) return;
    saveChange("/api/schedules/clear", "DELETE", {}, "All class dates deleted!");
  };

  const handleDeleteClass = (cls: TeacherClass) => {
    const question = `Delete ${classLabel(cls)} and its schedule? Its attendance will no longer be shown to you. The students stay in section ${cls.section.name}.`;
    if (!window.confirm(question)) return;
    saveChange(`/api/classes/${cls.id}`, "DELETE", {}, `${classLabel(cls)} deleted.`);
  };

  const handleTeacherPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    let photoUrl = "";
    try {
      photoUrl = await compressImageFile(file, 180, 0.55);
    } catch {
      setError("Failed to process image.");
      return;
    }
    const saved = await saveChange(
      "/api/teacher/profile",
      "PUT",
      { photoUrl },
      "Profile picture updated!"
    );
    if (saved) setIsEditingPhoto(false);
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    const isNew = classForm.sectionId === NEW_SECTION;
    const saved = await saveChange(
      "/api/classes",
      "POST",
      {
        ...classForm,
        sectionId: isNew ? "" : classForm.sectionId,
        sectionName: isNew ? classForm.sectionName : ""
      },
      "Class created. Pick its other dates in the calendar below."
    );
    if (!saved) return;
    setSelectedCalendarClassId(saved.class.id);
    setClassForm((prev) => ({ ...prev, sectionId: "", sectionName: "", subjectId: "", room: "" }));
  };

  const handleAssignSection = (student: Student, section: Named) =>
    saveChange(
      `/api/teacher/students/${student.id}/section`,
      "PUT",
      { sectionId: section.id },
      `${student.name} is now in section ${section.name}.`
    );

  // For irregular students: their own section stays the same
  const handleSetTaking = (cls: TeacherClass, studentCode: string, taking: boolean) =>
    saveChange(
      `/api/classes/${cls.id}/students/${encodeURIComponent(studentCode.trim())}`,
      "PUT",
      { taking },
      taking
        ? `Student ${studentCode} now takes ${classLabel(cls)}.`
        : `Student ${studentCode} no longer takes ${classLabel(cls)}.`
    );

  const triggerLogout = () => (onLogout || onLogOut)?.();

  const pendingApprovalRecords = records.filter((r) => r.status === "Pending Approval");
  const subjectNames = assignedSubjects.map((s) => s.name);

  const calYear = calMonthDate.getFullYear();
  const calMonth = calMonthDate.getMonth();
  const calMonthLabel = calMonthDate.toLocaleString("en-US", { month: "long", year: "numeric" });

  const calendarClass = classes.find((c) => c.id === selectedCalendarClassId) || null;

  // Start from the chosen class's own hours
  useEffect(() => {
    if (!calendarClass) return;
    setScheduleTimeIn(calendarClass.startTime || "08:00");
    setScheduleTimeOut(calendarClass.endTime || "17:00");
    setScheduleCutoffTime(calendarClass.absentCutoffTime || "08:30");
    setScheduleNoteInput("");
  }, [calendarClass?.id]);

  const scheduleByDate = useMemo(
    () => new Map((calendarClass?.schedules || []).map((sch) => [sch.date, sch])),
    [calendarClass]
  );

  const calendarMonthCells = useMemo(() => {
    const firstDow = new Date(calYear, calMonth, 1).getDay();
    const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
    return [
      ...Array.from({ length: firstDow }, () => ({ day: null as number | null, dateKey: "" })),
      ...Array.from({ length: totalDays }, (_, i) => ({
        day: i + 1,
        dateKey: localDate(new Date(calYear, calMonth, i + 1))
      }))
    ];
  }, [calMonth, calYear]);

  const handleToggleCalendarDate = (dateKey: string) => {
    if (!multiDateMode) setSelectedDates([dateKey]);
    else if (selectedDates.includes(dateKey)) {
      setSelectedDates(selectedDates.filter((d) => d !== dateKey));
      return;
    } else setSelectedDates([...selectedDates, dateKey].sort());

    const existing = scheduleByDate.get(dateKey);
    if (existing) {
      setScheduleTimeIn(existing.startTime);
      setScheduleTimeOut(existing.endTime);
      setScheduleCutoffTime(existing.absentCutoffTime);
      setScheduleNoteInput(existing.note || "");
    }
  };

  const handleSaveDates = async () => {
    if (!calendarClass) {
      setError("Create a class first.");
      return;
    }
    if (!selectedDates.length) {
      setError("Choose at least one date in the calendar.");
      return;
    }
    await saveChange(
      `/api/classes/${calendarClass.id}/schedules`,
      "PUT",
      {
        dates: selectedDates,
        room: calendarClass.room || "",
        startTime: scheduleTimeIn,
        absentCutoffTime: scheduleCutoffTime,
        endTime: scheduleTimeOut,
        note: scheduleNoteInput.trim()
      },
      `Saved ${selectedDates.length} date(s) for ${classLabel(calendarClass)}, ${scheduleTimeIn} to ${scheduleTimeOut}. Students can see notes in My Attendance.`
    );
  };

  return {
    activeTab,
    setActiveTab,
    classes,
    allSections,
    ownSections,
    assignedSubjects,
    subjectNames,
    pendingStudents,
    records,
    shownRecords: records.filter(inRecordsFilter),
    recordsOf,
    loading,
    studentNotes,
    error,
    loadError,
    successMsg,
    latePopupAlert,
    setLatePopupAlert,
    selectedProfile,
    setSelectedProfile,
    setSelectedCalendarClassId,
    multiDateMode,
    setMultiDateMode,
    setCalMonthDate,
    selectedDates,
    scheduleTimeIn,
    setScheduleTimeIn,
    scheduleTimeOut,
    setScheduleTimeOut,
    scheduleCutoffTime,
    setScheduleCutoffTime,
    scheduleNoteInput,
    setScheduleNoteInput,
    classStudents,
    masterlistSearch,
    setMasterlistSearch,
    masterlistResults,
    openStudent,
    openStudentKey,
    setOpenStudentKey,
    studentLogClassId,
    setStudentLogClassId,
    studentLogs,
    expandedStudentLogIds,
    setExpandedStudentLogIds,
    recordsClassId,
    setRecordsClassId,
    printMonthFilter,
    setPrintMonthFilter,
    expandedClasses,
    addingDateClassId,
    setAddingDateClassId,
    newDateForm,
    setNewDateForm,
    teacher,
    isEditingPhoto,
    setIsEditingPhoto,
    classForm,
    setClassForm,
    handleSaveStudentNote,
    toggleClassDetails,
    handleToggleApproval,
    handleApproveAttendance,
    handleClearStudentLogs,
    handlePrintStudentLogs,
    handlePrintScheduleLogs,
    startAddingDate,
    handleAddDate,
    handleDeleteScheduleLog,
    handleClearAllScheduleLogs,
    handlePrintAttendanceRecords,
    handleDeleteClass,
    handleTeacherPhotoUpload,
    handleCreateClass,
    handleAssignSection,
    handleSetTaking,
    triggerLogout,
    pendingApprovalRecords,
    calYear,
    calMonth,
    calMonthLabel,
    calendarClass,
    scheduleByDate,
    calendarMonthCells,
    handleToggleCalendarDate,
    handleSaveDates
  };
}

export type TeacherDashboardState = ReturnType<typeof useTeacherDashboard>;
