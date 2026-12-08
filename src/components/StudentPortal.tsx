import jsQR from 'jsqr';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Section } from '../types';
import { useStudentQrAutoFill } from '../hooks/useStudentQrAutoFill';
import {
  Camera,
  Upload,
  X,
  Clock,
  ArrowRight,
  QrCode,
  AlertTriangle,
  User,
  RotateCcw,
  Eye,
  EyeOff,
  XCircle,
  CheckCircle2,
  UserPlus,
  CheckCheck,
  Lock
} from 'lucide-react';
import {
  readTeacherPhotoGlobal,
  cleanPhotoUrl,
  TEACHER_LIST_KEYS,
  STUDENT_LIST_KEYS
} from './photoSync';

interface StudentPortalProps {
  sections: Section[];
  preselectedSectionId?: string | null;
  teachers?: any[];
  onSubmitAttendance?: (
    studentId: string,
    studentName: string,
    sectionId: string,
    type: 'In' | 'Out'
  ) => void;
}

const EXTRA_TEACHER_STORAGE_KEYS = [
  'teachers',
  'admin_teachers',
  'admin_registered_teachers',
  'registered_teachers',
  'teachers_list',
  'teacher_accounts',
  'teacher_credentials',
  'portal_teachers',
  'users',
  'registered_users',
  'accounts'
];

const EXTRA_SECTION_STORAGE_KEYS = [
  'teacher_sections',
  'sections',
  'admin_sections',
  'class_sections',
  'created_sections',
  'teacher_class_sections'
];

const EXTRA_SUBJECT_STORAGE_KEYS = [
  'admin_subjects',
  'admin_subjects_list',
  'subjects',
  'teacher_subjects',
  'assigned_subjects'
];

const ASSIGNMENT_STORAGE_KEYS = [
  'admin_assigned_teacher_students',
  'assigned_teacher_students',
  'teacher_student_assignments',
  'student_assignments',
  'admin_student_assignments'
];

const ATTENDANCE_RECORDS_STORAGE_KEYS = [
  'attendance_records',
  'student_attendance_records',
  'teacher_attendance_records',
  'admin_attendance_records',
  'portal_attendance_records'
];

const CALENDAR_NOTES_STORAGE_KEY = 'teacher_calendar_notes_v1';
const ATTEMPT_LOCKS_STORAGE_KEY = 'student_attendance_one_attempt_locks_v1';
const ALREADY_SUBMITTED_MSG = "You've already submitted your attendance.";

type AttendanceFlowMode = 'new' | 'already';

interface PunctualityBannerState {
  studentName: string;
  type: 'In' | 'Out';
  isLate: boolean;
  message: string;
  timeLabel: string;
  scheduledLabel: string;
}

function normalizeText(val: unknown): string {
  return String(val || '')
    .replace(/^Teacher\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseTimeToMinutes(timeStr: string): number | null {
  const clean = String(timeStr || '').trim();
  const m24 = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) return Number(m24[1]) * 60 + Number(m24[2]);
  const m12 = clean.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (m12) {
    let h = Number(m12[1]) % 12;
    if (m12[3].toUpperCase() === 'PM') h += 12;
    return h * 60 + Number(m12[2]);
  }
  return null;
}

function formatTo12Hour(timeStr: string): string {
  const clean = String(timeStr || '').trim();
  if (!clean) return '';

  const m12 = clean.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (m12) {
    const hour = Number(m12[1]);
    const minute = m12[2];
    const period = m12[3].toUpperCase();
    return `${hour}:${minute} ${period}`;
  }

  const m24 = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    const rawHour = Number(m24[1]);
    const minute = m24[2];
    const period = rawHour >= 12 ? 'PM' : 'AM';
    const hour12 = rawHour % 12 === 0 ? 12 : rawHour % 12;
    return `${hour12}:${minute} ${period}`;
  }

  return clean;
}

function formatDateTo12HourTime(date: Date): string {
  const rawHour = date.getHours();
  const minute = String(date.getMinutes()).padStart(2, '0');
  const period = rawHour >= 12 ? 'PM' : 'AM';
  const hour12 = rawHour % 12 === 0 ? 12 : rawHour % 12;
  return `${hour12}:${minute} ${period}`;
}

function buildScopeKey(params: {
  studentId?: string;
  studentName?: string;
  teacherId?: string;
  sectionId?: string;
  subjectId?: string;
  dateStr: string;
}): string {
  const stPart =
    normalizeText(params.studentId) || normalizeText(params.studentName) || 'any_st';
  const tPart = normalizeText(params.teacherId) || 'any_t';
  const secPart = normalizeText(params.sectionId) || 'any_sec';
  const subPart = normalizeText(params.subjectId) || 'any_sub';
  return `${params.dateStr}::${tPart}::${secPart}::${subPart}::${stPart}`;
}

function buildAttemptLockKey(params: {
  studentId: string;
  studentName: string;
  teacherId: string;
  sectionId: string;
  subjectId: string;
  type: 'In' | 'Out';
  dateStr: string;
}): string {
  return `${params.type}::${buildScopeKey(params)}`;
}

function readAttemptLocks(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(ATTEMPT_LOCKS_STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAttemptLock(lockKey: string) {
  if (typeof window === 'undefined' || !lockKey) return;
  try {
    const current = readAttemptLocks();
    current[lockKey] = true;
    localStorage.setItem(ATTEMPT_LOCKS_STORAGE_KEY, JSON.stringify(current));
  } catch {}
}

function persistAttendanceRecordLocally(record: any) {
  if (typeof window === 'undefined' || !record) return;
  try {
    for (const key of ATTENDANCE_RECORDS_STORAGE_KEYS) {
      const existing = extractArrayFromStorage(localStorage.getItem(key), ['records']);
      const alreadyExists = existing.some(
        (item) =>
          String(item?.id || '') === String(record?.id || '') ||
          (String(item?.date || '') === String(record?.date || '') &&
            String(item?.type || '') === String(record?.type || '') &&
            normalizeText(item?.studentId || item?.studentName) ===
              normalizeText(record?.studentId || record?.studentName))
      );
      if (!alreadyExists) {
        localStorage.setItem(key, JSON.stringify([record, ...existing]));
      }
    }
  } catch {}
}

function resolveStudentPassword(student: any): string {
  if (!student || typeof student !== 'object') return '';
  const stId = String(student.id || student.studentId || student.student_id || '').trim();
  const directPass = [
    student.password,
    student.newPassword,
    student.pass,
    student.studentPassword
  ]
    .map((v) => String(v || '').trim())
    .find(Boolean);
  if (directPass) return directPass;

  if (typeof window !== 'undefined' && stId) {
    try {
      const fromKey = String(localStorage.getItem(`student_pass_${stId}`) || '').trim();
      if (fromKey) return fromKey;
    } catch {}
  }
  return '';
}

function decodeQr(source: CanvasImageSource, width: number, height: number): string {
  if (!width || !height) return '';
  const scale = Math.min(1, 1000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(image.data, image.width, image.height)?.data || '';
}

function captureCompressedFrame(
  video: HTMLVideoElement | null,
  maxWidth = 640,
  quality = 0.75
): string {
  if (!video) return '';
  const rawW = video.videoWidth || 640;
  const rawH = video.videoHeight || 480;
  if (!rawW || !rawH) return '';
  const scale = rawW > maxWidth ? maxWidth / rawW : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rawW * scale));
  canvas.height = Math.max(1, Math.round(rawH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

function stopMediaElementStream(video: HTMLVideoElement | null) {
  if (!video || !video.srcObject) return;
  try {
    const stream = video.srcObject as MediaStream;
    stream.getTracks().forEach((track) => track.stop());
  } catch {}
  video.srcObject = null;
}

function extractArrayFromStorage(raw: string | null, nestedKeys: string[] = []): any[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      for (const prop of [...nestedKeys, 'items', 'data', 'list', 'records']) {
        if (Array.isArray(parsed[prop])) return parsed[prop];
      }
    }
  } catch {}
  return [];
}

function extractTeacherSubjectLabel(t: any): string {
  if (!t || typeof t !== 'object') return '';
  if (Array.isArray(t.subjects) && t.subjects.length > 0) {
    const names = t.subjects
      .map((s: any) =>
        typeof s === 'string'
          ? s
          : s?.name || s?.subjectName || s?.subject_name || s?.title || ''
      )
      .map((s: string) => s.trim())
      .filter(Boolean);
    if (names.length > 0) return Array.from(new Set(names)).join(', ');
  }
  return (
    [
      t.subjectName,
      t.subject_name,
      t.subject,
      t.courseName,
      t.course,
      t.subject?.name,
      t.subject?.subjectName,
      t.subject?.subject_name
    ]
      .map((v) => String(v || '').trim())
      .find(Boolean) || ''
  );
}

function extractTeacherSectionLabel(t: any): string {
  if (!t || typeof t !== 'object') return '';
  if (Array.isArray(t.sections) && t.sections.length > 0) {
    const names = t.sections
      .map((s: any) =>
        typeof s === 'string'
          ? s
          : s?.name || s?.sectionName || s?.section_name || ''
      )
      .map((s: string) => s.trim())
      .filter(Boolean);
    if (names.length > 0) return Array.from(new Set(names)).join(', ');
  }
  return (
    [
      t.sectionName,
      t.section_name,
      t.section,
      t.section?.name,
      t.section?.sectionName,
      t.section?.section_name
    ]
      .map((v) => String(v || '').trim())
      .find(Boolean) || ''
  );
}

function getEntityTeacherKeys(obj: any): string[] {
  if (!obj || typeof obj !== 'object') return [];
  return [
    obj.teacherId,
    obj.teacher_id,
    obj.assignedTeacherId,
    obj.assigned_teacher_id,
    obj.createdByTeacherId,
    obj.teacherEmail,
    obj.teacher_email,
    obj.email,
    obj.teacherName,
    obj.teacher_name,
    obj.assignedTeacherName,
    obj.assigned_teacher_name,
    obj.createdBy,
    obj.teacher?.id,
    obj.teacher?.teacherId,
    obj.teacher?.teacher_id,
    obj.teacher?.email,
    obj.teacher?.name
  ]
    .map((v) => normalizeText(v))
    .filter(Boolean);
}

function extractStudentSectionKeys(st: any): string[] {
  if (!st || typeof st !== 'object') return [];
  const secsArr: string[] = [];

  if (Array.isArray(st.sections)) {
    for (const sec of st.sections) {
      if (typeof sec === 'string') {
        if (normalizeText(sec)) secsArr.push(normalizeText(sec));
      } else if (sec && typeof sec === 'object') {
        for (const v of [
          sec.name,
          sec.sectionName,
          sec.section_name,
          sec.title,
          sec.id,
          sec.sectionId
        ]) {
          if (normalizeText(v)) secsArr.push(normalizeText(v));
        }
      }
    }
  }

  for (const rawSec of [
    st.sectionId,
    st.section_id,
    st.sectionAssign,
    st.sectionName,
    st.section_name,
    st.section,
    st.section?.id,
    st.section?.sectionId,
    st.section?.name,
    st.section?.sectionName
  ]) {
    if (normalizeText(rawSec)) {
      String(rawSec)
        .split(',')
        .map((part) => normalizeText(part))
        .filter(Boolean)
        .forEach((p) => secsArr.push(p));
    }
  }

  return Array.from(new Set(secsArr));
}

function getStudentAssignmentKeys(st: any): string[] {
  if (!st || typeof st !== 'object') return [];
  const list: string[] = [];

  for (const tKey of getEntityTeacherKeys(st)) {
    list.push(`t:${tKey}`);
  }

  const subjectsArr: string[] = [];
  if (Array.isArray(st.subjects)) {
    for (const s of st.subjects) {
      if (typeof s === 'string') {
        if (normalizeText(s)) subjectsArr.push(normalizeText(s));
      } else if (s && typeof s === 'object') {
        for (const v of [
          s.name,
          s.subjectName,
          s.subject_name,
          s.title,
          s.id,
          s.subjectId
        ]) {
          if (normalizeText(v)) subjectsArr.push(normalizeText(v));
        }
      }
    }
  }
  for (const rawSub of [
    st.subjectName,
    st.subject_name,
    st.subject,
    st.subjectId,
    st.subject_id,
    st.subId,
    st.subject?.name,
    st.subject?.subjectName,
    st.subject?.subject_name,
    st.subject?.id
  ]) {
    if (normalizeText(rawSub)) {
      String(rawSub)
        .split(',')
        .map((part) => normalizeText(part))
        .filter(Boolean)
        .forEach((p) => subjectsArr.push(p));
    }
  }
  for (const subKey of Array.from(new Set(subjectsArr))) {
    list.push(`sub:${subKey}`);
  }

  for (const secKey of extractStudentSectionKeys(st)) {
    list.push(`sec:${secKey}`);
  }

  return Array.from(new Set(list));
}

function resolveTeacherScheduleTiming(
  teacherObj: any,
  sectionObj: any,
  subjectObj: any
): {
  date: string;
  timeIn: string;
  timeOut: string;
  hasTeacherTimeOut: boolean;
} {
  const todayIso = new Date().toISOString().split('T')[0];
  let calNotes: Record<string, any> = {};
  if (typeof window !== 'undefined') {
    try {
      calNotes =
        JSON.parse(localStorage.getItem(CALENDAR_NOTES_STORAGE_KEY) || '{}') || {};
    } catch {}
  }

  const secName = normalizeText(sectionObj?.name || sectionObj?.sectionName || '');
  const subName = normalizeText(
    subjectObj?.name ||
      subjectObj?.subjectName ||
      sectionObj?.subjectName ||
      sectionObj?.subject ||
      teacherObj?.subjectName ||
      ''
  );
  const teacherName = normalizeText(teacherObj?.name || '');

  const matchedCal = Object.entries(calNotes).find(([dKey, entry]) => {
    const okTeacher =
      !entry?.teacher ||
      !teacherName ||
      normalizeText(entry.teacher).includes(teacherName);
    const okSec =
      !entry?.section || !secName || normalizeText(entry.section) === secName;
    const okSub =
      !entry?.subject || !subName || normalizeText(entry.subject) === subName;
    return dKey >= todayIso && okTeacher && okSec && okSub;
  });

  const scheduleSources = [subjectObj, sectionObj, teacherObj].filter(Boolean);

  let matchedSch: any = null;
  for (const src of scheduleSources) {
    if (Array.isArray(src?.schedules) && src.schedules.length > 0) {
      matchedSch =
        src.schedules.find(
          (s: any) => String(s?.date || '').slice(0, 10) >= todayIso
        ) || src.schedules[0];
      if (matchedSch) break;
    }
  }

  const rawTimeIn =
    matchedCal?.[1]?.timeIn ||
    matchedSch?.startTime ||
    matchedSch?.timeIn ||
    subjectObj?.startTime ||
    subjectObj?.timeIn ||
    sectionObj?.startTime ||
    sectionObj?.timeIn ||
    teacherObj?.startTime ||
    teacherObj?.timeIn ||
    '';

  const rawTimeOut =
    matchedCal?.[1]?.timeOut ||
    matchedSch?.endTime ||
    matchedSch?.timeOut ||
    subjectObj?.endTime ||
    subjectObj?.timeOut ||
    sectionObj?.endTime ||
    sectionObj?.timeOut ||
    teacherObj?.endTime ||
    teacherObj?.timeOut ||
    '';

  const formattedIn = formatTo12Hour(rawTimeIn);
  const formattedOut = formatTo12Hour(rawTimeOut);

  return {
    date: matchedCal?.[0] || String(matchedSch?.date || '').slice(0, 10) || todayIso,
    timeIn: formattedIn,
    timeOut: formattedOut,
    hasTeacherTimeOut: Boolean(formattedOut)
  };
}

// Syncs student photo ONLY to Admin & Teacher storage (never Student Dashboard)
function syncStudentPhotoToAdminAndTeacher(student: any, photoUrl: string) {
  if (typeof window === 'undefined' || !photoUrl) return;
  try {
    const sid = String(student?.id || student?.studentId || '').trim();
    const sName = String(student?.name || student?.fullName || '').trim();

    if (sid) {
      localStorage.setItem(`student_photo_${sid}`, photoUrl);
      localStorage.setItem(`student_avatar_${sid}`, photoUrl);
      localStorage.setItem(`studentPhoto_${sid}`, photoUrl);
      localStorage.setItem(`photo_${sid}`, photoUrl);
    }
    if (sName) {
      localStorage.setItem(`student_photo_${normalizeText(sName)}`, photoUrl);
    }

    const patchList = (raw: string | null) => {
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const applyToArr = (arr: any[]) =>
        arr.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const itemId = String(item.id || item.studentId || '').trim();
          const itemName = normalizeText(item.name || item.fullName);
          if (
            (sid && itemId === sid) ||
            (sName && itemName === normalizeText(sName))
          ) {
            return { ...item, photoUrl, avatar: photoUrl };
          }
          return item;
        });

      if (Array.isArray(parsed)) return JSON.stringify(applyToArr(parsed));
      if (parsed && Array.isArray(parsed.students)) {
        return JSON.stringify({ ...parsed, students: applyToArr(parsed.students) });
      }
      return null;
    };

    for (const k of [
      'admin_assigned_teacher_students',
      'assigned_teacher_students',
      ...STUDENT_LIST_KEYS
    ]) {
      const updated = patchList(localStorage.getItem(k));
      if (updated) localStorage.setItem(k, updated);
    }

    for (const secKey of EXTRA_SECTION_STORAGE_KEYS) {
      const raw = localStorage.getItem(secKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const next = parsed.map((sec: any) => ({
          ...sec,
          students: Array.isArray(sec?.students)
            ? sec.students.map((st: any) => {
                const stId = String(st?.id || st?.studentId || '').trim();
                const stName = normalizeText(st?.name || st?.fullName);
                if (
                  (sid && stId === sid) ||
                  (sName && stName === normalizeText(sName))
                ) {
                  return { ...st, photoUrl, avatar: photoUrl };
                }
                return st;
              })
            : []
        }));
        localStorage.setItem(secKey, JSON.stringify(next));
      }
    }

    window.dispatchEvent(
      new CustomEvent('student-photo-synced-admin-teacher', {
        detail: { studentId: sid, studentName: sName, photoUrl }
      })
    );
    window.dispatchEvent(new Event('adminDataUpdated'));
  } catch {}
}

export default function StudentPortal({
  sections = [],
  preselectedSectionId,
  teachers: propTeachers,
  onSubmitAttendance
}: StudentPortalProps) {
  const [records, setRecords] = useState<any[]>([]);
  const [submittedKeys, setSubmittedKeys] = useState<Record<string, boolean>>(() =>
    readAttemptLocks()
  );
  const [cautionModalMsg, setCautionModalMsg] = useState<string>('');
  const [attendanceFlowMode, setAttendanceFlowMode] =
    useState<AttendanceFlowMode>('new');
  const [timeInSubmitted, setTimeInSubmitted] = useState<boolean>(false);
  const [timeOutSubmitted, setTimeOutSubmitted] = useState<boolean>(false);
  const [detectingAccount, setDetectingAccount] = useState<boolean>(false);
  const [detectedStatusNote, setDetectedStatusNote] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [passwordError, setPasswordError] = useState<string>('');
  const [shakePassword, setShakePassword] = useState<boolean>(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [imgFailed, setImgFailed] = useState<boolean>(false);
  const [isTeacherPhotoOpen, setIsTeacherPhotoOpen] = useState<boolean>(false);
  const [punctualityUI, setPunctualityUI] =
    useState<PunctualityBannerState | null>(null);

  const triggerAlreadySubmittedCaution = useCallback(() => {
    setError(ALREADY_SUBMITTED_MSG);
    setCautionModalMsg(ALREADY_SUBMITTED_MSG);
  }, []);

  const getPhotoFromUserAndLists = useCallback((teacher: any): string => {
    try {
      const synced = readTeacherPhotoGlobal(teacher);
      if (synced) return synced;
    } catch {}

    try {
      if (typeof window === 'undefined') {
        return cleanPhotoUrl(teacher?.photoUrl || teacher?.avatar);
      }
      const targetId = normalizeText(teacher?.id);
      const targetEmail = normalizeText(teacher?.email);
      const targetName = normalizeText(teacher?.name);

      const matchesTeacher = (obj: any): boolean => {
        if (!obj || typeof obj !== 'object') return false;
        const oId = normalizeText(obj?.id || obj?.teacherId);
        const oEmail = normalizeText(obj?.email || obj?.teacherEmail);
        const oName = normalizeText(obj?.name || obj?.teacherName || obj?.username);

        if (targetId && oId && targetId === oId) return true;
        if (targetEmail && oEmail && targetEmail === oEmail) return true;
        if (targetName && oName && targetName === oName) return true;
        return false;
      };

      for (const key of ['user', 'authUser', 'current_user']) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        for (const cand of [parsed?.user, parsed?.teacher, parsed]) {
          if (matchesTeacher(cand)) {
            const p = cleanPhotoUrl(cand?.photoUrl || cand?.avatar || cand?.photo);
            if (p) return p;
          }
        }
      }

      const allKeys = Array.from(
        new Set([...TEACHER_LIST_KEYS, ...EXTRA_TEACHER_STORAGE_KEYS])
      );
      for (const listKey of allKeys) {
        const items = extractArrayFromStorage(localStorage.getItem(listKey), [
          'teachers',
          'registeredTeachers',
          'users'
        ]);
        for (const item of items) {
          if (matchesTeacher(item)) {
            const p = cleanPhotoUrl(item?.photoUrl || item?.avatar || item?.photo);
            if (p) return p;
          }
        }
      }
    } catch {}

    return cleanPhotoUrl(teacher?.photoUrl || teacher?.avatar || teacher?.photo);
  }, []);

  const normalizeTeacherRecord = useCallback(
    (t: any, idx = 0) => {
      if (!t || typeof t !== 'object') return null;

      const role = normalizeText(t?.role || t?.userType || t?.accountType);
      if (role === 'student' || role === 'admin') return null;

      const cleanName = String(
        t?.name || t?.teacherName || t?.fullName || t?.username || ''
      )
        .replace(/^Teacher\s+/i, '')
        .trim();
      const email = String(
        t?.email ||
          t?.teacherEmail ||
          (t?.username ? `${String(t.username).replace('@', '')}@edu.com` : '')
      ).trim();
      const id = String(
        t?.id || t?.teacherId || t?.username || email || `teacher_${idx}`
      ).trim();

      if (!cleanName && !email && !id) return null;

      const candidate = { ...t, id, name: cleanName || id, email };
      const photo = getPhotoFromUserAndLists(candidate);
      const subjectLabel = extractTeacherSubjectLabel(t);
      const sectionLabel = extractTeacherSectionLabel(t);

      return {
        ...t,
        id,
        name: cleanName || id,
        email,
        subjectName: subjectLabel,
        sectionName: sectionLabel,
        photoUrl: photo,
        avatar: photo
      };
    },
    [getPhotoFromUserAndLists]
  );

  const mergeTeachers = useCallback((...lists: any[][]) => {
    const deduped = new Map<string, any>();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item) continue;
        const key =
          normalizeText(item?.email) ||
          normalizeText(item?.name) ||
          normalizeText(item?.id);
        if (!key) continue;
        const prev = deduped.get(key);
        deduped.set(key, {
          ...prev,
          ...item,
          id: prev?.id || item.id,
          name: item.name || prev?.name,
          email: item.email || prev?.email || '',
          subjectName: item.subjectName || prev?.subjectName || '',
          sectionName: item.sectionName || prev?.sectionName || '',
          photoUrl: item.photoUrl || prev?.photoUrl || '',
          avatar: item.avatar || prev?.avatar || ''
        });
      }
    }
    return Array.from(deduped.values());
  }, []);

  const buildTeachers = useCallback((): any[] => {
    const fromProps: any[] = [];
    const fromStorage: any[] = [];

    if (Array.isArray(propTeachers) && propTeachers.length > 0) {
      propTeachers.forEach((t, idx) => {
        const norm = normalizeTeacherRecord(t, idx);
        if (norm) fromProps.push(norm);
      });
    }

    if (typeof window !== 'undefined') {
      const allKeys = Array.from(
        new Set([...TEACHER_LIST_KEYS, ...EXTRA_TEACHER_STORAGE_KEYS])
      );
      for (const store of [localStorage, sessionStorage]) {
        for (const k of allKeys) {
          const arr = extractArrayFromStorage(store.getItem(k), [
            'teachers',
            'registeredTeachers',
            'users'
          ]);
          arr.forEach((item, idx) => {
            const norm = normalizeTeacherRecord(item, idx);
            if (norm) fromStorage.push(norm);
          });
        }
      }
    }

    return mergeTeachers(fromProps, fromStorage);
  }, [propTeachers, normalizeTeacherRecord, mergeTeachers]);

  const [teachers, setTeachers] = useState<any[]>(() => buildTeachers());
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');

  const [teacherSections, setTeacherSections] = useState<any[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    preselectedSectionId || ''
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [teacherSubjects, setTeacherSubjects] = useState<any[]>([]);

  const [enrolledStudents, setEnrolledStudents] = useState<any[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [studentPassword, setStudentPassword] = useState<string>('');
  const [attendanceType, setAttendanceType] = useState<'In' | 'Out'>('In');

  const [isScanningQR, setIsScanningQR] = useState<boolean>(false);
  const [isCapturingPhoto, setIsCapturingPhoto] = useState<boolean>(false);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const qrVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const getAuthToken = () => {
    if (typeof window === 'undefined') return '';
    return (
      localStorage.getItem('token') ||
      localStorage.getItem('edulectrical_token') ||
      localStorage.getItem('authToken') ||
      ''
    ).trim();
  };

  // Read existing saved attendance records from storage on mount & updates
  useEffect(() => {
    const loadStoredRecords = () => {
      if (typeof window === 'undefined') return;
      const merged: any[] = [];
      const seen = new Set<string>();

      for (const store of [localStorage, sessionStorage]) {
        for (const key of ATTENDANCE_RECORDS_STORAGE_KEYS) {
          const list = extractArrayFromStorage(store.getItem(key), ['records']);
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const idKey = String(
              item?.id ||
                `${item?.date || ''}::${item?.type || ''}::${
                  item?.studentId || item?.studentName || ''
                }::${item?.time || ''}`
            );
            if (seen.has(idKey)) continue;
            seen.add(idKey);
            merged.push(item);
          }
        }
      }

      if (merged.length > 0) {
        setRecords((prev) => {
          const prevIds = new Set(prev.map((r) => String(r?.id || '')));
          const extra = merged.filter((m) => !prevIds.has(String(m?.id || '')));
          return extra.length > 0 ? [...extra, ...prev] : prev;
        });
      }
    };

    loadStoredRecords();
    window.addEventListener('storage', loadStoredRecords);
    window.addEventListener('adminDataUpdated', loadStoredRecords);
    return () => {
      window.removeEventListener('storage', loadStoredRecords);
      window.removeEventListener('adminDataUpdated', loadStoredRecords);
    };
  }, []);

  useEffect(() => {
    return () => {
      stopMediaElementStream(videoRef.current);
      stopMediaElementStream(qrVideoRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;

    const refreshTeachers = async (ev?: Event) => {
      const customEv = ev as CustomEvent<{
        id?: string;
        name?: string;
        email?: string;
        photoUrl?: string;
      }>;
      const detailPhoto = cleanPhotoUrl(customEv?.detail?.photoUrl || '');

      const applyList = (list: any[]) => {
        if (!active) return;
        setTeachers((prev) => {
          const next = list.map((t) => {
            if (!detailPhoto) return t;
            const matchId =
              customEv?.detail?.id &&
              normalizeText(t.id) === normalizeText(customEv.detail.id);
            const matchEmail =
              customEv?.detail?.email &&
              normalizeText(t.email) === normalizeText(customEv.detail.email);
            const matchName =
              customEv?.detail?.name &&
              normalizeText(t.name) === normalizeText(customEv.detail.name);

            if (matchId || matchEmail || matchName) {
              return { ...t, photoUrl: detailPhoto, avatar: detailPhoto };
            }
            return t;
          });

          const prevSig = prev
            .map(
              (x) =>
                `${x.id}:${x.name}:${x.subjectName}:${x.sectionName}:${x.photoUrl}`
            )
            .join('|');
          const nextSig = next
            .map(
              (x) =>
                `${x.id}:${x.name}:${x.subjectName}:${x.sectionName}:${x.photoUrl}`
            )
            .join('|');
          return prevSig === nextSig ? prev : next;
        });
      };

      const localList = buildTeachers();
      if (localList.length > 0) {
        applyList(localList);
      }

      try {
        const res = await fetch('/api/teachers');
        if (!active || !res.ok) return;
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return;

        const data = await res.json();
        const apiList = Array.isArray(data)
          ? data
          : Array.isArray(data?.teachers)
          ? data.teachers
          : [];
        if (apiList.length > 0 && active) {
          const formatted = apiList
            .map((t: any, idx: number) => normalizeTeacherRecord(t, idx))
            .filter(Boolean);
          applyList(mergeTeachers(localList, formatted));
        }
      } catch {}
    };

    refreshTeachers();
    window.addEventListener('storage', refreshTeachers);
    window.addEventListener('adminDataUpdated', refreshTeachers);
    window.addEventListener(
      'teacher-profile-updated',
      refreshTeachers as EventListener
    );

    return () => {
      active = false;
      window.removeEventListener('storage', refreshTeachers);
      window.removeEventListener('adminDataUpdated', refreshTeachers);
      window.removeEventListener(
        'teacher-profile-updated',
        refreshTeachers as EventListener
      );
    };
  }, [buildTeachers, normalizeTeacherRecord, mergeTeachers]);

  useEffect(() => {
    const combinedSections: any[] = [];
    const extractedStudents: any[] = [];
    const extractedSubjects: any[] = [];
    const extractedTeachers: any[] = [];
    const seenSubjectIds = new Set<string>();
    const seenTeacherIds = new Set<string>();
    const seenSectionIds = new Set<string>();

    const addSection = (sec: any, fallbackTeacherKey = '') => {
      if (!sec || typeof sec !== 'object') return;
      const sId = String(
        sec?.id || sec?.sectionId || sec?.section_id || sec?.name || ''
      ).trim();
      const sName = String(
        sec?.name || sec?.sectionName || sec?.section_name || sec?.title || ''
      ).trim();
      const tKeys = Array.from(
        new Set(
          [...getEntityTeacherKeys(sec), normalizeText(fallbackTeacherKey)].filter(
            Boolean
          )
        )
      );
      const key = `${normalizeText(sId || sName)}::${tKeys.join(',')}`;
      if (!sName || seenSectionIds.has(key)) return;
      seenSectionIds.add(key);
      combinedSections.push({
        ...sec,
        id: sId || sName,
        name: sName,
        teacherKeys: tKeys
      });
    };

    const addSubject = (
      sub: any,
      fallbackSectionId = '',
      fallbackTeacherKey = ''
    ) => {
      if (!sub) return;
      const subName =
        typeof sub === 'string'
          ? sub.trim()
          : String(
              sub?.name ||
                sub?.subjectName ||
                sub?.subject_name ||
                sub?.title ||
                sub?.id ||
                ''
            ).trim();
      const subId =
        typeof sub === 'string'
          ? sub.trim()
          : String(sub?.id || sub?.subjectId || sub?.subject_id || subName).trim();
      const secId =
        typeof sub === 'object'
          ? String(
              sub?.sectionId ||
                sub?.section_id ||
                sub?.sectionName ||
                fallbackSectionId ||
                ''
            ).trim()
          : String(fallbackSectionId || '').trim();
      const tKeys = Array.from(
        new Set(
          [
            ...(typeof sub === 'object' ? getEntityTeacherKeys(sub) : []),
            normalizeText(fallbackTeacherKey)
          ].filter(Boolean)
        )
      );

      const key = `${normalizeText(subId || subName)}::${normalizeText(
        secId
      )}::${tKeys.join(',')}`;
      if (!subName || seenSubjectIds.has(key)) return;
      seenSubjectIds.add(key);
      extractedSubjects.push({
        ...(typeof sub === 'object' ? sub : {}),
        id: subId || subName,
        name: subName,
        sectionId: secId,
        teacherKeys: tKeys
      });
    };

    const addStudent = (
      st: any,
      fallbackSectionId = '',
      fallbackTeacherKey = '',
      fallbackSubjectName = '',
      fromAssignmentSource = false
    ) => {
      if (!st || typeof st !== 'object') return;
      const stId = String(st?.id || st?.studentId || st?.student_id || '').trim();
      const stName = String(
        st?.name || st?.studentName || st?.student_name || st?.fullName || stId
      ).trim();
      if (!stName && !stId) return;

      const dedupeKey = (stId || normalizeText(stName)).toLowerCase();
      const resolvedId = stId || dedupeKey;

      const secVal = String(
        st?.sectionId ||
          st?.section_id ||
          st?.sectionAssign ||
          st?.sectionName ||
          st?.section_name ||
          fallbackSectionId ||
          ''
      ).trim();
      const teacherVal = String(
        st?.teacherId ||
          st?.teacher_id ||
          st?.teacherName ||
          st?.teacher_name ||
          st?.assignedTeacherName ||
          fallbackTeacherKey ||
          ''
      ).trim();
      const subjectVal = String(
        st?.subjectName ||
          st?.subject_name ||
          st?.subject ||
          extractTeacherSubjectLabel(st) ||
          fallbackSubjectName ||
          ''
      ).trim();

      const mergedCandidate = {
        ...st,
        id: resolvedId,
        name: stName || resolvedId,
        password: resolveStudentPassword(st),
        sectionId: secVal,
        sectionName: secVal,
        sectionAssign: secVal,
        teacherId: teacherVal,
        teacherName: teacherVal,
        subjectName: subjectVal,
        hasExplicitAssignment: Boolean(
          st?.hasExplicitAssignment || fromAssignmentSource
        )
      };

      const extraKeys = getStudentAssignmentKeys(mergedCandidate);
      if (fallbackTeacherKey) extraKeys.push(`t:${normalizeText(fallbackTeacherKey)}`);
      if (fallbackSectionId)
        extraKeys.push(`sec:${normalizeText(fallbackSectionId)}`);
      if (fallbackSubjectName) {
        fallbackSubjectName
          .split(',')
          .map((part) => normalizeText(part))
          .filter(Boolean)
          .forEach((p) => extraKeys.push(`sub:${p}`));
      }

      const existingIdx = extractedStudents.findIndex(
        (existing) =>
          String(existing.id).toLowerCase() === dedupeKey ||
          (normalizeText(existing.name) &&
            normalizeText(existing.name) === normalizeText(mergedCandidate.name))
      );

      if (existingIdx >= 0) {
        const prev = extractedStudents[existingIdx];
        extractedStudents[existingIdx] = {
          ...prev,
          ...mergedCandidate,
          id:
            prev.id && prev.id !== prev.name && !/^\d+$/.test(mergedCandidate.id)
              ? prev.id
              : mergedCandidate.id,
          sectionId: mergedCandidate.sectionId || prev.sectionId || '',
          sectionName: mergedCandidate.sectionName || prev.sectionName || '',
          subjectName: mergedCandidate.subjectName || prev.subjectName || '',
          hasExplicitAssignment: Boolean(
            prev.hasExplicitAssignment || mergedCandidate.hasExplicitAssignment
          ),
          assignmentKeys: Array.from(
            new Set([...(prev.assignmentKeys || []), ...extraKeys])
          )
        };
        return;
      }

      extractedStudents.push({
        ...mergedCandidate,
        assignmentKeys: Array.from(new Set(extraKeys))
      });
    };

    const propList = Array.isArray(sections) ? sections : [];
    for (const sec of propList) {
      const secAny = sec as any;
      const secId = String(
        secAny?.id || secAny?.sectionId || secAny?.section_id || secAny?.name || ''
      ).trim();
      const secName = String(
        secAny?.name || secAny?.sectionName || secAny?.section_name || ''
      ).trim();
      const secTeacherKeys = getEntityTeacherKeys(secAny);
      const primaryTeacherKey = secTeacherKeys[0] || '';
      const secSubjectLabel = extractTeacherSubjectLabel(secAny);

      addSection(secAny, primaryTeacherKey);

      if (secAny?.teacher && typeof secAny.teacher === 'object') {
        const tObj = secAny.teacher;
        const tId = String(
          tObj?.id ||
            tObj?.teacherId ||
            tObj?.username ||
            tObj?.email ||
            tObj?.name ||
            ''
        ).trim();
        const tKey = normalizeText(tObj?.email || tObj?.name || tId);
        if (tKey && !seenTeacherIds.has(tKey)) {
          seenTeacherIds.add(tKey);
          const cleanName = String(tObj?.name || tObj?.username || '')
            .replace(/^Teacher\s+/i, '')
            .trim();
          const email =
            tObj?.email ||
            (tObj?.username
              ? `${String(tObj.username).replace('@', '')}@edu.com`
              : '');
          const photo = cleanPhotoUrl(tObj?.photoUrl || tObj?.avatar || '');
          extractedTeachers.push({
            ...tObj,
            id: tId || cleanName,
            name: cleanName || tId,
            email,
            subjectName: extractTeacherSubjectLabel(tObj),
            sectionName: secName,
            photoUrl: photo,
            avatar: photo
          });
        }
      }

      if (Array.isArray(secAny?.students)) {
        for (const st of secAny.students) {
          addStudent(
            st,
            secId || secName,
            primaryTeacherKey,
            secSubjectLabel,
            Boolean(primaryTeacherKey || secName || secId || secSubjectLabel)
          );
        }
      }

      if (Array.isArray(secAny?.subjects)) {
        for (const sub of secAny.subjects) {
          addSubject(sub, secId || secName, primaryTeacherKey);
        }
      } else if (secAny?.subject) {
        addSubject(secAny.subject, secId || secName, primaryTeacherKey);
      }
    }

    if (typeof window !== 'undefined') {
      try {
        for (const store of [localStorage, sessionStorage]) {
          for (const k of EXTRA_SECTION_STORAGE_KEYS) {
            const arr = extractArrayFromStorage(store.getItem(k), [
              'sections',
              'classSections'
            ]);
            arr.forEach((sec) => addSection(sec));
          }
          for (const k of EXTRA_SUBJECT_STORAGE_KEYS) {
            const arr = extractArrayFromStorage(store.getItem(k), [
              'subjects',
              'adminSubjects'
            ]);
            arr.forEach((item) => addSubject(item));
          }
          for (const k of STUDENT_LIST_KEYS) {
            const arr = extractArrayFromStorage(store.getItem(k), ['students']);
            for (const item of arr) {
              const itemTeacher = String(
                item?.teacherId ||
                  item?.teacher_id ||
                  item?.teacherName ||
                  item?.teacher_name ||
                  item?.assignedTeacherName ||
                  ''
              ).trim();
              const itemSubject = extractTeacherSubjectLabel(item);
              const itemSection = String(
                item?.sectionId ||
                  item?.section_id ||
                  item?.sectionAssign ||
                  item?.sectionName ||
                  item?.section_name ||
                  ''
              ).trim();
              const hasAssign = Boolean(
                itemTeacher ||
                  itemSubject ||
                  itemSection ||
                  (Array.isArray(item?.subjects) && item.subjects.length > 0)
              );
              addStudent(item, itemSection, itemTeacher, itemSubject, hasAssign);
            }
          }
          for (const k of ASSIGNMENT_STORAGE_KEYS) {
            const arr = extractArrayFromStorage(store.getItem(k), [
              'assignments',
              'students'
            ]);
            for (const item of arr) {
              const itemTeacher = String(
                item?.teacherId ||
                  item?.teacher_id ||
                  item?.teacherName ||
                  item?.teacher_name ||
                  item?.assignedTeacherName ||
                  ''
              ).trim();
              const itemSubject = extractTeacherSubjectLabel(item);
              const itemSection = String(
                item?.sectionId ||
                  item?.section_id ||
                  item?.sectionAssign ||
                  item?.sectionName ||
                  item?.section_name ||
                  ''
              ).trim();
              addStudent(item, itemSection, itemTeacher, itemSubject, true);
            }
          }
        }
      } catch {}
    }

    setTeacherSections(combinedSections);
    setEnrolledStudents(extractedStudents);
    setTeacherSubjects(extractedSubjects);

    if (extractedTeachers.length > 0) {
      setTeachers((prev) => mergeTeachers(prev, extractedTeachers));
    }
  }, [sections, mergeTeachers]);

  const activeTeacher = useMemo(() => {
    if (!selectedTeacherId) return undefined;
    return teachers.find(
      (t) =>
        String(t?.id) === String(selectedTeacherId) ||
        String(t?.email) === String(selectedTeacherId) ||
        normalizeText(t?.name) === normalizeText(selectedTeacherId)
    );
  }, [teachers, selectedTeacherId]);

  const activeTeacherKeys = useMemo(() => {
    if (!activeTeacher) return [];
    return Array.from(
      new Set(
        [
          normalizeText(activeTeacher.id),
          normalizeText(activeTeacher.email),
          normalizeText(activeTeacher.name)
        ].filter(Boolean)
      )
    );
  }, [activeTeacher]);

  const filteredSections = useMemo(() => {
    if (!activeTeacher) return [];
    const byOwner = teacherSections.filter((sec: any) => {
      const secKeys = Array.isArray(sec?.teacherKeys)
        ? sec.teacherKeys
        : getEntityTeacherKeys(sec);
      return secKeys.some((k: string) => activeTeacherKeys.includes(k));
    });

    if (byOwner.length > 0) return byOwner;

    if (activeTeacher.sectionName) {
      const namedSections = String(activeTeacher.sectionName)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (namedSections.length > 0) {
        return namedSections.map((name) => ({ id: name, name }));
      }
    }

    return [];
  }, [activeTeacher, activeTeacherKeys, teacherSections]);

  const hasTeacherAssignedSection = filteredSections.length > 0;
  const isSectionDisabled = !activeTeacher || !hasTeacherAssignedSection;
  const isSubjectDisabled =
    !activeTeacher || !hasTeacherAssignedSection || !selectedSectionId;

  useEffect(() => {
    if (activeTeacher && !hasTeacherAssignedSection) {
      setSelectedSectionId('');
      setSelectedSubjectId('');
    }
  }, [activeTeacher, hasTeacherAssignedSection]);

  const filteredSubjects = useMemo(() => {
    if (!activeTeacher || !hasTeacherAssignedSection) return [];

    const byTeacher = teacherSubjects.filter((sub: any) => {
      const subKeys = Array.isArray(sub?.teacherKeys)
        ? sub.teacherKeys
        : getEntityTeacherKeys(sub);
      return subKeys.some((k: string) => activeTeacherKeys.includes(k));
    });

    let base = [...byTeacher];

    if (base.length === 0 && activeTeacher.subjectName) {
      base = String(activeTeacher.subjectName)
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({
          id: name,
          name,
          sectionId: ''
        }));
    }

    if (selectedSectionId) {
      const matchingSectionObjs = filteredSections.filter(
        (s: any) =>
          String(s.id) === String(selectedSectionId) ||
          normalizeText(s.name) === normalizeText(selectedSectionId)
      );
      const validSecIds = new Set(
        matchingSectionObjs
          .flatMap((s: any) => [
            normalizeText(s.id),
            normalizeText(s.name),
            normalizeText(selectedSectionId)
          ])
          .filter(Boolean)
      );

      const strictlyForSection = base.filter(
        (sub: any) =>
          sub?.sectionId && validSecIds.has(normalizeText(sub.sectionId))
      );
      if (strictlyForSection.length > 0) return strictlyForSection;
    }

    return base;
  }, [
    activeTeacher,
    hasTeacherAssignedSection,
    activeTeacherKeys,
    teacherSubjects,
    selectedSectionId,
    filteredSections
  ]);

  const selectedSectionMatchKeys = useMemo(() => {
    if (!selectedSectionId) return [];
    const secObj = filteredSections.find(
      (s: any) =>
        String(s.id) === String(selectedSectionId) ||
        normalizeText(s.name) === normalizeText(selectedSectionId)
    );
    return Array.from(
      new Set(
        [
          normalizeText(selectedSectionId),
          normalizeText(secObj?.id),
          normalizeText(secObj?.name)
        ].filter(Boolean)
      )
    );
  }, [selectedSectionId, filteredSections]);

  const selectedSubjectMatchKeys = useMemo(() => {
    if (!selectedSubjectId) return [];
    const subObj = filteredSubjects.find(
      (sub: any) =>
        String(sub.id) === String(selectedSubjectId) ||
        normalizeText(sub.name) === normalizeText(selectedSubjectId)
    );
    return Array.from(
      new Set(
        [
          normalizeText(selectedSubjectId),
          normalizeText(subObj?.id),
          normalizeText(subObj?.name)
        ].filter(Boolean)
      )
    );
  }, [selectedSubjectId, filteredSubjects]);

  const filteredStudents = useMemo(() => {
    if (!activeTeacher) return [];

    const hasSectionFilter = selectedSectionMatchKeys.length > 0;
    const hasSubjectFilter = selectedSubjectMatchKeys.length > 0;

    const matched = enrolledStudents.filter((st: any) => {
      const keys: string[] = Array.isArray(st?.assignmentKeys)
        ? st.assignmentKeys
        : getStudentAssignmentKeys(st);
      const teacherKeys = keys
        .filter((k) => k.startsWith('t:'))
        .map((k) => k.slice(2));
      const stSectionKeys = extractStudentSectionKeys(st);
      const subjectKeys = keys
        .filter((k) => k.startsWith('sub:'))
        .map((k) => k.slice(4));

      if (activeTeacherKeys.length > 0 && teacherKeys.length > 0) {
        const matchesTeacher = teacherKeys.some((tk) =>
          activeTeacherKeys.includes(tk)
        );
        if (!matchesTeacher) return false;
      }

      if (hasSectionFilter) {
        if (stSectionKeys.length === 0) return false;
        const matchesSelectedSection = stSectionKeys.some((sk) =>
          selectedSectionMatchKeys.includes(sk)
        );
        if (!matchesSelectedSection) return false;
      }

      if (hasSubjectFilter && subjectKeys.length > 0) {
        const matchesSubject = subjectKeys.some((subK) =>
          selectedSubjectMatchKeys.includes(subK)
        );
        if (!matchesSubject) return false;
      }

      return true;
    });

    const byName = new Map<string, any>();
    for (const st of matched) {
      const nameKey = normalizeText(st?.name) || normalizeText(st?.id);
      if (!nameKey) continue;
      if (!byName.has(nameKey)) {
        byName.set(nameKey, st);
      }
    }

    return Array.from(byName.values());
  }, [
    activeTeacher,
    selectedSectionMatchKeys,
    enrolledStudents,
    activeTeacherKeys,
    selectedSubjectMatchKeys
  ]);

  const isStudentNameEnabled = Boolean(activeTeacher && filteredStudents.length > 0);

  useEffect(() => {
    if (!selectedStudentId) return;
    const stillExists = filteredStudents.some(
      (st) => String(st.id) === String(selectedStudentId)
    );
    if (!stillExists) {
      setSelectedStudentId('');
    }
  }, [filteredStudents, selectedStudentId]);

  const activeTeacherSectionsDisplay = useMemo(() => {
    if (!activeTeacher) return 'None';
    const names = filteredSections
      .map((s: any) => String(s?.name || s?.sectionName || '').trim())
      .filter(Boolean);
    if (names.length > 0) return Array.from(new Set(names)).join(', ');
    return 'Unassigned';
  }, [activeTeacher, filteredSections]);

  const activeTeacherSubjectsDisplay = useMemo(() => {
    if (!activeTeacher) return 'None';
    const names = filteredSubjects
      .map((s: any) => String(s?.name || s?.subjectName || '').trim())
      .filter(Boolean);
    if (names.length > 0) return Array.from(new Set(names)).join(', ');
    return String(activeTeacher.subjectName || '').trim() || 'None';
  }, [activeTeacher, filteredSubjects]);

  const activePhotoSrc = activeTeacher ? getPhotoFromUserAndLists(activeTeacher) : '';

  useEffect(() => {
    setImgFailed(false);
    setIsTeacherPhotoOpen(false);
  }, [activePhotoSrc, selectedTeacherId]);

  const selectedStudentObj = useMemo(() => {
    return filteredStudents.find(
      (s) =>
        String(s.id) === String(selectedStudentId) ||
        normalizeText(s.name) === normalizeText(selectedStudentId)
    );
  }, [filteredStudents, selectedStudentId]);

  const matchedSecObj = useMemo(
    () =>
      filteredSections.find(
        (s: any) =>
          String(s.id) === String(selectedSectionId) ||
          normalizeText(s.name) === normalizeText(selectedSectionId)
      ),
    [filteredSections, selectedSectionId]
  );

  const matchedSubObj = useMemo(
    () =>
      filteredSubjects.find(
        (sub: any) =>
          String(sub.id) === String(selectedSubjectId) ||
          normalizeText(sub.name) === normalizeText(selectedSubjectId)
      ),
    [filteredSubjects, selectedSubjectId]
  );

  const scheduleTiming = useMemo(
    () =>
      resolveTeacherScheduleTiming(activeTeacher, matchedSecObj, matchedSubObj),
    [activeTeacher, matchedSecObj, matchedSubObj]
  );

  const syncStudentSectionAndSubject = useCallback(
    (student: any) => {
      if (!student || !hasTeacherAssignedSection) return;
      const stSecRaw = String(
        student?.sectionId ||
          student?.sectionName ||
          student?.sectionAssign ||
          ''
      ).trim();
      const stSubRaw = String(
        student?.subjectName || student?.subject || ''
      ).trim();

      if (stSecRaw && !selectedSectionId) {
        const foundSec = filteredSections.find(
          (s: any) =>
            String(s.id) === stSecRaw ||
            normalizeText(s.name) === normalizeText(stSecRaw)
        );
        if (foundSec) {
          setSelectedSectionId(String(foundSec.id));
        }
      }

      if (stSubRaw && !selectedSubjectId) {
        const firstSub = stSubRaw.split(',')[0].trim();
        const foundSub = filteredSubjects.find(
          (sub: any) =>
            String(sub.id) === firstSub ||
            normalizeText(sub.name) === normalizeText(firstSub)
        );
        if (foundSub) {
          setSelectedSubjectId(String(foundSub.id));
        }
      }
    },
    [
      hasTeacherAssignedSection,
      selectedSectionId,
      selectedSubjectId,
      filteredSections,
      filteredSubjects
    ]
  );

  useEffect(() => {
    if (selectedStudentObj && selectedStudentId) {
      syncStudentSectionAndSubject(selectedStudentObj);
    }
  }, [selectedStudentObj, selectedStudentId, syncStudentSectionAndSubject]);

  const todayStr = new Date().toISOString().split('T')[0];

  const hasAlreadySubmittedForCurrentStudent = useCallback(
    (studentObj: any, typeToCheck: 'In' | 'Out'): boolean => {
      if (!studentObj) return false;
      const key = buildAttemptLockKey({
        studentId: String(studentObj?.id || ''),
        studentName: String(studentObj?.name || ''),
        teacherId: String(activeTeacher?.id || selectedTeacherId || ''),
        sectionId: String(matchedSecObj?.id || selectedSectionId || ''),
        subjectId: String(matchedSubObj?.id || selectedSubjectId || ''),
        type: typeToCheck,
        dateStr: todayStr
      });
      if (submittedKeys[key]) return true;

      return records.some((r) => {
        const sameDay = String(r?.date || '') === todayStr;
        const sameType = String(r?.type || '') === typeToCheck;
        const sameStudent =
          (r?.studentId &&
            studentObj?.id &&
            normalizeText(r.studentId) === normalizeText(studentObj.id)) ||
          (r?.studentName &&
            studentObj?.name &&
            normalizeText(r.studentName) === normalizeText(studentObj.name));
        return sameDay && sameType && sameStudent;
      });
    },
    [
      activeTeacher,
      selectedTeacherId,
      matchedSecObj,
      selectedSectionId,
      matchedSubObj,
      selectedSubjectId,
      todayStr,
      submittedKeys,
      records
    ]
  );

  // Read all saved info once student has submitted attendance
  useEffect(() => {
    if (!selectedStudentObj) {
      setTimeInSubmitted(false);
      setTimeOutSubmitted(false);
      return;
    }

    const submittedIn = hasAlreadySubmittedForCurrentStudent(selectedStudentObj, 'In');
    const submittedOut = hasAlreadySubmittedForCurrentStudent(selectedStudentObj, 'Out');
    setTimeInSubmitted(submittedIn);
    setTimeOutSubmitted(submittedOut);

    if (submittedIn || submittedOut) {
      const studentRecords = records.filter((r) => {
        const sameStudent =
          (r?.studentId &&
            selectedStudentObj?.id &&
            normalizeText(r.studentId) === normalizeText(selectedStudentObj.id)) ||
          (r?.studentName &&
            selectedStudentObj?.name &&
            normalizeText(r.studentName) === normalizeText(selectedStudentObj.name));
        return sameStudent && String(r?.date || '') === todayStr;
      });
      const latestIn = studentRecords.find((r) => String(r?.type || '') === 'In');
      const latestOut = studentRecords.find((r) => String(r?.type || '') === 'Out');
      const teacherOutLabel =
        scheduleTiming.timeOut ||
        formatTo12Hour(
          latestOut?.scheduledTimeOut ||
            latestOut?.time ||
            latestIn?.scheduledTimeOut ||
            ''
        );

      setDetectedStatusNote(
        `${selectedStudentObj.name} • Teacher: ${
          latestIn?.teacherName || activeTeacher?.name || 'N/A'
        } • Section: ${
          latestIn?.sectionName || matchedSecObj?.name || 'N/A'
        } • Subject: ${
          latestIn?.subjectName || matchedSubObj?.name || 'N/A'
        } • Time-In: ${
          formatTo12Hour(latestIn?.time || '') || 'Submitted'
        }${
          submittedOut
            ? ` • Time-Out Submitted: ${formatTo12Hour(latestOut?.time || teacherOutLabel)}`
            : teacherOutLabel
            ? ` • Teacher Time-Out: ${teacherOutLabel}`
            : ''
        }`
      );
    }
  }, [
    selectedStudentObj,
    hasAlreadySubmittedForCurrentStudent,
    records,
    todayStr,
    scheduleTiming.timeOut,
    activeTeacher,
    matchedSecObj,
    matchedSubObj
  ]);

  const handleTimeOutClick = useCallback(() => {
    // Only clickable/active after student has signed up & submitted attendance (1 attempt only)
    if (!selectedStudentObj || !timeInSubmitted) {
      return;
    }

    if (
      timeOutSubmitted ||
      hasAlreadySubmittedForCurrentStudent(selectedStudentObj, 'Out')
    ) {
      setTimeOutSubmitted(true);
      triggerAlreadySubmittedCaution();
      return;
    }

    const latestIn = records.find((r) => {
      const sameStudent =
        (r?.studentId &&
          selectedStudentObj?.id &&
          normalizeText(r.studentId) === normalizeText(selectedStudentObj.id)) ||
        (r?.studentName &&
          selectedStudentObj?.name &&
          normalizeText(r.studentName) === normalizeText(selectedStudentObj.name));
      return (
        sameStudent &&
        String(r?.date || '') === todayStr &&
        String(r?.type || '') === 'In'
      );
    });

    const teacherTimeOut =
      scheduleTiming.timeOut ||
      formatTo12Hour(latestIn?.scheduledTimeOut || '');

    const targetStudentId = String(selectedStudentObj.id).trim();
    const studentNameLabel = String(selectedStudentObj.name).trim();
    const finalTeacherId = String(
      latestIn?.teacherId || activeTeacher?.id || selectedTeacherId || ''
    ).trim();
    const finalSectionId = String(
      latestIn?.sectionId || matchedSecObj?.id || selectedSectionId || ''
    ).trim();
    const finalSectionName = String(
      latestIn?.sectionName || matchedSecObj?.name || selectedSectionId || ''
    ).trim();
    const finalSubjectId = String(
      matchedSubObj?.id || selectedSubjectId || ''
    ).trim();
    const finalSubjectName = String(
      latestIn?.subjectName || matchedSubObj?.name || selectedSubjectId || ''
    ).trim();

    const lockKey = buildAttemptLockKey({
      studentId: targetStudentId,
      studentName: studentNameLabel,
      teacherId: finalTeacherId,
      sectionId: finalSectionId,
      subjectId: finalSubjectId,
      type: 'Out',
      dateStr: todayStr
    });

    writeAttemptLock(lockKey);
    setSubmittedKeys((prev) => ({ ...prev, [lockKey]: true }));
    setTimeOutSubmitted(true);

    const outTimeDisplay = teacherTimeOut || formatDateTo12HourTime(new Date());
    const outRecord = {
      id: `out_${Date.now()}`,
      scopeKey: buildScopeKey({
        studentId: targetStudentId,
        studentName: studentNameLabel,
        teacherId: finalTeacherId,
        sectionId: finalSectionId,
        subjectId: finalSubjectId,
        dateStr: todayStr
      }),
      studentId: targetStudentId,
      studentName: studentNameLabel,
      teacherId: finalTeacherId,
      teacherName: String(
        latestIn?.teacherName || activeTeacher?.name || ''
      ).trim(),
      sectionId: finalSectionId,
      sectionName: finalSectionName,
      subjectName: finalSubjectName,
      date: todayStr,
      time: outTimeDisplay,
      scheduledTimeOut: teacherTimeOut,
      type: 'Out',
      isLate: false
    };

    persistAttendanceRecordLocally(outRecord);
    setRecords((prev) => [outRecord, ...prev]);

    if (onSubmitAttendance) {
      onSubmitAttendance(
        targetStudentId,
        studentNameLabel,
        finalSectionId,
        'Out'
      );
    }

    if (teacherTimeOut) {
      setError(`Time-Out set by teacher: ${teacherTimeOut}`);
    } else {
      setError('No Time-Out schedule set by teacher yet.');
    }
  }, [
    selectedStudentObj,
    timeInSubmitted,
    timeOutSubmitted,
    hasAlreadySubmittedForCurrentStudent,
    triggerAlreadySubmittedCaution,
    records,
    todayStr,
    scheduleTiming.timeOut,
    activeTeacher,
    selectedTeacherId,
    matchedSecObj,
    selectedSectionId,
    matchedSubObj,
    selectedSubjectId,
    onSubmitAttendance
  ]);

  // Apply ONLY teacher name, teacher subject, and section from teacher QR payload (no student name/ID)
  const applyTeacherQrFields = useCallback(
    (payload: any) => {
      if (!payload || typeof payload !== 'object') return;
      const qrTeacherRaw = String(
        payload?.teacherId ||
          payload?.teacher_id ||
          payload?.teacherName ||
          payload?.teacher_name ||
          ''
      ).trim();
      const qrSectionRaw = String(
        payload?.sectionId ||
          payload?.section_id ||
          payload?.sectionName ||
          payload?.section_name ||
          ''
      ).trim();
      const qrSubjectRaw = String(
        payload?.subjectId ||
          payload?.subject_id ||
          payload?.subjectName ||
          payload?.subject_name ||
          payload?.subject ||
          ''
      ).trim();

      if (qrTeacherRaw) {
        const matchedTeacher = teachers.find(
          (t) =>
            String(t?.id) === qrTeacherRaw ||
            normalizeText(t?.name) === normalizeText(qrTeacherRaw) ||
            normalizeText(t?.email) === normalizeText(qrTeacherRaw)
        );
        setSelectedTeacherId(
          matchedTeacher ? String(matchedTeacher.id) : qrTeacherRaw
        );
      }

      if (qrSectionRaw) {
        setSelectedSectionId(qrSectionRaw);
      }

      if (qrSubjectRaw) {
        setSelectedSubjectId(qrSubjectRaw);
      }
    },
    [teachers]
  );

  const startQRScannerCamera = async () => {
    setError('');
    setIsScanningQR(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      if (qrVideoRef.current) {
        qrVideoRef.current.srcObject = stream;
      }
    } catch {
      setError('Unable to access device camera.');
      setIsScanningQR(false);
    }
  };

  const stopQRScannerCamera = () => {
    stopMediaElementStream(qrVideoRef.current);
    setIsScanningQR(false);
  };

  const startPhotoCamera = async () => {
    setError('');
    setPasswordError('');
    setCapturedPhoto(null);
    setIsCapturingPhoto(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' }
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setError('Unable to access device camera.');
    }
  };

  const capturePhotoFrame = () => {
    setError('');
    const dataUrl = captureCompressedFrame(videoRef.current, 640, 0.75);
    if (!dataUrl) {
      setError(
        'Error attendance: Unable to capture camera photo. Please try again.'
      );
      return;
    }

    setCapturedPhoto(dataUrl);
    if (selectedStudentObj) {
      syncStudentPhotoToAdminAndTeacher(selectedStudentObj, dataUrl);
    }
    stopMediaElementStream(videoRef.current);
  };

  const [scannedQr, setScannedQr] = useState<{
    token: string;
    sectionId: string;
    sectionName: string;
    type: 'In' | 'Out';
  } | null>(null);

  const handleQrText = (raw: string) => {
    let payload: any = null;
    try {
      payload = JSON.parse(raw);
    } catch {}
    if (payload?.system !== 'KHLARESKWELA_ATTENDANCE_QR' || !payload.token) {
      setError('This is not a teacher attendance QR code.');
      return;
    }
    const type = payload.mode === 'TIME_OUT' ? 'Out' : 'In';
    applyTeacherQrFields(payload);
    setAttendanceType(type);
    setScannedQr({
      token: String(payload.token),
      sectionId: String(payload.sectionId),
      sectionName: String(payload.sectionName || ''),
      type
    });
    setPunctualityUI(null);
    setError('');
  };

  // Read frames from the scanner camera until a QR code is found
  useEffect(() => {
    if (!isScanningQR) return;
    const timer = window.setInterval(() => {
      const video = qrVideoRef.current;
      if (!video) return;
      const raw = decodeQr(video, video.videoWidth, video.videoHeight);
      if (!raw) return;
      window.clearInterval(timer);
      stopQRScannerCamera();
      handleQrText(raw);
    }, 250);
    return () => window.clearInterval(timer);
  }, [isScanningQR]);

  const handleUploadQRCodeImage = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError('');
    try {
      const bitmap = await createImageBitmap(file);
      const raw = decodeQr(bitmap, bitmap.width, bitmap.height);
      if (raw) handleQrText(raw);
      else setError('No QR code found in that image.');
    } catch {
      setError('Failed to process QR image.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAlreadySubmitDetect = () => {
    setError('');
    setDetectedStatusNote('');

    if (!selectedTeacherId) {
      setError('Please choose your teacher.');
      return;
    }
    if (!hasTeacherAssignedSection) {
      setError('Error attendance: This teacher has no assigned section yet.');
      return;
    }
    if (!selectedSectionId) {
      setError('Please choose your section.');
      return;
    }
    if (!selectedSubjectId) {
      setError('Please choose your subject.');
      return;
    }
    if (!selectedStudentObj) {
      setError('Please choose your name.');
      return;
    }

    setDetectingAccount(true);
    setTimeout(() => {
      const alreadyTimedIn = hasAlreadySubmittedForCurrentStudent(
        selectedStudentObj,
        'In'
      );
      const alreadyTimedOut = hasAlreadySubmittedForCurrentStudent(
        selectedStudentObj,
        'Out'
      );

      if (alreadyTimedIn && alreadyTimedOut) {
        setDetectingAccount(false);
        setTimeInSubmitted(true);
        setTimeOutSubmitted(true);
        triggerAlreadySubmittedCaution();
        return;
      }

      if (alreadyTimedIn) {
        setDetectingAccount(false);
        setTimeInSubmitted(true);
        const outMsg = scheduleTiming.timeOut
          ? `Time-Out set by teacher: ${scheduleTiming.timeOut}`
          : 'Time-In already submitted.';
        setError(outMsg);
        return;
      }

      setAttendanceType('In');
      setDetectedStatusNote(
        `Detected: ${selectedStudentObj.name} has no Time-In yet → proceeding to Time-In.`
      );
      setDetectingAccount(false);
      startPhotoCamera();
    }, 550);
  };

  const handleProceedToPhotoCapture = () => {
    if (attendanceFlowMode === 'already') {
      handleAlreadySubmitDetect();
      return;
    }

    if (!selectedTeacherId) {
      setError('Please choose your teacher.');
      return;
    }
    if (!hasTeacherAssignedSection) {
      setError(
        'Error attendance: This teacher has no assigned section yet. Students are hidden until a section is assigned.'
      );
      return;
    }
    if (!selectedSectionId) {
      setError('Please choose your section.');
      return;
    }
    if (!selectedSubjectId) {
      setError('Please choose your subject.');
      return;
    }
    if (!selectedStudentObj) {
      setError('Please choose your name first.');
      return;
    }

    if (hasAlreadySubmittedForCurrentStudent(selectedStudentObj, 'In')) {
      setTimeInSubmitted(true);
      if (scheduleTiming.timeOut) {
        setError(`Time-Out set by teacher: ${scheduleTiming.timeOut}`);
      } else {
        triggerAlreadySubmittedCaution();
      }
      return;
    }

    setAttendanceType('In');
    setDetectedStatusNote('');
    setError('');
    setPasswordError('');
    startPhotoCamera();
  };

  const triggerPasswordShake = () => {
    setShakePassword(true);
    setTimeout(() => setShakePassword(false), 500);
  };

  const handleFinalSubmitAttendance = async () => {
    setError('');
    setPasswordError('');

    const studentNameLabel = String(selectedStudentObj?.name || '').trim();
    if (!studentNameLabel || !selectedStudentObj) {
      setError('Error attendance: Please choose your name.');
      return;
    }

    if (hasAlreadySubmittedForCurrentStudent(selectedStudentObj, attendanceType)) {
      if (attendanceType === 'In') {
        setTimeInSubmitted(true);
      } else {
        setTimeOutSubmitted(true);
      }
      triggerAlreadySubmittedCaution();
      return;
    }

    const cleanPass = studentPassword.trim();
    if (!cleanPass) {
      setPasswordError('Invalid password!');
      triggerPasswordShake();
      return;
    }

    if (!capturedPhoto) {
      setError('Error attendance: Please capture your photo first.');
      return;
    }

    syncStudentPhotoToAdminAndTeacher(selectedStudentObj, capturedPhoto);

    const now = new Date();
    const nowTime12h = formatDateTo12HourTime(now);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const scheduledInMins = parseTimeToMinutes(scheduleTiming.timeIn);
    const isLateTimeIn =
      attendanceType === 'In' && scheduledInMins !== null
        ? nowMins > scheduledInMins
        : false;

    const targetStudentId = String(selectedStudentObj.id).trim();
    const finalTeacherId = String(
      activeTeacher?.id || selectedTeacherId || ''
    ).trim();
    const finalSectionId = String(
      matchedSecObj?.id || selectedSectionId
    ).trim();
    const finalSectionName = String(
      matchedSecObj?.name || selectedSectionId
    ).trim();
    const finalSubjectId = String(
      matchedSubObj?.id || selectedSubjectId
    ).trim();
    const finalSubjectName = String(
      matchedSubObj?.name || selectedSubjectId
    ).trim();

    const scopeKey = buildScopeKey({
      studentId: targetStudentId,
      studentName: studentNameLabel,
      teacherId: finalTeacherId,
      sectionId: finalSectionId,
      subjectId: finalSubjectId,
      dateStr: todayStr
    });

    const lockKey = buildAttemptLockKey({
      studentId: targetStudentId,
      studentName: studentNameLabel,
      teacherId: finalTeacherId,
      sectionId: finalSectionId,
      subjectId: finalSubjectId,
      type: attendanceType,
      dateStr: todayStr
    });

    const finalizeSuccess = (recordId?: string) => {
      writeAttemptLock(lockKey);
      setSubmittedKeys((prev) => ({ ...prev, [lockKey]: true }));

      if (attendanceType === 'In') {
        setTimeInSubmitted(true);
      } else {
        setTimeOutSubmitted(true);
      }

      const newRecord = {
        id: recordId || `${Date.now()}`,
        scopeKey,
        studentId: targetStudentId,
        studentName: studentNameLabel,
        teacherId: finalTeacherId,
        teacherName: String(activeTeacher?.name || '').trim(),
        sectionId: finalSectionId,
        sectionName: finalSectionName,
        subjectName: finalSubjectName,
        date: todayStr,
        time: nowTime12h,
        scheduledTimeIn: scheduleTiming.timeIn,
        scheduledTimeOut: scheduleTiming.timeOut,
        type: attendanceType,
        isLate: isLateTimeIn,
        photoUrl: capturedPhoto
      };

      persistAttendanceRecordLocally(newRecord);
      setRecords((prev) => [newRecord, ...prev]);

      setDetectedStatusNote(
        `${studentNameLabel} • Teacher: ${
          activeTeacher?.name || 'N/A'
        } • Section: ${finalSectionName} • Subject: ${finalSubjectName} • Time-In: ${nowTime12h}${
          scheduleTiming.timeOut
            ? ` • Teacher Time-Out: ${scheduleTiming.timeOut}`
            : ''
        }`
      );

      setPunctualityUI({
        studentName: studentNameLabel,
        type: attendanceType,
        isLate: isLateTimeIn,
        message: isLateTimeIn ? "Please don't be late!" : 'Keep it up!',
        timeLabel: nowTime12h,
        scheduledLabel:
          attendanceType === 'In' ? scheduleTiming.timeIn : scheduleTiming.timeOut
      });

      if (onSubmitAttendance) {
        onSubmitAttendance(
          targetStudentId,
          studentNameLabel,
          finalSectionId,
          attendanceType
        );
      }
      stopMediaElementStream(videoRef.current);
      setIsCapturingPhoto(false);
      setCapturedPhoto(null);
      setStudentPassword('');
    };

    setLoading(true);
    try {
      const authToken = getAuthToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

      const res = await fetch('/api/attendance/scan', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          studentId: targetStudentId,
          studentName: studentNameLabel,
          sectionId: finalSectionId,
          sectionName: finalSectionName,
          subjectId: finalSubjectId,
          subjectName: finalSubjectName,
          teacherId: finalTeacherId,
          date: todayStr,
          time: nowTime12h,
          isLate: isLateTimeIn,
          skipFaceMatch: true,
          password: cleanPass,
          qrToken:
            scannedQr?.sectionId === finalSectionId && scannedQr.type === attendanceType
              ? scannedQr.token
              : undefined,
          qrData: JSON.stringify({
            sectionId: finalSectionId,
            sectionName: finalSectionName,
            subjectId: finalSubjectId,
            subjectName: finalSubjectName,
            teacherId: finalTeacherId,
            type: attendanceType
          }),
          photoUrl: capturedPhoto,
          capturedPhoto
        })
      });

      const data = await res.json().catch(() => ({}));
      const rawErr = String(data?.error || '');

      if (/already submitted/i.test(rawErr)) {
        if (attendanceType === 'In') {
          setTimeInSubmitted(true);
        } else {
          setTimeOutSubmitted(true);
        }
        triggerAlreadySubmittedCaution();
        return;
      }

      if (res.ok && data?.success) {
        finalizeSuccess(data?.record?.id);
      } else if (rawErr.toLowerCase().includes('password')) {
        setPasswordError('Invalid password!');
        triggerPasswordShake();
      } else {
        setError(rawErr || 'Attendance was not saved. Please try again.');
      }
    } catch {
      setError('Could not reach the server. Attendance was not saved.');
    } finally {
      setLoading(false);
    }
  };

  // Teacher QR only fills teacher name, teacher subject, and section — never student name
  const { timeOutForm, scanError, isProcessingQr } = useStudentQrAutoFill({
    onTimeOutAutoFill: async (data) => {
      const autoData = data as any;
      const qrType = String(
        autoData?.type || autoData?.attendanceType || ''
      ).toLowerCase();

      if (qrType === 'out' || qrType === 'timeout' || qrType === 'time-out') {
        if (!selectedStudentObj || !timeInSubmitted) {
          return;
        }
        applyTeacherQrFields(autoData);
        setAttendanceFlowMode('already');
        setAttendanceType('Out');
        setError(
          scheduleTiming.timeOut
            ? `Time-Out set by teacher: ${scheduleTiming.timeOut}`
            : ''
        );
        return;
      }

      applyTeacherQrFields(autoData);
      setAttendanceType('In');
      setError('');
    }
  });

  const visibleError = useMemo(() => {
    const combined = error || scanError || '';
    if (!combined || /face does not match/i.test(combined)) return '';
    return combined;
  }, [error, scanError]);

  const isAlreadyMode = attendanceFlowMode === 'already';
  const isTimeOutClickable = Boolean(selectedStudentObj && timeInSubmitted);

  return (
    <div className="w-full flex items-center justify-center p-2">
      <style>{`
        @keyframes liveLikeBounce {
          0%, 100% { transform: translateY(0) scale(1) rotate(0deg); }
          30% { transform: translateY(-6px) scale(1.18) rotate(-8deg); }
          60% { transform: translateY(-2px) scale(1.08) rotate(6deg); }
        }
        @keyframes liveSadDroop {
          0%, 100% { transform: translateX(0) rotate(0deg); }
          25% { transform: translateX(-3px) rotate(-6deg); }
          75% { transform: translateX(3px) rotate(6deg); }
        }
        .animate-live-like {
          display: inline-block;
          animation: liveLikeBounce 1.25s ease-in-out infinite;
        }
        .animate-live-sad {
          display: inline-block;
          animation: liveSadDroop 1.4s ease-in-out infinite;
        }
      `}</style>

      <div className="w-full max-w-3xl min-h-[540px] bg-[#0d1322] border border-slate-800 rounded-3xl p-5 md:p-7 space-y-5 shadow-2xl relative text-white transition-none">
        {/* Centered Student Attendance Portal + Developed by BIT,ELECTRICAL STUDENT below, with 2 stacked mode buttons on the side */}
        <div className="relative pb-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <div className="flex flex-col items-stretch gap-1 bg-[#131b2e] border border-slate-700/70 rounded-lg p-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAttendanceFlowMode('new');
                setAttendanceType('In');
                setDetectedStatusNote('');
                setError('');
              }}
              className={`px-2 py-0.5 rounded-md font-bold text-[9px] leading-tight transition cursor-pointer flex items-center justify-center gap-1 ${
                attendanceFlowMode === 'new'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <UserPlus size={10} />
              <span>New Attendance</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAttendanceFlowMode('already');
                setDetectedStatusNote('');
                setError('');
              }}
              className={`px-2 py-0.5 rounded-md font-bold text-[9px] leading-tight transition flex items-center justify-center gap-1 cursor-pointer ${
                isAlreadyMode
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <CheckCheck size={10} />
              <span>Already have attendance?</span>
            </button>
          </div>

          <div className="flex-1 text-center min-w-0">
            <h1 className="text-sm md:text-base font-black text-white tracking-wide leading-tight">
              Student Attendance Portal
            </h1>
            <p className="text-[9px] text-slate-400 leading-tight mt-0.5">
              Developed by BIT,ELECTRICAL STUDENT
            </p>
          </div>

          <div className="hidden sm:block w-24 shrink-0" aria-hidden="true" />
        </div>

        {/* Punctuality UI shown ONLY after submitting attendance */}
        {punctualityUI && (
          <div
            className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 text-[11px] transition ${
              punctualityUI.isLate
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {punctualityUI.isLate ? (
                <AlertTriangle
                  size={18}
                  className="text-rose-400 shrink-0 mt-0.5"
                />
              ) : (
                <CheckCircle2
                  size={18}
                  className="text-emerald-400 shrink-0 mt-0.5"
                />
              )}
              <div className="min-w-0 space-y-0.5">
                <p
                  className={`font-black text-xs ${
                    punctualityUI.isLate ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {punctualityUI.message}
                </p>
                <p className="text-[10px] text-slate-300 truncate">
                  {punctualityUI.studentName} • Time {punctualityUI.type}:{' '}
                  <strong className="text-white">{punctualityUI.timeLabel}</strong>
                  {punctualityUI.scheduledLabel ? (
                    <>
                      {' '}
                      (Sched: <span>{punctualityUI.scheduledLabel}</span>)
                    </>
                  ) : null}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                aria-label={
                  punctualityUI.isLate ? 'Sad live emoji' : 'Like live emoji'
                }
                className={`text-xl ${
                  punctualityUI.isLate
                    ? 'animate-live-sad'
                    : 'animate-live-like'
                }`}
              >
                {punctualityUI.isLate ? '😔' : '👍'}
              </span>
              <button
                type="button"
                onClick={() => setPunctualityUI(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {visibleError && (
          <div className="text-[11px] text-amber-400 bg-amber-500/10 p-3 rounded-2xl border border-amber-500/30 font-bold flex items-start gap-2 shadow-md">
            <AlertTriangle
              size={16}
              className="text-amber-400 shrink-0 mt-0.5"
            />
            <div className="leading-relaxed">{visibleError}</div>
          </div>
        )}

        {detectedStatusNote && timeInSubmitted && (
          <div className="text-[10px] text-indigo-200 bg-indigo-500/10 px-3.5 py-2.5 rounded-2xl border border-indigo-500/30 font-semibold">
            {detectedStatusNote}
          </div>
        )}

        {scannedQr && (
          <div className="text-[10px] text-emerald-200 bg-emerald-500/10 px-3.5 py-2.5 rounded-2xl border border-emerald-500/30 font-semibold">
            QR accepted: {scannedQr.sectionName} (Time-{scannedQr.type})
          </div>
        )}

        {isScanningQR ? (
          <div className="space-y-3 text-[11px]">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-indigo-300">
                📷 Live QR Scanner Camera
              </h3>
              <button
                type="button"
                onClick={stopQRScannerCamera}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-2.5 flex flex-col items-center w-full">
              <div className="w-64 h-64 rounded-2xl overflow-hidden border-4 border-indigo-500 shadow-2xl bg-black flex items-center justify-center shrink-0">
                <video
                  ref={qrVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              </div>
              <p className="text-[10px] text-slate-400 text-center">
                Position the QR code inside the square camera frame.
              </p>
              <button
                type="button"
                onClick={stopQRScannerCamera}
                className="w-full py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] cursor-pointer transition"
              >
                Close Camera
              </button>
            </div>
          </div>
        ) : !isCapturingPhoto ? (
          <div className="space-y-4">
            {/* Time In lights up once submitted; Time Out stays unclickable until student signs up & submits, then shows teacher's Time-Out (1 attempt each) */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                Attendance Type
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isAlreadyMode || timeInSubmitted}
                  aria-disabled={isAlreadyMode || timeInSubmitted}
                  onClick={() => {
                    if (isAlreadyMode || timeInSubmitted) return;
                    setAttendanceType('In');
                    setError('');
                  }}
                  className={`py-2.5 rounded-2xl font-bold text-[11px] transition flex items-center justify-center gap-1.5 border ${
                    timeInSubmitted
                      ? 'bg-emerald-600 text-white border-emerald-400 shadow-[0_0_18px_rgba(16,185,129,0.45)] cursor-default'
                      : isAlreadyMode
                      ? 'bg-[#131b2e] text-slate-500 border-slate-800 cursor-not-allowed opacity-65'
                      : attendanceType === 'In'
                      ? 'bg-indigo-600 text-white border-indigo-500 shadow-lg shadow-indigo-600/30 cursor-pointer'
                      : 'bg-[#131b2e] text-slate-400 border-slate-700/60 hover:text-white cursor-pointer'
                  }`}
                >
                  {timeInSubmitted ? (
                    <CheckCircle2 size={13} />
                  ) : isAlreadyMode ? (
                    <Lock size={12} />
                  ) : (
                    <Clock size={13} />
                  )}
                  <span>
                    {timeInSubmitted
                      ? 'Time In Submitted'
                      : isAlreadyMode
                      ? 'Time In (Locked)'
                      : 'Time In'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!isTimeOutClickable}
                  aria-disabled={!isTimeOutClickable}
                  onClick={handleTimeOutClick}
                  className={`py-2.5 rounded-2xl font-bold text-[11px] border flex items-center justify-center gap-1.5 transition ${
                    timeOutSubmitted
                      ? 'bg-emerald-600/30 text-emerald-200 border-emerald-400/60 cursor-pointer'
                      : isTimeOutClickable
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 hover:bg-amber-500/30 cursor-pointer'
                      : 'cursor-not-allowed opacity-60 bg-[#131b2e] text-slate-500 border-slate-800'
                  }`}
                >
                  {timeOutSubmitted ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    <Lock size={12} />
                  )}
                  <span>
                    {timeOutSubmitted
                      ? 'Time Out Submitted'
                      : isTimeOutClickable
                      ? 'Time Out (Teacher Schedule)'
                      : 'Time Out (Locked)'}
                  </span>
                </button>
              </div>
            </div>

            {/* QR Code Verification stays available in both modes */}
            <div className="bg-[#131b2e] border border-slate-700/60 rounded-2xl p-3.5 space-y-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-indigo-400 font-bold">
                <QrCode size={14} />
                <span>QR Code Verification</span>
              </div>
              <p className="text-[10px] text-slate-400">
                Scan teacher QR to fill Teacher, Subject, and Section. Time-Out
                follows the teacher&apos;s schedule after student submission.
              </p>

              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={startQRScannerCamera}
                  className="py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <Camera size={13} />
                  <span>Scan QR Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="py-2 rounded-xl bg-[#0d1322] hover:bg-slate-800 text-slate-300 border border-slate-700 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <Upload size={13} />
                  <span>Upload QR Image</span>
                </button>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*"
                  onChange={handleUploadQRCodeImage}
                  className="hidden"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 text-[9px] font-bold text-slate-500 uppercase tracking-widest">
              <div className="h-[1px] flex-1 bg-slate-800" />
              <span>OR MANUAL SELECTION</span>
              <div className="h-[1px] flex-1 bg-slate-800" />
            </div>

            <div className="space-y-2.5 text-[11px]">
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold block cursor-pointer">
                  Choose Teacher
                </label>
                <select
                  value={selectedTeacherId}
                  disabled={false}
                  onChange={(e) => {
                    setSelectedTeacherId(e.target.value);
                    setSelectedSectionId('');
                    setSelectedSubjectId('');
                    setSelectedStudentId('');
                    setDetectedStatusNote('');
                    setError('');
                  }}
                  style={{ cursor: 'pointer', pointerEvents: 'auto' }}
                  className="w-full px-3 py-2.5 rounded-2xl bg-[#131b2e] border border-slate-700 text-white text-[11px] font-bold focus:outline-none focus:border-indigo-500 cursor-pointer pointer-events-auto"
                >
                  <option value="">-- Please Select a Teacher --</option>
                  {teachers.map((t) => (
                    <option
                      key={t.id}
                      value={t.id}
                      className="bg-[#0d1322] text-white font-bold"
                    >
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              {activeTeacher && (
                <div className="flex items-center gap-2.5 bg-[#131b2e] border border-indigo-500/30 rounded-2xl p-2.5">
                  <button
                    type="button"
                    onClick={() => setIsTeacherPhotoOpen(true)}
                    className="w-10 h-10 rounded-full overflow-hidden border border-indigo-400/60 bg-indigo-600 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    {activePhotoSrc && !imgFailed ? (
                      <img
                        src={activePhotoSrc}
                        alt={activeTeacher.name}
                        onError={() => setImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="font-bold text-xs text-white">
                        {activeTeacher.name
                          ? activeTeacher.name.charAt(0).toUpperCase()
                          : 'T'}
                      </span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setIsTeacherPhotoOpen(true)}
                      className="font-bold text-white hover:text-indigo-300 text-[11px] truncate text-left block cursor-pointer transition"
                    >
                      {activeTeacher.name}
                    </button>
                    <p className="text-[10px] text-slate-300 truncate">
                      Subject:{' '}
                      <strong className="text-white">
                        {activeTeacherSubjectsDisplay}
                      </strong>{' '}
                      • Section:{' '}
                      <strong className="text-indigo-300">
                        {activeTeacherSectionsDisplay}
                      </strong>
                    </p>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label
                  className={`font-semibold block ${
                    isSectionDisabled
                      ? 'text-slate-500 cursor-not-allowed'
                      : 'text-slate-300 cursor-pointer'
                  }`}
                >
                  Choose Section
                </label>
                <select
                  disabled={isSectionDisabled}
                  value={selectedSectionId || timeOutForm?.sectionId || ''}
                  onChange={(e) => {
                    setSelectedSectionId(e.target.value);
                    setSelectedSubjectId('');
                    setSelectedStudentId('');
                    setDetectedStatusNote('');
                    setError('');
                  }}
                  style={{ cursor: isSectionDisabled ? 'not-allowed' : 'pointer' }}
                  className={`w-full px-3 py-2.5 rounded-2xl bg-[#131b2e] border border-slate-700 text-white text-[11px] font-bold focus:outline-none focus:border-indigo-500 ${
                    isSectionDisabled
                      ? 'cursor-not-allowed opacity-60'
                      : 'cursor-pointer'
                  }`}
                >
                  <option value="">
                    {activeTeacher && !hasTeacherAssignedSection
                      ? '-- No Assigned Section for Teacher --'
                      : '-- Please Select a Section --'}
                  </option>
                  {filteredSections.map((sec: any) => (
                    <option
                      key={sec.id}
                      value={sec.id}
                      className="bg-[#0d1322] text-white font-bold"
                    >
                      {sec.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  className={`font-semibold block ${
                    isSubjectDisabled
                      ? 'text-slate-500 cursor-not-allowed'
                      : 'text-slate-300 cursor-pointer'
                  }`}
                >
                  Choose Subject
                </label>
                <select
                  disabled={isSubjectDisabled}
                  value={selectedSubjectId || timeOutForm?.subjectId || ''}
                  onChange={(e) => {
                    setSelectedSubjectId(e.target.value);
                    setDetectedStatusNote('');
                    setError('');
                  }}
                  style={{ cursor: isSubjectDisabled ? 'not-allowed' : 'pointer' }}
                  className={`w-full px-3 py-2.5 rounded-2xl bg-[#131b2e] border border-slate-700 text-white text-[11px] font-bold focus:outline-none focus:border-indigo-500 ${
                    isSubjectDisabled
                      ? 'cursor-not-allowed opacity-60'
                      : 'cursor-pointer'
                  }`}
                >
                  <option value="">-- Please Select a Subject --</option>
                  {filteredSubjects.map((sub: any) => (
                    <option
                      key={sub.id}
                      value={sub.id}
                      className="bg-[#0d1322] text-white font-bold"
                    >
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Choose Name dropdown (no search bar) — lights up once teacher has assigned students */}
              <div className="space-y-1">
                <label
                  className={`font-semibold flex items-center gap-1.5 ${
                    isStudentNameEnabled
                      ? 'text-indigo-300 cursor-pointer'
                      : 'text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <User size={13} />
                  <span>Choose Name</span>
                </label>
                <select
                  disabled={!isStudentNameEnabled}
                  value={selectedStudentId}
                  onChange={(e) => {
                    setSelectedStudentId(e.target.value);
                    setDetectedStatusNote('');
                    setError('');
                  }}
                  style={{
                    cursor: isStudentNameEnabled ? 'pointer' : 'not-allowed'
                  }}
                  className={`w-full px-3 py-2.5 rounded-2xl bg-[#131b2e] border text-[11px] font-bold focus:outline-none transition ${
                    isStudentNameEnabled
                      ? 'border-indigo-500/80 text-white shadow-[0_0_16px_rgba(99,102,241,0.22)] cursor-pointer'
                      : 'border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                  }`}
                >
                  <option value="">
                    {!activeTeacher
                      ? '-- Select Teacher First --'
                      : filteredStudents.length === 0
                      ? '-- No Assigned Student for Teacher --'
                      : '-- Please Select Your Name --'}
                  </option>
                  {filteredStudents.map((st: any) => (
                    <option
                      key={st.id}
                      value={st.id}
                      className="bg-[#0d1322] text-white font-bold"
                    >
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {detectingAccount && (
              <div className="bg-indigo-500/10 border border-indigo-500/30 rounded-2xl px-3.5 py-2.5 text-[11px] text-indigo-200 font-bold flex items-center gap-2">
                <span className="w-3.5 h-3.5 rounded-full border-2 border-indigo-400 border-t-transparent animate-spin shrink-0" />
                <span>Checking account attendance status...</span>
              </div>
            )}

            <button
              type="button"
              disabled={detectingAccount}
              onClick={handleProceedToPhotoCapture}
              className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-60"
            >
              <span>
                {detectingAccount
                  ? 'Detecting Account...'
                  : isAlreadyMode
                  ? 'Submit'
                  : 'Proceed to Photo Capture'}
              </span>
              <ArrowRight size={14} />
            </button>
          </div>
        ) : (
          <div className="space-y-3.5 text-[11px]">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  stopMediaElementStream(videoRef.current);
                  setIsCapturingPhoto(false);
                  setCapturedPhoto(null);
                  setError('');
                  setPasswordError('');
                }}
                className="text-slate-400 hover:text-white font-bold cursor-pointer"
              >
                ← Back
              </button>
              <span className="text-indigo-400 font-bold">
                Photo Capture (Detected:{' '}
                {attendanceType === 'Out' ? 'Time Out' : 'Time In'})
              </span>
            </div>

            {detectedStatusNote && (
              <div className="bg-indigo-500/10 border border-indigo-500/30 rounded-2xl px-3 py-2 text-[10px] text-indigo-200 font-semibold">
                {detectedStatusNote}
              </div>
            )}

            <div className="flex flex-col items-center space-y-2.5">
              <div className="w-56 h-56 rounded-full overflow-hidden border-4 border-indigo-500 shadow-2xl bg-black flex items-center justify-center shrink-0">
                {capturedPhoto ? (
                  <img
                    src={capturedPhoto}
                    alt="Attendance Photo"
                    className="w-full h-full object-cover rounded-full"
                  />
                ) : (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover rounded-full"
                  />
                )}
              </div>

              {!capturedPhoto ? (
                <button
                  type="button"
                  onClick={capturePhotoFrame}
                  className="w-full py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] cursor-pointer transition flex items-center justify-center gap-1.5"
                >
                  <Camera size={14} />
                  <span>Capture Attendance Photo</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startPhotoCamera}
                  className="text-indigo-400 hover:text-indigo-300 underline font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={12} />
                  <span>Retake Photo</span>
                </button>
              )}
            </div>

            {selectedStudentObj && (
              <div className="bg-[#131b2e]/80 border border-slate-800 rounded-2xl px-3 py-2 text-[10px] text-slate-300 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Student:{' '}
                  <strong className="text-white">{selectedStudentObj.name}</strong>
                </span>
                <span>
                  Section:{' '}
                  <strong className="text-indigo-300">
                    {matchedSecObj?.name ||
                      selectedStudentObj?.sectionName ||
                      'None'}
                  </strong>
                </span>
                <span>
                  Subject:{' '}
                  <strong className="text-white">
                    {matchedSubObj?.name ||
                      selectedStudentObj?.subjectName ||
                      'None'}
                  </strong>
                </span>
              </div>
            )}

            {(attendanceType === 'In' || attendanceType === 'Out') && (
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold block">
                  Student Password
                </label>
                <div
                  className={`relative flex items-center ${
                    shakePassword ? 'animate-bounce' : ''
                  }`}
                >
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={studentPassword}
                    onChange={(e) => {
                      setStudentPassword(e.target.value);
                      if (passwordError) setPasswordError('');
                    }}
                    placeholder="Enter student password"
                    className="w-full px-3 py-2.5 pr-9 rounded-2xl bg-[#131b2e] border border-slate-700 text-white text-[11px] font-bold focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                {passwordError && (
                  <p className="text-rose-400 font-bold text-[10px] flex items-center gap-1 pt-1">
                    <XCircle size={13} />
                    <span>{passwordError}</span>
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={loading || isProcessingQr}
              onClick={handleFinalSubmitAttendance}
              className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] shadow-lg flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
            >
              <CheckCircle2 size={14} />
              <span>
                {loading
                  ? 'Submitting...'
                  : `Submit Time ${attendanceType}`}
              </span>
            </button>
          </div>
        )}

        {/* Caution Pop-Up */}
        {cautionModalMsg && (
          <div
            onClick={() => setCautionModalMsg('')}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[#131b2e] border-2 border-amber-500/70 rounded-3xl p-5 max-w-xs w-full text-center space-y-3.5 shadow-2xl"
            >
              <div className="w-12 h-12 rounded-full bg-amber-500/20 border border-amber-400/50 mx-auto flex items-center justify-center">
                <AlertTriangle size={24} className="text-amber-400" />
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-400">
                  Caution • 1 Attempt Only
                </p>
                <h3 className="font-black text-xs text-white leading-snug">
                  {cautionModalMsg}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCautionModalMsg('')}
                className="w-full py-2 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] cursor-pointer transition"
              >
                OK
              </button>
            </div>
          </div>
        )}

        {isTeacherPhotoOpen && activeTeacher && (
          <div
            onClick={() => setIsTeacherPhotoOpen(false)}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[#131b2e] border border-slate-700 rounded-3xl p-5 max-w-xs w-full text-center space-y-3.5"
            >
              <div className="w-28 h-28 rounded-full overflow-hidden border-4 border-indigo-500 mx-auto bg-indigo-600 flex items-center justify-center">
                {activePhotoSrc && !imgFailed ? (
                  <img
                    src={activePhotoSrc}
                    alt={activeTeacher.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-2xl font-black text-white">
                    {activeTeacher.name
                      ? activeTeacher.name.charAt(0).toUpperCase()
                      : 'T'}
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-black text-sm text-white">
                  {activeTeacher.name}
                </h3>
                <p className="text-[11px] text-slate-300 mt-1">
                  Subject: <strong>{activeTeacherSubjectsDisplay}</strong>
                </p>
                <p className="text-[11px] text-indigo-300">
                  Section: <strong>{activeTeacherSectionsDisplay}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTeacherPhotoOpen(false)}
                className="w-full py-2 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}