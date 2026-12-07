import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Settings,
  Eye,
  EyeOff,
  LoaderCircle,
  LogOut,
  Calendar,
  User,
  ChevronLeft,
  ChevronRight,
  X,
  Clock,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Upload,
  Printer
} from 'lucide-react';
import {
  readTeacherPhotoGlobal,
  readStudentPhotoGlobal,
  saveStudentPhotoGlobal,
  STUDENT_LIST_KEYS,
  TEACHER_LIST_KEYS
} from './photoSync';

interface StudentAttendanceHistoryProps {
  studentName: string;
  onLogOut: () => void;
}

type AttendanceStatusType = 'Present' | 'Late' | 'Absent' | 'No Class' | 'Time Out';

interface AttendanceRecord {
  id: string;
  date: string; // YYYY-MM-DD
  time: string;
  timeIn?: string;
  timeOut?: string;
  teacherId?: string;
  teacherName?: string;
  sectionName: string;
  type: 'In' | 'Out';
  status: AttendanceStatusType;
  subject?: string;
  roomName?: string;
}

interface TeacherCalendarNote {
  id: string;
  date: string; // YYYY-MM-DD
  scheduleDate?: string;
  isAdvance?: boolean;
  note: string;
  teacherId?: string;
  teacherName?: string;
  subject?: string;
  sectionName?: string;
  createdAt?: string;
}

interface PrintableLogRow {
  key: string;
  teacher: string;
  subject: string;
  section: string;
  date: string;
  timeIn: string;
  timeOut: string;
  status: string;
}

interface RegisteredTeacherInfo {
  id: string;
  name: string;
  email: string;
  avatar: string;
  sectionName: string;
  subjectName: string;
  subjects: string[];
  roomName: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const TWELVE_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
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

const CALENDAR_NOTE_STORAGE_KEYS = [
  'teacher_calendar_notes',
  'calendar_notes',
  'section_schedule_notes',
  'teacher_schedule_notes',
  'attendance_calendar_notes'
];

const TEACHER_API_ENDPOINTS = [
  '/api/student/my-teachers',
  '/api/student/teachers',
  '/api/student/my-teacher',
  '/api/student/teacher',
  '/api/auth/me'
];

const ADMIN_TEACHER_KEYS = [
  'admin_teachers',
  'admin_teacher_list',
  'registered_teachers',
  'teacher_accounts',
  'teachers',
  ...TEACHER_LIST_KEYS
];

const ADMIN_ASSIGNMENT_KEYS = [
  'admin_assigned_teacher_students',
  'admin_teacher_assignments',
  'teacher_assignments',
  'assigned_teachers'
];

const ADMIN_SUBJECT_KEYS = [
  'admin_subjects',
  'admin_subjects_list',
  'subjects',
  'teacher_subjects',
  'assigned_subjects'
];

const ADMIN_SECTION_KEYS = [
  'admin_sections',
  'admin_sections_list',
  'teacher_sections',
  'sections',
  'class_sections',
  'created_sections',
  'teacher_class_sections'
];

const STUDENT_SYNC_KEYS = Array.from(
  new Set([...STUDENT_LIST_KEYS, ...EXTRA_STUDENT_KEYS, 'admin_enrolled_students'])
);

const TEACHER_PROFILE_KEYS = [
  'teacher_profile',
  'current_teacher',
  'active_teacher',
  'teacher_user'
];

function getAuthToken(): string {
  try {
    for (const key of ['token', 'authToken', 'accessToken', 'jwt']) {
      const val = localStorage.getItem(key) || sessionStorage.getItem(key);
      if (val && val.trim()) return val.trim();
    }
  } catch {}
  return '';
}

function cleanDisplayText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object') {
    const obj = raw as any;
    const picked = obj.name || obj.subjectName || obj.sectionName || obj.title || obj.label || '';
    return cleanDisplayText(picked);
  }
  const s = String(raw).trim();
  if (!s || s === '[object Object]' || s.toLowerCase().includes('[object object]')) {
    return '';
  }
  return s;
}

function normalizeCompareName(raw: unknown): string {
  return cleanDisplayText(raw)
    .replace(/^Teacher\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isGeneratedTeacherId(val: unknown): boolean {
  const s = cleanDisplayText(val);
  return !s || /^tr_\d+$/i.test(s) || /^t_\d+$/i.test(s) || /^teacher_\d+$/i.test(s);
}

function isNoneValue(val: unknown): boolean {
  const s = cleanDisplayText(val).toLowerCase();
  return !s || s === 'none' || s === 'n/a' || s === 'null' || s === 'undefined';
}

function resolveCleanTeacherName(obj: any, fallback = ''): string {
  const candidates = [
    obj?.teacherName,
    obj?.fullName,
    obj?.name,
    obj?.displayName,
    obj?.assignedTeacherName
  ]
    .map((v) => cleanDisplayText(v).replace(/^Teacher\s+/i, '').trim())
    .filter((v) => Boolean(v) && !isGeneratedTeacherId(v));

  if (candidates.length > 0) return candidates[0];
  const cleanFallback = cleanDisplayText(fallback).replace(/^Teacher\s+/i, '').trim();
  return isGeneratedTeacherId(cleanFallback) ? '' : cleanFallback;
}

function resolveTeacherEmail(...sources: any[]): string {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const found = [
      src.email,
      src.teacherEmail,
      src.userEmail,
      src.teacher?.email
    ]
      .map((v) => cleanDisplayText(v))
      .find((v) => Boolean(v) && !isNoneValue(v));
    if (found) return found;
  }
  return '';
}

function resolveRoomName(...sources: any[]): string {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const roomVal = [
      src.roomName,
      src.room,
      src.roomNumber,
      src.classroom,
      src.location,
      Array.isArray(src.schedules) ? src.schedules[0]?.room : ''
    ]
      .map((v) => cleanDisplayText(v))
      .find((v) => Boolean(v) && !isNoneValue(v));
    if (roomVal) return roomVal;
  }
  return '';
}

function resolveSubjectValue(src: any, allowNameField = false): string {
  if (!src || typeof src !== 'object') return '';
  const rawSub = [
    src.subjectName,
    src.assignedSubjectName,
    src.assignedSubject,
    src.subject,
    src.subjectTitle,
    src.courseName,
    src.course,
    src.subject?.name,
    src.subject?.subjectName,
    ...(allowNameField ? [src.name] : [])
  ]
    .map((v) => cleanDisplayText(v))
    .find((v) => Boolean(v) && !isNoneValue(v));
  return rawSub || '';
}

function extractSubjectsFromSingleSource(src: any, allowNameField = false): string[] {
  if (!src || typeof src !== 'object') return [];
  const unique = new Map<string, string>();
  const addSubject = (raw: unknown) => {
    const clean = cleanDisplayText(raw);
    if (!clean || isNoneValue(clean)) return;
    const key = clean.toLowerCase();
    if (!unique.has(key)) unique.set(key, clean);
  };

  const arrayProps = [
    src.subjects,
    src.subjectNames,
    src.assignedSubjects,
    src.handledSubjects,
    src.teacherSubjects
  ];

  for (const arr of arrayProps) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item === 'string') {
        item
          .split(',')
          .map((s) => s.trim())
          .forEach(addSubject);
      } else if (item && typeof item === 'object') {
        addSubject(
          item.name ||
            item.subjectName ||
            item.subject ||
            item.title ||
            item.courseName
        );
      }
    }
  }

  const single = resolveSubjectValue(src, allowNameField);
  if (single) {
    single
      .split(',')
      .map((s) => s.trim())
      .forEach(addSubject);
  }

  return Array.from(unique.values());
}

function resolveSectionFromSingleSource(src: any): {
  hasExplicitSection: boolean;
  value: string;
} {
  if (!src || typeof src !== 'object') {
    return { hasExplicitSection: false, value: '' };
  }

  const sectionArrays = [src.sections, src.assignedSections, src.classSections];
  for (const arr of sectionArrays) {
    if (!Array.isArray(arr)) continue;
    const names = arr
      .map((item: any) =>
        typeof item === 'string'
          ? cleanDisplayText(item)
          : cleanDisplayText(
              item?.name ||
                item?.sectionName ||
                item?.section ||
                item?.section_name ||
                ''
            )
      )
      .filter((v: string) => Boolean(v) && !isNoneValue(v));
    if (names.length > 0) {
      return { hasExplicitSection: true, value: names.join(', ') };
    }
    if (arr.length > 0) {
      return { hasExplicitSection: true, value: '' };
    }
  }

  const rawCandidates = [
    src.sectionName,
    src.section_name,
    src.section,
    src.assignedSection,
    src.assigned_section,
    src.classSection,
    src.class_section,
    src.gradeSection,
    src.section?.name,
    src.section?.sectionName,
    src.section?.section_name
  ];

  for (const cand of rawCandidates) {
    const cleaned = cleanDisplayText(cand);
    if (cleaned) {
      return {
        hasExplicitSection: true,
        value: isNoneValue(cleaned) ? '' : cleaned
      };
    }
  }

  return { hasExplicitSection: false, value: '' };
}

function isNoteStillValid(note: TeacherCalendarNote, nowMs = Date.now()): boolean {
  const createdMs = note.createdAt ? Date.parse(note.createdAt) : NaN;
  const baseMs = Number.isFinite(createdMs) ? createdMs : nowMs;

  const hasAdvanceSchedule =
    Boolean(note.scheduleDate || note.isAdvance) &&
    Boolean(note.date) &&
    (!note.createdAt || note.date !== note.createdAt.slice(0, 10));

  const validDays = hasAdvanceSchedule || note.isAdvance ? 2 : 1;
  const maxAgeMs = validDays * DAY_MS;

  if (nowMs - baseMs > maxAgeMs) {
    return false;
  }

  if (note.date && /^\d{4}-\d{2}-\d{2}$/.test(note.date)) {
    const targetEndMs = Date.parse(`${note.date}T23:59:59`);
    if (Number.isFinite(targetEndMs) && nowMs - targetEndMs > maxAgeMs) {
      return false;
    }
  }

  return true;
}

function purgeExpiredNotesFromStorage() {
  const nowMs = Date.now();
  for (const store of [localStorage, sessionStorage]) {
    for (const key of CALENDAR_NOTE_STORAGE_KEYS) {
      try {
        const raw = store.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const kept = parsed.filter((item: any) =>
            isNoteStillValid(
              {
                id: String(item?.id || ''),
                date: String(item?.date || item?.scheduledDate || '').slice(0, 10),
                scheduleDate: String(item?.scheduleDate || '').slice(0, 10),
                isAdvance: Boolean(item?.isAdvance || item?.advance),
                note: String(item?.note || item?.message || ''),
                createdAt: String(item?.createdAt || '')
              },
              nowMs
            )
          );
          if (kept.length !== parsed.length) {
            store.setItem(key, JSON.stringify(kept));
          }
        }
      } catch {}
    }
  }
}

function getStudentIdentityKeys(studentName?: string, extraId?: string): string[] {
  const base = [studentName, extraId]
    .map((v) => normalizeCompareName(v))
    .filter(Boolean);

  try {
    for (const sKey of ['user', 'current_user', 'student_user', 'authUser']) {
      const raw = localStorage.getItem(sKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const role = String(parsed.role || parsed.userType || '').toLowerCase();
        if (role && role !== 'student') continue;
        [
          parsed.id,
          parsed.recordId,
          parsed.studentId,
          parsed.studentCode,
          parsed.username,
          parsed.name,
          parsed.fullName,
          parsed.email
        ]
          .map((v) => normalizeCompareName(v))
          .filter(Boolean)
          .forEach((k) => {
            if (!base.includes(k)) base.push(k);
          });
      }
    }
  } catch {}

  return base;
}

function matchesStudentItem(item: any, targetKeys: string[]): boolean {
  if (!item || typeof item !== 'object' || targetKeys.length === 0) return false;
  if (Array.isArray(item.students)) {
    const insideStudents = item.students.some((st: any) => matchesStudentItem(st, targetKeys));
    if (insideStudents) return true;
  }
  if (Array.isArray(item.assignedStudents)) {
    const insideAssigned = item.assignedStudents.some((st: any) =>
      matchesStudentItem(st, targetKeys)
    );
    if (insideAssigned) return true;
  }
  const itemKeys = [
    item.id,
    item.recordId,
    item.studentId,
    item.studentCode,
    item.userId,
    item.username,
    item.name,
    item.fullName,
    item.studentName,
    item.email
  ]
    .map((v) => normalizeCompareName(v))
    .filter(Boolean);
  return itemKeys.some((k) => targetKeys.includes(k));
}

function collectArrayFromStorageKey(store: Storage, key: string): any[] {
  try {
    const raw = store.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      for (const prop of [
        'items',
        'data',
        'list',
        'records',
        'students',
        'teachers',
        'sections',
        'subjects',
        'users',
        'assignments',
        'notes'
      ]) {
        if (Array.isArray(parsed[prop])) return parsed[prop];
      }
    }
  } catch {}
  return [];
}

function compressStudentPhotoDataUrl(
  dataUrl: string,
  maxSize = 480,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve) => {
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || maxSize;
        const h = img.naturalHeight || img.height || maxSize;
        const scale = Math.min(1, maxSize / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', quality) || dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function persistStudentProfileAndBroadcast(params: {
  studentName: string;
  studentId?: string;
  photoUrl?: string;
  newPassword?: string;
  assignedTeacherId?: string;
  assignedTeacherName?: string;
  sectionName?: string;
  subjectName?: string;
  roomName?: string;
}) {
  if (typeof window === 'undefined') return;
  const cleanName = String(params.studentName || '').trim();
  const targetKeys = getStudentIdentityKeys(cleanName, params.studentId);
  const photo = String(params.photoUrl || '').trim();
  const pwd = String(params.newPassword || '').trim();
  const isVer = Boolean(photo);

  if (photo) {
    try {
      saveStudentPhotoGlobal(
        {
          id: params.studentId || cleanName,
          name: cleanName,
          username: cleanName
        } as any,
        photo
      );
    } catch {}
  }

  const patchStudentObj = (item: any) => {
    if (!item || typeof item !== 'object') return item;
    if (!matchesStudentItem(item, targetKeys)) return item;
    const resolvedId = String(item.id || item.studentId || params.studentId || cleanName).trim();
    const resolvedName = String(item.name || item.studentName || cleanName).trim();
    return {
      ...item,
      id: resolvedId,
      name: resolvedName,
      username: String(item.username || resolvedName).trim(),
      ...(photo ? { photoUrl: photo, avatar: photo } : {}),
      ...(pwd
        ? {
            password: pwd,
            newPassword: pwd,
            pass: pwd,
            studentPassword: pwd,
            defaultPassword: '',
            initialPassword: '',
            passwordUpdated: true,
            hasUpdatedPassword: true
          }
        : {}),
      ...(isVer ? { isVerified: true, verificationStatus: 'Verified' } : {})
    };
  };

  const fallbackRecord = {
    id: params.studentId || cleanName,
    name: cleanName,
    username: cleanName,
    role: 'student',
    ...(photo ? { photoUrl: photo, avatar: photo } : {}),
    ...(pwd
      ? {
          password: pwd,
          newPassword: pwd,
          pass: pwd,
          studentPassword: pwd,
          defaultPassword: '',
          initialPassword: '',
          passwordUpdated: true,
          hasUpdatedPassword: true
        }
      : {}),
    isVerified: isVer,
    verificationStatus: isVer ? 'Verified' : 'Pending Verification'
  };

  try {
    const allKnownKeys = Array.from(new Set([...STUDENT_SYNC_KEYS, ...EXTRA_STUDENT_KEYS]));
    for (const key of allKnownKeys) {
      if (ADMIN_ASSIGNMENT_KEYS.includes(key)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) {
        if (cleanName && (key === 'admin_enrolled_students' || key === 'enrolled_students')) {
          localStorage.setItem(key, JSON.stringify([fallbackRecord]));
        }
        continue;
      }

      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const exists = parsed.some((entry) => matchesStudentItem(entry, targetKeys));
        const nextArr = exists
          ? parsed.map((entry: any) => {
              const role = String(entry?.role || entry?.userType || '').toLowerCase();
              if (role && role !== 'student') return entry;
              return patchStudentObj(entry);
            })
          : cleanName &&
            (key === 'admin_enrolled_students' ||
              key === 'enrolled_students' ||
              key === 'registered_students')
          ? [fallbackRecord, ...parsed]
          : parsed;
        localStorage.setItem(key, JSON.stringify(nextArr));
      } else if (parsed && typeof parsed === 'object') {
        const updatedObj = { ...parsed };
        if (Array.isArray(parsed.students)) {
          updatedObj.students = parsed.students.map(patchStudentObj);
        }
        if (Array.isArray(parsed.users)) {
          updatedObj.users = parsed.users.map(patchStudentObj);
        }
        localStorage.setItem(key, JSON.stringify(updatedObj));
      }
    }

    for (let i = 0; i < localStorage.length; i++) {
      const dynKey = localStorage.key(i);
      if (!dynKey || allKnownKeys.includes(dynKey) || ADMIN_ASSIGNMENT_KEYS.includes(dynKey)) {
        continue;
      }
      if (dynKey === 'token' || ATTENDANCE_STORAGE_KEYS.includes(dynKey)) continue;
      try {
        const rawDyn = localStorage.getItem(dynKey);
        if (!rawDyn || (!rawDyn.startsWith('[') && !rawDyn.startsWith('{'))) continue;
        const parsedDyn = JSON.parse(rawDyn);
        if (
          Array.isArray(parsedDyn) &&
          parsedDyn.some((entry) => matchesStudentItem(entry, targetKeys))
        ) {
          localStorage.setItem(dynKey, JSON.stringify(parsedDyn.map(patchStudentObj)));
        }
      } catch {}
    }

    for (const sessionKey of ['user', 'current_user', 'student_user', 'authUser']) {
      const rawSess = localStorage.getItem(sessionKey);
      if (!rawSess) continue;
      const parsedSess = JSON.parse(rawSess);
      if (parsedSess && typeof parsedSess === 'object') {
        const role = String(parsedSess.role || parsedSess.userType || '').toLowerCase();
        if (!role || role === 'student' || matchesStudentItem(parsedSess, targetKeys)) {
          localStorage.setItem(sessionKey, JSON.stringify(patchStudentObj(parsedSess)));
        }
      }
    }
  } catch {}

  try {
    window.dispatchEvent(
      new CustomEvent('student-profile-updated', { detail: fallbackRecord })
    );
    window.dispatchEvent(new Event('storage'));
  } catch {}
}

function getTeacherDedupeKey(t: Partial<RegisteredTeacherInfo>): string {
  const cleanId = cleanDisplayText(t.id).toLowerCase();
  const cleanName = normalizeCompareName(t.name);
  const cleanEmail = cleanDisplayText(t.email).toLowerCase();
  if (cleanId && !isGeneratedTeacherId(cleanId)) return `id:${cleanId}`;
  if (cleanName) return `name:${cleanName}`;
  if (cleanEmail) return `email:${cleanEmail}`;
  return cleanId ? `rawid:${cleanId}` : '';
}

function upsertTeacherAssignmentEntry(
  map: Map<string, RegisteredTeacherInfo>,
  incoming: {
    id?: string;
    name?: string;
    email?: string;
    avatar?: string;
    sectionName?: string;
    subjects?: string[];
    roomName?: string;
    replaceSubjects?: boolean;
    replaceSection?: boolean;
  }
) {
  const cleanName = resolveCleanTeacherName({ name: incoming.name }, incoming.name || '');
  const cleanId = cleanDisplayText(incoming.id);
  const cleanEmail = cleanDisplayText(incoming.email);
  if (!cleanName && !cleanEmail && (!cleanId || isGeneratedTeacherId(cleanId))) return;

  const key = getTeacherDedupeKey({ id: cleanId, name: cleanName, email: cleanEmail });
  if (!key) return;

  const existing = map.get(key);
  const subjectMap = new Map<string, string>();

  if (!incoming.replaceSubjects && existing?.subjects?.length) {
    for (const s of existing.subjects) {
      const clean = cleanDisplayText(s);
      if (clean && !isNoneValue(clean)) subjectMap.set(clean.toLowerCase(), clean);
    }
  }
  for (const s of incoming.subjects || []) {
    const clean = cleanDisplayText(s);
    if (clean && !isNoneValue(clean)) {
      subjectMap.set(clean.toLowerCase(), clean);
    }
  }
  const finalSubjects = Array.from(subjectMap.values());

  const nextSectionRaw = cleanDisplayText(incoming.sectionName);
  const validNextSection = nextSectionRaw && !isNoneValue(nextSectionRaw) ? nextSectionRaw : '';
  const finalSection = incoming.replaceSection
    ? validNextSection || cleanDisplayText(existing?.sectionName)
    : validNextSection || cleanDisplayText(existing?.sectionName);

  const nextRoomRaw = cleanDisplayText(incoming.roomName);
  const finalRoom =
    nextRoomRaw && !isNoneValue(nextRoomRaw) ? nextRoomRaw : cleanDisplayText(existing?.roomName);

  map.set(key, {
    id: cleanId || existing?.id || '',
    name: cleanName || existing?.name || '',
    email: cleanEmail || existing?.email || '',
    avatar: cleanDisplayText(incoming.avatar) || existing?.avatar || '',
    sectionName: finalSection,
    subjectName: finalSubjects.join(', '),
    subjects: finalSubjects,
    roomName: finalRoom
  });
}

export default function StudentAttendanceHistory({
  studentName,
  onLogOut
}: StudentAttendanceHistoryProps) {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [calendarNotes, setCalendarNotes] = useState<TeacherCalendarNote[]>([]);
  const [openedNoteIds, setOpenedNoteIds] = useState<string[]>([]);
  const [adminAssignedSubjects, setAdminAssignedSubjects] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currentPhotoUrl, setCurrentPhotoUrl] = useState<string>('');

  const [attendancePopup, setAttendancePopup] = useState<AttendanceRecord | null>(null);
  const seenRecordKeysRef = useRef<Set<string>>(new Set());
  const isInitialLoadRef = useRef<boolean>(true);

  const [todayDate] = useState<Date>(() => new Date());

  const [showTeacherDetails, setShowTeacherDetails] = useState<boolean>(true);
  const [showCalendarDetails, setShowCalendarDetails] = useState<boolean>(true);
  const [showLogsDetails, setShowLogsDetails] = useState<boolean>(true);

  const [assignedTeachers, setAssignedTeachers] = useState<RegisteredTeacherInfo[]>([]);
  const [selectedTeacherModal, setSelectedTeacherModal] = useState<RegisteredTeacherInfo | null>(
    null
  );

  const [calendarDate, setCalendarDate] = useState<Date>(() => new Date());
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);

  const [isPrintBoxOpen, setIsPrintBoxOpen] = useState<boolean>(false);
  const [printMonth, setPrintMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [printDateFilter, setPrintDateFilter] = useState<string>('ALL');

  const todayDateStr = useMemo(() => {
    return `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(todayDate.getDate()).padStart(2, '0')}`;
  }, [todayDate]);

  const todayFullDateLabel = useMemo(() => {
    return todayDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }, [todayDate]);

  const [isSecurityOpen, setIsSecurityOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPhotoUrl, setNewPhotoUrl] = useState('');
  const [isSavingSecurity, setIsSavingSecurity] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [modalError, setModalError] = useState('');

  const openedNotesStorageKey = useMemo(() => {
    const cleanStu = normalizeCompareName(studentName) || 'default_student';
    return `opened_teacher_notes_${cleanStu}`;
  }, [studentName]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(openedNotesStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setOpenedNoteIds(parsed.map(String));
        }
      }
    } catch {}
  }, [openedNotesStorageKey]);

  const markTeacherNotesAsOpened = useCallback(
    (notesToMark: TeacherCalendarNote[]) => {
      if (!notesToMark || notesToMark.length === 0) return;
      setOpenedNoteIds((prev) => {
        const nextSet = new Set(prev);
        notesToMark.forEach((n) => {
          if (n?.id) nextSet.add(String(n.id));
        });
        const nextArr = Array.from(nextSet);
        try {
          localStorage.setItem(openedNotesStorageKey, JSON.stringify(nextArr));
        } catch {}
        return nextArr;
      });
    },
    [openedNotesStorageKey]
  );

  const isValidImageSource = useCallback((val: unknown): val is string => {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim().replace(/^"+|"+$/g, '');
    if (!trimmed || trimmed.length < 5 || trimmed.toLowerCase().includes('text/html')) return false;
    return (
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('/')
    );
  }, []);

  const extractPhoto = useCallback(
    (obj: any): string => {
      if (!obj || typeof obj !== 'object') return '';
      const candidates = [
        obj.photoUrl,
        obj.photoURL,
        obj.avatar,
        obj.avatarUrl,
        obj.picture,
        obj.image,
        obj.photo,
        obj.profilePic,
        obj.profilePicture
      ];
      for (const c of candidates) {
        if (isValidImageSource(c)) return c.trim().replace(/^"+|"+$/g, '');
      }
      return '';
    },
    [isValidImageSource]
  );

  const extractStrictTeacherPhoto = useCallback(
    (obj: any): string => {
      if (!obj || typeof obj !== 'object') return '';
      const role = String(obj.role || obj.userType || '').toLowerCase();
      const isStudentRecord =
        role === 'student' ||
        Boolean(obj.studentId || obj.studentName || obj.studentCode);

      const candidates = isStudentRecord
        ? [
            obj.teacherPhoto,
            obj.teacherAvatar,
            obj.teacherPhotoUrl,
            obj.teacher?.photoUrl,
            obj.teacher?.avatar
          ]
        : [
            obj.teacherPhoto,
            obj.teacherAvatar,
            obj.teacherPhotoUrl,
            obj.teacher?.photoUrl,
            obj.teacher?.avatar,
            obj.photoUrl,
            obj.photoURL,
            obj.avatar,
            obj.avatarUrl,
            obj.picture,
            obj.image,
            obj.photo,
            obj.profilePic,
            obj.profilePicture
          ];

      for (const c of candidates) {
        if (isValidImageSource(c)) return c.trim().replace(/^"+|"+$/g, '');
      }
      return '';
    },
    [isValidImageSource]
  );

  const resolveTeacherPhotoEverywhere = useCallback(
    (teacherId?: string, teacherName?: string, teacherEmail?: string, candidateObj?: any) => {
      const cleanId = cleanDisplayText(teacherId).toLowerCase();
      const cleanName = normalizeCompareName(teacherName);
      const cleanEmail = cleanDisplayText(teacherEmail).toLowerCase();

      if (!cleanId && !cleanName && !cleanEmail) return '';

      try {
        const synced = readTeacherPhotoGlobal({
          id: teacherId,
          name: teacherName,
          username: teacherName,
          email: teacherEmail
        });
        if (isValidImageSource(synced)) return synced.trim().replace(/^"+|"+$/g, '');
      } catch {}

      const strictTeacherKeys = Array.from(
        new Set([...TEACHER_PROFILE_KEYS, ...ADMIN_TEACHER_KEYS])
      );

      for (const store of [localStorage, sessionStorage]) {
        for (const k of strictTeacherKeys) {
          try {
            const raw = store.getItem(k);
            if (!raw) continue;
            const parsed = JSON.parse(raw);
            const entries = Array.isArray(parsed)
              ? parsed
              : parsed && typeof parsed === 'object'
              ? [
                  parsed,
                  ...(Array.isArray(parsed.teachers) ? parsed.teachers : []),
                  ...(Array.isArray(parsed.users)
                    ? parsed.users.filter(
                        (u: any) =>
                          String(u?.role || u?.userType || '').toLowerCase() === 'teacher'
                      )
                    : [])
                ]
              : [];

            for (const entry of entries) {
              if (!entry || typeof entry !== 'object') continue;
              const entryRole = String(entry.role || entry.userType || '').toLowerCase();
              if (entryRole === 'student') continue;

              const nId = cleanDisplayText(entry.teacherId || entry.id).toLowerCase();
              const nName = normalizeCompareName(
                entry.teacherName || entry.name || entry.fullName || entry.username
              );
              const nEmail = cleanDisplayText(entry.teacherEmail || entry.email).toLowerCase();

              const isMatch =
                (cleanId && nId && cleanId === nId) ||
                (cleanEmail && nEmail && cleanEmail === nEmail) ||
                (cleanName && nName && cleanName === nName);

              if (isMatch) {
                try {
                  const syncedEntry = readTeacherPhotoGlobal(entry);
                  if (isValidImageSource(syncedEntry)) {
                    return syncedEntry.trim().replace(/^"+|"+$/g, '');
                  }
                } catch {}
                const foundImg = extractStrictTeacherPhoto(entry);
                if (foundImg) return foundImg;
              }
            }
          } catch {}
        }
      }

      const direct = extractStrictTeacherPhoto(candidateObj);
      if (direct) return direct;

      return '';
    },
    [extractStrictTeacherPhoto, isValidImageSource]
  );

  const collectAdminAssignedSubjects = useCallback((studentKeys: string[]): string[] => {
    const collected = new Map<string, string>();
    const addSub = (raw: unknown) => {
      const clean = cleanDisplayText(raw);
      if (!clean || isNoneValue(clean)) return;
      const key = clean.toLowerCase();
      if (!collected.has(key)) collected.set(key, clean);
    };

    for (const store of [localStorage, sessionStorage]) {
      for (const key of ADMIN_ASSIGNMENT_KEYS) {
        const list = collectArrayFromStorageKey(store, key);
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          if (!matchesStudentItem(item, studentKeys)) continue;
          extractSubjectsFromSingleSource(item, false).forEach(addSub);
        }
      }
    }

    return Array.from(collected.values());
  }, []);

  const buildTeachersFromAdminStorage = useCallback(
    (studentKeys: string[]) => {
      const teacherMap = new Map<string, RegisteredTeacherInfo>();
      const adminTeacherRecords: any[] = [];
      const adminSectionRecords: any[] = [];
      const adminSubjectRecords: any[] = [];
      const adminAssignmentRecords: any[] = [];

      for (const store of [localStorage, sessionStorage]) {
        for (const tKey of [...ADMIN_TEACHER_KEYS, ...TEACHER_PROFILE_KEYS]) {
          const list = collectArrayFromStorageKey(store, tKey);
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const role = String(item.role || item.userType || '').toLowerCase();
            if (role && role === 'student') continue;
            adminTeacherRecords.push(item);
          }
        }
        for (const secKey of ADMIN_SECTION_KEYS) {
          adminSectionRecords.push(...collectArrayFromStorageKey(store, secKey));
        }
        for (const subKey of ADMIN_SUBJECT_KEYS) {
          adminSubjectRecords.push(...collectArrayFromStorageKey(store, subKey));
        }
        for (const assignKey of ADMIN_ASSIGNMENT_KEYS) {
          adminAssignmentRecords.push(...collectArrayFromStorageKey(store, assignKey));
        }
      }

      const matchesExactTeacher = (
        obj: any,
        tId?: string,
        tName?: string,
        tEmail?: string
      ) => {
        if (!obj || typeof obj !== 'object') return false;
        const cleanId = cleanDisplayText(tId).toLowerCase();
        const cleanName = normalizeCompareName(tName);
        const cleanEmail = cleanDisplayText(tEmail).toLowerCase();

        const objIds = [
          obj.teacherId,
          obj.assignedTeacherId,
          obj.createdByTeacherId,
          obj.teacher?.id
        ]
          .map((v) => cleanDisplayText(v).toLowerCase())
          .filter(Boolean);

        const objEmails = [obj.teacherEmail, obj.teacher?.email]
          .map((v) => cleanDisplayText(v).toLowerCase())
          .filter(Boolean);

        const objNames = [
          obj.teacherName,
          obj.assignedTeacherName,
          obj.createdBy,
          obj.teacher?.name
        ]
          .map((v) => normalizeCompareName(v))
          .filter(Boolean);

        if (cleanId && objIds.includes(cleanId)) return true;
        if (cleanEmail && objEmails.includes(cleanEmail)) return true;
        if (cleanName && objNames.includes(cleanName)) return true;
        return false;
      };

      const findAdminTeacherRecord = (tId?: string, tName?: string, tEmail?: string) => {
        const cleanId = cleanDisplayText(tId).toLowerCase();
        const cleanName = normalizeCompareName(tName);
        const cleanEmail = cleanDisplayText(tEmail).toLowerCase();

        return adminTeacherRecords.find((t) => {
          const rId = cleanDisplayText(t.id || t.teacherId).toLowerCase();
          const rName = normalizeCompareName(t.name || t.fullName || t.username || t.teacherName);
          const rEmail = cleanDisplayText(t.email || t.teacherEmail).toLowerCase();
          return (
            (cleanId && rId && cleanId === rId) ||
            (cleanEmail && rEmail && cleanEmail === rEmail) ||
            (cleanName && rName && cleanName === rName)
          );
        });
      };

      const extractSubjectFromAssignmentItem = (assignItem: any): string[] => {
        if (!assignItem || typeof assignItem !== 'object') return [];

        const rawAssignId = String(assignItem.id || '').toLowerCase();
        const candidateSubIds = [
          assignItem.subjectId,
          assignItem.subId,
          assignItem.courseId
        ]
          .map((v) => cleanDisplayText(v).toLowerCase())
          .filter(Boolean);

        if (candidateSubIds.length > 0 || rawAssignId) {
          for (const subRec of adminSubjectRecords) {
            if (!subRec || typeof subRec !== 'object') continue;
            const recIds = [subRec.id, subRec.subjectId, subRec.subId]
              .map((v) => cleanDisplayText(v).toLowerCase())
              .filter(Boolean);

            const matchedById =
              recIds.some((id) => candidateSubIds.includes(id)) ||
              (rawAssignId &&
                recIds.some((id) => rawAssignId.includes(`_${id}_`) || rawAssignId.includes(id)));

            if (matchedById) {
              const found = extractSubjectsFromSingleSource(subRec, true);
              if (found.length > 0) return found;
            }
          }
        }

        const nested = [
          ...extractSubjectsFromSingleSource(assignItem.subject, true),
          ...extractSubjectsFromSingleSource(assignItem.course, true),
          ...extractSubjectsFromSingleSource(assignItem.assignment, false),
          ...extractSubjectsFromSingleSource(assignItem.data, false)
        ];
        if (nested.length > 0) return nested;

        if (candidateSubIds.length === 0) {
          const direct = extractSubjectsFromSingleSource(assignItem, false);
          if (direct.length > 0) return direct;
        }

        const altFields = [
          assignItem.subName,
          assignItem.subjectTitle,
          assignItem.courseTitle,
          assignItem.className,
          assignItem.title,
          assignItem.label
        ]
          .map((v) => cleanDisplayText(v))
          .filter((v) => Boolean(v) && !isNoneValue(v));
        return altFields.length > 0 ? [altFields[0]] : [];
      };

      const studentAssignments = adminAssignmentRecords.filter(
        (item) => item && typeof item === 'object' && matchesStudentItem(item, studentKeys)
      );

      for (const assignItem of studentAssignments) {
        const tObj =
          assignItem.teacher && typeof assignItem.teacher === 'object' ? assignItem.teacher : {};

        const explicitId = cleanDisplayText(
          assignItem.teacherId || tObj.id || assignItem.assignedTeacherId
        );
        const explicitName = resolveCleanTeacherName(
          {
            teacherName: assignItem.teacherName || tObj.name,
            name: assignItem.teacherName || tObj.name
          },
          assignItem.teacherName || tObj.name || ''
        );

        const adminTeacherRec = findAdminTeacherRecord(
          explicitId,
          explicitName,
          resolveTeacherEmail(assignItem, tObj)
        );
        const finalId = cleanDisplayText(adminTeacherRec?.id || explicitId);
        const finalName = resolveCleanTeacherName(adminTeacherRec, explicitName);
        const finalEmail = resolveTeacherEmail(assignItem, tObj, adminTeacherRec);

        let itemSubjects = extractSubjectFromAssignmentItem(assignItem);
        const teacherOwnedSubs = adminSubjectRecords.filter((sub) =>
          matchesExactTeacher(sub, finalId, finalName, finalEmail)
        );
        if (itemSubjects.length === 0) {
          for (const subRec of teacherOwnedSubs) {
            itemSubjects.push(...extractSubjectsFromSingleSource(subRec, true));
          }
        }

        const teacherOwnedSecs = adminSectionRecords.filter(
          (sec) =>
            matchesExactTeacher(sec, finalId, finalName, finalEmail) ||
            (Array.isArray(sec.students) && matchesStudentItem(sec, studentKeys))
        );
        const sectionCandidates: any[] = [
          assignItem,
          ...teacherOwnedSecs,
          adminTeacherRec,
          tObj,
          ...teacherOwnedSubs,
          assignItem.subject,
          assignItem.assignment
        ];

        const sectionNames: string[] = [];
        for (const cand of sectionCandidates) {
          const res = resolveSectionFromSingleSource(cand);
          if (res.value) {
            for (const part of res.value.split(',')) {
              const cleanPart = cleanDisplayText(part);
              if (
                cleanPart &&
                !isNoneValue(cleanPart) &&
                !sectionNames.some((n) => n.toLowerCase() === cleanPart.toLowerCase())
              ) {
                sectionNames.push(cleanPart);
              }
            }
          }
        }
        const exactSection = sectionNames.join(', ');

        const exactRoom = resolveRoomName(assignItem, tObj, ...teacherOwnedSecs) || '';
        const avatar = resolveTeacherPhotoEverywhere(finalId, finalName, finalEmail, {
          ...adminTeacherRec,
          ...tObj,
          ...assignItem
        });

        upsertTeacherAssignmentEntry(teacherMap, {
          id: finalId,
          name: finalName,
          email: finalEmail,
          avatar,
          sectionName: exactSection,
          subjects: itemSubjects,
          roomName: exactRoom,
          replaceSection: false
        });
      }

      return Array.from(teacherMap.values());
    },
    [resolveTeacherPhotoEverywhere]
  );

  const syncTeacherAndStudentData = useCallback(async () => {
    try {
      const stuPhoto = readStudentPhotoGlobal({ name: studentName } as any);
      if (isValidImageSource(stuPhoto)) {
        setCurrentPhotoUrl((prev) => prev || stuPhoto);
        setNewPhotoUrl((prev) => prev || stuPhoto);
      }
    } catch {}

    const studentKeys = getStudentIdentityKeys(studentName);
    setAdminAssignedSubjects(collectAdminAssignedSubjects(studentKeys));

    for (const store of [localStorage, sessionStorage]) {
      for (const sKey of [...STUDENT_LIST_KEYS, ...EXTRA_STUDENT_KEYS]) {
        if (ADMIN_ASSIGNMENT_KEYS.includes(sKey)) continue;
        const list = collectArrayFromStorageKey(store, sKey);
        const stMatch = list.find((item: any) =>
          item && typeof item === 'object' ? matchesStudentItem(item, studentKeys) : false
        );
        if (stMatch) {
          const stPhoto = extractPhoto(stMatch);
          if (stPhoto) {
            setCurrentPhotoUrl((prev) => prev || stPhoto);
            setNewPhotoUrl((prev) => prev || stPhoto);
            break;
          }
        }
      }
    }

    const adminTeachers = buildTeachersFromAdminStorage(studentKeys);
    const mergedMap = new Map<string, RegisteredTeacherInfo>();
    for (const t of adminTeachers) {
      upsertTeacherAssignmentEntry(mergedMap, { ...t, replaceSection: false });
    }

    const token = getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };

    if (token) {
      for (const endpoint of TEACHER_API_ENDPOINTS) {
        try {
          const res = await fetch(endpoint, { headers });
          if (!res.ok) continue;
          const data = await res.json();

          const userSectionName =
            resolveSectionFromSingleSource(data?.user).value ||
            resolveSectionFromSingleSource(data?.section).value ||
            resolveSectionFromSingleSource(data).value;

          const userSubjectList = [
            ...extractSubjectsFromSingleSource(data?.user, false),
            ...extractSubjectsFromSingleSource(data?.subject, true),
            ...extractSubjectsFromSingleSource(data?.section?.subject, true)
          ].filter((v) => v && !isNoneValue(v));

          if (userSubjectList.length > 0) {
            setAdminAssignedSubjects((prev) =>
              Array.from(new Set([...prev, ...userSubjectList]))
            );
          }

          if (isValidImageSource(data?.user?.photoUrl)) {
            setCurrentPhotoUrl((prev) => prev || data.user.photoUrl);
            setNewPhotoUrl((prev) => prev || data.user.photoUrl);
          }

          const listFromApi: any[] = [];
          if (Array.isArray(data?.teachers)) listFromApi.push(...data.teachers);
          if (Array.isArray(data?.assignedTeachers)) listFromApi.push(...data.assignedTeachers);
          if (data?.teacher && typeof data.teacher === 'object') listFromApi.push(data.teacher);
          if (data?.section?.teacher && typeof data.section.teacher === 'object') {
            listFromApi.push({
              ...data.section.teacher,
              sectionName: data.section.name,
              subjectName: data.section.subject?.name || data.subject?.name || '',
              roomName: data.section.room || ''
            });
          }

          for (const tObj of listFromApi) {
            const apiTId = cleanDisplayText(tObj.id || tObj.teacherId);
            const apiTName = resolveCleanTeacherName(tObj, '');
            const apiTEmail = resolveTeacherEmail(tObj);
            if (!apiTId && !apiTName && !apiTEmail) continue;

            const existingEntry = mergedMap.get(
              getTeacherDedupeKey({ id: apiTId, name: apiTName, email: apiTEmail })
            );
            const apiPhoto =
              resolveTeacherPhotoEverywhere(apiTId, apiTName, apiTEmail, tObj) ||
              existingEntry?.avatar ||
              '';

            const extractedSubs = extractSubjectsFromSingleSource(tObj, false);
            const apiSubList = Array.from(
              new Set([
                ...(existingEntry?.subjects || []),
                ...extractedSubs,
                ...userSubjectList
              ])
            );

            const apiSecCheck = resolveSectionFromSingleSource(tObj);
            const apiSection =
              (apiSecCheck.value && !isNoneValue(apiSecCheck.value) ? apiSecCheck.value : '') ||
              (userSectionName && !isNoneValue(userSectionName) ? userSectionName : '') ||
              existingEntry?.sectionName ||
              '';

            const apiRoom =
              resolveRoomName(tObj, data?.section) || existingEntry?.roomName || '';

            upsertTeacherAssignmentEntry(mergedMap, {
              id: apiTId || existingEntry?.id || '',
              name: apiTName || existingEntry?.name || '',
              email: apiTEmail || existingEntry?.email || '',
              avatar: apiPhoto,
              sectionName: apiSection,
              subjects: apiSubList,
              roomName: apiRoom,
              replaceSection: false
            });
          }

          if (listFromApi.length > 0) break;
        } catch {}
      }
    }

    try {
      const pubRes = await fetch('/api/state/public');
      if (pubRes.ok) {
        const pubData = await pubRes.json();
        const pubStudents = Array.isArray(pubData?.students) ? pubData.students : [];
        const pubSections = Array.isArray(pubData?.sections) ? pubData.sections : [];

        const matchedPubStudent = pubStudents.find((st: any) =>
          matchesStudentItem(st, studentKeys)
        );

        if (matchedPubStudent) {
          const pubSec =
            resolveSectionFromSingleSource(matchedPubStudent).value ||
            resolveSectionFromSingleSource(matchedPubStudent?.section).value;

          const pubSubs = [
            ...extractSubjectsFromSingleSource(matchedPubStudent, false),
            ...extractSubjectsFromSingleSource(matchedPubStudent?.subject, true),
            ...extractSubjectsFromSingleSource(matchedPubStudent?.section?.subject, true)
          ].filter((v) => v && !isNoneValue(v));

          if (pubSubs.length > 0) {
            setAdminAssignedSubjects((prev) =>
              Array.from(new Set([...prev, ...pubSubs]))
            );
          }

          const pubTeacherObj =
            matchedPubStudent.teacher ||
            matchedPubStudent.section?.teacher ||
            matchedPubStudent.subject?.teacher ||
            null;

          if (pubTeacherObj) {
            const pId = cleanDisplayText(pubTeacherObj.id);
            const pName = resolveCleanTeacherName(pubTeacherObj, '');
            const pEmail = resolveTeacherEmail(pubTeacherObj);
            const existingEntry = mergedMap.get(
              getTeacherDedupeKey({ id: pId, name: pName, email: pEmail })
            );

            const linkedSection =
              matchedPubStudent.section ||
              pubSections.find(
                (sec: any) =>
                  (matchedPubStudent.sectionId && sec.id === matchedPubStudent.sectionId) ||
                  (Array.isArray(sec.students) && matchesStudentItem(sec, studentKeys))
              ) ||
              pubSections.find(
                (sec: any) =>
                  (pId && sec.teacherId && String(sec.teacherId) === pId) ||
                  (pName &&
                    sec.teacher?.name &&
                    normalizeCompareName(sec.teacher.name) === normalizeCompareName(pName))
              );

            const resolvedSecName =
              (pubSec && !isNoneValue(pubSec) ? pubSec : '') ||
              (linkedSection?.name && !isNoneValue(linkedSection.name)
                ? cleanDisplayText(linkedSection.name)
                : '') ||
              existingEntry?.sectionName ||
              '';

            upsertTeacherAssignmentEntry(mergedMap, {
              id: pId || existingEntry?.id || '',
              name: pName || existingEntry?.name || '',
              email: pEmail || existingEntry?.email || '',
              avatar:
                resolveTeacherPhotoEverywhere(pId, pName, pEmail, pubTeacherObj) ||
                existingEntry?.avatar ||
                '',
              sectionName: resolvedSecName,
              subjects: Array.from(
                new Set([...(existingEntry?.subjects || []), ...pubSubs])
              ),
              roomName:
                resolveRoomName(matchedPubStudent, linkedSection) ||
                existingEntry?.roomName ||
                '',
              replaceSection: false
            });
          }
        }
      }
    } catch {}

    const finalTeachers = Array.from(mergedMap.values());

    setAssignedTeachers((prev) => {
      const prevOrder = new Map(prev.map((item, idx) => [getTeacherDedupeKey(item), idx]));
      return [...finalTeachers].sort((a, b) => {
        const idxA = prevOrder.get(getTeacherDedupeKey(a));
        const idxB = prevOrder.get(getTeacherDedupeKey(b));
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        return 0;
      });
    });
  }, [
    studentName,
    extractPhoto,
    isValidImageSource,
    collectAdminAssignedSubjects,
    buildTeachersFromAdminStorage,
    resolveTeacherPhotoEverywhere
  ]);

  const syncCalendarNotes = useCallback(async () => {
    purgeExpiredNotesFromStorage();
    const notesMap = new Map<string, TeacherCalendarNote>();
    const studentKeys = getStudentIdentityKeys(studentName);

    const addNoteItem = (item: any, fallbackIdx: number) => {
      if (!item || typeof item !== 'object') return;
      const scheduleVal = cleanDisplayText(item.scheduleDate || item.scheduledDate).slice(0, 10);
      const dateVal = cleanDisplayText(scheduleVal || item.date || item.noteDate).slice(0, 10);
      const noteText = cleanDisplayText(
        item.note || item.message || item.remarks || item.description || item.title
      );
      if (!dateVal || !noteText) return;

      if (
        (item.studentName || item.studentId) &&
        !matchesStudentItem(item, studentKeys)
      ) {
        return;
      }

      const createdAtVal = cleanDisplayText(item.createdAt) || new Date().toISOString();
      const isAdv = Boolean(
        item.isAdvance ||
          item.advance ||
          (scheduleVal && scheduleVal !== createdAtVal.slice(0, 10))
      );

      const id =
        cleanDisplayText(item.id) ||
        `${dateVal}::${normalizeCompareName(noteText)}::${fallbackIdx}`;

      const candidate: TeacherCalendarNote = {
        id,
        date: dateVal,
        scheduleDate: scheduleVal || dateVal,
        isAdvance: isAdv,
        note: noteText,
        teacherId: cleanDisplayText(item.teacherId),
        teacherName: resolveCleanTeacherName(item, item.teacherName || 'Teacher'),
        subject: resolveSubjectValue(item, false),
        sectionName: resolveSectionFromSingleSource(item).value,
        createdAt: createdAtVal
      };

      if (isNoteStillValid(candidate)) {
        notesMap.set(id, candidate);
      }
    };

    for (const store of [localStorage, sessionStorage]) {
      for (const key of CALENDAR_NOTE_STORAGE_KEYS) {
        const list = collectArrayFromStorageKey(store, key);
        list.forEach((item, idx) => addNoteItem(item, idx));
      }
      for (const secKey of ADMIN_SECTION_KEYS) {
        const secs = collectArrayFromStorageKey(store, secKey);
        secs.forEach((sec: any) => {
          if (Array.isArray(sec?.schedules)) {
            sec.schedules.forEach((sch: any, sIdx: number) => {
              if (sch?.note || sch?.remarks) {
                addNoteItem(
                  {
                    ...sch,
                    sectionName: sec.name,
                    subject: sec.subject,
                    teacherName: sec.teacherName,
                    teacherId: sec.teacherId
                  },
                  sIdx
                );
              }
            });
          }
        });
      }
    }

    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      };
      for (const ep of ['/api/student/calendar-notes', '/api/calendar-notes']) {
        const res = await fetch(ep, { headers });
        if (!res.ok) continue;
        const data = await res.json();
        const list = Array.isArray(data)
          ? data
          : Array.isArray(data?.notes)
          ? data.notes
          : [];
        list.forEach((item: any, idx: number) => addNoteItem(item, idx));
        break;
      }
    } catch {}

    const sortedNotes = Array.from(notesMap.values()).sort((a, b) =>
      b.date.localeCompare(a.date)
    );
    setCalendarNotes(sortedNotes);
  }, [studentName]);

  useEffect(() => {
    syncTeacherAndStudentData();
    syncCalendarNotes();
    const handleSync = () => {
      syncTeacherAndStudentData();
      syncCalendarNotes();
    };
    window.addEventListener('storage', handleSync);
    window.addEventListener('adminDataUpdated', handleSync);
    window.addEventListener('teacher-profile-updated', handleSync);
    window.addEventListener('student-profile-updated', handleSync);
    window.addEventListener('admin-student-assigned', handleSync);
    window.addEventListener('teacher-calendar-note-added', handleSync);
    window.addEventListener('focus', handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('adminDataUpdated', handleSync);
      window.removeEventListener('teacher-profile-updated', handleSync);
      window.removeEventListener('student-profile-updated', handleSync);
      window.removeEventListener('admin-student-assigned', handleSync);
      window.removeEventListener('teacher-calendar-note-added', handleSync);
      window.removeEventListener('focus', handleSync);
    };
  }, [syncTeacherAndStudentData, syncCalendarNotes]);

  const secureApiFetch = async (endpoint: string, options: RequestInit = {}) => {
    const token = getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>)
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(endpoint, {
      ...options,
      headers
    });
    const data = await response.json();
    return { ok: response.ok, data };
  };

  const readLocalAttendanceRecords = useCallback((): AttendanceRecord[] => {
    const merged = new Map<string, AttendanceRecord>();
    const studentKeys = getStudentIdentityKeys(studentName);

    for (const store of [localStorage, sessionStorage]) {
      for (const key of ATTENDANCE_STORAGE_KEYS) {
        const list = collectArrayFromStorageKey(store, key);
        list.forEach((rec: any, idx: number) => {
          if (!rec || typeof rec !== 'object' || !rec.date) return;
          if (
            (rec.studentName || rec.studentId || rec.username) &&
            studentKeys.length > 0 &&
            !matchesStudentItem(rec, studentKeys)
          ) {
            return;
          }
          const uniqueKey = String(
            rec.id || `${rec.date}-${rec.time || ''}-${rec.type || 'In'}-${idx}`
          );
          if (!merged.has(uniqueKey)) {
            merged.set(uniqueKey, rec as AttendanceRecord);
          }
        });
      }
    }
    return Array.from(merged.values());
  }, [studentName]);

  const applyMergedRecordsWithPopup = useCallback((nextRecords: AttendanceRecord[]) => {
    const sorted = [...nextRecords].sort((a, b) => {
      const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dCmp !== 0) return dCmp;
      return String(b.time || '').localeCompare(String(a.time || ''));
    });

    if (isInitialLoadRef.current) {
      sorted.forEach((rec, idx) => {
        const k = String(rec.id || `${rec.date}-${rec.time || ''}-${rec.type || 'In'}-${idx}`);
        seenRecordKeysRef.current.add(k);
      });
      isInitialLoadRef.current = false;
    } else {
      const brandNew = sorted.find((rec, idx) => {
        const k = String(rec.id || `${rec.date}-${rec.time || ''}-${rec.type || 'In'}-${idx}`);
        if (!seenRecordKeysRef.current.has(k)) {
          seenRecordKeysRef.current.add(k);
          return true;
        }
        return false;
      });

      if (brandNew) {
        setAttendancePopup(brandNew);
        setShowLogsDetails(true);
        if (brandNew.date) {
          setSelectedDateStr(brandNew.date);
        }
      }
    }

    setRecords(sorted);
  }, []);

  const fetchHistory = useCallback(async () => {
    setError('');
    await syncTeacherAndStudentData();
    await syncCalendarNotes();
    const token = getAuthToken();
    const localSaved = readLocalAttendanceRecords();

    const mergeApiAndLocal = (apiList: AttendanceRecord[]): AttendanceRecord[] => {
      const combined = new Map<string, AttendanceRecord>();
      [...apiList, ...localSaved].forEach((rec, idx) => {
        if (!rec || !rec.date) return;
        const key = String(
          rec.id || `${rec.date}-${rec.time || ''}-${rec.type || 'In'}-${idx}`
        );
        if (!combined.has(key)) {
          combined.set(key, rec);
        }
      });
      return Array.from(combined.values());
    };

    if (!token) {
      applyMergedRecordsWithPopup(localSaved);
      setLoading(false);
      return;
    }

    try {
      const { ok, data } = await secureApiFetch('/api/student/records');
      if (ok && data?.success) {
        const list: AttendanceRecord[] = Array.isArray(data.records) ? data.records : [];
        applyMergedRecordsWithPopup(mergeApiAndLocal(list));

        if (isValidImageSource(data?.studentPhotoUrl)) {
          setCurrentPhotoUrl((prev) => prev || data.studentPhotoUrl);
          setNewPhotoUrl((prev) => prev || data.studentPhotoUrl);
        }
      } else {
        applyMergedRecordsWithPopup(localSaved);
      }
    } catch {
      applyMergedRecordsWithPopup(localSaved);
    } finally {
      setLoading(false);
    }
  }, [
    syncTeacherAndStudentData,
    syncCalendarNotes,
    readLocalAttendanceRecords,
    applyMergedRecordsWithPopup,
    isValidImageSource
  ]);

  useEffect(() => {
    fetchHistory();
    const handleAttendanceEvent = (e: any) => {
      if (e?.detail && e.detail.date) {
        setAttendancePopup(e.detail as AttendanceRecord);
        setShowLogsDetails(true);
      }
      fetchHistory();
    };
    window.addEventListener('attendance-recorded', handleAttendanceEvent);
    window.addEventListener('attendance-updated', handleAttendanceEvent);
    const interval = setInterval(fetchHistory, 3500);
    return () => {
      window.removeEventListener('attendance-recorded', handleAttendanceEvent);
      window.removeEventListener('attendance-updated', handleAttendanceEvent);
      clearInterval(interval);
    };
  }, [fetchHistory]);

  const recordsByDate = useMemo(() => {
    const map: Record<string, AttendanceRecord> = {};
    records.forEach((r) => {
      if (r?.date) {
        map[r.date] = r;
      }
    });
    return map;
  }, [records]);

  const notesByDate = useMemo(() => {
    const map: Record<string, TeacherCalendarNote[]> = {};
    calendarNotes.forEach((n) => {
      if (!n?.date) return;
      if (!map[n.date]) map[n.date] = [];
      map[n.date].push(n);
    });
    return map;
  }, [calendarNotes]);

  const statusCounts = useMemo(() => {
    return records.reduce(
      (acc, item) => {
        if (item.status === 'Present') acc.present += 1;
        else if (item.status === 'Late') acc.late += 1;
        else if (item.status === 'Absent') acc.absent += 1;
        else if (item.status === 'No Class') acc.noClass += 1;
        return acc;
      },
      { present: 0, late: 0, absent: 0, noClass: 0 }
    );
  }, [records]);

  const calYear = calendarDate.getFullYear();
  const calMonth = calendarDate.getMonth();
  const calMonthTitle = calendarDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const calStartWeekday = new Date(calYear, calMonth, 1).getDay();
  const calDaysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

  const currentCalMonthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;

  useEffect(() => {
    setPrintMonth(currentCalMonthPrefix);
  }, [currentCalMonthPrefix]);

  const handleSelectCalendarDate = useCallback((dateStr: string) => {
    setSelectedDateStr(dateStr);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      setPrintMonth(dateStr.slice(0, 7));
      setPrintDateFilter(dateStr);
    }
  }, []);

  const yearOptions = useMemo(() => {
    const currentY = todayDate.getFullYear();
    const years = new Set<number>([currentY - 1, currentY, currentY + 1]);
    records.forEach((r) => {
      const y = Number(String(r.date || '').slice(0, 4));
      if (y >= 2000 && y <= 2100) years.add(y);
    });
    return Array.from(years).sort();
  }, [todayDate, records]);

  const calendarCells = useMemo(() => {
    const list: Array<{ day: number | null; dateStr: string | null }> = [];
    for (let i = 0; i < calStartWeekday; i++) {
      list.push({ day: null, dateStr: null });
    }
    for (let d = 1; d <= calDaysInMonth; d++) {
      const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(
        2,
        '0'
      )}`;
      list.push({ day: d, dateStr });
    }
    return list;
  }, [calYear, calMonth, calStartWeekday, calDaysInMonth]);

  const selectedDayRecord = selectedDateStr ? recordsByDate[selectedDateStr] : null;
  const selectedDayNotes = selectedDateStr ? notesByDate[selectedDateStr] || [] : [];

  const getStatusBadgeClasses = (status?: AttendanceStatusType) => {
    switch (status) {
      case 'Present':
        return 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40';
      case 'Late':
        return 'bg-amber-500/15 text-amber-500 border-amber-500/40';
      case 'Absent':
        return 'bg-rose-500/15 text-rose-500 border-rose-500/40';
      case 'No Class':
        return 'bg-slate-500/15 text-slate-400 border-slate-500/40';
      case 'Time Out':
        return 'bg-indigo-500/15 text-indigo-400 border-indigo-500/40';
      default:
        return 'bg-gray-50 dark:bg-gray-800/60 text-gray-400 border-gray-200 dark:border-gray-700';
    }
  };

  const validateImageBrightness = (dataUrl: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.src = dataUrl;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(true);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imgData.data;
        let colorSum = 0;

        for (let i = 0; i < data.length; i += 4 * 10) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const avg = r * 0.299 + g * 0.587 + b * 0.114;
          colorSum += avg;
        }

        const brightness = colorSum / (data.length / 4 / 10);
        if (brightness < 45) {
          resolve(false);
        } else {
          resolve(true);
        }
      };
      img.onerror = () => resolve(false);
    });
  };

  const handleProfilePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setModalError('');
      const reader = new FileReader();
      reader.onloadend = async () => {
        const resultString = String(reader.result || '');
        const isBrightEnough = await validateImageBrightness(resultString);
        if (!isBrightEnough) {
          setModalError(
            'The uploaded image is too dark or unclear. Please choose a clear, well-lit photo.'
          );
          return;
        }
        const compressedUrl = await compressStudentPhotoDataUrl(resultString);
        setNewPhotoUrl(compressedUrl);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveSecurityAndProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg('');
    setModalError('');

    const trimmedPass = newPassword.trim();
    if (trimmedPass !== '') {
      if (trimmedPass.length < 4) {
        setModalError('Password must be at least 4 characters.');
        return;
      }
      if (trimmedPass !== confirmPassword.trim()) {
        setModalError('Passwords do not match.');
        return;
      }
    }

    const finalPhoto = isValidImageSource(newPhotoUrl) ? newPhotoUrl.trim() : currentPhotoUrl;
    if (!finalPhoto && !trimmedPass) {
      setModalError('Please upload a profile photo or enter a new password.');
      return;
    }

    const primaryTeacher = assignedTeachers[0];

    setIsSavingSecurity(true);
    try {
      const payload: any = {
        studentName,
        name: studentName,
        ...(finalPhoto ? { photoUrl: finalPhoto, avatar: finalPhoto, isVerified: true } : {}),
        ...(trimmedPass
          ? {
              password: trimmedPass,
              newPassword: trimmedPass
            }
          : {})
      };

      const commitLocalAndBroadcast = (statusLabel: string) => {
        persistStudentProfileAndBroadcast({
          studentName,
          photoUrl: finalPhoto || undefined,
          newPassword: trimmedPass || undefined,
          assignedTeacherId: primaryTeacher?.id || undefined,
          assignedTeacherName: primaryTeacher?.name || undefined,
          sectionName: primaryTeacher?.sectionName || undefined,
          subjectName: primaryTeacher?.subjectName || undefined,
          roomName: primaryTeacher?.roomName || undefined
        });
        if (finalPhoto) {
          setCurrentPhotoUrl(finalPhoto);
          setNewPhotoUrl(finalPhoto);
        }
        setNewPassword('');
        setConfirmPassword('');
        setShowPassword(false);
        setSuccessMsg(statusLabel);
        setTimeout(() => {
          setIsSecurityOpen(false);
          setSuccessMsg('');
        }, 1200);
      };

      const token = getAuthToken();
      if (!token) {
        commitLocalAndBroadcast(
          'Profile & password updated! You can now log in with your new password.'
        );
        return;
      }

      const updateEndpoints = [
        { url: '/api/student/me', method: 'PUT' },
        { url: '/api/student/profile', method: 'PUT' },
        { url: '/api/student/change-password', method: 'POST' },
        { url: '/api/auth/change-password', method: 'POST' }
      ];

      for (const ep of updateEndpoints) {
        try {
          const { ok, data } = await secureApiFetch(ep.url, {
            method: ep.method,
            body: JSON.stringify(payload)
          });
          if (ok && (data?.success || data?.user || data?.student)) {
            commitLocalAndBroadcast('Profile & password updated across the system!');
            return;
          }
        } catch {}
      }

      commitLocalAndBroadcast('Profile & password saved locally and synced!');
    } catch (err) {
      console.error(err);
      setModalError('Unable to save profile changes.');
    } finally {
      setIsSavingSecurity(false);
    }
  };

  const hasAssignedTeachers = assignedTeachers.length > 0;
  const cleanAssignedSubjects = useMemo(
    () =>
      Array.from(
        new Set(
          adminAssignedSubjects
            .map((s) => cleanDisplayText(s))
            .filter((s) => Boolean(s) && !isNoneValue(s))
        )
      ),
    [adminAssignedSubjects]
  );
  const adminAssignedSubjectText =
    cleanAssignedSubjects.length > 0 ? cleanAssignedSubjects.join(', ') : 'None';
  const fallbackTeacherName =
    assignedTeachers
      .map((t) => cleanDisplayText(t.name))
      .filter(Boolean)
      .join(', ') || 'None';

  const resolveRecordSection = useCallback(
    (rec: AttendanceRecord): string => {
      const recSec = cleanDisplayText(rec.sectionName);
      if (recSec && !isNoneValue(recSec)) {
        return recSec;
      }
      const recTeacherId = cleanDisplayText(rec.teacherId).toLowerCase();
      const recTeacherName = normalizeCompareName(rec.teacherName);
      if (recTeacherId || recTeacherName) {
        const matchedTeacher = assignedTeachers.find((t) => {
          const tId = cleanDisplayText(t.id).toLowerCase();
          const tName = normalizeCompareName(t.name);
          return (
            (recTeacherId && tId && recTeacherId === tId) ||
            (recTeacherName && tName && recTeacherName === tName)
          );
        });
        const mSec = cleanDisplayText(matchedTeacher?.sectionName);
        if (mSec && !isNoneValue(mSec)) {
          return mSec;
        }
      }
      const firstTeacherSec = cleanDisplayText(assignedTeachers[0]?.sectionName);
      if (firstTeacherSec && !isNoneValue(firstTeacherSec)) {
        return firstTeacherSec;
      }
      return 'None';
    },
    [assignedTeachers]
  );

  const printableRows = useMemo<PrintableLogRow[]>(() => {
    const grouped = new Map<string, PrintableLogRow>();

    records.forEach((rec, index) => {
      if (!rec || rec.status === 'No Class') return;

      const dateVal = String(rec.date || '--').trim();
      const subjectVal = cleanDisplayText(rec.subject) || adminAssignedSubjectText;
      const sectionVal = resolveRecordSection(rec);
      const teacherVal =
        resolveCleanTeacherName(rec, rec.teacherName) || fallbackTeacherName;

      const groupKey = `${dateVal}::${normalizeCompareName(subjectVal)}::${normalizeCompareName(
        sectionVal
      )}::${normalizeCompareName(teacherVal)}::${index}`;
      const matchKey = `${dateVal}::${normalizeCompareName(subjectVal)}::${normalizeCompareName(
        sectionVal
      )}::${normalizeCompareName(teacherVal)}`;

      const existing = grouped.get(matchKey);
      const rawTime = String(rec.time || '').trim();
      const explicitIn = String(rec.timeIn || '').trim();
      const explicitOut = String(rec.timeOut || '').trim();

      let nextTimeIn = existing?.timeIn || explicitIn || '--';
      let nextTimeOut = existing?.timeOut || explicitOut || '--';

      if (rec.type === 'Out' || rec.status === 'Time Out') {
        nextTimeOut = explicitOut || rawTime || nextTimeOut;
        if (explicitIn) nextTimeIn = explicitIn;
      } else {
        nextTimeIn = explicitIn || rawTime || nextTimeIn;
        if (explicitOut) nextTimeOut = explicitOut;
      }

      const resolvedStatus =
        rec.status === 'Time Out' && existing?.status && existing.status !== 'Time Out'
          ? existing.status
          : rec.status || 'Present';

      grouped.set(matchKey, {
        key: existing?.key || groupKey,
        teacher: teacherVal,
        subject: subjectVal,
        section: sectionVal,
        date: dateVal,
        timeIn: nextTimeIn || '--',
        timeOut: nextTimeOut || '--',
        status: resolvedStatus
      });
    });

    return Array.from(grouped.values());
  }, [records, adminAssignedSubjectText, resolveRecordSection, fallbackTeacherName]);

  const availablePrintMonths = useMemo(() => {
    const monthSet = new Set<string>();
    const currentY = todayDate.getFullYear();
    for (let m = 1; m <= 12; m++) {
      monthSet.add(`${currentY}-${String(m).padStart(2, '0')}`);
    }

    printableRows.forEach((row) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
        monthSet.add(row.date.slice(0, 7));
      }
    });

    return Array.from(monthSet).sort().reverse();
  }, [printableRows, todayDate]);

  const availablePrintDates = useMemo(() => {
    const dates = new Set<string>();
    printableRows.forEach((row) => {
      if (row.date.startsWith(printMonth)) {
        dates.add(row.date);
      }
    });
    if (
      selectedDateStr &&
      selectedDateStr.startsWith(printMonth) &&
      /^\d{4}-\d{2}-\d{2}$/.test(selectedDateStr)
    ) {
      dates.add(selectedDateStr);
    }
    return Array.from(dates).sort();
  }, [printableRows, printMonth, selectedDateStr]);

  useEffect(() => {
    if (
      printDateFilter !== 'ALL' &&
      !availablePrintDates.includes(printDateFilter)
    ) {
      setPrintDateFilter('ALL');
    }
  }, [printMonth, availablePrintDates, printDateFilter]);

  const filteredPrintableRows = useMemo(() => {
    return printableRows.filter((row) => {
      const matchesMonth = row.date.startsWith(printMonth);
      const matchesDate = printDateFilter === 'ALL' || row.date === printDateFilter;
      return matchesMonth && matchesDate;
    });
  }, [printableRows, printMonth, printDateFilter]);

  const formatMonthLabel = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return ym;
    return new Date(y, m - 1, 1).toLocaleString('en-US', {
      month: 'long',
      year: 'numeric'
    });
  };

  const handleOpenPrintBox = () => {
    setPrintMonth(currentCalMonthPrefix);
    if (
      selectedDateStr &&
      selectedDateStr.startsWith(currentCalMonthPrefix) &&
      /^\d{4}-\d{2}-\d{2}$/.test(selectedDateStr)
    ) {
      setPrintDateFilter(selectedDateStr);
    } else {
      setPrintDateFilter('ALL');
    }
    setIsPrintBoxOpen(true);
  };

  const handleConfirmPrint = () => {
    setIsPrintBoxOpen(false);
    setTimeout(() => {
      window.print();
    }, 120);
  };

  return (
    <>
      <style>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #attendance-print-sheet,
          #attendance-print-sheet * {
            visibility: visible;
          }
          #attendance-print-sheet {
            position: fixed;
            inset: 0;
            width: 100%;
            background: #ffffff !important;
            color: #000000 !important;
            padding: 28px 32px;
            z-index: 99999;
          }
        }
      `}</style>

      {/* Clean Printable Attendance Log Document ONLY */}
      <div id="attendance-print-sheet" className="hidden print:block bg-white text-black">
        <div className="flex items-start justify-between border-b-2 border-gray-800 pb-3 mb-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-black">Attendance Log</h1>
            <p className="text-xs text-gray-700 mt-0.5">
              Student: <span className="font-semibold">{studentName}</span>
            </p>
          </div>
          <div className="text-right text-xs text-gray-700">
            <p className="font-semibold text-black">
              Month: {formatMonthLabel(printMonth)}
            </p>
            <p>
              Date: {printDateFilter === 'ALL' ? 'All Dates in Month' : printDateFilter}
            </p>
          </div>
        </div>

        {filteredPrintableRows.length === 0 ? (
          <p className="text-xs text-gray-600 py-4">
            No attendance records found for {formatMonthLabel(printMonth)}
            {printDateFilter !== 'ALL' ? ` (${printDateFilter})` : ''}.
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b-2 border-gray-800 bg-gray-100">
                <th className="py-2 px-2.5 font-bold text-black">Teacher</th>
                <th className="py-2 px-2.5 font-bold text-black">Subject</th>
                <th className="py-2 px-2.5 font-bold text-black">Section</th>
                <th className="py-2 px-2.5 font-bold text-black">Date</th>
                <th className="py-2 px-2.5 font-bold text-black">Time-In</th>
                <th className="py-2 px-2.5 font-bold text-black">Time-Out</th>
                <th className="py-2 px-2.5 font-bold text-black">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredPrintableRows.map((row) => (
                <tr key={row.key} className="border-b border-gray-300">
                  <td className="py-2 px-2.5 text-black">{row.teacher}</td>
                  <td className="py-2 px-2.5 text-black">{row.subject}</td>
                  <td className="py-2 px-2.5 text-black">{row.section}</td>
                  <td className="py-2 px-2.5 text-black">{row.date}</td>
                  <td className="py-2 px-2.5 text-black">{row.timeIn}</td>
                  <td className="py-2 px-2.5 text-black">{row.timeOut}</td>
                  <td className="py-2 px-2.5 font-semibold text-black">{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Real-Time Attendance Log Pop-up Toast */}
      {attendancePopup && (
        <div className="fixed top-5 right-5 z-50 max-w-sm w-full bg-slate-900 border border-emerald-500/50 rounded-2xl p-4 shadow-2xl flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 size={20} className="text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-black text-emerald-400 uppercase tracking-wide">
                Attendance Logged!
              </p>
              <p className="text-xs font-bold text-white mt-0.5">
                {attendancePopup.status} ({attendancePopup.type || 'In'}) — {attendancePopup.date}
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Time: {attendancePopup.time || attendancePopup.timeIn || 'Recorded'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAttendancePopup(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Screen Portal UI */}
      <div className="max-w-5xl mx-auto space-y-6 pb-12">
        <div className="bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-3xl p-6 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-3.5">
            {currentPhotoUrl ? (
              <img
                src={currentPhotoUrl}
                alt={studentName}
                className="w-14 h-14 rounded-full object-cover border-2 border-indigo-500 shadow-md"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-indigo-600 flex items-center justify-center text-white font-black text-xl shadow-md">
                {studentName ? studentName.charAt(0) : 'S'}
              </div>
            )}
            <div>
              <h1 className="text-xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                Welcome, {studentName}!
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 flex items-center gap-2 flex-wrap">
                <span>Student Portal</span>
                <span className="text-gray-300 dark:text-gray-600">•</span>
                <span className="font-semibold text-gray-600 dark:text-gray-300">
                  {todayFullDateLabel}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end flex-wrap">
            <button
              type="button"
              onClick={() => {
                setNewPassword('');
                setConfirmPassword('');
                setShowPassword(false);
                setSuccessMsg('');
                setModalError('');
                setIsSecurityOpen(true);
              }}
              className="flex items-center gap-1.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:text-indigo-600 px-4 py-2.5 rounded-2xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Settings size={14} />
              <span>Configure Profile &amp; Security</span>
            </button>

            <button
              type="button"
              onClick={onLogOut}
              className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100 px-4 py-2.5 rounded-2xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <LogOut size={14} />
              <span>Log Out</span>
            </button>
          </div>
        </div>

        {/* Teachers Section with Red Number Badge on Teacher's Name */}
        <div className="bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-gray-900 dark:text-white flex items-center gap-2">
                <User size={16} className="text-indigo-600" />
                <span>Teachers</span>
              </h2>
              <p className="text-xs text-gray-500">
                Click a teacher&apos;s name to view circle picture and schedule notes.
              </p>
            </div>

            {hasAssignedTeachers && (
              <button
                type="button"
                onClick={() => setShowTeacherDetails((prev) => !prev)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer transition shrink-0"
              >
                {showTeacherDetails ? <EyeOff size={14} /> : <Eye size={14} />}
                <span>{showTeacherDetails ? 'Hide Details' : 'Show Details'}</span>
              </button>
            )}
          </div>

          {hasAssignedTeachers && showTeacherDetails && (
            <div className="space-y-3">
              {assignedTeachers.map((teacher, index) => {
                const cleanSubList = (teacher.subjects || [])
                  .map((s) => cleanDisplayText(s))
                  .filter((s) => Boolean(s) && !isNoneValue(s));
                const singleSub = cleanDisplayText(teacher.subjectName);
                const displaySubject =
                  cleanSubList.length > 0
                    ? cleanSubList.join(', ')
                    : singleSub && !isNoneValue(singleSub)
                    ? singleSub
                    : 'None';

                const cleanSec = cleanDisplayText(teacher.sectionName);
                const displaySection = cleanSec && !isNoneValue(cleanSec) ? cleanSec : 'None';

                const safeTeacherAvatar =
                  isValidImageSource(teacher.avatar) && teacher.avatar !== currentPhotoUrl
                    ? teacher.avatar
                    : '';

                const teacherNotes = calendarNotes.filter((n) => {
                  const nId = cleanDisplayText(n.teacherId).toLowerCase();
                  const nName = normalizeCompareName(n.teacherName);
                  const tId = cleanDisplayText(teacher.id).toLowerCase();
                  const tName = normalizeCompareName(teacher.name);
                  return (tId && nId && tId === nId) || (tName && nName && tName === nName);
                });

                const unreadTeacherNotes = teacherNotes.filter(
                  (n) => !openedNoteIds.includes(String(n.id))
                );

                return (
                  <div
                    key={getTeacherDedupeKey(teacher) || `${teacher.name}-${index}`}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-2xl p-4"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-14 h-14 rounded-full overflow-hidden border-2 border-indigo-500 bg-indigo-600 flex items-center justify-center font-black text-white text-lg shrink-0">
                        {safeTeacherAvatar ? (
                          <img
                            src={safeTeacherAvatar}
                            alt={teacher.name || 'Teacher'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>{teacher.name ? teacher.name.charAt(0).toUpperCase() : 'T'}</span>
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        {teacher.name && (
                          <button
                            type="button"
                            onClick={() => {
                              markTeacherNotesAsOpened(teacherNotes);
                              setSelectedTeacherModal({
                                ...teacher,
                                avatar: safeTeacherAvatar
                              });
                            }}
                            className="relative text-left group cursor-pointer focus:outline-none inline-flex items-center gap-2 pr-4"
                          >
                            <span className="text-sm font-black text-gray-900 dark:text-white group-hover:text-indigo-400 transition truncate">
                              {teacher.name}
                            </span>

                            {unreadTeacherNotes.length > 0 && (
                              <span
                                className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-black leading-none shadow-md ring-2 ring-white dark:ring-gray-900"
                                title={`${unreadTeacherNotes.length} new schedule/note`}
                              >
                                {unreadTeacherNotes.length}
                              </span>
                            )}
                          </button>
                        )}

                        <p className="text-xs text-gray-600 dark:text-gray-300">
                          Subject:{' '}
                          <strong className="text-gray-900 dark:text-white">{displaySubject}</strong>{' '}
                          <span className="text-gray-400">•</span> Section:{' '}
                          <strong className="text-indigo-600 dark:text-indigo-300">
                            {displaySection}
                          </strong>
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Attendance Calendar */}
        <div className="bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-3xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-gray-900 dark:text-white flex items-center gap-2">
                <Calendar size={16} className="text-indigo-600" />
                <span>Attendance Calendar</span>
              </h2>
              <p className="text-xs text-gray-500">
                12-month calendar • Today: {todayFullDateLabel}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {showCalendarDetails && (
                <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setCalendarDate(new Date(calYear, calMonth - 1, 1))}
                    className="p-1 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 cursor-pointer"
                  >
                    <ChevronLeft size={15} />
                  </button>

                  <select
                    value={calMonth}
                    onChange={(e) => setCalendarDate(new Date(calYear, Number(e.target.value), 1))}
                    className="bg-transparent text-xs font-black text-gray-900 dark:text-white focus:outline-none cursor-pointer pr-1"
                  >
                    {TWELVE_MONTHS.map((mName, idx) => (
                      <option
                        key={mName}
                        value={idx}
                        className="bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                      >
                        {mName}
                      </option>
                    ))}
                  </select>

                  <select
                    value={calYear}
                    onChange={(e) => setCalendarDate(new Date(Number(e.target.value), calMonth, 1))}
                    className="bg-transparent text-xs font-black text-gray-900 dark:text-white focus:outline-none cursor-pointer"
                  >
                    {yearOptions.map((y) => (
                      <option
                        key={y}
                        value={y}
                        className="bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                      >
                        {y}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setCalendarDate(new Date(calYear, calMonth + 1, 1))}
                    className="p-1 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 cursor-pointer"
                  >
                    <ChevronRight size={15} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const currentNow = new Date();
                      setCalendarDate(
                        new Date(currentNow.getFullYear(), currentNow.getMonth(), 1)
                      );
                      handleSelectCalendarDate(
                        `${currentNow.getFullYear()}-${String(
                          currentNow.getMonth() + 1
                        ).padStart(2, '0')}-${String(currentNow.getDate()).padStart(2, '0')}`
                      );
                    }}
                    className="ml-1 px-2.5 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer transition"
                  >
                    Today
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowCalendarDetails((prev) => !prev)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer transition shrink-0"
              >
                {showCalendarDetails ? <EyeOff size={14} /> : <Eye size={14} />}
                <span>{showCalendarDetails ? 'Hide Details' : 'Show Details'}</span>
              </button>
            </div>
          </div>

          {showCalendarDetails && (
            <>
              <div className="flex items-center justify-between text-xs font-bold text-gray-600 dark:text-gray-300 px-1">
                <span>{calMonthTitle}</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-300">
                    Present
                  </span>
                  <span className="text-xs font-black text-emerald-700 dark:text-emerald-200">
                    {statusCounts.present}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                  <span className="text-xs font-bold text-amber-600 dark:text-amber-300">Late</span>
                  <span className="text-xs font-black text-amber-700 dark:text-amber-200">
                    {statusCounts.late}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/30">
                  <span className="text-xs font-bold text-rose-600 dark:text-rose-300">
                    Absent
                  </span>
                  <span className="text-xs font-black text-rose-700 dark:text-rose-200">
                    {statusCounts.absent}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-slate-500/10 border border-slate-500/30">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    No Class
                  </span>
                  <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                    {statusCounts.noClass}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-2 text-center text-[11px] font-black uppercase text-gray-400">
                <div>Sun</div>
                <div>Mon</div>
                <div>Tue</div>
                <div>Wed</div>
                <div>Thu</div>
                <div>Fri</div>
                <div>Sat</div>
              </div>

              <div className="grid grid-cols-7 gap-2">
                {calendarCells.map((cell, idx) => {
                  if (!cell.day || !cell.dateStr) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="h-16 rounded-2xl bg-gray-50/50 dark:bg-gray-800/20 border border-transparent"
                      />
                    );
                  }
                  const rec = recordsByDate[cell.dateStr];
                  const dayNotes = notesByDate[cell.dateStr] || [];
                  const isSelected = selectedDateStr === cell.dateStr;
                  const isToday = cell.dateStr === todayDateStr;

                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      onClick={() => handleSelectCalendarDate(cell.dateStr!)}
                      className={`h-16 rounded-2xl border p-2 flex flex-col justify-between text-left transition cursor-pointer ${getStatusBadgeClasses(
                        rec?.status
                      )} ${
                        isSelected
                          ? 'ring-2 ring-indigo-500'
                          : isToday
                          ? 'border-indigo-500/70'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between w-full gap-1">
                        <span className="text-xs font-black text-gray-900 dark:text-white">
                          {cell.day}
                        </span>
                        <div className="flex items-center gap-1">
                          {dayNotes.length > 0 && (
                            <span
                              className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[9px] font-black leading-none"
                              title={dayNotes.map((n) => n.note).join(' | ')}
                            >
                              {dayNotes.length}
                            </span>
                          )}
                          {isToday && (
                            <span className="px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[9px] font-bold">
                              Today
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="text-[10px] font-bold truncate w-full">
                        {rec?.status
                          ? rec.status
                          : dayNotes.length > 0
                          ? dayNotes[0].note
                          : '--'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedDateStr && (
                <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black text-indigo-400">
                      Selected Date: {selectedDateStr}
                    </p>
                    <button
                      type="button"
                      onClick={() => setSelectedDateStr(null)}
                      className="text-xs text-gray-400 hover:text-white cursor-pointer"
                    >
                      Close
                    </button>
                  </div>

                  {selectedDayRecord ? (
                    <p className="text-xs text-gray-200">
                      Status: <strong>{selectedDayRecord.status}</strong> • Time:{' '}
                      <strong>
                        {selectedDayRecord.timeIn || selectedDayRecord.time || '--'}
                      </strong>
                    </p>
                  ) : (
                    <p className="text-xs text-gray-400">No attendance logged for this date.</p>
                  )}

                  {selectedDayNotes.length > 0 && (
                    <div className="pt-2 border-t border-gray-700 space-y-1.5">
                      <p className="text-[11px] font-black text-amber-400 uppercase">
                        Schedule &amp; Note ({selectedDayNotes.length}):
                      </p>
                      {selectedDayNotes.map((n) => (
                        <div
                          key={n.id}
                          className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200"
                        >
                          <span className="font-bold">{n.teacherName || 'Teacher'}: </span>
                          <span>{n.note}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Attendance Logs Table */}
        <div className="bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-gray-900 dark:text-white flex items-center gap-2">
                <Clock size={16} className="text-indigo-600" />
                <span>Attendance Logs ({printableRows.length})</span>
              </h2>
              <p className="text-xs text-gray-500">
                Real-time history of your attendance check-ins and check-outs.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleOpenPrintBox}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer transition"
              >
                <Printer size={14} />
                <span>Print Log</span>
              </button>

              <button
                type="button"
                onClick={() => setShowLogsDetails((prev) => !prev)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer transition"
              >
                {showLogsDetails ? <EyeOff size={14} /> : <Eye size={14} />}
                <span>{showLogsDetails ? 'Hide Logs' : 'Show Logs'}</span>
              </button>
            </div>
          </div>

          {showLogsDetails && (
            <>
              {loading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-gray-400">
                  <LoaderCircle size={16} className="animate-spin" />
                  <span>Loading attendance logs...</span>
                </div>
              ) : error ? (
                <p className="text-xs text-rose-400 py-4 text-center">{error}</p>
              ) : printableRows.length === 0 ? (
                <p className="text-xs text-gray-500 py-8 text-center">
                  No attendance logs recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-800 text-gray-400">
                        <th className="pb-3 font-bold">Date</th>
                        <th className="pb-3 font-bold">Teacher</th>
                        <th className="pb-3 font-bold">Subject</th>
                        <th className="pb-3 font-bold">Section</th>
                        <th className="pb-3 font-bold">Time In</th>
                        <th className="pb-3 font-bold">Time Out</th>
                        <th className="pb-3 font-bold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {printableRows.map((row) => (
                        <tr
                          key={row.key}
                          className="hover:bg-gray-50 dark:hover:bg-gray-800/40 transition"
                        >
                          <td className="py-3 font-bold text-gray-900 dark:text-white">
                            {row.date}
                          </td>
                          <td className="py-3 text-gray-600 dark:text-gray-300">{row.teacher}</td>
                          <td className="py-3 text-gray-600 dark:text-gray-300">{row.subject}</td>
                          <td className="py-3 text-indigo-500 dark:text-indigo-400 font-semibold">
                            {row.section}
                          </td>
                          <td className="py-3 text-gray-600 dark:text-gray-300">{row.timeIn}</td>
                          <td className="py-3 text-gray-600 dark:text-gray-300">{row.timeOut}</td>
                          <td className="py-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${getStatusBadgeClasses(
                                row.status as AttendanceStatusType
                              )}`}
                            >
                              {row.status === 'Present' && <CheckCircle2 size={12} />}
                              {row.status === 'Absent' && <XCircle size={12} />}
                              {row.status === 'No Class' && <MinusCircle size={12} />}
                              <span>{row.status}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Teacher Circle Picture & Schedule Notes Modal */}
      {selectedTeacherModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedTeacherModal(null)}
        >
          <div
            className="bg-slate-900 border border-slate-700 rounded-3xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedTeacherModal(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="w-28 h-28 mx-auto rounded-full overflow-hidden border-4 border-indigo-500 bg-indigo-600 flex items-center justify-center text-3xl font-black text-white shadow-lg">
              {isValidImageSource(selectedTeacherModal.avatar) ? (
                <img
                  src={selectedTeacherModal.avatar}
                  alt={selectedTeacherModal.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>
                  {selectedTeacherModal.name
                    ? selectedTeacherModal.name.charAt(0).toUpperCase()
                    : 'T'}
                </span>
              )}
            </div>
            <div>
              <h3 className="text-lg font-black text-white">{selectedTeacherModal.name}</h3>
              <p className="text-xs text-indigo-400 mt-1">
                {selectedTeacherModal.subjectName || 'Instructor'}
              </p>
            </div>

            {(() => {
              const modalNotes = calendarNotes.filter((n) => {
                const nId = cleanDisplayText(n.teacherId).toLowerCase();
                const nName = normalizeCompareName(n.teacherName);
                const tId = cleanDisplayText(selectedTeacherModal.id).toLowerCase();
                const tName = normalizeCompareName(selectedTeacherModal.name);
                return (tId && nId && tId === nId) || (tName && nName && tName === nName);
              });

              if (modalNotes.length === 0) {
                return (
                  <p className="text-xs text-slate-400">
                    No active notes or schedules for today.
                  </p>
                );
              }

              return (
                <div className="text-left space-y-2 max-h-48 overflow-y-auto pt-2 border-t border-slate-800">
                  <p className="text-[11px] font-black text-amber-400 uppercase">
                    Schedule &amp; Notes ({modalNotes.length})
                  </p>
                  {modalNotes.map((n) => (
                    <div
                      key={n.id}
                      className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px] text-amber-300 font-bold">
                        <span>Schedule: {n.scheduleDate || n.date}</span>
                        <span>{n.isAdvance ? 'Advance (2-day)' : 'Daily (1-day)'}</span>
                      </div>
                      <p className="text-white font-semibold">{n.note}</p>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Print Filter Modal */}
      {isPrintBoxOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">Print Attendance Log</h3>
              <button
                type="button"
                onClick={() => setIsPrintBoxOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-400 font-bold block mb-1">Select Month</label>
                <select
                  value={printMonth}
                  onChange={(e) => setPrintMonth(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-bold"
                >
                  {availablePrintMonths.map((ym) => (
                    <option key={ym} value={ym}>
                      {formatMonthLabel(ym)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-400 font-bold block mb-1">Select Date</label>
                <select
                  value={printDateFilter}
                  onChange={(e) => setPrintDateFilter(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-bold"
                >
                  <option value="ALL">All Dates in Month</option>
                  {availablePrintDates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsPrintBoxOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPrint}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
              >
                Print Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Configure Profile & Security Modal */}
      {isSecurityOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">Configure Profile &amp; Security</h3>
              <button
                type="button"
                onClick={() => setIsSecurityOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {modalError && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 p-3 rounded-xl">
                {modalError}
              </p>
            )}
            {successMsg && (
              <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 p-3 rounded-xl">
                {successMsg}
              </p>
            )}

            <form onSubmit={handleSaveSecurityAndProfile} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-400 font-bold block mb-1">
                  Update Profile Picture
                </label>
                <label className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-950 border border-dashed border-indigo-500/50 text-indigo-300 font-bold cursor-pointer hover:bg-indigo-950/30">
                  <Upload size={14} />
                  <span>Choose Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleProfilePhotoChange}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="relative">
                <label className="text-slate-400 font-bold block mb-1">New Password</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Leave blank to keep current password"
                  className="w-full px-3 py-2.5 pr-10 rounded-xl bg-slate-950 border border-slate-700 text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-8 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>

              <div>
                <label className="text-slate-400 font-bold block mb-1">
                  Confirm New Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsSecurityOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingSecurity}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSavingSecurity ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}