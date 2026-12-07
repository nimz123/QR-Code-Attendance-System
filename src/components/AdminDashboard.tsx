import React, { useEffect, useState } from 'react';
import {
  StudentRecoveryRequest,
  readStudentRecoveryRequests,
  findPendingRequestForStudent,
  StudentNameExclamationBadge,
  StudentRequestCountBadge,
  StudentRecoveryRequestBanner,
  generateSixDigitOtp,
  resolveStudentRecoveryRequest
} from './StudentRecoveryBadge';
import { Search, UserCheck, Plus, X, Calendar, Eye, EyeOff } from 'lucide-react';
import {
  readTeacherPhotoGlobal,
  readStudentPhotoGlobal,
  saveStudentPhotoGlobal,
  saveTeacherPhotoGlobal,
  STUDENT_LIST_KEYS,
  TEACHER_LIST_KEYS
} from './photoSync';
import {
  getTeacherResetRequestsLocal,
  updateTeacherResetRequestStatus,
  deleteTeacherResetRequest,
  clearTeacherResetRequests,
  TeacherResetRequest
} from './portalFeatures';

interface TeacherAccount {
  id: string;
  name: string;
  fullName?: string;
  username?: string;
  email?: string;
  password?: string;
  role?: string;
  photoUrl?: string;
  avatar?: string;
  sectionName?: string;
  roomName?: string;
  subjectName?: string;
  allowSelfPasswordChange?: boolean;
  passwordResetByAdminAt?: string;
}

interface SubjectEntry {
  id: string;
  name: string;
  teacherId?: string;
  assignedTeacherId?: string;
}

interface SectionEntry {
  id: string;
  name: string;
  teacherId?: string;
  subjectId?: string;
  subject?: string;
  room?: string;
}

type AttendanceMark = 'present' | 'late' | 'absent' | 'no-class';

interface AttendanceRecordEntry {
  date: string;
  status: AttendanceMark;
  studentId?: string;
  studentName?: string;
  teacherId?: string;
  teacherName?: string;
}

interface StudentEntry {
  id: string;
  name?: string;
  username?: string;
  email?: string;
  password?: string;
  defaultPassword?: string;
  updatedPassword?: string;
  isPasswordUpdated?: boolean;
  photoUrl?: string;
  avatar?: string;
  isVerified?: boolean;
  verificationStatus?: 'Pending Verification' | 'Verified' | 'Fully Verified';
  assignedTeacherId?: string;
  assignedTeacherName?: string;
  assignedSubjectName?: string;
  sectionId?: string;
  sectionName?: string;
  roomName?: string;
  attendanceRecords?: AttendanceRecordEntry[];
}

interface AdminDashboardProps {
  token?: string;
  onLogout?: () => void;
  onLogOut?: () => void;
}

type InspectedProfile =
  | { kind: 'student'; data: StudentEntry }
  | { kind: 'teacher'; data: TeacherAccount; subjects: SubjectEntry[]; sections: SectionEntry[] }
  | { kind: 'section'; data: SectionEntry; teacherName: string; subjectName: string }
  | null;

const DELETED_TEACHERS_KEY = 'deleted_teacher_registry';
const DELETED_STUDENTS_KEY = 'deleted_student_registry';

function normalizeNameStrict(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function getNameAndSurnameParts(fullName: unknown): { firstPart: string; surname: string } {
  const tokens = normalizeNameStrict(fullName).split(' ').filter(Boolean);
  if (tokens.length <= 1) {
    return { firstPart: tokens[0] || '', surname: '' };
  }
  return {
    firstPart: tokens.slice(0, -1).join(' '),
    surname: tokens[tokens.length - 1]
  };
}

function isSameNameAndSurname(nameA: unknown, nameB: unknown): boolean {
  const normA = normalizeNameStrict(nameA);
  const normB = normalizeNameStrict(nameB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const partsA = getNameAndSurnameParts(normA);
  const partsB = getNameAndSurnameParts(normB);

  return (
    Boolean(partsA.firstPart) &&
    Boolean(partsA.surname) &&
    partsA.firstPart === partsB.firstPart &&
    partsA.surname === partsB.surname
  );
}

function validateStrictStudentNameSurname(
  candidateName: unknown,
  existingStudents: StudentEntry[],
  excludeStudentId?: string
): { valid: boolean; message?: string } {
  const cleanName = normalizeNameStrict(candidateName);
  if (!cleanName) {
    return { valid: false, message: 'Please enter the student full name.' };
  }

  const duplicate = existingStudents.some((st) => {
    if (excludeStudentId && String(st.id).trim() === String(excludeStudentId).trim()) {
      return false;
    }
    return isSameNameAndSurname(cleanName, st.name || st.username || '');
  });

  if (duplicate) {
    return {
      valid: false,
      message: 'Caution: Name existed — a student with the same name and surname already exists.'
    };
  }

  return { valid: true };
}

function resolveStudentPasswordState(
  student?: Partial<StudentEntry> | null,
  fallbackId = ''
): {
  isUpdated: boolean;
  displayPassword: string;
  statusLabel: 'updated password' | 'default';
} {
  const idStr = String(student?.id || (student as any)?.studentId || fallbackId || '').trim();
  const initialDefault = String(
    student?.defaultPassword || idStr || student?.password || ''
  ).trim();

  let changedPassFromStorage = '';
  let explicitChangedFlag = Boolean(
    student?.isPasswordUpdated ||
      (student as any)?.passwordChanged ||
      (student as any)?.passwordChangedByStudent ||
      (student as any)?.hasChangedPassword ||
      (student as any)?.newPassword
  );

  if (typeof window !== 'undefined' && idStr) {
    try {
      const fromStudentPassKey = String(
        localStorage.getItem(`student_pass_${idStr}`) || ''
      ).trim();
      if (fromStudentPassKey && fromStudentPassKey !== initialDefault) {
        changedPassFromStorage = fromStudentPassKey;
        explicitChangedFlag = true;
      }
      if (localStorage.getItem(`student_pass_updated_${idStr}`) === 'true') {
        explicitChangedFlag = true;
      }
    } catch {}
  }

  const candidateUpdated = String(
    (student as any)?.newPassword ||
      student?.updatedPassword ||
      changedPassFromStorage ||
      (explicitChangedFlag ? student?.password || '' : '')
  ).trim();

  if (
    explicitChangedFlag ||
    (candidateUpdated && initialDefault && candidateUpdated !== initialDefault)
  ) {
    const finalUpdatedPass = candidateUpdated || String(student?.password || '').trim();
    if (typeof window !== 'undefined' && idStr) {
      try {
        localStorage.removeItem(`student_default_pass_${idStr}`);
        if (finalUpdatedPass) {
          localStorage.setItem(`student_pass_${idStr}`, finalUpdatedPass);
          localStorage.setItem(`student_pass_updated_${idStr}`, 'true');
        }
      } catch {}
    }
    return {
      isUpdated: true,
      displayPassword: finalUpdatedPass,
      statusLabel: 'updated password'
    };
  }

  const defaultPass = initialDefault || idStr;
  return {
    isUpdated: false,
    displayPassword: defaultPass,
    statusLabel: 'default'
  };
}

function isGhostTeacherEntry(item: any): boolean {
  if (!item || typeof item !== 'object') return true;
  const idVal = String(item.id || '').trim();
  const nameVal = String(item.name || item.fullName || '').trim();
  const unameVal = String(item.username || '').trim();
  const emailVal = String(item.email || '').trim();
  if (!idVal && !nameVal && !unameVal && !emailVal) return true;
  if (!idVal && nameVal.toLowerCase() === 'teacher' && unameVal.toLowerCase() === 'teacher') {
    return true;
  }
  return false;
}

const SECTION_STORAGE_KEYS = [
  'teacher_sections',
  'sections',
  'admin_sections',
  'created_sections',
  'class_sections',
  'teacher_class_sections'
];

const SUBJECT_STORAGE_KEYS = [
  'admin_subjects_list',
  'subjects',
  'assigned_subjects',
  'teacher_subjects',
  'admin_subjects'
];

const EXTRA_STUDENT_KEYS = [
  'users',
  'registered_users',
  'accounts',
  'student_accounts',
  'enrolled_students',
  'verified_students',
  'student_verifications',
  'admin_assigned_teacher_students'
];

const ATTENDANCE_STORAGE_KEYS = [
  'attendance_records',
  'student_attendance_records',
  'attendance_logs',
  'qr_attendance_records',
  'teacher_attendance_records',
  'student_dashboard_attendance'
];

function isValidImageUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const cleaned = val.trim().replace(/^"+|"+$/g, '');
  if (!cleaned || cleaned.length < 5 || cleaned.toLowerCase().includes('text/html')) {
    return false;
  }
  return (
    cleaned.startsWith('data:image/') ||
    cleaned.startsWith('http://') ||
    cleaned.startsWith('https://') ||
    cleaned.startsWith('blob:') ||
    cleaned.startsWith('/')
  );
}

function resolveStudentPhotoForAdmin(student?: Partial<StudentEntry> | null): string {
  if (!student && typeof window === 'undefined') return '';

  if (student) {
    try {
      const synced = readStudentPhotoGlobal(student as any);
      if (isValidImageUrl(synced)) return synced.trim();
    } catch {}

    const directCandidates = [student.photoUrl, student.avatar, (student as any).photo];
    for (const candidate of directCandidates) {
      if (isValidImageUrl(candidate)) return candidate.trim().replace(/^"+|"+$/g, '');
    }
  }

  if (typeof window !== 'undefined' && student) {
    const targetId = String(student.id || '').trim().toLowerCase();
    const targetKeys = [student.id, student.name, student.username, student.email]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);

    if (targetKeys.length > 0) {
      for (const key of [...STUDENT_LIST_KEYS, ...EXTRA_STUDENT_KEYS]) {
        try {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.students)
            ? parsed.students
            : [];
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const itemId = String(item.id || item.studentId || '').trim().toLowerCase();
            if (targetId && itemId && targetId !== itemId) continue;

            const itemKeys = [
              item.id,
              item.studentId,
              item.userId,
              item.name,
              item.studentName,
              item.username,
              item.email
            ]
              .map((v) => String(v || '').trim().toLowerCase())
              .filter(Boolean);
            if (itemKeys.some((k) => targetKeys.includes(k))) {
              const foundImg = item.photoUrl || item.avatar || item.photo;
              if (isValidImageUrl(foundImg)) {
                return foundImg.trim().replace(/^"+|"+$/g, '');
              }
            }
          }
        } catch {}
      }
    }
  }

  return '';
}

function isStudentFullyVerified(st?: Partial<StudentEntry> | null): boolean {
  if (!st) return false;
  const statusStr = String(st.verificationStatus || '').trim().toLowerCase();
  return Boolean(
    st.isVerified === true ||
      statusStr === 'verified' ||
      statusStr === 'fully verified'
  );
}

function resolveVerifiedStudentPhoto(st?: Partial<StudentEntry> | null): string {
  if (!st || !isStudentFullyVerified(st)) return '';
  const resolved = resolveStudentPhotoForAdmin(st);
  if (isValidImageUrl(resolved)) return resolved.trim();
  const fallback = [st.photoUrl, st.avatar].find(isValidImageUrl);
  return fallback ? fallback.trim().replace(/^"+|"+$/g, '') : '';
}

function resolveTeacherFullEmail(
  username: string,
  matchedTeacher?: TeacherAccount | null,
  requestObj?: any
): string {
  const direct = String(
    requestObj?.email || requestObj?.teacherEmail || matchedTeacher?.email || ''
  ).trim();
  if (direct) return direct;

  if (typeof window !== 'undefined') {
    const targetKeys = [
      username,
      matchedTeacher?.id,
      matchedTeacher?.name,
      matchedTeacher?.username
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);

    const searchLists = (raw: string | null) => {
      if (!raw) return '';
      try {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.teachers)
          ? parsed.teachers
          : Array.isArray(parsed?.users)
          ? parsed.users
          : [];
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const itemKeys = [item.id, item.username, item.name, item.fullName, item.email]
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean);
          if (itemKeys.some((k) => targetKeys.includes(k))) {
            const em = String(item.email || '').trim();
            if (em) return em;
          }
        }
      } catch {}
      return '';
    };

    for (const k of [
      ...TEACHER_LIST_KEYS,
      'users',
      'registered_users',
      'accounts',
      'teacher_accounts'
    ]) {
      const found = searchLists(localStorage.getItem(k));
      if (found) return found;
    }
  }

  return '';
}

function resolveTeacherResetPhoto(
  username: string,
  matchedTeacher?: TeacherAccount | null,
  requestObj?: any
): string {
  const reqPhoto = [
    requestObj?.photoUrl,
    requestObj?.avatar,
    requestObj?.teacherPhoto,
    requestObj?.photo
  ].find(isValidImageUrl);
  if (reqPhoto) return reqPhoto.trim().replace(/^"+|"+$/g, '');

  if (matchedTeacher) {
    const synced = readTeacherPhotoGlobal(matchedTeacher);
    if (isValidImageUrl(synced)) return synced.trim();
    const tPhoto = [matchedTeacher.photoUrl, matchedTeacher.avatar].find(isValidImageUrl);
    if (tPhoto) return tPhoto.trim().replace(/^"+|"+$/g, '');
  }

  if (typeof window !== 'undefined') {
    const targetId = String(matchedTeacher?.id || '').trim().toLowerCase();
    const targetKeys = [
      username,
      matchedTeacher?.id,
      matchedTeacher?.name,
      matchedTeacher?.username,
      matchedTeacher?.email
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);

    for (const k of [
      ...TEACHER_LIST_KEYS,
      'users',
      'registered_users',
      'accounts',
      'teacher_accounts'
    ]) {
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.teachers)
          ? parsed.teachers
          : Array.isArray(parsed?.users)
          ? parsed.users
          : [];
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const itemId = String(item.id || '').trim().toLowerCase();
          if (targetId && itemId && targetId !== itemId) continue;

          const itemKeys = [item.id, item.username, item.name, item.fullName, item.email]
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean);
          if (itemKeys.some((kVal) => targetKeys.includes(kVal))) {
            const syncedItem = readTeacherPhotoGlobal(item);
            if (isValidImageUrl(syncedItem)) return syncedItem.trim();
            const foundImg = item.photoUrl || item.avatar || item.photo;
            if (isValidImageUrl(foundImg)) {
              return foundImg.trim().replace(/^"+|"+$/g, '');
            }
          }
        }
      } catch {}
    }
  }

  return '';
}

function formatDateKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function normalizeAttendanceStatus(rawStatus: any): AttendanceMark | null {
  const s = String(rawStatus || '')
    .trim()
    .toLowerCase();
  if (s === 'present' || s === 'on-time' || s === 'ontime' || s === 'time-in') return 'present';
  if (s === 'late' || s === 'tardy') return 'late';
  if (s === 'absent' || s === 'missing' || s === 'no-show') return 'absent';
  if (
    s === 'no-class' ||
    s === 'no class' ||
    s === 'noclass' ||
    s === 'holiday' ||
    s === 'suspended'
  ) {
    return 'no-class';
  }
  return null;
}

function generateUniqueSixDigitId(existingStudents: StudentEntry[]): string {
  const usedIds = new Set<string>(
    existingStudents
      .flatMap((s) => [String(s.id || '').trim(), String(s.password || '').trim()])
      .filter(Boolean)
  );

  if (typeof window !== 'undefined') {
    for (const key of [...STUDENT_LIST_KEYS, ...EXTRA_STUDENT_KEYS]) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.students)
          ? parsed.students
          : [];
        for (const item of list) {
          const idVal = String(item?.studentId || item?.id || '').trim();
          const passVal = String(item?.password || item?.defaultPassword || '').trim();
          if (idVal) usedIds.add(idVal);
          if (passVal) usedIds.add(passVal);
        }
      } catch {}
    }
  }

  let candidate = '';
  let safetyCounter = 0;
  do {
    const num = Math.floor(100000 + Math.random() * 900000);
    candidate = String(num);
    safetyCounter += 1;
  } while (usedIds.has(candidate) && safetyCounter < 5000);

  return candidate;
}

function isStudentFaceVerified(item: any): boolean {
  if (typeof item?.isVerified === 'boolean' && item.isVerified) return true;
  if (typeof item?.faceVerified === 'boolean' && item.faceVerified) return true;
  const statusStr = String(item?.verificationStatus || item?.faceStatus || '').toLowerCase();
  if (statusStr.includes('verified') || statusStr.includes('approved')) return true;
  return false;
}

function readStudentAttendanceRecords(student: StudentEntry): AttendanceRecordEntry[] {
  const recMap = new Map<string, AttendanceRecordEntry>();

  const ingestRec = (entry: any, fallbackStudentId?: string, fallbackStudentName?: string) => {
    if (!entry || typeof entry !== 'object') return;
    const recStuId = String(entry.studentId || entry.userId || fallbackStudentId || '')
      .trim()
      .toLowerCase();
    const recStuName = normalizeNameStrict(
      entry.studentName || entry.name || fallbackStudentName || ''
    );

    const targetIds = [student.id, student.username]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    const targetName = normalizeNameStrict(student.name || student.username || '');

    const matchesStudent =
      (recStuId && targetIds.includes(recStuId)) ||
      (recStuName && targetName && isSameNameAndSurname(recStuName, targetName));

    if (!matchesStudent) return;

    const rawDate = String(entry.date || entry.day || entry.timestamp || '').slice(0, 10);
    const status = normalizeAttendanceStatus(
      entry.status || entry.attendanceStatus || entry.state || entry.type
    );
    if (!rawDate || !status) return;

    recMap.set(rawDate, { date: rawDate, status });
  };

  if (Array.isArray(student.attendanceRecords)) {
    student.attendanceRecords.forEach((r) => ingestRec(r, student.id, student.name));
  }

  if (typeof window !== 'undefined') {
    for (const key of ATTENDANCE_STORAGE_KEYS) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.records)
          ? parsed.records
          : Array.isArray(parsed?.attendance)
          ? parsed.attendance
          : [];
        list.forEach((item: any) => ingestRec(item));
      } catch {}
    }
  }

  return Array.from(recMap.values());
}

function readTeacherClassCalendarRecords(teacher: TeacherAccount): AttendanceRecordEntry[] {
  const recMap = new Map<string, AttendanceRecordEntry>();
  const teacherKeys = [teacher.id, teacher.name, teacher.username, teacher.email]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  const ingestEntry = (entry: any) => {
    if (!entry || typeof entry !== 'object') return;
    const entryTeacherKeys = [
      entry.teacherId,
      entry.assignedTeacherId,
      entry.teacherName,
      entry.instructorId,
      entry.instructorName
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);

    if (entryTeacherKeys.length > 0 && !entryTeacherKeys.some((k) => teacherKeys.includes(k))) {
      return;
    }

    const rawDate = String(entry.date || entry.day || entry.timestamp || '').slice(0, 10);
    if (!rawDate) return;

    const rawType = String(
      entry.classStatus || entry.status || entry.attendanceStatus || entry.state || ''
    )
      .trim()
      .toLowerCase();

    let status: 'present' | 'no-class' | null = null;
    if (
      rawType === 'no-class' ||
      rawType === 'no class' ||
      rawType === 'noclass' ||
      rawType === 'holiday' ||
      rawType === 'suspended' ||
      entry.noClass === true ||
      entry.hasClass === false
    ) {
      status = 'no-class';
    } else if (
      rawType === 'present' ||
      rawType === 'has-class' ||
      rawType === 'class' ||
      rawType === 'held' ||
      entry.hasClass === true
    ) {
      status = 'present';
    }

    if (status) {
      recMap.set(rawDate, { date: rawDate, status });
    }
  };

  if (typeof window !== 'undefined') {
    for (const key of [
      ...ATTENDANCE_STORAGE_KEYS,
      'teacher_class_calendar',
      'teacher_schedule_logs',
      'class_sessions'
    ]) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.records)
          ? parsed.records
          : Array.isArray(parsed?.classes)
          ? parsed.classes
          : [];
        list.forEach(ingestEntry);
      } catch {}
    }
  }

  return Array.from(recMap.values());
}

function TeacherClassOnlyCalendar({ teacher }: { teacher: TeacherAccount }) {
  const [records, setRecords] = useState<AttendanceRecordEntry[]>(() =>
    readTeacherClassCalendarRecords(teacher)
  );
  const [viewDate, setViewDate] = useState<Date>(() => new Date());

  useEffect(() => {
    setRecords(readTeacherClassCalendarRecords(teacher));
  }, [teacher]);

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const statusByDate = new Map<string, 'present' | 'no-class'>();
  let presentCount = 0;
  let noClassCount = 0;

  for (const r of records) {
    if (r.status === 'present' || r.status === 'no-class') {
      statusByDate.set(r.date, r.status);
      if (r.status === 'present') presentCount += 1;
      else noClassCount += 1;
    }
  }

  const persistTeacherDayStatus = (day: number, status: 'present' | 'no-class') => {
    const dateKey = formatDateKey(year, month, day);
    const nextMap = new Map<string, AttendanceRecordEntry>();
    for (const item of records) {
      nextMap.set(item.date, item);
    }
    nextMap.set(dateKey, {
      date: dateKey,
      status,
      teacherId: teacher.id,
      teacherName: teacher.name || teacher.username || ''
    });
    const updatedList = Array.from(nextMap.values());
    setRecords(updatedList);

    try {
      const storageKey = 'teacher_class_calendar';
      const existingRaw = localStorage.getItem(storageKey);
      const existingParsed = existingRaw ? JSON.parse(existingRaw) : [];
      const teacherKeys = [teacher.id, teacher.name, teacher.username]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean);
      const otherTeachers = Array.isArray(existingParsed)
        ? existingParsed.filter(
            (item: any) =>
              !teacherKeys.includes(String(item?.teacherId || '').trim().toLowerCase()) &&
              !teacherKeys.includes(String(item?.teacherName || '').trim().toLowerCase())
          )
        : [];
      localStorage.setItem(storageKey, JSON.stringify([...otherTeachers, ...updatedList]));
    } catch {}
  };

  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const calendarCells: Array<{ day: number | null; status: 'present' | 'no-class' | null }> = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    calendarCells.push({ day: null, status: null });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const key = formatDateKey(year, month, d);
    calendarCells.push({ day: d, status: statusByDate.get(key) || null });
  }

  const getCellStyle = (status: 'present' | 'no-class' | null) => {
    if (status === 'present') {
      return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60 font-black';
    }
    if (status === 'no-class') {
      return 'bg-sky-500/25 text-sky-200 border-sky-400/60 font-black';
    }
    return 'bg-[#0d1322] text-slate-500 border-slate-800/80 hover:border-slate-600';
  };

  return (
    <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-indigo-300 font-bold text-xs">
          <Calendar size={14} />
          <span>Teacher Class Calendar ({monthLabel})</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewDate(new Date(year, month - 1, 1))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setViewDate(new Date(year, month + 1, 1))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 py-1.5 px-2">
          <p className="text-[10px] text-emerald-300 font-bold uppercase">Present (Has Class)</p>
          <p className="text-sm font-black text-emerald-200">{presentCount}</p>
        </div>
        <div className="rounded-lg bg-sky-500/15 border border-sky-500/30 py-1.5 px-2">
          <p className="text-[10px] text-sky-300 font-bold uppercase">No Class</p>
          <p className="text-sm font-black text-sky-200">{noClassCount}</p>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px]">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dow) => (
          <div key={dow} className="text-slate-400 font-bold py-0.5">
            {dow}
          </div>
        ))}
        {calendarCells.map((cell, idx) => (
          <button
            key={idx}
            type="button"
            disabled={!cell.day}
            onClick={() => {
              if (!cell.day) return;
              const nextStatus: 'present' | 'no-class' =
                cell.status === 'present' ? 'no-class' : 'present';
              persistTeacherDayStatus(cell.day, nextStatus);
            }}
            title={
              cell.day
                ? `${monthLabel.split(' ')[0]} ${cell.day}: ${
                    cell.status === 'no-class'
                      ? 'NO CLASS'
                      : cell.status === 'present'
                      ? 'PRESENT'
                      : 'Click to mark Present / No Class'
                  }`
                : ''
            }
            className={`h-7 rounded border flex items-center justify-center ${
              cell.day
                ? `${getCellStyle(cell.status)} cursor-pointer`
                : 'border-transparent cursor-default'
            }`}
          >
            {cell.day || ''}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300 pt-0.5">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Present
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> No Class
          </span>
        </div>
        <span className="text-slate-400">Click date to toggle</span>
      </div>
    </div>
  );
}
function VerifiedStudentAttendanceCalendar({ student }: { student: StudentEntry }) {
  const verified = Boolean(student.isVerified || resolveStudentPhotoForAdmin(student));
  const records = readStudentAttendanceRecords(student);
  const [calendarOpen, setCalendarOpen] = useState<boolean>(() => verified);
  const [viewDate, setViewDate] = useState<Date>(() => new Date());

  if (!verified && records.length === 0) {
    return (
      <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 text-[11px] text-amber-300">
        Attendance calendar will open once this student is <strong>Verified</strong> and has
        attendance records.
      </div>
    );
  }

  if (!calendarOpen) {
    return (
      <div className="bg-[#131b2e] border border-slate-700/70 rounded-xl p-3.5 flex items-center justify-between gap-2">
        <div className="text-[11px] text-slate-300">
          Student attendance calendar is ready ({records.length} recorded day(s)).
        </div>
        <button
          type="button"
          onClick={() => setCalendarOpen(true)}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
        >
          Open Calendar
        </button>
      </div>
    );
  }

  const statusByDate = new Map<string, AttendanceMark>();
  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let noClassCount = 0;

  for (const r of records) {
    statusByDate.set(r.date, r.status);
    if (r.status === 'present') presentCount += 1;
    else if (r.status === 'late') lateCount += 1;
    else if (r.status === 'absent') absentCount += 1;
    else if (r.status === 'no-class') noClassCount += 1;
  }

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const calendarCells: Array<{ day: number | null; status: AttendanceMark | null }> = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    calendarCells.push({ day: null, status: null });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const key = formatDateKey(year, month, d);
    calendarCells.push({ day: d, status: statusByDate.get(key) || null });
  }

  const getCellStyle = (status: AttendanceMark | null) => {
    if (status === 'present') {
      return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60 font-black';
    }
    if (status === 'late') {
      return 'bg-amber-500/25 text-amber-200 border-amber-400/60 font-black';
    }
    if (status === 'absent') {
      return 'bg-rose-500/25 text-rose-200 border-rose-400/60 font-black';
    }
    if (status === 'no-class') {
      return 'bg-sky-500/25 text-sky-200 border-sky-400/60 font-black';
    }
    return 'bg-[#0d1322] text-slate-500 border-slate-800/80';
  };

  return (
    <div className="bg-[#131b2e] border border-emerald-500/30 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-emerald-300 font-bold text-xs">
          <Calendar size={14} />
          <span>Student Calendar ({monthLabel})</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewDate(new Date(year, month - 1, 1))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setViewDate(new Date(year, month + 1, 1))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 py-1.5 px-2">
          <p className="text-[10px] text-emerald-300 font-bold uppercase">Present</p>
          <p className="text-sm font-black text-emerald-200">{presentCount}</p>
        </div>
        <div className="rounded-lg bg-amber-500/15 border border-amber-500/30 py-1.5 px-2">
          <p className="text-[10px] text-amber-300 font-bold uppercase">Late</p>
          <p className="text-sm font-black text-amber-200">{lateCount}</p>
        </div>
        <div className="rounded-lg bg-rose-500/15 border border-rose-500/30 py-1.5 px-2">
          <p className="text-[10px] text-rose-300 font-bold uppercase">Absent</p>
          <p className="text-sm font-black text-rose-200">{absentCount}</p>
        </div>
        <div className="rounded-lg bg-sky-500/15 border border-sky-500/30 py-1.5 px-2">
          <p className="text-[10px] text-sky-300 font-bold uppercase">No Class</p>
          <p className="text-sm font-black text-sky-200">{noClassCount}</p>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px]">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dow) => (
          <div key={dow} className="text-slate-400 font-bold py-0.5">
            {dow}
          </div>
        ))}
        {calendarCells.map((cell, idx) => (
          <div
            key={idx}
            title={
              cell.day
                ? `${monthLabel.split(' ')[0]} ${cell.day}: ${
                    cell.status ? cell.status.toUpperCase() : 'No Record'
                  }`
                : ''
            }
            className={`h-7 rounded border flex items-center justify-center ${
              cell.day ? getCellStyle(cell.status) : 'border-transparent'
            }`}
          >
            {cell.day || ''}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-300 pt-0.5">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Present
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> Late
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Absent
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> No Class
        </span>
      </div>
    </div>
  );
}

function readDeletedRegistry(storageKey: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((v) => String(v).trim().toLowerCase()).filter(Boolean));
    }
  } catch {}
  return new Set();
}

function recordDeletedEntries(storageKey: string, identifiers: Array<string | undefined>) {
  if (typeof window === 'undefined') return;
  try {
    const current = readDeletedRegistry(storageKey);
    for (const val of identifiers) {
      const clean = String(val || '').trim().toLowerCase();
      if (clean) current.add(clean);
    }
    localStorage.setItem(storageKey, JSON.stringify(Array.from(current)));
  } catch {}
}

function mergeTwoStudentRecords(primary: StudentEntry, incoming: StudentEntry): StudentEntry {
  const resolvedId = String(primary.id || incoming.id || '').trim();
  const resolvedName = String(
    primary.name || incoming.name || primary.username || incoming.username || resolvedId
  ).trim();
  const passInfo = resolveStudentPasswordState(
    {
      ...incoming,
      ...primary,
      id: resolvedId,
      defaultPassword: primary.defaultPassword || incoming.defaultPassword || resolvedId
    },
    resolvedId
  );

  const mergedSubjects = Array.from(
    new Set(
      [
        ...(primary.assignedSubjectName ? String(primary.assignedSubjectName).split(',') : []),
        ...(incoming.assignedSubjectName ? String(incoming.assignedSubjectName).split(',') : [])
      ]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ).join(', ');

  const verified = Boolean(primary.isVerified || incoming.isVerified);
  const candidatePhoto =
    [primary.photoUrl, primary.avatar, incoming.photoUrl, incoming.avatar].find(isValidImageUrl) ||
    '';

  return {
    ...incoming,
    ...primary,
    id: resolvedId,
    name: resolvedName,
    username: resolvedName,
    password: passInfo.displayPassword,
    defaultPassword: passInfo.isUpdated
      ? undefined
      : primary.defaultPassword || incoming.defaultPassword || resolvedId,
    updatedPassword: passInfo.isUpdated ? passInfo.displayPassword : undefined,
    isPasswordUpdated: passInfo.isUpdated,
    photoUrl: candidatePhoto,
    avatar: candidatePhoto,
    isVerified: verified,
    verificationStatus: verified ? 'Verified' : 'Pending Verification',
    assignedTeacherId: primary.assignedTeacherId || incoming.assignedTeacherId || '',
    assignedTeacherName: primary.assignedTeacherName || incoming.assignedTeacherName || '',
    assignedSubjectName: mergedSubjects,
    sectionId: primary.sectionId || incoming.sectionId || '',
    sectionName: primary.sectionName || incoming.sectionName || '',
    roomName: primary.roomName || incoming.roomName || ''
  };
}

function deduplicateStudentListStrict(list: StudentEntry[]): StudentEntry[] {
  const result: StudentEntry[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const itemNameNorm = normalizeNameStrict(item.name || item.username || '');
    const itemIdNorm = String(item.id || '').trim().toLowerCase();
    if (!itemNameNorm && !itemIdNorm) continue;

    const existingIdx = result.findIndex((existing) => {
      const exIdNorm = String(existing.id || '').trim().toLowerCase();
      if (itemIdNorm && exIdNorm && itemIdNorm === exIdNorm) return true;
      return isSameNameAndSurname(
        item.name || item.username || '',
        existing.name || existing.username || ''
      );
    });

    if (existingIdx >= 0) {
      result[existingIdx] = mergeTwoStudentRecords(result[existingIdx], item);
    } else {
      result.push(mergeTwoStudentRecords(item, item));
    }
  }

  return result;
}

function readAllSectionsFromStorage(): SectionEntry[] {
  if (typeof window === 'undefined') return [];
  const sectionMap = new Map<string, SectionEntry>();

  for (const key of SECTION_STORAGE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.sections)
        ? parsed.sections
        : [];
      for (const sec of list) {
        if (!sec || typeof sec !== 'object') continue;
        const secId = String(sec.id || sec.sectionId || sec.name || '').trim();
        const secName = String(sec.name || sec.sectionName || sec.id || '').trim();
        if (!secId && !secName) continue;
        const mapKey = (secId || secName).toLowerCase();
        const existing = sectionMap.get(mapKey);
        sectionMap.set(mapKey, {
          id: existing?.id || secId || secName,
          name: secName || existing?.name || secId,
          teacherId: String(sec.teacherId || existing?.teacherId || ''),
          subjectId: sec.subjectId || existing?.subjectId || '',
          subject: sec.subject || sec.subjectName || existing?.subject || '',
          room: sec.room || existing?.room || ''
        });
      }
    } catch {}
  }

  return Array.from(sectionMap.values());
}

function resolveStudentRecordId(item: any, existing?: StudentEntry): string {
  const explicitId = String(item?.studentId || item?.id || '').trim();
  const nameLower = normalizeNameStrict(item?.studentName || item?.name || item?.username || '');
  return explicitId || existing?.id || nameLower;
}

function readAllStudentsFromStorage(): StudentEntry[] {
  if (typeof window === 'undefined') return [];
  const deletedSet = readDeletedRegistry(DELETED_STUDENTS_KEY);
  const rawCandidates: StudentEntry[] = [];

  const isDeletedRecord = (rawId: string, rawName: string, username: string) =>
    [rawId, rawName, username]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean)
      .some((k) => deletedSet.has(k));

  const ingestItem = (item: any) => {
    if (!item || typeof item !== 'object') return;
    const rawName = String(
      item.studentName || item.name || item.fullName || item.username || ''
    ).trim();
    const rawId = String(item.studentId || item.id || '').trim();
    const uname = String(item.username || '').trim();

    if (isDeletedRecord(rawId, rawName, uname)) return;
    if (!rawName && !rawId) return;

    const resolvedId = resolveStudentRecordId(item);
    const resolvedName = rawName || resolvedId;
    const passInfo = resolveStudentPasswordState(item, resolvedId);
    const candidatePhoto = [item.photoUrl, item.avatar, item.photo].find(isValidImageUrl) || '';
    const verified = isStudentFaceVerified(item);

    rawCandidates.push({
      ...item,
      id: resolvedId,
      name: resolvedName,
      username: resolvedName,
      password: passInfo.displayPassword,
      defaultPassword: passInfo.isUpdated
        ? undefined
        : String(item.defaultPassword || resolvedId).trim(),
      updatedPassword: passInfo.isUpdated ? passInfo.displayPassword : undefined,
      isPasswordUpdated: passInfo.isUpdated,
      email: item.email || '',
      photoUrl: candidatePhoto,
      avatar: candidatePhoto,
      isVerified: verified,
      verificationStatus: verified ? 'Verified' : 'Pending Verification',
      assignedTeacherId: item.assignedTeacherId || item.teacherId || '',
      assignedTeacherName: item.assignedTeacherName || item.teacherName || '',
      assignedSubjectName: item.assignedSubjectName || item.subjectName || '',
      sectionId: item.sectionId || '',
      sectionName: item.sectionName || item.section?.name || '',
      roomName: item.roomName || item.room || ''
    });
  };

  for (const key of STUDENT_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) parsed.forEach(ingestItem);
      else if (Array.isArray(parsed?.students)) parsed.students.forEach(ingestItem);
    } catch {}
  }

  for (const key of EXTRA_STUDENT_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.students)
        ? parsed.students
        : [];
      for (const entry of list) {
        if (key === 'users' || key === 'registered_users' || key === 'accounts') {
          const role = String(entry?.role || entry?.userType || '').toLowerCase();
          if (role && role !== 'student') continue;
        }
        ingestItem(entry);
      }
    } catch {}
  }

  return deduplicateStudentListStrict(rawCandidates);
}

function readAllSubjectsFromStorage(): SubjectEntry[] {
  if (typeof window === 'undefined') return [];
  const subMap = new Map<string, SubjectEntry>();

  for (const key of SUBJECT_STORAGE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.subjects)
        ? parsed.subjects
        : [];
      for (const s of list) {
        if (!s || typeof s !== 'object') continue;
        const name = String(s.name || s.subjectName || '').trim();
        if (!name) continue;
        const mapKey = name.toLowerCase();
        const existing = subMap.get(mapKey);
        const teacherRef = String(s.teacherId || s.assignedTeacherId || existing?.teacherId || '');
        subMap.set(mapKey, {
          id: existing?.id || String(s.id || `sub_${mapKey.replace(/\s+/g, '_')}`),
          name,
          teacherId: teacherRef,
          assignedTeacherId: teacherRef
        });
      }
    } catch {}
  }

  return Array.from(subMap.values());
}

function readAllTeachersFromStorage(): TeacherAccount[] {
  if (typeof window === 'undefined') return [];
  const deletedSet = readDeletedRegistry(DELETED_TEACHERS_KEY);
  const teacherMap = new Map<string, TeacherAccount>();

  const isExcludedTeacher = (t: any) => {
    if (isGhostTeacherEntry(t)) return true;
    const keys = [t?.id, t?.name, t?.fullName, t?.username, t?.email]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    return keys.some((k) => deletedSet.has(k));
  };

  for (const key of TEACHER_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.teachers)
        ? parsed.teachers
        : [];
      for (const t of list) {
        if (isExcludedTeacher(t)) continue;
        const tId = String(t.id || t.username || t.name || t.email || '').trim();
        if (!tId) continue;
        const mapKey = tId.toLowerCase();
        const existing = teacherMap.get(mapKey);
        const resolvedPhoto =
          readTeacherPhotoGlobal(t) ||
          t.photoUrl ||
          t.avatar ||
          existing?.photoUrl ||
          existing?.avatar ||
          '';
        teacherMap.set(mapKey, {
          ...existing,
          id: existing?.id || tId,
          name: String(t.name || t.fullName || existing?.name || tId).trim(),
          username: String(t.username || existing?.username || t.name || tId).trim(),
          email: String(t.email || existing?.email || '').trim(),
          photoUrl: resolvedPhoto,
          avatar: resolvedPhoto,
          sectionName: String(t.sectionName || t.section || existing?.sectionName || '').trim(),
          roomName: String(t.roomName || t.room || existing?.roomName || '').trim()
        });
      }
    } catch {}
  }

  for (const accKey of ['users', 'registered_users', 'accounts', 'teacher_accounts']) {
    try {
      const raw = localStorage.getItem(accKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      for (const u of parsed) {
        if (!u || typeof u !== 'object') continue;
        if (String(u.role || '').toLowerCase() !== 'teacher') continue;
        if (isExcludedTeacher(u)) continue;
        const tId = String(u.id || u.username || u.name || u.email || '').trim();
        if (!tId) continue;
        const mapKey = tId.toLowerCase();
        if (!teacherMap.has(mapKey)) {
          const resolvedPhoto = readTeacherPhotoGlobal(u) || u.photoUrl || u.avatar || '';
          teacherMap.set(mapKey, {
            id: tId,
            name: String(u.name || u.fullName || u.username || tId).trim(),
            username: String(u.username || u.name || tId).trim(),
            email: String(u.email || '').trim(),
            photoUrl: resolvedPhoto,
            avatar: resolvedPhoto,
            sectionName: String(u.sectionName || u.section || '').trim(),
            roomName: String(u.roomName || u.room || '').trim()
          });
        }
      }
    } catch {}
  }

  return Array.from(teacherMap.values()).filter((t) => !isGhostTeacherEntry(t));
}

function readResetRequestsEverywhere(): TeacherResetRequest[] {
  const map = new Map<string, TeacherResetRequest>();

  const ingestList = (list: any[]) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const username = String(
        item.username || item.teacherUsername || item.name || item.teacherName || ''
      ).trim();
      if (!username) continue;
      const id = String(
        item.id || `${username}_${item.requestedAt || item.createdAt || item.timestamp || ''}`
      ).trim();
      const rawStatus = String(item.status || 'pending').trim().toLowerCase();
      const status: TeacherResetRequest['status'] =
        rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
      const note = String(item.note || item.message || item.reason || '').trim();
      const requestedAt = String(
        item.requestedAt || item.createdAt || item.timestamp || new Date().toISOString()
      );

      map.set(id, {
        ...item,
        id,
        username,
        role: 'teacher',
        note,
        status,
        requestedAt
      });
    }
  };

  try {
    ingestList(getTeacherResetRequestsLocal());
  } catch {}

  if (typeof window !== 'undefined') {
    for (const key of [
      'teacher_password_reset_requests',
      'password_reset_requests',
      'teacher_reset_requests'
    ]) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) ingestList(parsed);
        else if (Array.isArray(parsed?.requests)) ingestList(parsed.requests);
      } catch {}
    }
  }

  return Array.from(map.values());
}
export default function AdminDashboard({ token, onLogout, onLogOut }: AdminDashboardProps) {
  const [flowStep, setFlowStep] = useState<1 | 2 | 3 | 4>(1);

  const [teachers, setTeachers] = useState<TeacherAccount[]>(() => readAllTeachersFromStorage());
  const [subjects, setSubjects] = useState<SubjectEntry[]>(() => readAllSubjectsFromStorage());
  const [sections, setSections] = useState<SectionEntry[]>(() => readAllSectionsFromStorage());
  const [students, setStudents] = useState<StudentEntry[]>(() => readAllStudentsFromStorage());

  const [studentRecoveryRequests, setStudentRecoveryRequests] = useState<StudentRecoveryRequest[]>(
    () => readStudentRecoveryRequests()
  );

  // Step 1: Create Teacher Account Portal
  const [teacherFullName, setTeacherFullName] = useState('');
  const [teacherUsername, setTeacherUsername] = useState('');
  const [teacherEmail, setTeacherEmail] = useState('');
  const [teacherPassword, setTeacherPassword] = useState('');
  const [showTeacherPassword, setShowTeacherPassword] = useState(false);
  const [teacherSearch, setTeacherSearch] = useState('');

  // Step 2: Create Multiple Subjects with Searchable Teacher + Existing Subject Quick-Pick
  const [subjectDrafts, setSubjectDrafts] = useState<string[]>(['']);
  const [subjectTeacherSearch, setSubjectTeacherSearch] = useState('');
  const [newSubjectTeacherId, setNewSubjectTeacherId] = useState('');
  const [subjectMode, setSubjectMode] = useState<'new' | 'existing'>('new');
  const [quickPickSubjectName, setQuickPickSubjectName] = useState('');

  // Step 3: Create Student Verification
  const [newStudentName, setNewStudentName] = useState('');
  const [newStudentEmail, setNewStudentEmail] = useState('');
  const [enrolledStudentSearch, setEnrolledStudentSearch] = useState('');

  // Step 4: 1. Selected Student -> 2. Choose Subject -> 3. Choose Teacher
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [assignTeacherSearch, setAssignTeacherSearch] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  const [inspectedProfile, setInspectedProfile] = useState<InspectedProfile>(null);
  const [, setSyncVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [resetRequests, setResetRequests] = useState<TeacherResetRequest[]>(() =>
    readResetRequestsEverywhere()
  );
  const [activeResetFormId, setActiveResetFormId] = useState<string | null>(null);
  const [resetNewPasswords, setResetNewPasswords] = useState<Record<string, string>>({});
  const [resetRetypePasswords, setResetRetypePasswords] = useState<Record<string, string>>({});
  const [showResetPasswords, setShowResetPasswords] = useState<Record<string, boolean>>({});
  const [showResetRetypePasswords, setShowResetRetypePasswords] = useState<Record<string, boolean>>(
    {}
  );

  const pendingStudentRequestCount = studentRecoveryRequests.filter(
    (r) => r.status === 'pending'
  ).length;

  const getAuthToken = () => {
    if (token) return token;
    return localStorage.getItem('token') || localStorage.getItem('edulectrical_token') || '';
  };

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${getAuthToken()}`
  };

  const broadcastTeachersToStorage = (list: TeacherAccount[]) => {
    if (typeof window === 'undefined' || !Array.isArray(list)) return;
    const clean = list.filter((t) => !isGhostTeacherEntry(t));
    try {
      const serialized = JSON.stringify(clean);
      const allTeacherKeys = Array.from(
        new Set([
          ...TEACHER_LIST_KEYS,
          'teachers',
          'registered_teachers',
          'admin_teachers',
          'admin_registered_teachers',
          'portal_teachers'
        ])
      );
      for (const key of allTeacherKeys) {
        localStorage.setItem(key, serialized);
      }
      window.dispatchEvent(
        new CustomEvent('adminDataUpdated', { detail: { teachers: clean } })
      );
    } catch {}
  };

  const scrubGhostTeachersInStorage = () => {
    if (typeof window === 'undefined') return;
    try {
      const scrubKeys = Array.from(
        new Set([
          ...TEACHER_LIST_KEYS,
          'teachers',
          'registered_teachers',
          'admin_teachers',
          'users',
          'registered_users',
          'accounts',
          'teacher_accounts'
        ])
      );
      for (const k of scrubKeys) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const isGhost = (item: any) => {
          if (!item || typeof item !== 'object') return false;
          if (
            (k === 'users' || k === 'registered_users' || k === 'accounts') &&
            String(item?.role || '').toLowerCase() !== 'teacher'
          ) {
            return false;
          }
          return isGhostTeacherEntry(item);
        };
        if (Array.isArray(parsed)) {
          localStorage.setItem(k, JSON.stringify(parsed.filter((item) => !isGhost(item))));
        } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.teachers)) {
          localStorage.setItem(
            k,
            JSON.stringify({
              ...parsed,
              teachers: parsed.teachers.filter((item: any) => !isGhost(item))
            })
          );
        }
      }
    } catch {}
  };

  const attachLatestPhotosToStudents = (list: StudentEntry[]): StudentEntry[] =>
    deduplicateStudentListStrict(list).map((st) => {
      const photo = resolveStudentPhotoForAdmin(st);
      const verified = isStudentFullyVerified(st);
      const passInfo = resolveStudentPasswordState(st, st.id);
      return {
        ...st,
        password: passInfo.displayPassword,
        defaultPassword: passInfo.isUpdated ? undefined : st.defaultPassword || st.id,
        updatedPassword: passInfo.isUpdated ? passInfo.displayPassword : undefined,
        isPasswordUpdated: passInfo.isUpdated,
        ...(photo ? { photoUrl: photo, avatar: photo } : {}),
        isVerified: verified,
        verificationStatus: verified ? 'Verified' : 'Pending Verification'
      };
    });

  const persistStudentsList = (nextList: StudentEntry[]) => {
    const hydrated = attachLatestPhotosToStudents(nextList);
    setStudents(hydrated);
    try {
      const serialized = JSON.stringify(hydrated);
      for (const key of STUDENT_LIST_KEYS) {
        localStorage.setItem(key, serialized);
      }
      localStorage.setItem('admin_assigned_teacher_students', serialized);
    } catch {}
  };

  const mergeStudentsSafely = (incoming: StudentEntry[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const deletedSet = readDeletedRegistry(DELETED_STUDENTS_KEY);
    setStudents((prev) => {
      const filteredIncoming = incoming.filter((item) => {
        const keys = [item.id, item.name, item.username]
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean);
        return !keys.some((k) => deletedSet.has(k));
      });
      const hydrated = attachLatestPhotosToStudents([...prev, ...filteredIncoming]);
      try {
        const serialized = JSON.stringify(hydrated);
        for (const key of STUDENT_LIST_KEYS) {
          localStorage.setItem(key, serialized);
        }
        localStorage.setItem('admin_assigned_teacher_students', serialized);
      } catch {}
      return hydrated;
    });
  };

  const mergeTeachersSafely = (incoming: TeacherAccount[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const deletedSet = readDeletedRegistry(DELETED_TEACHERS_KEY);
    setTeachers((prev) => {
      const map = new Map<string, TeacherAccount>();
      for (const t of prev) {
        if (isGhostTeacherEntry(t)) continue;
        const keys = [t.id, t.name, t.username, t.email]
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean);
        if (keys.some((k) => deletedSet.has(k))) continue;
        const key = String(t.id || t.username || t.name || '').trim().toLowerCase();
        if (key) map.set(key, t);
      }
      for (const t of incoming) {
        if (isGhostTeacherEntry(t)) continue;
        const keys = [t.id, t.name, t.username, t.email]
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean);
        if (keys.some((k) => deletedSet.has(k))) continue;

        const key = String(t.id || t.username || t.name || '').trim().toLowerCase();
        if (!key) continue;
        const merged = { ...map.get(key), ...t };
        const photo = readTeacherPhotoGlobal(merged) || merged.photoUrl || merged.avatar || '';
        map.set(key, photo ? { ...merged, photoUrl: photo, avatar: photo } : merged);
      }
      const nextList = Array.from(map.values()).filter((item) => !isGhostTeacherEntry(item));
      broadcastTeachersToStorage(nextList);
      return nextList;
    });
  };

  const mergeSubjectsSafely = (incoming: SubjectEntry[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    setSubjects((prev) => {
      const map = new Map<string, SubjectEntry>();
      for (const s of prev) {
        const key = String(s.name || s.id || '').toLowerCase();
        if (key) map.set(key, s);
      }
      for (const s of incoming) {
        const key = String(s.name || s.id || '').toLowerCase();
        if (!key) continue;
        map.set(key, { ...map.get(key), ...s });
      }
      const nextList = Array.from(map.values());
      try {
        const serialized = JSON.stringify(nextList);
        for (const key of SUBJECT_STORAGE_KEYS) {
          localStorage.setItem(key, serialized);
        }
      } catch {}
      return nextList;
    });
  };

  const mergeSectionsSafely = (incoming: SectionEntry[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    setSections((prev) => {
      const map = new Map<string, SectionEntry>();
      for (const sec of prev) {
        const key = String(sec.id || sec.name || '').toLowerCase();
        if (key) map.set(key, sec);
      }
      for (const sec of incoming) {
        const key = String(sec.id || sec.name || '').toLowerCase();
        if (!key) continue;
        map.set(key, { ...map.get(key), ...sec });
      }
      const nextList = Array.from(map.values());
      try {
        const serialized = JSON.stringify(nextList);
        for (const key of SECTION_STORAGE_KEYS) {
          localStorage.setItem(key, serialized);
        }
      } catch {}
      return nextList;
    });
  };

  const syncAllLocalData = () => {
    scrubGhostTeachersInStorage();
    const cleanTeachers = readAllTeachersFromStorage().filter((t) => !isGhostTeacherEntry(t));
    setTeachers(cleanTeachers);
    broadcastTeachersToStorage(cleanTeachers);

    mergeSubjectsSafely(readAllSubjectsFromStorage());
    mergeSectionsSafely(readAllSectionsFromStorage());
    const cleanStudents = attachLatestPhotosToStudents(readAllStudentsFromStorage());
    setStudents(cleanStudents);
    try {
      const serialized = JSON.stringify(cleanStudents);
      for (const key of STUDENT_LIST_KEYS) {
        localStorage.setItem(key, serialized);
      }
    } catch {}
    setResetRequests(readResetRequestsEverywhere());
    setStudentRecoveryRequests(readStudentRecoveryRequests());
  };

  const fetchAdminState = async () => {
    syncAllLocalData();

    try {
      const currentToken = getAuthToken();
      const headers: HeadersInit = {
        'Content-Type': 'application/json',
        ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {})
      };

      const [stateRes, teachersRes] = await Promise.allSettled([
        fetch('/api/state/admin', { headers }),
        fetch('/api/admin/teachers', { headers })
      ]);

      if (stateRes.status === 'fulfilled' && stateRes.value.ok) {
        const contentType = stateRes.value.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const adminData = await stateRes.value.json();
          if (adminData?.success) {
            if (Array.isArray(adminData.teachers) && adminData.teachers.length > 0) {
              mergeTeachersSafely(adminData.teachers);
            }
            if (Array.isArray(adminData.subjects) && adminData.subjects.length > 0) {
              mergeSubjectsSafely(adminData.subjects);
            }
            if (Array.isArray(adminData.sections) && adminData.sections.length > 0) {
              mergeSectionsSafely(adminData.sections);
            }
            if (Array.isArray(adminData.students) && adminData.students.length > 0) {
              mergeStudentsSafely(adminData.students);
            }
          }
        }
      }

      if (teachersRes.status === 'fulfilled' && teachersRes.value.ok) {
        const contentType = teachersRes.value.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const tData = await teachersRes.value.json();
          const serverTeachers = Array.isArray(tData)
            ? tData
            : Array.isArray(tData?.teachers)
            ? tData.teachers
            : [];
          if (serverTeachers.length > 0) {
            mergeTeachersSafely(serverTeachers);
          }
        }
      }
    } catch (err) {
      console.error('Admin fetch error:', err);
    }
  };

  useEffect(() => {
    fetchAdminState();

    const onSyncChange = () => {
      setSyncVersion((n) => n + 1);
      syncAllLocalData();
    };

    const refreshReset = () => {
      setResetRequests(readResetRequestsEverywhere());
      setStudentRecoveryRequests(readStudentRecoveryRequests());
    };

    window.addEventListener('storage', onSyncChange);
    window.addEventListener('focus', refreshReset);
    window.addEventListener('teacher-profile-updated', onSyncChange);
    window.addEventListener('student-profile-updated', onSyncChange);
    window.addEventListener('admin-student-assigned', onSyncChange);
    window.addEventListener('student-recovery-requests-updated', refreshReset);

    return () => {
      window.removeEventListener('storage', onSyncChange);
      window.removeEventListener('focus', refreshReset);
      window.removeEventListener('teacher-profile-updated', onSyncChange);
      window.removeEventListener('student-profile-updated', onSyncChange);
      window.removeEventListener('admin-student-assigned', onSyncChange);
      window.removeEventListener('student-recovery-requests-updated', refreshReset);
    };
  }, []);

  useEffect(() => {
    if (flowStep === 1) {
      fetchAdminState();
    }
  }, [flowStep]);
  const persistSubjectsList = (nextSubjects: SubjectEntry[]) => {
    setSubjects(nextSubjects);
    try {
      const serialized = JSON.stringify(nextSubjects);
      for (const key of SUBJECT_STORAGE_KEYS) {
        localStorage.setItem(key, serialized);
      }
    } catch {}
  };

  const applyAdminNewPasswordToTeacher = async (
    req: TeacherResetRequest,
    newPass: string,
    retypePass: string
  ) => {
    const cleanPass = String(newPass || '').trim();
    const cleanRetype = String(retypePass || '').trim();

    if (!cleanPass || cleanPass.length < 4) {
      setError('Please enter a new password (at least 4 characters).');
      return false;
    }
    if (cleanPass !== cleanRetype) {
      setError('New password and retype password do not match.');
      return false;
    }

    setError('');
    setSuccessMsg('');
    setLoading(true);

    const getFullNameSafe = (obj: any): string =>
      String(obj?.fullName || obj?.name || obj?.teacherName || obj?.username || '').trim();

    const targetUsername = String(req.username || '').trim().toLowerCase();
    const matchedTeacher = (Array.isArray(teachers) ? teachers : []).find((t: any) =>
      [t?.id, t?.username, t?.name, getFullNameSafe(t), t?.email]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
        .includes(targetUsername)
    );

    const completeEmail = resolveTeacherFullEmail(req.username, matchedTeacher, req);
    const resetTimestamp = new Date().toISOString();

    const targetKeys = Array.from(
      new Set(
        [
          req.username,
          req.id,
          req.email,
          matchedTeacher?.id,
          matchedTeacher?.name,
          getFullNameSafe(matchedTeacher),
          matchedTeacher?.username,
          matchedTeacher?.email,
          completeEmail
        ]
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean)
      )
    );

    const matchesTeacherEntry = (entry: any) =>
      [entry?.id, entry?.username, entry?.name, getFullNameSafe(entry), entry?.email]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
        .some((k) => targetKeys.includes(k));

    const sanitizeTeacherRecord = (rec: any) => {
      const {
        oldPassword: _oldPass,
        previousPassword: _prevPass,
        lastPassword: _lastPass,
        passwordHistory: _passHist,
        newPassword: _newPass,
        pass: _pass,
        teacherPassword: _tPass,
        initialPassword: _initPass,
        defaultPassword: _defPass,
        ...rest
      } = rec || {};

      const resolvedId = String(
        rest.id || matchedTeacher?.id || req.id || req.username || ''
      ).trim();
      const resolvedName = String(
        rest.name || getFullNameSafe(rest) || matchedTeacher?.name || req.username || ''
      ).trim();
      const resolvedUsername = String(
        rest.username || matchedTeacher?.username || req.username || resolvedName
      ).trim();

      return {
        ...rest,
        id: resolvedId,
        name: resolvedName,
        fullName: resolvedName,
        username: resolvedUsername,
        role: 'teacher' as const,
        password: cleanPass,
        email: completeEmail || rest.email || '',
        allowSelfPasswordChange: true,
        passwordResetByAdminAt: resetTimestamp
      };
    };

    const preservedTeacher = sanitizeTeacherRecord({
      ...(matchedTeacher || {}),
      id: matchedTeacher?.id || req.id || req.username || '',
      name: matchedTeacher?.name || getFullNameSafe(matchedTeacher) || req.username || '',
      username: matchedTeacher?.username || req.username || '',
      email: completeEmail || matchedTeacher?.email || req.email || '',
      role: 'teacher'
    });

    try {
      const allTeacherStorageKeys = Array.from(
        new Set([
          ...TEACHER_LIST_KEYS,
          'registered_teachers',
          'teachers',
          'teacher_accounts',
          'teacher_credentials'
        ])
      );

      for (const k of allTeacherStorageKeys) {
        const raw = localStorage.getItem(k);
        if (!raw) {
          if (k === 'teachers' || k === 'registered_teachers') {
            localStorage.setItem(k, JSON.stringify([preservedTeacher]));
          }
          continue;
        }

        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const hasMatch = parsed.some((t: any) => matchesTeacherEntry(t));
          const nextArr = hasMatch
            ? parsed.map((t: any) => (matchesTeacherEntry(t) ? sanitizeTeacherRecord(t) : t))
            : k === 'teachers' || k === 'registered_teachers'
            ? [preservedTeacher, ...parsed]
            : parsed;
          localStorage.setItem(k, JSON.stringify(nextArr));
        } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.teachers)) {
          const hasMatch = parsed.teachers.some((t: any) => matchesTeacherEntry(t));
          localStorage.setItem(
            k,
            JSON.stringify({
              ...parsed,
              teachers: hasMatch
                ? parsed.teachers.map((t: any) =>
                    matchesTeacherEntry(t) ? sanitizeTeacherRecord(t) : t
                  )
                : [preservedTeacher, ...parsed.teachers]
            })
          );
        }
      }

      try {
        const rawOverrides = localStorage.getItem('teacher_password_overrides');
        const overrides = rawOverrides ? JSON.parse(rawOverrides) : {};
        const nextOverrides =
          overrides && typeof overrides === 'object' && !Array.isArray(overrides)
            ? { ...overrides }
            : {};
        for (const key of targetKeys) {
          nextOverrides[key] = cleanPass;
        }
        localStorage.setItem('teacher_password_overrides', JSON.stringify(nextOverrides));
      } catch {}

      setTeachers((prev: any[]) => {
        const list = Array.isArray(prev) ? prev : [];
        const exists = list.some((t: any) => matchesTeacherEntry(t));
        const nextList = exists
          ? list.map((t: any) => (matchesTeacherEntry(t) ? sanitizeTeacherRecord(t) : t))
          : [preservedTeacher, ...list];
        broadcastTeachersToStorage(nextList);
        return nextList;
      });

      setSuccessMsg(`New password applied for ${preservedTeacher.name || req.username}.`);
      return true;
    } catch (err) {
      console.error(err);
      setError('Failed to apply new password.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSubject = async (subject: SubjectEntry) => {
    if (!window.confirm(`Delete subject "${subject.name}"?`)) return;

    const targetId = String(subject.id).toLowerCase();
    const targetName = String(subject.name).toLowerCase();
    const matchesSub = (s: any) =>
      String(s?.id || '').toLowerCase() === targetId ||
      String(s?.name || s?.subjectName || '').toLowerCase() === targetName;

    const updated = subjects.filter((s) => !matchesSub(s));
    persistSubjectsList(updated);

    if (String(selectedSubjectId).toLowerCase() === targetId) {
      setSelectedSubjectId('');
    }

    try {
      for (const key of SUBJECT_STORAGE_KEYS) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localStorage.setItem(key, JSON.stringify(parsed.filter((item) => !matchesSub(item))));
        } else if (Array.isArray(parsed?.subjects)) {
          localStorage.setItem(
            key,
            JSON.stringify({
              ...parsed,
              subjects: parsed.subjects.filter((item: any) => !matchesSub(item))
            })
          );
        }
      }
    } catch {}

    try {
      if (getAuthToken()) {
        await Promise.allSettled([
          fetch(`/api/admin/subjects/${encodeURIComponent(subject.id)}`, {
            method: 'DELETE',
            headers: authHeaders
          }),
          fetch(`/api/subjects/${encodeURIComponent(subject.id)}`, {
            method: 'DELETE',
            headers: authHeaders
          })
        ]);
      }
    } catch {}

    setSuccessMsg(`Deleted subject "${subject.name}".`);
  };

  const handleCreateTeacherPortal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherFullName.trim()) return;

    setError('');
    setSuccessMsg('');
    setLoading(true);

    const createdAccount: TeacherAccount = {
      id: `teacher_${Date.now()}`,
      name: teacherFullName.trim(),
      fullName: teacherFullName.trim(),
      username: (teacherUsername || teacherFullName).trim(),
      email:
        teacherEmail.trim() ||
        `${teacherFullName.trim().toLowerCase().replace(/\s+/g, '.')}@edu.com`,
      password: teacherPassword.trim() || undefined,
      role: 'teacher'
    };

    const commitTeacher = (accountToSave: TeacherAccount) => {
      setTeachers((prev) => {
        const nextTeachers = [
          ...prev.filter(
            (t) =>
              !isGhostTeacherEntry(t) &&
              String(t.id).trim().toLowerCase() !==
                String(accountToSave.id).trim().toLowerCase() &&
              String(t.username || '').trim().toLowerCase() !==
                String(accountToSave.username || '').trim().toLowerCase()
          ),
          accountToSave
        ];
        broadcastTeachersToStorage(nextTeachers);
        return nextTeachers;
      });
    };

    try {
      const res = await fetch('/api/admin/teachers', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: createdAccount.name,
          username: createdAccount.username,
          email: createdAccount.email,
          password: teacherPassword
        })
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json() : null;
      const finalAccount = data?.success && data?.teacher ? data.teacher : createdAccount;

      commitTeacher(finalAccount);
      setTeacherFullName('');
      setTeacherUsername('');
      setTeacherEmail('');
      setTeacherPassword('');
      setShowTeacherPassword(false);
      setSuccessMsg(`Teacher account portal created for ${finalAccount.name}!`);
      await fetchAdminState();
    } catch {
      commitTeacher(createdAccount);
      setTeacherFullName('');
      setTeacherUsername('');
      setTeacherEmail('');
      setTeacherPassword('');
      setShowTeacherPassword(false);
      setSuccessMsg(`Teacher account portal created for ${createdAccount.name}!`);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTeacherAccount = async (teacher: TeacherAccount) => {
    const label = String(teacher?.name || teacher?.username || teacher?.id || '').trim() || 'Teacher';
    if (
      !window.confirm(
        `Permanently delete teacher "${label}" and wipe all associated records from the system?`
      )
    ) {
      return;
    }

    const targetKeys = [teacher?.id, teacher?.name, teacher?.username, teacher?.email]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);

    const matchesTeacher = (entry: any) => {
      if (isGhostTeacherEntry(entry) && isGhostTeacherEntry(teacher)) return true;
      const entryKeys = [entry?.id, entry?.name, entry?.fullName, entry?.username, entry?.email]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean);
      return targetKeys.length > 0 && entryKeys.some((k) => targetKeys.includes(k));
    };

    recordDeletedEntries(DELETED_TEACHERS_KEY, [
      teacher?.id,
      teacher?.name,
      teacher?.username,
      teacher?.email
    ]);

    const updatedTeachers = teachers.filter((t) => !matchesTeacher(t) && !isGhostTeacherEntry(t));
    setTeachers(updatedTeachers);
    broadcastTeachersToStorage(updatedTeachers);

    const updatedSubjects = subjects.map((sub) => {
      const ref = String(sub.teacherId || sub.assignedTeacherId || '').trim().toLowerCase();
      return ref && targetKeys.includes(ref)
        ? { ...sub, teacherId: '', assignedTeacherId: '' }
        : sub;
    });
    persistSubjectsList(updatedSubjects);

    const updatedSections = sections.filter(
      (sec) => !targetKeys.includes(String(sec.teacherId || '').trim().toLowerCase())
    );
    setSections(updatedSections);

    const updatedStudents = students.map((st) => {
      const tIdMatch = targetKeys.includes(String(st.assignedTeacherId || '').trim().toLowerCase());
      const tNameMatch = targetKeys.includes(
        String(st.assignedTeacherName || '').trim().toLowerCase()
      );
      if (tIdMatch || tNameMatch) {
        return { ...st, assignedTeacherId: '', assignedTeacherName: '' };
      }
      return st;
    });
    persistStudentsList(updatedStudents);

    if (selectedTeacherId && targetKeys.includes(String(selectedTeacherId).trim().toLowerCase())) {
      setSelectedTeacherId('');
    }
    if (newSubjectTeacherId && targetKeys.includes(String(newSubjectTeacherId).trim().toLowerCase())) {
      setNewSubjectTeacherId('');
    }
    if (inspectedProfile?.kind === 'teacher' && matchesTeacher(inspectedProfile.data)) {
      setInspectedProfile(null);
    }

    try {
      for (const k of TEACHER_LIST_KEYS) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localStorage.setItem(
            k,
            JSON.stringify(parsed.filter((item) => !matchesTeacher(item) && !isGhostTeacherEntry(item)))
          );
        } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.teachers)) {
          localStorage.setItem(
            k,
            JSON.stringify({
              ...parsed,
              teachers: parsed.teachers.filter(
                (item: any) => !matchesTeacher(item) && !isGhostTeacherEntry(item)
              )
            })
          );
        }
      }

      for (const accKey of ['users', 'registered_users', 'accounts', 'teacher_accounts']) {
        const raw = localStorage.getItem(accKey);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localStorage.setItem(
            accKey,
            JSON.stringify(
              parsed.filter(
                (u: any) =>
                  !(
                    String(u?.role || '').toLowerCase() === 'teacher' &&
                    (matchesTeacher(u) || isGhostTeacherEntry(u))
                  )
              )
            )
          );
        }
      }

      const assignedRaw = localStorage.getItem('admin_assigned_teacher_students');
      if (assignedRaw) {
        const parsedAssigned = JSON.parse(assignedRaw);
        if (Array.isArray(parsedAssigned)) {
          localStorage.setItem(
            'admin_assigned_teacher_students',
            JSON.stringify(
              parsedAssigned.filter(
                (item: any) =>
                  !targetKeys.includes(String(item?.teacherId || '').trim().toLowerCase()) &&
                  !targetKeys.includes(String(item?.teacherName || '').trim().toLowerCase())
              )
            )
          );
        }
      }

      for (const secKey of SECTION_STORAGE_KEYS) {
        const rawSec = localStorage.getItem(secKey);
        if (!rawSec) continue;
        const parsedSec = JSON.parse(rawSec);
        if (Array.isArray(parsedSec)) {
          localStorage.setItem(
            secKey,
            JSON.stringify(
              parsedSec.filter(
                (sec: any) => !targetKeys.includes(String(sec?.teacherId || '').trim().toLowerCase())
              )
            )
          );
        }
      }

      const calRaw = localStorage.getItem('teacher_class_calendar');
      if (calRaw) {
        const parsedCal = JSON.parse(calRaw);
        if (Array.isArray(parsedCal)) {
          localStorage.setItem(
            'teacher_class_calendar',
            JSON.stringify(
              parsedCal.filter(
                (rec: any) =>
                  !targetKeys.includes(String(rec?.teacherId || '').trim().toLowerCase()) &&
                  !targetKeys.includes(String(rec?.teacherName || '').trim().toLowerCase())
              )
            )
          );
        }
      }
    } catch {}

    try {
      const currentToken = getAuthToken();
      if (currentToken && teacher?.id) {
        await Promise.allSettled([
          fetch(`/api/admin/teachers/${encodeURIComponent(teacher.id)}`, {
            method: 'DELETE',
            headers: authHeaders
          }),
          fetch(`/api/teachers/${encodeURIComponent(teacher.id)}`, {
            method: 'DELETE',
            headers: authHeaders
          })
        ]);
      }
    } catch {}

    setSuccessMsg(
      `Deleted teacher "${label}" and cleared all associated records from the system.`
    );
  };

  const handleDeleteStudentAccount = async (student: StudentEntry) => {
    const label = student.name || student.username || student.id;
    if (
      !window.confirm(
        `Permanently delete student "${label}" and wipe all associated records from the system?`
      )
    ) {
      return;
    }

    const targetKeys = [student.id, student.name, student.username, student.email]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);

    const matchesStudent = (entry: any) =>
      [entry?.id, entry?.studentId, entry?.name, entry?.studentName, entry?.username, entry?.email]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
        .some((k) => targetKeys.includes(k)) ||
      isSameNameAndSurname(
        student.name || student.username || '',
        entry?.name || entry?.studentName || ''
      );

    recordDeletedEntries(DELETED_STUDENTS_KEY, [
      student.id,
      student.name,
      student.username,
      student.email
    ]);

    const nextStudents = students.filter((s) => !matchesStudent(s));
    persistStudentsList(nextStudents);

    if (targetKeys.includes(String(selectedStudentId).toLowerCase())) {
      setSelectedStudentId('');
    }
    if (inspectedProfile?.kind === 'student' && matchesStudent(inspectedProfile.data)) {
      setInspectedProfile(null);
    }

    try {
      for (const key of EXTRA_STUDENT_KEYS) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localStorage.setItem(key, JSON.stringify(parsed.filter((item) => !matchesStudent(item))));
        } else if (Array.isArray(parsed?.students)) {
          localStorage.setItem(
            key,
            JSON.stringify({
              ...parsed,
              students: parsed.students.filter((item: any) => !matchesStudent(item))
            })
          );
        }
      }

      for (const attKey of ATTENDANCE_STORAGE_KEYS) {
        const rawAtt = localStorage.getItem(attKey);
        if (!rawAtt) continue;
        const parsedAtt = JSON.parse(rawAtt);
        if (Array.isArray(parsedAtt)) {
          localStorage.setItem(
            attKey,
            JSON.stringify(parsedAtt.filter((rec: any) => !matchesStudent(rec)))
          );
        }
      }
    } catch {}

    try {
      const currentToken = getAuthToken();
      if (currentToken) {
        await Promise.allSettled([
          fetch(`/api/admin/students/${encodeURIComponent(student.id)}`, {
            method: 'DELETE',
            headers: authHeaders
          }),
          fetch(`/api/students/${encodeURIComponent(student.id)}`, {
            method: 'DELETE',
            headers: authHeaders
          })
        ]);
      }
    } catch {}

    setSuccessMsg(`Deleted student "${label}" and cleared all associated records from the system.`);
  };

  const handleAddSubjectRow = () => {
    setSubjectMode('new');
    setSubjectDrafts((prev) => [...prev, '']);
  };

  const handleUpdateSubjectRow = (index: number, value: string) => {
    setSubjectDrafts((prev) => prev.map((item, idx) => (idx === index ? value : item)));
  };

  const handleRemoveSubjectRow = (index: number) => {
    setSubjectDrafts((prev) => (prev.length <= 1 ? [''] : prev.filter((_, idx) => idx !== index)));
  };

  const handleCreateMultipleSubjects = async (e: React.FormEvent) => {
    e.preventDefault();
    const sourceNames =
      subjectMode === 'existing' && quickPickSubjectName ? [quickPickSubjectName] : subjectDrafts;
    const cleanedNames = sourceNames.map((s) => s.trim()).filter((s) => s.length > 0);

    if (cleanedNames.length === 0) {
      setError('Please enter or select at least one subject name.');
      return;
    }

    if (!newSubjectTeacherId) {
      setError('Please select a teacher first.');
      return;
    }

    setError('');
    setSuccessMsg('');
    setLoading(true);

    const targetTeacherId = newSubjectTeacherId;
    const assignedTeacher = teachers.find((t) => String(t.id) === String(targetTeacherId));

    const createdItems: SubjectEntry[] = cleanedNames.map((name, idx) => {
      const existingMatch = subjects.find(
        (sub) => normalizeNameStrict(sub.name) === normalizeNameStrict(name)
      );
      return {
        id: existingMatch?.id || `sub_${Date.now()}_${idx}`,
        name: existingMatch?.name || name,
        teacherId: targetTeacherId,
        assignedTeacherId: targetTeacherId
      };
    });

    try {
      if (getAuthToken()) {
        await fetch('/api/admin/subjects/bulk', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            teacherId: targetTeacherId,
            subjects: createdItems
          })
        }).catch(() => {});
      }
    } catch {}

    const subMap = new Map<string, SubjectEntry>();
    for (const existing of subjects) {
      subMap.set(normalizeNameStrict(existing.name), existing);
    }
    for (const item of createdItems) {
      subMap.set(normalizeNameStrict(item.name), item);
    }

    persistSubjectsList(Array.from(subMap.values()));
    setSubjectDrafts(['']);
    setQuickPickSubjectName('');
    setSubjectMode('new');
    setSuccessMsg(
      `Saved subject(s) (${cleanedNames.join(', ')}) for ${
        assignedTeacher?.name || 'Teacher'
      }!`
    );
    setLoading(false);
  };

  const handleCreateStudentVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudentName.trim()) return;

    setError('');
    setSuccessMsg('');

    const fullNameClean = newStudentName.trim().replace(/\s+/g, ' ');
    const nameCheck = validateStrictStudentNameSurname(fullNameClean, students);
    if (!nameCheck.valid) {
      setError(nameCheck.message || 'Caution: Name existed — account already exists.');
      return;
    }

    setLoading(true);

    const generatedSixDigitId = generateUniqueSixDigitId(students);
    const generatedSixDigitPassword = generatedSixDigitId;

    const pendingStudent: StudentEntry = {
      id: generatedSixDigitId,
      name: fullNameClean,
      username: fullNameClean,
      password: generatedSixDigitPassword,
      defaultPassword: generatedSixDigitPassword,
      isPasswordUpdated: false,
      email: newStudentEmail.trim(),
      isVerified: false,
      verificationStatus: 'Pending Verification'
    };

    try {
      const res = await fetch('/api/admin/students', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          ...pendingStudent,
          password: generatedSixDigitPassword,
          defaultPassword: generatedSixDigitPassword
        })
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json() : null;
      const createdStudent: StudentEntry =
        data?.success && data?.student
          ? {
              ...data.student,
              id: String(data.student.id || data.student.studentId || generatedSixDigitId),
              name: data.student.name || fullNameClean,
              username: data.student.name || data.student.username || fullNameClean,
              password: generatedSixDigitPassword,
              defaultPassword: generatedSixDigitPassword,
              isPasswordUpdated: false,
              email: data.student.email ?? newStudentEmail.trim(),
              isVerified: Boolean(data.student.isVerified),
              verificationStatus: data.student.isVerified ? 'Verified' : 'Pending Verification'
            }
          : pendingStudent;

      persistStudentsList([...students, createdStudent]);
      setNewStudentName('');
      setNewStudentEmail('');
      setSuccessMsg(
        `Created "${createdStudent.name}" | Username: "${createdStudent.username}" | Password Status: default (${createdStudent.password}).`
      );
    } catch {
      persistStudentsList([...students, pendingStudent]);
      setNewStudentName('');
      setNewStudentEmail('');
      setSuccessMsg(
        `Created "${pendingStudent.name}" | Username: "${pendingStudent.username}" | Password Status: default (${pendingStudent.password}).`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleAssignStudentToTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!selectedStudentId) {
      setError('Please select a student first (1. Selected Student).');
      return;
    }
    if (!selectedSubjectId) {
      setError('Please choose a subject (2. Choose Subject).');
      return;
    }
    if (!selectedTeacherId) {
      setError('Please choose a teacher (3. Choose Teacher).');
      return;
    }

    const chosenStudent = students.find((s) => String(s.id) === String(selectedStudentId));
    const chosenSubject = subjects.find((sub) => String(sub.id) === String(selectedSubjectId));
    const chosenTeacher = teachers.find((t) => String(t.id) === String(selectedTeacherId));

    const matchedSection =
      sections.find(
        (sec) =>
          (String(sec.teacherId || '') === String(selectedTeacherId) &&
            String(sec.subjectId || '') === String(selectedSubjectId)) ||
          (String(sec.teacherId || '') === String(selectedTeacherId) &&
            String(sec.subject || '').trim().toLowerCase() ===
              String(chosenSubject?.name || '').trim().toLowerCase()) ||
          String(sec.teacherId || '') === String(selectedTeacherId)
      ) || null;

    const resolvedSectionName = String(
      matchedSection?.name || chosenStudent?.sectionName || chosenTeacher?.sectionName || ''
    ).trim();
    const resolvedSectionId = String(matchedSection?.id || chosenStudent?.sectionId || '').trim();
    const resolvedRoomName = String(
      matchedSection?.room || chosenStudent?.roomName || chosenTeacher?.roomName || ''
    ).trim();

    const syncedStudentPhoto = resolveStudentPhotoForAdmin(chosenStudent);
    const verified = isStudentFullyVerified(chosenStudent);

    if (chosenStudent && syncedStudentPhoto) {
      saveStudentPhotoGlobal(chosenStudent as any, syncedStudentPhoto);
    }
    if (chosenTeacher) {
      const tPhoto =
        readTeacherPhotoGlobal(chosenTeacher) || chosenTeacher.photoUrl || chosenTeacher.avatar || '';
      if (tPhoto) saveTeacherPhotoGlobal(chosenTeacher, tPhoto);
    }

    const payload = {
      id: `assign_${selectedStudentId}_${selectedSubjectId}_${selectedTeacherId}`,
      studentId: selectedStudentId,
      studentName: chosenStudent?.name || chosenStudent?.username || 'Student',
      username: chosenStudent?.username || '',
      email: chosenStudent?.email || '',
      photoUrl: syncedStudentPhoto,
      avatar: syncedStudentPhoto,
      isVerified: verified,
      verificationStatus: verified ? 'Verified' : 'Pending Verification',
      teacherId: selectedTeacherId,
      teacherName: chosenTeacher?.name || chosenTeacher?.username || 'Teacher',
      subjectId: chosenSubject?.id || selectedSubjectId,
      subjectName: chosenSubject?.name || '',
      sectionId: resolvedSectionId,
      sectionName: resolvedSectionName,
      roomName: resolvedRoomName,
      assignedByAdmin: true
    };

    try {
      const rawExisting = localStorage.getItem('admin_assigned_teacher_students');
      const parsedExisting = rawExisting ? JSON.parse(rawExisting) : [];
      const cleaned = Array.isArray(parsedExisting)
        ? parsedExisting.filter(
            (item: any) =>
              !(
                String(item?.studentId || item?.id) === String(selectedStudentId) &&
                String(item?.subjectId || '') === String(payload.subjectId) &&
                String(item?.teacherId) === String(selectedTeacherId)
              )
          )
        : [];
      localStorage.setItem(
        'admin_assigned_teacher_students',
        JSON.stringify([payload, ...cleaned])
      );
      window.dispatchEvent(new CustomEvent('admin-student-assigned', { detail: payload }));
    } catch {}

    persistStudentsList(
      students.map((st) =>
        String(st.id) === String(selectedStudentId)
          ? {
              ...st,
              isVerified: verified,
              verificationStatus: verified ? 'Verified' : 'Pending Verification',
              assignedTeacherId: selectedTeacherId,
              assignedTeacherName: payload.teacherName,
              assignedSubjectName: payload.subjectName,
              sectionId: resolvedSectionId || st.sectionId || '',
              sectionName: resolvedSectionName || st.sectionName || '',
              roomName: resolvedRoomName || st.roomName || '',
              photoUrl: syncedStudentPhoto || st.photoUrl,
              avatar: syncedStudentPhoto || st.avatar
            }
          : st
      )
    );

    setLoading(true);
    try {
      await fetch('/api/admin/assign-student-teacher', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload)
      });
    } catch {}
    setLoading(false);

    setSuccessMsg(
      `Assigned "${payload.studentName}" • Subject: "${payload.subjectName}" • Teacher: "${payload.teacherName}"${
        resolvedSectionName ? ` • Section: "${resolvedSectionName}"` : ''
      } — synced to Student & Teacher Dashboards!`
    );
  };

  const triggerLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('edulectrical_token');
    localStorage.removeItem('user');
    if (onLogout) onLogout();
    else if (onLogOut) onLogOut();
  };

  const visibleTeachers = teachers.filter((t) => !isGhostTeacherEntry(t));

  const filteredTeachers = visibleTeachers.filter((t) => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.name || '').toLowerCase().includes(q) ||
      String(t.username || '').toLowerCase().includes(q) ||
      String(t.email || '').toLowerCase().includes(q)
    );
  });

  const filteredSubjectTeachers = visibleTeachers.filter((t) => {
    const q = subjectTeacherSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.name || '').toLowerCase().includes(q) ||
      String(t.username || '').toLowerCase().includes(q) ||
      String(t.email || '').toLowerCase().includes(q)
    );
  });

  const filteredEnrolledStudents = students.filter((st) => {
    const q = enrolledStudentSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(st.name || '').toLowerCase().includes(q) ||
      String(st.username || '').toLowerCase().includes(q) ||
      String(st.id || '').toLowerCase().includes(q)
    );
  });

  const chosenSubjectObj =
    subjects.find((sub) => String(sub.id) === String(selectedSubjectId)) || null;

  const filteredAssignTeachers = visibleTeachers.filter((t) => {
    const q = assignTeacherSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.name || '').toLowerCase().includes(q) ||
      String(t.username || '').toLowerCase().includes(q) ||
      String(t.email || '').toLowerCase().includes(q)
    );
  });

  const selectedStudentObj = students.find((s) => String(s.id) === String(selectedStudentId)) || null;
  const selectedTeacherObj =
    visibleTeachers.find((t) => String(t.id) === String(selectedTeacherId)) || null;
  const selectedTeacherSubjects = subjects.filter(
    (sub) =>
      String(sub.teacherId || '') === String(selectedTeacherId) ||
      String(sub.assignedTeacherId || '') === String(selectedTeacherId)
  );
  const selectedTeacherSections = sections.filter(
    (sec) => !sec.teacherId || String(sec.teacherId) === String(selectedTeacherId)
  );

  const inspectedStudentPendingRequest =
    inspectedProfile?.kind === 'student'
      ? findPendingRequestForStudent(inspectedProfile.data, studentRecoveryRequests)
      : undefined;

  return (
    <div className="min-h-screen bg-[#070b14] text-white p-4 md:p-6 space-y-6 select-none">
      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg md:text-xl font-black tracking-wide uppercase text-white">
            ADMIN CONTROL CENTER
          </h1>
          <p className="text-xs text-slate-400">
            Teacher Portals, Subjects, Student Verifications &amp; Teacher Assignments
          </p>
        </div>

        <button
          type="button"
          onClick={triggerLogout}
          className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold transition cursor-pointer"
        >
          Sign Out
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setFlowStep(1)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 1
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
            1. TEACHER PORTAL
          </p>
          <p className="text-sm font-bold mt-0.5">Create Teacher Account Portal</p>
          <p className="text-[11px] opacity-80 mt-1">{visibleTeachers.length} Registered Teachers</p>
        </button>

        <button
          type="button"
          onClick={() => setFlowStep(2)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 2
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-wider opacity-80">2. SUBJECTS</p>
          <p className="text-sm font-bold mt-0.5">Create Subject</p>
          <p className="text-[11px] opacity-80 mt-1">{subjects.length} Total Subjects</p>
        </button>

        <button
          type="button"
          onClick={() => setFlowStep(3)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 3
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
              3. STUDENT VERIFICATION
            </p>
            <StudentRequestCountBadge count={pendingStudentRequestCount} />
          </div>
          <p className="text-sm font-bold mt-0.5">Create Student Verification</p>
          <p className="text-[11px] opacity-80 mt-1">{students.length} Enrolled Students</p>
        </button>

        <button
          type="button"
          onClick={() => setFlowStep(4)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 4
              ? 'bg-emerald-600 border-emerald-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
            4. ASSIGN TO TEACHER
          </p>
          <p className="text-sm font-bold mt-0.5">Assign Student to a Teacher</p>
          <p className="text-[11px] opacity-80 mt-1">Student -&gt; Subject -&gt; Teacher</p>
        </button>
      </div>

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

      {flowStep === 1 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <form
            onSubmit={handleCreateTeacherPortal}
            className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
          >
            <h2 className="text-base font-bold text-indigo-400">Create Teacher Account Portal</h2>

            <div>
              <label className="text-slate-300 font-bold block mb-1">Teacher Full Name</label>
              <input
                type="text"
                value={teacherFullName}
                onChange={(e) => setTeacherFullName(e.target.value)}
                placeholder="e.g. Juan Dela Cruz"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Username</label>
                <input
                  type="text"
                  value={teacherUsername}
                  onChange={(e) => setTeacherUsername(e.target.value)}
                  placeholder="e.g. Juan Dela Cruz"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label className="text-slate-300 font-bold block mb-1">Email Address</label>
                <input
                  type="email"
                  value={teacherEmail}
                  onChange={(e) => setTeacherEmail(e.target.value)}
                  placeholder="teacher@edu.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>
            </div>

            <div>
              <label className="text-slate-300 font-bold block mb-1">Password</label>
              <div className="relative">
                <input
                  type={showTeacherPassword ? 'text' : 'password'}
                  value={teacherPassword}
                  onChange={(e) => setTeacherPassword(e.target.value)}
                  placeholder="e.g. 12345"
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowTeacherPassword((prev) => !prev)}
                  title={showTeacherPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showTeacherPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
            >
              {loading ? 'Creating...' : 'Create Teacher Portal'}
            </button>
          </form>

          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white">
                View Registered Teachers ({filteredTeachers.length})
              </h2>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fetchAdminState()}
                  className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold cursor-pointer transition"
                >
                  Sync
                </button>
                <span className="text-[11px] text-slate-400">Click teacher to inspect or delete</span>
              </div>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3.5 top-2.5 text-slate-400" />
              <input
                type="text"
                value={teacherSearch}
                onChange={(e) => setTeacherSearch(e.target.value)}
                placeholder="Search teacher name, username, or email..."
                className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
              />
            </div>

            <div className="bg-[#0d1222] border border-white/10 rounded-2xl p-4 space-y-3 text-xs text-white">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-black text-sm">Teacher Password Reset Requests</h3>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-bold text-[11px]">
                    {resetRequests.filter((r) => r.status === 'pending').length} Pending
                  </span>
                  {resetRequests.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setResetRequests(clearTeacherResetRequests());
                        setActiveResetFormId(null);
                        try {
                          localStorage.removeItem('teacher_password_reset_requests');
                          localStorage.removeItem('password_reset_requests');
                          localStorage.removeItem('teacher_reset_requests');
                        } catch {}
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 font-bold text-[11px] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {resetRequests.length === 0 ? (
                <p className="text-slate-400">No teacher password reset requests yet.</p>
              ) : (
                resetRequests.map((req) => {
                  const targetUname = String(req.username || '').trim().toLowerCase();
                  const matchedTeacher =
                    teachers.find(
                      (t) =>
                        String(t.username || '').trim().toLowerCase() === targetUname ||
                        String(t.name || '').trim().toLowerCase() === targetUname ||
                        String(t.email || '').trim().toLowerCase() === targetUname
                    ) || null;
                  const teacherPhoto = resolveTeacherResetPhoto(req.username, matchedTeacher, req);
                  const completeEmail = resolveTeacherFullEmail(req.username, matchedTeacher, req);
                  const showPasswordInputs =
                    req.status === 'approved' || activeResetFormId === req.id;

                  return (
                    <div
                      key={req.id}
                      className="flex flex-col gap-3 py-3.5 border-t border-white/10 first:border-t-0"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="shrink-0 space-y-1 text-center">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
                              Teacher Photo
                            </p>
                            {teacherPhoto ? (
                              <img
                                src={teacherPhoto}
                                alt={`${req.username} verification photo`}
                                className="w-12 h-12 rounded-full object-cover border-2 border-indigo-400 mx-auto"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-full bg-indigo-600/30 border border-indigo-400/50 flex items-center justify-center text-sm font-black text-indigo-200 mx-auto">
                                {String(req.username || 'T').charAt(0).toUpperCase()}
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1">
                            <p className="font-bold text-white text-sm">
                              {req.username}{' '}
                              <span
                                className={`text-[11px] uppercase ${
                                  req.status === 'approved'
                                    ? 'text-emerald-400'
                                    : req.status === 'rejected'
                                    ? 'text-amber-400'
                                    : 'text-indigo-300'
                                }`}
                              >
                                ({req.status})
                              </span>
                            </p>

                            <p className="text-[11px] text-slate-300">
                              <span className="font-bold text-slate-400">Email Address:</span>{' '}
                              {completeEmail ? (
                                <span className="text-indigo-200 font-mono">{completeEmail}</span>
                              ) : (
                                <span className="text-rose-300 italic">
                                  No email address on record
                                </span>
                              )}
                            </p>

                            {req.note && (
                              <p className="text-slate-400 text-[11px]">Note: {req.note}</p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {req.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetRequests(
                                    updateTeacherResetRequestStatus(req.id, 'approved')
                                  );
                                  setActiveResetFormId(req.id);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetRequests(
                                    updateTeacherResetRequestStatus(req.id, 'rejected')
                                  );
                                  if (activeResetFormId === req.id) setActiveResetFormId(null);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-amber-600/80 hover:bg-amber-600 text-white font-bold cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setResetRequests(deleteTeacherResetRequest(req.id))}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>

                      {showPasswordInputs && (
                        <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3 space-y-2.5">
                          <p className="text-[11px] font-bold text-emerald-300">
                            Set New Password &amp; Retype Password for {req.username} (Old password
                            will no longer open)
                          </p>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="relative">
                              <input
                                type={showResetPasswords[req.id] ? 'text' : 'password'}
                                value={resetNewPasswords[req.id] || ''}
                                onChange={(e) =>
                                  setResetNewPasswords((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value
                                  }))
                                }
                                placeholder="New password"
                                className="w-full pl-3 pr-9 py-2 rounded-xl bg-[#0b101d] border border-slate-700 text-white text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setShowResetPasswords((prev) => ({
                                    ...prev,
                                    [req.id]: !prev[req.id]
                                  }))
                                }
                                title={showResetPasswords[req.id] ? 'Hide password' : 'Show password'}
                                className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                              >
                                {showResetPasswords[req.id] ? (
                                  <EyeOff size={14} />
                                ) : (
                                  <Eye size={14} />
                                )}
                              </button>
                            </div>

                            <div className="relative">
                              <input
                                type={showResetRetypePasswords[req.id] ? 'text' : 'password'}
                                value={resetRetypePasswords[req.id] || ''}
                                onChange={(e) =>
                                  setResetRetypePasswords((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value
                                  }))
                                }
                                placeholder="Retype password again"
                                className="w-full pl-3 pr-9 py-2 rounded-xl bg-[#0b101d] border border-slate-700 text-white text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setShowResetRetypePasswords((prev) => ({
                                    ...prev,
                                    [req.id]: !prev[req.id]
                                  }))
                                }
                                title={
                                  showResetRetypePasswords[req.id]
                                    ? 'Hide password'
                                    : 'Show password'
                                }
                                className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                              >
                                {showResetRetypePasswords[req.id] ? (
                                  <EyeOff size={14} />
                                ) : (
                                  <Eye size={14} />
                                )}
                              </button>
                            </div>
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() =>
                                applyAdminNewPasswordToTeacher(
                                  req,
                                  resetNewPasswords[req.id] || '',
                                  resetRetypePasswords[req.id] || ''
                                )
                              }
                              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer transition"
                            >
                              Save New Password
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {filteredTeachers.length === 0 ? (
                <p className="text-slate-500 italic py-6 text-center">No registered teachers found.</p>
              ) : (
                filteredTeachers.map((t) => {
                  const tImg = readTeacherPhotoGlobal(t) || t.photoUrl || t.avatar || '';
                  const tName = t.name || t.username || 'Teacher';
                  const tSubs = subjects.filter(
                    (s) => String(s.teacherId || s.assignedTeacherId) === String(t.id)
                  );
                  const tSecs = sections.filter(
                    (sec) => !sec.teacherId || String(sec.teacherId) === String(t.id)
                  );

                  return (
                    <div
                      key={t.id}
                      onClick={() =>
                        setInspectedProfile({
                          kind: 'teacher',
                          data: t,
                          subjects: tSubs,
                          sections: tSecs
                        })
                      }
                      className="bg-[#131b2e] border border-slate-700/60 hover:border-indigo-400/60 rounded-xl p-3.5 flex items-center justify-between gap-3 cursor-pointer transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {tImg ? (
                          <img
                            src={tImg}
                            alt={tName}
                            className="w-11 h-11 rounded-full object-cover border border-indigo-400/60 shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-indigo-600/30 flex items-center justify-center font-bold text-indigo-300 shrink-0">
                            {tName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-white text-sm truncate">{tName}</p>
                          <p className="text-[11px] text-indigo-300 truncate">
                            @{t.username || tName}
                            {tSecs.length > 0
                              ? ` • Sections: ${tSecs.map((sc) => sc.name).join(', ')}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTeacherAccount(t);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-bold shrink-0 cursor-pointer transition"
                      >
                        Delete
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {flowStep === 2 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <form
            onSubmit={handleCreateMultipleSubjects}
            className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-indigo-400">Create Subjects</h2>
              <button
                type="button"
                onClick={handleAddSubjectRow}
                className="px-3 py-1.5 rounded-xl bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-300 border border-indigo-500/40 font-bold flex items-center gap-1 cursor-pointer transition"
              >
                <Plus size={14} />
                <span>Add Subject</span>
              </button>
            </div>

            {subjects.length > 0 && (
              <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-indigo-300">
                    Existing Subjects Found ({subjects.length}) — Choose option:
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSubjectMode('existing')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                        subjectMode === 'existing'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      Pick Created Subject
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSubjectMode('new');
                        setQuickPickSubjectName('');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                        subjectMode === 'new'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      Create New Subject
                    </button>
                  </div>
                </div>

                {subjectMode === 'existing' && (
                  <select
                    value={quickPickSubjectName}
                    onChange={(e) => setQuickPickSubjectName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#0b101d] border border-emerald-500/40 text-emerald-200 font-bold cursor-pointer"
                  >
                    <option value="">-- Select a Subject You Created --</option>
                    {subjects.map((sub) => (
                      <option key={sub.id} value={sub.name}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {subjectMode === 'new' && (
              <div className="space-y-2.5">
                {subjectDrafts.map((draftVal, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draftVal}
                      onChange={(e) => handleUpdateSubjectRow(idx, e.target.value)}
                      placeholder="Math"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold"
                    />
                    {subjectDrafts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSubjectRow(idx)}
                        title="Remove subject row"
                        className="p-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-slate-300 font-bold block">Search &amp; Select a Teacher</label>
              <div className="relative">
                <Search size={14} className="absolute left-3.5 top-3 text-slate-400" />
                <input
                  type="text"
                  value={subjectTeacherSearch}
                  onChange={(e) => setSubjectTeacherSearch(e.target.value)}
                  placeholder="Search teacher name..."
                  className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>

              <select
                value={newSubjectTeacherId}
                onChange={(e) => setNewSubjectTeacherId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-indigo-300 font-bold cursor-pointer"
              >
                <option value="">-- Select a Teacher --</option>
                {filteredSubjectTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name || t.username || 'Teacher'}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
            >
              {loading ? 'Saving...' : 'Save Subjects'}
            </button>
          </form>

          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-emerald-400">
              Created Subjects ({subjects.length})
            </h2>
            {subjects.length === 0 ? (
              <p className="text-slate-500 italic py-6 text-center">No subjects created yet.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {subjects.map((sub) => {
                  const tObj = visibleTeachers.find(
                    (t) => String(t.id) === String(sub.teacherId || sub.assignedTeacherId)
                  );
                  return (
                    <div
                      key={sub.id}
                      onClick={() =>
                        tObj &&
                        setInspectedProfile({
                          kind: 'teacher',
                          data: tObj,
                          subjects: subjects.filter(
                            (s) => String(s.teacherId || s.assignedTeacherId) === String(tObj.id)
                          ),
                          sections: sections.filter(
                            (sec) => !sec.teacherId || String(sec.teacherId) === String(tObj.id)
                          )
                        })
                      }
                      className="bg-[#131b2e] border border-slate-700/60 hover:border-indigo-400/60 rounded-xl p-3 flex items-center justify-between gap-2 cursor-pointer transition"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{sub.name}</p>
                        <p className="text-[11px] text-indigo-300 truncate">
                          Teacher: {tObj?.name || 'Unassigned'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSubject(sub);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-bold shrink-0 cursor-pointer transition"
                      >
                        Delete
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {flowStep === 3 && (
        <div className="space-y-6 text-xs">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleCreateStudentVerification}
              className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
            >
              <h2 className="text-base font-bold text-emerald-400">Create Student Verification</h2>
              <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2">
                Student <strong>Username</strong> is their <strong>Full Name</strong>. Duplicate{' '}
                <strong>Name + Surname</strong> is blocked (caps-insensitive), and password starts as{' '}
                <strong>default</strong> until updated by the student.
              </p>

              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  Student Full Name (Username)
                </label>
                <input
                  type="text"
                  required
                  value={newStudentName}
                  onChange={(e) => setNewStudentName(e.target.value)}
                  placeholder="e.g. Juan Dela Cruz"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  Student Email (Optional)
                </label>
                <input
                  type="email"
                  value={newStudentEmail}
                  onChange={(e) => setNewStudentEmail(e.target.value)}
                  placeholder="Optional (student can add their own)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition cursor-pointer"
              >
                {loading ? 'Generating Default Password...' : 'Create Student Verification'}
              </button>
            </form>

            <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-white">
                    View Enrolled Students ({filteredEnrolledStudents.length})
                  </h2>
                  <StudentRequestCountBadge count={pendingStudentRequestCount} />
                </div>
                <span className="text-[11px] text-slate-400">Click student to inspect or delete</span>
              </div>

              <div className="relative">
                <Search size={15} className="absolute left-3.5 top-3 text-slate-400" />
                <input
                  type="text"
                  value={enrolledStudentSearch}
                  onChange={(e) => setEnrolledStudentSearch(e.target.value)}
                  placeholder="Search student name"
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                />
              </div>

              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {filteredEnrolledStudents.length === 0 ? (
                  <p className="text-slate-500 italic py-6 text-center">No enrolled students found.</p>
                ) : (
                  filteredEnrolledStudents.map((st) => {
                    const verified = isStudentFullyVerified(st);
                    const stImg = verified ? resolveVerifiedStudentPhoto(st) : '';
                    const stName = st.name || st.username || 'Student';
                    const passInfo = resolveStudentPasswordState(st, st.id);
                    const isSelected = String(st.id) === String(selectedStudentId);
                    const pendingReq = findPendingRequestForStudent(st, studentRecoveryRequests);

                    return (
                      <div
                        key={st.id}
                        onClick={() =>
                          setSelectedStudentId((prev) =>
                            String(prev) === String(st.id) ? '' : String(st.id)
                          )
                        }
                        className={`p-3 rounded-xl border transition cursor-pointer flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-emerald-600/20 border-emerald-400'
                            : 'bg-[#131b2e] border-slate-700/60 hover:border-slate-500'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {stImg ? (
                            <img
                              src={stImg}
                              alt={stName}
                              className="w-11 h-11 rounded-full object-cover border-2 border-emerald-400 shrink-0"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-full bg-emerald-600/30 flex items-center justify-center font-bold text-emerald-300 shrink-0">
                              {stName.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-bold text-white truncate">{stName}</p>
                              <StudentNameExclamationBadge
                                hasRequest={Boolean(pendingReq)}
                                label="Student requested password reset or 6-digit OTP"
                              />
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  verified
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                }`}
                              >
                                {verified ? 'Fully Verified' : 'Pending Verification'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 font-mono truncate">
                              Password ({passInfo.statusLabel}): {passInfo.displayPassword}
                              {st.assignedSubjectName ? ` • Subject: ${st.assignedSubjectName}` : ''}
                              {st.assignedTeacherName ? ` • Teacher: ${st.assignedTeacherName}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setInspectedProfile({ kind: 'student', data: st });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold cursor-pointer"
                          >
                            Profile
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteStudentAccount(st);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[10px] font-bold cursor-pointer transition"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {flowStep === 4 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-emerald-400">
              Select Student ({students.length})
            </h2>
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {students.map((st) => {
                const stName = st.name || st.username || 'Student';
                const isSelected = String(st.id) === String(selectedStudentId);
                return (
                  <div
                    key={st.id}
                    onClick={() =>
                      setSelectedStudentId((prev) =>
                        String(prev) === String(st.id) ? '' : String(st.id)
                      )
                    }
                    className={`p-3 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-emerald-600/20 border-emerald-400'
                        : 'bg-[#131b2e] border-slate-700/60 hover:border-slate-500'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">{stName}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {st.assignedSubjectName
                          ? `Subject: ${st.assignedSubjectName}`
                          : 'No subject yet'}
                        {st.assignedTeacherName ? ` • Teacher: ${st.assignedTeacherName}` : ''}
                      </p>
                    </div>
                    {isSelected && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                        Selected
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <form
            onSubmit={handleAssignStudentToTeacher}
            className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 flex flex-col justify-between"
          >
            <div className="space-y-4">
              <h2 className="text-base font-bold text-indigo-400 flex items-center gap-2">
                <UserCheck size={18} />
                <span>Assign Selected Student to a Teacher</span>
              </h2>

              <div className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  {selectedStudentObj &&
                  isStudentFullyVerified(selectedStudentObj) &&
                  resolveVerifiedStudentPhoto(selectedStudentObj) ? (
                    <img
                      src={resolveVerifiedStudentPhoto(selectedStudentObj)}
                      alt={selectedStudentObj.name || 'Student'}
                      className="w-11 h-11 rounded-full object-cover border-2 border-emerald-400 shrink-0"
                    />
                  ) : selectedStudentObj ? (
                    <div className="w-11 h-11 rounded-full bg-emerald-600/30 flex items-center justify-center font-bold text-emerald-300 shrink-0">
                      {(selectedStudentObj.name || selectedStudentObj.username || 'S')
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                  ) : null}
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase text-emerald-400 font-bold">
                      1. Selected Student
                    </p>
                    <p className="text-sm font-bold text-emerald-300 mt-0.5 truncate">
                      {selectedStudentObj
                        ? (() => {
                            const pInfo = resolveStudentPasswordState(
                              selectedStudentObj,
                              selectedStudentObj.id
                            );
                            return `${selectedStudentObj.name || selectedStudentObj.username} (${
                              pInfo.statusLabel
                            }: ${pInfo.displayPassword})`;
                          })()
                        : 'Click a student on the left'}
                    </p>
                  </div>
                </div>
                {selectedStudentObj && (
                  <button
                    type="button"
                    onClick={() => setInspectedProfile({ kind: 'student', data: selectedStudentObj })}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600/25 text-indigo-300 text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    Inspect Student
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-indigo-300 font-bold block">2. Choose Subject</label>
                <select
                  value={selectedSubjectId}
                  onChange={(e) => {
                    const nextSubId = e.target.value;
                    setSelectedSubjectId(nextSubId);
                    const subObj = subjects.find((s) => String(s.id) === String(nextSubId));
                    const linkedTeacherId = String(
                      subObj?.teacherId || subObj?.assignedTeacherId || ''
                    ).trim();
                    if (linkedTeacherId) {
                      setSelectedTeacherId(linkedTeacherId);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
                >
                  <option value="">-- Choose a Subject --</option>
                  {subjects.map((sub) => {
                    const ownerTeacher = visibleTeachers.find(
                      (t) => String(t.id) === String(sub.teacherId || sub.assignedTeacherId)
                    );
                    return (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                        {ownerTeacher ? ` (${ownerTeacher.name || ownerTeacher.username})` : ''}
                      </option>
                    );
                  })}
                </select>
                {chosenSubjectObj && (
                  <p className="text-[11px] text-indigo-300">
                    Chosen Subject: <strong>{chosenSubjectObj.name}</strong>
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-indigo-300 font-bold">3. Search &amp; Choose Teacher</label>
                  <span className="text-[10px] text-slate-400">
                    Click selected teacher to unselect
                  </span>
                </div>

                <div className="relative">
                  <Search size={14} className="absolute left-3.5 top-3 text-slate-400" />
                  <input
                    type="text"
                    value={assignTeacherSearch}
                    onChange={(e) => setAssignTeacherSearch(e.target.value)}
                    placeholder="Search teacher name or email..."
                    className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
                  />
                </div>

                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {filteredAssignTeachers.length === 0 ? (
                    <p className="text-slate-500 italic py-3 text-center">No matching teacher found.</p>
                  ) : (
                    filteredAssignTeachers.map((t) => {
                      const tName = t.name || t.username || 'Teacher';
                      const isTeacherSelected = String(t.id) === String(selectedTeacherId);
                      return (
                        <div
                          key={t.id}
                          onClick={() =>
                            setSelectedTeacherId((prev) =>
                              String(prev) === String(t.id) ? '' : String(t.id)
                            )
                          }
                          className={`px-3.5 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                            isTeacherSelected
                              ? 'bg-indigo-600/25 border-indigo-400 text-white'
                              : 'bg-[#131b2e] border-slate-700/60 hover:border-slate-500 text-slate-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-bold truncate">{tName}</p>
                            {t.email && (
                              <p className="text-[10px] text-slate-400 truncate">{t.email}</p>
                            )}
                          </div>
                          {isTeacherSelected && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200 text-[10px] font-bold shrink-0">
                              Selected (Click to unselect)
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {selectedTeacherObj && (
                <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div
                      onClick={() =>
                        setInspectedProfile({
                          kind: 'teacher',
                          data: selectedTeacherObj,
                          subjects: selectedTeacherSubjects,
                          sections: selectedTeacherSections
                        })
                      }
                      className="flex items-center gap-3 cursor-pointer"
                    >
                      {readTeacherPhotoGlobal(selectedTeacherObj) ? (
                        <img
                          src={readTeacherPhotoGlobal(selectedTeacherObj)}
                          alt={selectedTeacherObj.name || 'Teacher'}
                          className="w-11 h-11 rounded-full object-cover border border-indigo-400/60"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-indigo-600/30 flex items-center justify-center font-bold text-indigo-300">
                          {(selectedTeacherObj.name || 'T').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <p className="font-bold text-white hover:text-indigo-300 transition">
                          {selectedTeacherObj.name || selectedTeacherObj.username || 'Teacher'}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {selectedTeacherObj.email || ''}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setInspectedProfile({
                          kind: 'teacher',
                          data: selectedTeacherObj,
                          subjects: selectedTeacherSubjects,
                          sections: selectedTeacherSections
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-indigo-300 cursor-pointer"
                    >
                      Teacher Profile
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-400 font-bold">
                      Teacher Assigned Subject(s) ({selectedTeacherSubjects.length}):
                    </p>
                    {selectedTeacherSubjects.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedTeacherSubjects.map((sub) => (
                          <span
                            key={sub.id}
                            className="px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-bold text-[11px]"
                          >
                            {sub.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 italic">
                        No subject assigned to this teacher yet.
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-400 font-bold">
                      Teacher Section(s) ({selectedTeacherSections.length}):
                    </p>
                    {selectedTeacherSections.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedTeacherSections.map((sec) => {
                          const subName =
                            subjects.find((s) => String(s.id) === String(sec.subjectId))?.name ||
                            sec.subject ||
                            'Subject';
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              onClick={() =>
                                setInspectedProfile({
                                  kind: 'section',
                                  data: sec,
                                  teacherName:
                                    selectedTeacherObj.name ||
                                    selectedTeacherObj.username ||
                                    'Teacher',
                                  subjectName: subName
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold text-[11px] cursor-pointer"
                            >
                              {sec.name} ({subName})
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 italic">
                        No teacher section found in storage yet.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-4 w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition cursor-pointer"
            >
              {loading ? 'Assigning...' : 'Assign Student to Teacher'}
            </button>
          </form>
        </div>
      )}

      {inspectedProfile && (
        <div
          onClick={() => setInspectedProfile(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#0d1322] border border-slate-700 rounded-2xl p-5 w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 text-xs shadow-2xl"
          >
            {inspectedProfile.kind === 'student' && (
              <>
                {(() => {
                  const pInfo = resolveStudentPasswordState(
                    inspectedProfile.data,
                    inspectedProfile.data.id
                  );
                  return (
                    <div className="flex items-center gap-3">
                      {isStudentFullyVerified(inspectedProfile.data) &&
                      resolveVerifiedStudentPhoto(inspectedProfile.data) ? (
                        <img
                          src={resolveVerifiedStudentPhoto(inspectedProfile.data)}
                          alt={inspectedProfile.data.name || 'Student'}
                          className="w-16 h-16 rounded-full object-cover border-2 border-emerald-500"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-full bg-emerald-600/30 border-2 border-emerald-500 flex items-center justify-center text-lg font-black text-emerald-300">
                          {(inspectedProfile.data.name || inspectedProfile.data.username || 'S')
                            .charAt(0)
                            .toUpperCase()}
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-black text-white">
                            {inspectedProfile.data.name ||
                              inspectedProfile.data.username ||
                              'Student'}
                          </h3>
                          <StudentNameExclamationBadge
                            hasRequest={Boolean(inspectedStudentPendingRequest)}
                            label="Student requested password reset or 6-digit OTP"
                          />
                        </div>
                        <p className="text-slate-400 font-mono">
                          Username: {inspectedProfile.data.username || inspectedProfile.data.name}
                        </p>
                        <p className="text-slate-400 font-mono">
                          Password ({pInfo.statusLabel}): {pInfo.displayPassword}
                        </p>
                        <p className="text-amber-300 font-bold mt-0.5">
                          Status:{' '}
                          {isStudentFullyVerified(inspectedProfile.data)
                            ? 'Fully Verified'
                            : 'Pending Verification'}
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {inspectedStudentPendingRequest && (
                  <StudentRecoveryRequestBanner
                    request={inspectedStudentPendingRequest}
                    onGenerateOtp={(req) => {
                      const code = req.otpCode || generateSixDigitOtp();
                      if (navigator.clipboard?.writeText) {
                        navigator.clipboard.writeText(code).catch(() => {});
                      }
                      resolveStudentRecoveryRequest(req.id, code);
                      setStudentRecoveryRequests(readStudentRecoveryRequests());
                      setSuccessMsg(
                        `6-digit OTP for ${req.studentName}: ${code} (copied to clipboard)`
                      );
                    }}
                  />
                )}

                <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 text-slate-300 space-y-1">
                  <p>
                    Assigned Teacher:{' '}
                    <strong className="text-emerald-300">
                      {inspectedProfile.data.assignedTeacherName || 'Not yet assigned'}
                    </strong>
                  </p>
                  {inspectedProfile.data.assignedSubjectName && (
                    <p>
                      Subject:{' '}
                      <strong className="text-amber-300">
                        {inspectedProfile.data.assignedSubjectName}
                      </strong>
                    </p>
                  )}
                  {inspectedProfile.data.sectionName && (
                    <p>
                      Section:{' '}
                      <strong className="text-indigo-300">{inspectedProfile.data.sectionName}</strong>
                    </p>
                  )}
                </div>

                <VerifiedStudentAttendanceCalendar student={inspectedProfile.data} />
              </>
            )}

            {inspectedProfile.kind === 'teacher' && (
              <>
                <div className="flex items-center gap-3">
                  {readTeacherPhotoGlobal(inspectedProfile.data) ? (
                    <img
                      src={readTeacherPhotoGlobal(inspectedProfile.data)}
                      alt={inspectedProfile.data.name || 'Teacher'}
                      className="w-16 h-16 rounded-full object-cover border-2 border-indigo-500"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-indigo-600/30 border-2 border-indigo-500 flex items-center justify-center text-lg font-black text-indigo-300">
                      {(inspectedProfile.data.name || 'T').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <h3 className="text-sm font-black text-white">
                      {inspectedProfile.data.name || inspectedProfile.data.username || 'Teacher'}
                    </h3>
                    <p className="text-slate-400">{inspectedProfile.data.email || ''}</p>
                  </div>
                </div>
                <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1.5 text-slate-300">
                  <p>
                    Subjects:{' '}
                    <strong className="text-indigo-300">
                      {inspectedProfile.subjects.length > 0
                        ? inspectedProfile.subjects.map((s) => s.name).join(', ')
                        : 'None'}
                    </strong>
                  </p>
                  <p>
                    Sections:{' '}
                    <strong className="text-emerald-300">
                      {inspectedProfile.sections.length > 0
                        ? inspectedProfile.sections.map((sec) => sec.name).join(', ')
                        : 'None'}
                    </strong>
                  </p>
                </div>

                <TeacherClassOnlyCalendar teacher={inspectedProfile.data} />
              </>
            )}

            {inspectedProfile.kind === 'section' && (
              <>
                <div>
                  <h3 className="text-sm font-black text-white">
                    Section: {inspectedProfile.data.name}
                  </h3>
                  <p className="text-indigo-300 font-bold mt-0.5">
                    Subject: {inspectedProfile.subjectName}
                  </p>
                </div>
                <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1 text-slate-300">
                  <p>
                    Teacher:{' '}
                    <strong className="text-emerald-300">{inspectedProfile.teacherName}</strong>
                  </p>
                  <p>
                    Room: <strong>{inspectedProfile.data.room || 'N/A'}</strong>
                  </p>
                </div>
              </>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInspectedProfile(null)}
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