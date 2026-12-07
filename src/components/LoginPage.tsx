import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  UserCheck,
  GraduationCap,
  Shield,
  Eye,
  EyeOff,
  Camera,
  KeyRound,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  X,
  Send,
  Sun
} from 'lucide-react';
import {
  readStudentPhotoGlobal,
  STUDENT_LIST_KEYS,
  TEACHER_LIST_KEYS
} from './photoSync';
import {
  upsertStudentRecoveryRequest,
  verifyStudentRecoveryOtp,
  consumeStudentRecoveryOtp
} from './StudentRecoveryBadge';

export interface AuthUser {
  id: string;
  studentCode?: string;
  name: string;
  username?: string;
  email?: string;
  role: 'teacher' | 'student' | 'admin';
  password?: string;
  photoUrl?: string;
  avatar?: string;
  isVerified?: boolean;
  faceVerified?: boolean;
  faceVerificationStatus?: string;
  mustChangePassword?: boolean;
  passwordUpdated?: boolean;
  hasUpdatedPassword?: boolean;
  assignedTeacherId?: string;
  assignedTeacherName?: string;
  sectionName?: string;
  subjectName?: string;
  roomName?: string;
}

interface LoginProps {
  onLoginSuccess: (user: AuthUser) => void;
  onBackToCheckin: () => void;
}

const TEACHER_RESET_STORAGE_KEY = 'teacher_password_reset_requests';
const TEACHER_COOLDOWN_STORAGE_KEY = 'teacher_reset_cooldowns';
const STUDENT_FACE_VERIFIED_PREFIX = 'student_face_verified_';
const TEACHER_RESET_COOLDOWN_MS = 10 * 60 * 1000;
const API_TIMEOUT_MS = 6500;
const LOW_LIGHT_LUMA_THRESHOLD = 55;

const MSG_ACCOUNT_FOUND = 'Account Found. Please proceed with account verification.';
const MSG_ACCOUNT_NOT_FOUND = 'Account Not Found. Please check your information and try again.';
const MSG_ID_NOT_EXIST = 'Account not found. ID does not exist.';
const MSG_BRIGHTER_AREA_CAUTION =
  'Caution: The area is too dark or unclear. Please move to a brighter area.';

const TEACHER_LOGIN_LIST_KEYS = Array.from(
  new Set([
    ...TEACHER_LIST_KEYS,
    'registered_teachers',
    'teachers',
    'admin_teachers',
    'teachers_list',
    'teacher_accounts',
    'teacher_credentials',
    'users',
    'registered_users',
    'accounts'
  ])
);

const STUDENT_LOGIN_LIST_KEYS = Array.from(
  new Set([
    ...STUDENT_LIST_KEYS,
    'admin_enrolled_students',
    'enrolled_students',
    'registered_students',
    'students_list',
    'students',
    'verified_students',
    'student_verifications',
    'student_accounts',
    'admin_assigned_teacher_students',
    'users',
    'registered_users',
    'accounts'
  ])
);

function normalizeText(val: unknown): string {
  return String(val || '')
    .replace(/^Teacher\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeEmail(val: unknown): string {
  return String(val || '').trim().toLowerCase();
}

function measureFrameBrightness(source: HTMLVideoElement | HTMLCanvasElement | null): number {
  if (!source) return 128;
  if (source instanceof HTMLVideoElement && source.readyState < 2) return 128;

  const sampleW = 64;
  const sampleH = 48;
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 128;

  try {
    ctx.drawImage(source, 0, 0, sampleW, sampleH);
    const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
    let totalLuma = 0;
    const pixelCount = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      totalLuma += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return pixelCount > 0 ? totalLuma / pixelCount : 128;
  } catch {
    return 128;
  }
}

function safeStorageSet(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, value);
  } catch {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') {
        const lightweight = { ...parsed };
        if (typeof lightweight.photoUrl === 'string' && lightweight.photoUrl.startsWith('data:')) {
          lightweight.photoUrl = '';
        }
        if (typeof lightweight.avatar === 'string' && lightweight.avatar.startsWith('data:')) {
          lightweight.avatar = '';
        }
        if (typeof lightweight.photo === 'string' && lightweight.photo.startsWith('data:')) {
          lightweight.photo = '';
        }
        localStorage.setItem(key, JSON.stringify(lightweight));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
}

function getStudentFaceStorageKey(student: any): string {
  const idKey = String(student?.studentCode || student?.id || student?.studentId || '')
    .trim()
    .toLowerCase();
  const nameKey = normalizeText(student?.name || student?.studentName || student?.username);
  return idKey || nameKey;
}

function saveStudentFaceVerification(student: any, faceScanDataUrl: string): void {
  if (typeof window === 'undefined' || !faceScanDataUrl) return;
  const key = getStudentFaceStorageKey(student);
  if (!key) return;

  safeStorageSet(
    `${STUDENT_FACE_VERIFIED_PREFIX}${key}`,
    JSON.stringify({
      studentId: String(student?.id || student?.studentId || '').trim(),
      studentCode: String(student?.studentCode || '').trim(),
      verifiedAt: new Date().toISOString(),
      faceReference: faceScanDataUrl
    })
  );
}

function clearStudentFaceVerification(student: any): void {
  if (typeof window === 'undefined' || !student) return;
  const key = getStudentFaceStorageKey(student);
  if (!key) return;
  try {
    localStorage.removeItem(`${STUDENT_FACE_VERIFIED_PREFIX}${key}`);
  } catch {}
}

function isStudentInPendingFaceVerification(student: any): boolean {
  if (!student || typeof student !== 'object') return false;
  const status = String(
    student?.faceVerificationStatus || student?.faceStatus || student?.verificationStatus || ''
  )
    .trim()
    .toUpperCase();

  if (status === 'PENDING' || status === 'PENDING_FACE_VERIFICATION') {
    return true;
  }

  if (student?.pendingFaceVerification === true) {
    return true;
  }

  return false;
}

function isStudentNeedsFaceEnrollment(student: any): boolean {
  if (!student || typeof student !== 'object') return true;
  const status = String(
    student?.faceVerificationStatus || student?.faceStatus || student?.verificationStatus || ''
  )
    .trim()
    .toUpperCase();

  if (status === 'NOT_REGISTERED' || status === 'RESET_REQUIRED' || student?.faceResetRequired === true) {
    return true;
  }

  if (status === 'VERIFIED' || student?.isVerified === true || student?.faceVerified === true) {
    return false;
  }

  return !hasStudentFaceVerification(student);
}

function hasStudentFaceVerification(student: any): boolean {
  if (typeof window === 'undefined' || !student) return false;
  if (isStudentInPendingFaceVerification(student)) return false;

  const key = getStudentFaceStorageKey(student);
  if (!key) return Boolean(student?.faceVerified || student?.isVerified);

  try {
    return Boolean(localStorage.getItem(`${STUDENT_FACE_VERIFIED_PREFIX}${key}`));
  } catch {
    return Boolean(student?.faceVerified || student?.isVerified);
  }
}

function hasAnyLocalStudentRecords(): boolean {
  if (typeof window === 'undefined') return false;
  for (const key of STUDENT_LOGIN_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.students)
        ? parsed.students
        : Array.isArray(parsed?.users)
        ? parsed.users
        : [];
      const hasStudent = list.some(
        (item: any) =>
          item &&
          typeof item === 'object' &&
          (!item.role || String(item.role).toLowerCase() === 'student')
      );
      if (hasStudent) return true;
    } catch {}
  }
  return false;
}

function findLocalStudentByIdOrName(
  query: string
): { id: string; studentCode: string; name: string } | null {
  if (typeof window === 'undefined') return null;
  const q = normalizeText(query);
  if (!q) return null;

  for (const key of STUDENT_LOGIN_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.students)
        ? parsed.students
        : Array.isArray(parsed?.users)
        ? parsed.users
        : [];

      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        if (item.role && String(item.role).toLowerCase() !== 'student') continue;

        const codes = [item.studentCode, item.studentId, item.id]
          .map((v) => normalizeText(v))
          .filter(Boolean);
        const names = [item.name, item.fullName, item.studentName, item.username]
          .map((v) => normalizeText(v))
          .filter(Boolean);

        if (codes.includes(q) || names.includes(q)) {
          const resolvedId = String(item.id || item.studentId || '').trim();
          const resolvedCode = String(
            item.studentCode || item.studentId || item.id || ''
          ).trim();
          const resolvedName = String(
            item.name || item.fullName || item.studentName || item.username || query
          ).trim();
          return {
            id: resolvedId,
            studentCode: resolvedCode || query.trim(),
            name: resolvedName
          };
        }
      }
    } catch {}
  }

  return null;
}

function resolveLocalTeacherOverridePassword(identifier: string): string | null {
  if (typeof window === 'undefined') return null;
  const q = normalizeText(identifier);
  if (!q) return null;

  try {
    const rawOverrides = localStorage.getItem('teacher_password_overrides');
    if (rawOverrides) {
      const parsed = JSON.parse(rawOverrides);
      if (parsed && typeof parsed === 'object') {
        for (const [key, val] of Object.entries(parsed)) {
          if (normalizeText(key) === q && typeof val === 'string' && val.trim()) {
            return val.trim();
          }
        }
      }
    }
  } catch {}

  for (const listKey of TEACHER_LOGIN_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(listKey);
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
        if (
          (listKey === 'users' || listKey === 'registered_users' || listKey === 'accounts') &&
          item.role &&
          String(item.role).toLowerCase() !== 'teacher'
        ) {
          continue;
        }

        const keys = [item.id, item.username, item.name, item.fullName, item.email]
          .map((v) => normalizeText(v))
          .filter(Boolean);

        if (keys.includes(q) && typeof item.password === 'string' && item.password.trim()) {
          if (item.passwordResetByAdminAt) {
            return item.password.trim();
          }
        }
      }
    } catch {}
  }

  return null;
}

function getAccountPasswordCandidates(userObj: any): string[] {
  if (!userObj || typeof userObj !== 'object') return [];
  const hasAdminReset = Boolean(userObj.passwordResetByAdminAt);
  const passwordUpdated = Boolean(
    userObj.passwordUpdated ||
      userObj.hasUpdatedPassword ||
      userObj.isPasswordUpdated ||
      userObj.newPassword ||
      userObj.updatedPassword
  );

  const rawList =
    hasAdminReset || passwordUpdated
      ? [
          userObj.password,
          userObj.newPassword,
          userObj.updatedPassword,
          userObj.studentPassword
        ]
      : [
          userObj.password,
          userObj.newPassword,
          userObj.pass,
          userObj.studentPassword,
          userObj.defaultPassword
        ];

  return Array.from(
    new Set(
      rawList
        .map((p) => String(p || '').trim())
        .filter((p) => Boolean(p))
    )
  );
}

function applyStudentNewPasswordEverywhere(
  identifiers: Array<string | undefined>,
  newPassword: string
): void {
  if (typeof window === 'undefined') return;
  const cleanNewPwd = String(newPassword || '').trim();
  if (!cleanNewPwd) return;

  const targetKeys = new Set(
    identifiers
      .map((v) => normalizeText(v))
      .filter(Boolean)
  );
  if (targetKeys.size === 0) return;

  const matchesStudent = (st: any): boolean => {
    if (!st || typeof st !== 'object') return false;
    const keys = [
      st.id,
      st.studentId,
      st.studentCode,
      st.name,
      st.fullName,
      st.studentName,
      st.username
    ]
      .map((k) => normalizeText(k))
      .filter(Boolean);
    return keys.some((k) => targetKeys.has(k));
  };

  const rewriteStudentRecord = (st: any) => {
    if (!matchesStudent(st)) return st;

    const updated: any = {
      ...st,
      password: cleanNewPwd,
      newPassword: cleanNewPwd,
      updatedPassword: cleanNewPwd,
      studentPassword: cleanNewPwd,
      passwordUpdated: true,
      hasUpdatedPassword: true,
      isPasswordUpdated: true,
      mustChangePassword: false,
      passwordUpdatedAt: new Date().toISOString()
    };

    delete updated.oldPassword;
    delete updated.previousPassword;
    delete updated.defaultPassword;
    delete updated.tempPassword;
    delete updated.temporaryPassword;
    delete updated.pass;

    return updated;
  };

  for (const key of STUDENT_LOGIN_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);

      if (Array.isArray(parsed)) {
        safeStorageSet(key, JSON.stringify(parsed.map(rewriteStudentRecord)));
      } else if (parsed && typeof parsed === 'object') {
        const nextObj: any = { ...parsed };
        if (Array.isArray(nextObj.students)) {
          nextObj.students = nextObj.students.map(rewriteStudentRecord);
        }
        if (Array.isArray(nextObj.users)) {
          nextObj.users = nextObj.users.map(rewriteStudentRecord);
        }
        safeStorageSet(key, JSON.stringify(nextObj));
      }
    } catch {}
  }

  try {
    const rawPassMap = localStorage.getItem('student_password_overrides');
    const passMap = rawPassMap ? JSON.parse(rawPassMap) : {};
    const nextMap = passMap && typeof passMap === 'object' ? { ...passMap } : {};

    for (const idVal of identifiers) {
      const cleanId = String(idVal || '').trim();
      if (cleanId) {
        nextMap[cleanId] = cleanNewPwd;
        nextMap[normalizeText(cleanId)] = cleanNewPwd;
      }
    }
    safeStorageSet('student_password_overrides', JSON.stringify(nextMap));
  } catch {}

  for (const idVal of identifiers) {
    const cleanId = String(idVal || '').trim();
    if (!cleanId) continue;
    safeStorageSet(`student_pass_${cleanId}`, cleanNewPwd);
    safeStorageSet(`student_pass_updated_${cleanId}`, 'true');
  }

  try {
    window.dispatchEvent(new CustomEvent('student-password-updated'));
  } catch {}
}

function findLocalAccountLogin(
  identifier: string,
  enteredPassword: string,
  selectedRole: AuthUser['role']
): any | null {
  if (typeof window === 'undefined') return null;
  const q = normalizeText(identifier);
  const pwd = String(enteredPassword || '').trim();
  if (!q || !pwd) return null;

  const targetKeys =
    selectedRole === 'teacher' ? TEACHER_LOGIN_LIST_KEYS : STUDENT_LOGIN_LIST_KEYS;

  const adminOverridePwd =
    selectedRole === 'teacher' ? resolveLocalTeacherOverridePassword(identifier) : null;

  for (const key of targetKeys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.teachers)
        ? parsed.teachers
        : Array.isArray(parsed?.students)
        ? parsed.students
        : Array.isArray(parsed?.users)
        ? parsed.users
        : [];

      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        if (item.role && String(item.role).toLowerCase() !== selectedRole) continue;

        const keys = [
          item.id,
          item.studentCode,
          item.studentId,
          item.username,
          item.name,
          item.fullName,
          item.studentName,
          item.email
        ]
          .map((v) => normalizeText(v))
          .filter(Boolean);

        if (!keys.includes(q)) continue;

        if (selectedRole === 'teacher') {
          const itemOverride =
            adminOverridePwd ||
            (item.passwordResetByAdminAt && typeof item.password === 'string'
              ? item.password.trim()
              : null);

          if (itemOverride) {
            if (pwd === itemOverride) {
              return { ...item, role: 'teacher', password: itemOverride };
            }
            continue;
          }
        }

        const candidates = getAccountPasswordCandidates(item);
        if (candidates.includes(pwd)) {
          return { ...item, role: selectedRole, password: pwd };
        }
      }
    } catch {}
  }

  if (selectedRole === 'teacher' && adminOverridePwd && pwd === adminOverridePwd) {
    return {
      id: identifier.trim(),
      name: identifier.trim(),
      username: identifier.trim(),
      role: 'teacher',
      password: adminOverridePwd,
      passwordResetByAdminAt: new Date().toISOString()
    };
  }

  return null;
}

function findMatchingLocalTeacherByNameAndEmail(fullName: string, email: string): any | null {
  if (typeof window === 'undefined') return null;
  const targetName = normalizeText(fullName);
  const targetEmail = normalizeEmail(email);
  if (!targetName || !targetEmail) return null;

  for (const listKey of TEACHER_LOGIN_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(listKey);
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
        if (item.role && String(item.role).toLowerCase() !== 'teacher') continue;

        const itemNames = [item.name, item.fullName, item.teacherName]
          .map((n) => normalizeText(n))
          .filter(Boolean);
        const itemEmail = normalizeEmail(item.email || item.teacherEmail);

        if (itemNames.includes(targetName) && itemEmail && itemEmail === targetEmail) {
          return item;
        }
      }
    } catch {}
  }

  return null;
}

export default function LoginPage({ onLoginSuccess, onBackToCheckin }: LoginProps) {
  const [role, setRole] = useState<AuthUser['role']>('teacher');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [lightingCaution, setLightingCaution] = useState('');

  const [mustChangeStudentPw, setMustChangeStudentPw] = useState(false);
  const [pendingAuthPayload, setPendingAuthPayload] = useState<{
    user: any;
    token?: string;
    currentTempPassword: string;
  } | null>(null);
  const [newPersonalPassword, setNewPersonalPassword] = useState('');
  const [confirmPersonalPassword, setConfirmPersonalPassword] = useState('');

  const [isTeacherResetRequest, setIsTeacherResetRequest] = useState(false);
  const [teacherResetFullName, setTeacherResetFullName] = useState('');
  const [teacherResetEmail, setTeacherResetEmail] = useState('');
  const [teacherAccountVerified, setTeacherAccountVerified] = useState(false);
  const [verifiedTeacherRef, setVerifiedTeacherRef] = useState<{
    id?: string;
    username?: string;
  } | null>(null);
  const [teacherResetNote, setTeacherResetNote] = useState('');

  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [forgotStep, setForgotStep] = useState<'lookup' | 'otp_reset' | 'set_new_password'>(
    'lookup'
  );
  const [forgotUsername, setForgotUsername] = useState('');
  const [resolvedStudentCode, setResolvedStudentCode] = useState('');
  const [recoveryVerificationCode, setRecoveryVerificationCode] = useState('');
  const [verifiedOtpId, setVerifiedOtpId] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  const [needsVerification, setNeedsVerification] = useState(false);
  const [pendingFaceMode, setPendingFaceMode] = useState<'ENROLL' | 'PENDING_VERIFY'>('ENROLL');
  const [pendingStudentData, setPendingStudentData] = useState<any>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const brightnessIntervalRef = useRef<number | null>(null);

  const apiFetch = async (endpoint: string, options: RequestInit = {}) => {
    const token = localStorage.getItem('token') || '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>)
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), API_TIMEOUT_MS);

    try {
      const response = await fetch(endpoint, {
        ...options,
        headers,
        signal: controller.signal
      });
      let data: any = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      return { ok: response.ok, status: response.status, data };
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const stopLightingMonitor = useCallback(() => {
    if (brightnessIntervalRef.current !== null) {
      window.clearInterval(brightnessIntervalRef.current);
      brightnessIntervalRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    stopLightingMonitor();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, [stopLightingMonitor]);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startLightingMonitor = useCallback(() => {
    stopLightingMonitor();
    brightnessIntervalRef.current = window.setInterval(() => {
      const videoEl = videoRef.current;
      if (!videoEl || !streamRef.current) return;
      const luma = measureFrameBrightness(videoEl);
      if (luma < LOW_LIGHT_LUMA_THRESHOLD) {
        setLightingCaution(MSG_BRIGHTER_AREA_CAUTION);
      } else {
        setLightingCaution('');
      }
    }, 600);
  }, [stopLightingMonitor]);

  const startCamera = useCallback(async () => {
    setErrorMessage('');
    setLightingCaution('');
    stopCamera();
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false
      });
      streamRef.current = mediaStream;
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
      startLightingMonitor();
    } catch {
      setErrorMessage('Unable to access camera. Please allow camera permissions.');
    }
  }, [stopCamera, startLightingMonitor]);

  useEffect(() => {
    if (needsVerification && !capturedPhoto) {
      startCamera();
    }
  }, [needsVerification, capturedPhoto, startCamera]);

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video) return;

    const liveBrightness = measureFrameBrightness(video);
    if (liveBrightness < LOW_LIGHT_LUMA_THRESHOLD) {
      setLightingCaution(MSG_BRIGHTER_AREA_CAUTION);
      setErrorMessage(MSG_BRIGHTER_AREA_CAUTION);
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 480;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const capturedBrightness = measureFrameBrightness(canvas);
    if (capturedBrightness < LOW_LIGHT_LUMA_THRESHOLD) {
      setLightingCaution(MSG_BRIGHTER_AREA_CAUTION);
      setErrorMessage(MSG_BRIGHTER_AREA_CAUTION);
      return;
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    setLightingCaution('');
    setCapturedPhoto(dataUrl);
    stopCamera();
  };

  const handleRetake = () => {
    setCapturedPhoto(null);
    setErrorMessage('');
    setLightingCaution('');
  };

  const handleCloseForgotModal = () => {
    stopCamera();
    setIsForgotPassword(false);
    setForgotStep('lookup');
    setCapturedPhoto(null);
    setResolvedStudentCode('');
    setRecoveryVerificationCode('');
    setVerifiedOtpId('');
    setNewResetPassword('');
    setConfirmResetPassword('');
    setShowResetPassword(false);
    setErrorMessage('');
    setSuccessMessage('');
    setLightingCaution('');
  };

  const handleCloseFaceVerification = () => {
    stopCamera();
    setNeedsVerification(false);
    setPendingFaceMode('ENROLL');
    setPendingStudentData(null);
    setCapturedPhoto(null);
    setLightingCaution('');
    setErrorMessage('Facial verification cancelled.');
  };

  const handleLookupForgotAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQuery = forgotUsername.trim();
    if (!cleanQuery) {
      setErrorMessage(MSG_ID_NOT_EXIST);
      return;
    }

    const localStudent = findLocalStudentByIdOrName(cleanQuery);
    if (hasAnyLocalStudentRecords() && !localStudent) {
      setErrorMessage(MSG_ID_NOT_EXIST);
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    setVerifiedOtpId('');
    setRecoveryVerificationCode('');

    try {
      const { ok, data } = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({
          identifier: cleanQuery,
          studentCode: cleanQuery,
          name: cleanQuery
        })
      });

      if (ok && data?.success) {
        if (data?.found === false) {
          setErrorMessage(data?.error || MSG_ID_NOT_EXIST);
          return;
        }

        const codeFromServer = String(
          data?.studentCode || localStudent?.studentCode || cleanQuery
        ).trim();
        const resolvedName = String(data?.name || localStudent?.name || cleanQuery).trim();

        upsertStudentRecoveryRequest({
          studentId: String(data?.studentId || localStudent?.id || ''),
          studentCode: codeFromServer,
          studentName: resolvedName,
          requestType: 'otp_reset'
        });

        setResolvedStudentCode(codeFromServer);
        setForgotStep('otp_reset');
        setSuccessMessage(
          data?.message ||
            'Request sent to Admin. Enter the 6-digit OTP from Admin to unlock password change.'
        );
        return;
      }

      if (ok) {
        setErrorMessage(data?.error || MSG_ID_NOT_EXIST);
        return;
      }
    } catch {
      // Fallback to local lookup if server unreachable
    } finally {
      setIsLoading(false);
    }

    if (!localStudent) {
      setErrorMessage(MSG_ID_NOT_EXIST);
      return;
    }

    upsertStudentRecoveryRequest({
      studentId: localStudent.id,
      studentCode: localStudent.studentCode,
      studentName: localStudent.name,
      requestType: 'otp_reset'
    });

    setResolvedStudentCode(localStudent.studentCode || cleanQuery);
    setForgotStep('otp_reset');
    setSuccessMessage(
      'Request sent to Admin. Enter the 6-digit OTP from Admin to unlock password change.'
    );
  };

  const handleVerifyOtpOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCode = (resolvedStudentCode || forgotUsername).trim();
    const cleanOtp = recoveryVerificationCode.replace(/\D/g, '');

    if (!targetCode) {
      setErrorMessage(MSG_ID_NOT_EXIST);
      return;
    }

    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage('Invalid OTP: must be 6 digits only (numbers only, no letters).');
      return;
    }

    const localOtpCheck = verifyStudentRecoveryOtp(targetCode, cleanOtp);
    if (localOtpCheck.reason === 'already_used') {
      setErrorMessage('This one-time verification code has already been used.');
      return;
    }
    if (localOtpCheck.reason === 'expired') {
      setErrorMessage('This 1-week verification code has expired. Request a new code from Admin.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');

    try {
      const { ok, data } = await apiFetch('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          studentCode: targetCode,
          identifier: targetCode,
          code: cleanOtp,
          otp: cleanOtp
        })
      });

      if (ok && data?.success) {
        setVerifiedOtpId(localOtpCheck.request?.id || '');
        setNewResetPassword('');
        setConfirmResetPassword('');
        setShowResetPassword(false);
        setForgotStep('set_new_password');
        setSuccessMessage('OTP verified! You can now set your new password.');
        return;
      }
    } catch {
      // Fallback to local OTP verification
    } finally {
      setIsLoading(false);
    }

    if (!localOtpCheck.valid || !localOtpCheck.request) {
      setErrorMessage('Invalid Student ID or 6-digit verification code.');
      return;
    }

    setVerifiedOtpId(localOtpCheck.request.id);
    setNewResetPassword('');
    setConfirmResetPassword('');
    setShowResetPassword(false);
    setForgotStep('set_new_password');
    setSuccessMessage('OTP verified! You can now set your new password.');
  };

  const handleResetPasswordWithOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCode = (resolvedStudentCode || forgotUsername).trim();
    const cleanOtp = recoveryVerificationCode.replace(/\D/g, '');
    const cleanPwd = newResetPassword.trim();
    const cleanConfirm = confirmResetPassword.trim();

    if (!targetCode) {
      setErrorMessage(MSG_ID_NOT_EXIST);
      return;
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage('Invalid OTP: must be 6 digits only (numbers only).');
      return;
    }
    if (cleanPwd.length < 6) {
      setErrorMessage('New password must be at least 6 characters.');
      return;
    }
    if (cleanPwd !== cleanConfirm) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    const localOtpCheck = verifyStudentRecoveryOtp(targetCode, cleanOtp);
    if (localOtpCheck.reason === 'already_used') {
      setErrorMessage('This one-time verification code has already been used.');
      return;
    }
    if (localOtpCheck.reason === 'expired') {
      setErrorMessage('This 1-week verification code has expired. Request a new code from Admin.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    try {
      const { ok, data } = await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          studentCode: targetCode,
          identifier: targetCode,
          code: cleanOtp,
          otp: cleanOtp,
          newPassword: cleanPwd
        })
      });

      const matchedStudent = findLocalStudentByIdOrName(targetCode);
      const allIdentifiers = [
        targetCode,
        forgotUsername.trim(),
        localOtpCheck.request?.studentId,
        localOtpCheck.request?.studentCode,
        localOtpCheck.request?.studentName,
        matchedStudent?.id,
        matchedStudent?.studentCode,
        matchedStudent?.name
      ];

      if (!ok || !data?.success) {
        if (!localOtpCheck.valid || !localOtpCheck.request) {
          setErrorMessage(
            data?.error || 'Invalid Student ID or 6-digit verification code. Coordinate with Admin.'
          );
          return;
        }
      }

      applyStudentNewPasswordEverywhere(allIdentifiers, cleanPwd);

      if (localOtpCheck.valid && localOtpCheck.request) {
        consumeStudentRecoveryOtp(verifiedOtpId || localOtpCheck.request.id);
      }

      if (capturedPhoto) {
        saveStudentFaceVerification(
          { studentCode: targetCode, name: forgotUsername.trim() },
          capturedPhoto
        );
      }

      setSuccessMessage(
        data?.message ||
          'New password saved and old password removed! You can now sign in with your new password.'
      );
      setRole('student');
      setUsername(targetCode);
      setPassword(cleanPwd);
      handleCloseForgotModal();
    } catch {
      setErrorMessage('Unable to reset password. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCompleteMandatoryPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingAuthPayload) return;

    const cleanNew = newPersonalPassword.trim();
    const cleanConfirm = confirmPersonalPassword.trim();

    if (cleanNew.length < 6) {
      setErrorMessage('New password must be at least 6 characters.');
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setErrorMessage('New password and confirmation do not match.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(pendingAuthPayload.token
            ? { Authorization: `Bearer ${pendingAuthPayload.token}` }
            : {})
        },
        body: JSON.stringify({
          currentPassword: pendingAuthPayload.currentTempPassword,
          newPassword: cleanNew
        })
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data?.success) {
        setErrorMessage(data?.error || 'Failed to update temporary password.');
        return;
      }

      const updatedStudent = {
        ...(data.user || pendingAuthPayload.user),
        mustChangePassword: false,
        passwordUpdated: true,
        password: cleanNew
      };
      const tok = pendingAuthPayload.token;

      applyStudentNewPasswordEverywhere(
        [
          updatedStudent?.id,
          updatedStudent?.studentCode,
          updatedStudent?.name,
          updatedStudent?.username
        ],
        cleanNew
      );

      setMustChangeStudentPw(false);
      setPendingAuthPayload(null);
      setNewPersonalPassword('');
      setConfirmPersonalPassword('');
      setPassword(cleanNew);

      const inPending = isStudentInPendingFaceVerification(updatedStudent);
      const needsEnroll = isStudentNeedsFaceEnrollment(updatedStudent);
      if (inPending || needsEnroll) {
        clearStudentFaceVerification(updatedStudent);
        setPendingFaceMode(inPending ? 'PENDING_VERIFY' : 'ENROLL');
        setPendingStudentData({ user: updatedStudent, token: tok });
        setNeedsVerification(true);
        return;
      }

      completeUserLogin(updatedStudent, tok);
    } catch {
      setErrorMessage('Server error while updating password.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyAndCompleteLogin = async () => {
    if (!capturedPhoto) {
      setErrorMessage('Please capture your face first.');
      return;
    }

    const captureBrightness = measureFrameBrightness(videoRef.current);
    if (streamRef.current && captureBrightness < LOW_LIGHT_LUMA_THRESHOLD) {
      setLightingCaution(MSG_BRIGHTER_AREA_CAUTION);
      setErrorMessage(MSG_BRIGHTER_AREA_CAUTION);
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setLightingCaution('');
    try {
      const stObj = pendingStudentData?.user || pendingStudentData || {};
      const resolvedId = String(stObj.id || stObj.studentId || '').trim();
      const resolvedCode = String(stObj.studentCode || '').trim();
      const resolvedName = String(
        stObj.name || stObj.studentName || stObj.username || username.trim()
      ).trim();

      const studentIdentity = {
        id: resolvedId || resolvedName,
        studentCode: resolvedCode,
        name: resolvedName,
        username: resolvedName
      };

      const isEnroll = pendingFaceMode === 'ENROLL';
      const challengePurpose = isEnroll ? 'ENROLL' : 'LOGIN';
      const challengeRes = await apiFetch('/api/face/challenge', {
        method: 'POST',
        body: JSON.stringify({
          studentId: studentIdentity.id,
          studentCode: resolvedCode,
          purpose: challengePurpose
        })
      });

      if (!challengeRes.ok || !challengeRes.data?.nonce) {
        setErrorMessage(
          challengeRes.data?.error || 'Unable to start facial verification challenge.'
        );
        return;
      }

      const endpoint = isEnroll ? '/api/face/enroll' : '/api/face/verify';
      const verifyPayload = isEnroll
        ? {
            studentId: studentIdentity.id,
            studentCode: resolvedCode,
            nonce: challengeRes.data.nonce,
            photoDataUrl: capturedPhoto
          }
        : {
            studentId: studentIdentity.id,
            studentCode: resolvedCode,
            purpose: 'LOGIN',
            nonce: challengeRes.data.nonce,
            photoDataUrl: capturedPhoto
          };

      const faceRes = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify(verifyPayload)
      });

      if (
        !faceRes.ok ||
        faceRes.data?.success === false ||
        faceRes.data?.verified === false
      ) {
        setErrorMessage(
          faceRes.data?.error ||
            'Facial verification failed. Please ensure your face is clearly visible in a bright area.'
        );
        return;
      }

      saveStudentFaceVerification(studentIdentity, capturedPhoto);

      const existingDisplayPhoto =
        readStudentPhotoGlobal({ id: resolvedId, studentCode: resolvedCode, name: resolvedName }) ||
        stObj.photoUrl ||
        '';

      const clearedUser = {
        ...stObj,
        id: resolvedId || resolvedName,
        studentCode: resolvedCode,
        name: resolvedName,
        username: stObj.username || resolvedName,
        role: 'student',
        isVerified: true,
        faceVerified: true,
        faceVerificationStatus: 'VERIFIED',
        pendingFaceVerification: false,
        faceResetRequired: false,
        photoUrl: existingDisplayPhoto,
        avatar: existingDisplayPhoto
      };

      stopCamera();
      setNeedsVerification(false);
      setPendingFaceMode('ENROLL');
      setPendingStudentData(null);
      setCapturedPhoto(null);
      completeUserLogin(clearedUser, pendingStudentData?.token);
    } catch {
      setErrorMessage('Verification failed. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const recordTeacherCooldown = (key: string) => {
    try {
      const raw = localStorage.getItem(TEACHER_COOLDOWN_STORAGE_KEY);
      const map = raw ? JSON.parse(raw) : {};
      map[normalizeText(key)] = Date.now() + TEACHER_RESET_COOLDOWN_MS;
      safeStorageSet(TEACHER_COOLDOWN_STORAGE_KEY, JSON.stringify(map));
    } catch {}
  };

  const handleVerifyTeacherAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFullName = teacherResetFullName.trim();
    const cleanEmail = teacherResetEmail.trim();

    if (!cleanFullName || !cleanEmail) {
      setErrorMessage(MSG_ACCOUNT_NOT_FOUND);
      setSuccessMessage('');
      setTeacherAccountVerified(false);
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    setTeacherAccountVerified(false);
    setVerifiedTeacherRef(null);

    try {
      const { ok, data } = await apiFetch('/api/auth/verify-teacher-account', {
        method: 'POST',
        body: JSON.stringify({
          fullName: cleanFullName,
          name: cleanFullName,
          email: cleanEmail
        })
      });

      if (ok && data?.success && data?.matched) {
        setTeacherAccountVerified(true);
        setVerifiedTeacherRef({
          id: data.teacherId ? String(data.teacherId) : undefined,
          username: data.username ? String(data.username) : undefined
        });
        setSuccessMessage(MSG_ACCOUNT_FOUND);
        return;
      }

      if (ok || (data && typeof data.matched === 'boolean')) {
        setErrorMessage(MSG_ACCOUNT_NOT_FOUND);
        return;
      }
    } catch {
      // Fall through to local account check
    } finally {
      setIsLoading(false);
    }

    const localMatch = findMatchingLocalTeacherByNameAndEmail(cleanFullName, cleanEmail);
    if (localMatch) {
      setTeacherAccountVerified(true);
      setVerifiedTeacherRef({
        id: localMatch.id ? String(localMatch.id) : undefined,
        username: localMatch.username ? String(localMatch.username) : undefined
      });
      setSuccessMessage(MSG_ACCOUNT_FOUND);
    } else {
      setErrorMessage(MSG_ACCOUNT_NOT_FOUND);
    }
  };

  const handleSubmitTeacherResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherAccountVerified) {
      setErrorMessage(MSG_ACCOUNT_NOT_FOUND);
      return;
    }

    const cleanFullName = teacherResetFullName.trim();
    const cleanEmail = teacherResetEmail.trim();

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');

    const requestPayload = {
      id: `reset_${Date.now()}`,
      teacherId: verifiedTeacherRef?.id || '',
      username: verifiedTeacherRef?.username || cleanFullName,
      fullName: cleanFullName,
      email: cleanEmail,
      role: 'teacher' as const,
      note: teacherResetNote.trim(),
      status: 'pending' as const,
      requestedAt: new Date().toISOString()
    };

    const saveLocalRequestIfNotDuplicate = () => {
      try {
        const existing = JSON.parse(localStorage.getItem(TEACHER_RESET_STORAGE_KEY) || '[]');
        const list = Array.isArray(existing) ? existing : [];
        const hasPending = list.some(
          (item: any) =>
            normalizeText(item?.fullName || item?.username) === normalizeText(cleanFullName) &&
            normalizeEmail(item?.email) === normalizeEmail(cleanEmail) &&
            String(item?.status || 'pending').toLowerCase() === 'pending'
        );
        if (!hasPending) {
          list.unshift(requestPayload);
          safeStorageSet(TEACHER_RESET_STORAGE_KEY, JSON.stringify(list));
        }
      } catch {}
    };

    try {
      const { ok, data } = await apiFetch('/api/auth/teacher-password-reset-request', {
        method: 'POST',
        body: JSON.stringify(requestPayload)
      });

      recordTeacherCooldown(verifiedTeacherRef?.id || cleanEmail);
      saveLocalRequestIfNotDuplicate();

      setIsTeacherResetRequest(false);
      setTeacherAccountVerified(false);
      setVerifiedTeacherRef(null);
      setTeacherResetFullName('');
      setTeacherResetEmail('');
      setTeacherResetNote('');
      setPassword('');
      setSuccessMessage(
        ok && data?.success !== false
          ? 'Verification step recorded. Password reset request sent for Admin approval.'
          : 'Verification step recorded for Admin approval.'
      );
    } catch {
      recordTeacherCooldown(verifiedTeacherRef?.id || cleanEmail);
      saveLocalRequestIfNotDuplicate();

      setIsTeacherResetRequest(false);
      setTeacherAccountVerified(false);
      setVerifiedTeacherRef(null);
      setTeacherResetFullName('');
      setTeacherResetEmail('');
      setTeacherResetNote('');
      setPassword('');
      setSuccessMessage('Verification step recorded for Admin approval.');
    } finally {
      setIsLoading(false);
    }
  };

  function cleanPasswordValue(userObj: any, fallbackPwd: string): string {
    const candidates = getAccountPasswordCandidates(userObj);
    return candidates.includes(fallbackPwd.trim())
      ? fallbackPwd.trim()
      : candidates[0] || fallbackPwd.trim();
  }

  const completeUserLogin = (userObj: any, token?: string) => {
    const isStudent = (userObj.role || role) === 'student';
    const rawPhoto = isStudent
      ? userObj.photoUrl || userObj.avatar || readStudentPhotoGlobal(userObj) || ''
      : userObj.photoUrl || userObj.avatar || userObj.photo || '';
    const resolvedPhoto = typeof rawPhoto === 'string' ? rawPhoto : '';

    const normalizedUser: AuthUser = {
      ...userObj,
      id: String(userObj.id || userObj.studentId || userObj.username || userObj.name || '').trim(),
      studentCode: String(userObj.studentCode || '').trim() || undefined,
      name: String(
        userObj.name || userObj.fullName || userObj.studentName || userObj.username || ''
      ).trim(),
      username: String(
        userObj.username || userObj.name || userObj.fullName || userObj.studentName || ''
      ).trim(),
      role: (userObj.role || role) as AuthUser['role'],
      password: cleanPasswordValue(userObj, password),
      ...(isStudent
        ? {
            faceVerified: hasStudentFaceVerification(userObj) || Boolean(userObj.isVerified),
            photoUrl: resolvedPhoto,
            avatar: resolvedPhoto
          }
        : resolvedPhoto
        ? { photoUrl: resolvedPhoto, avatar: resolvedPhoto }
        : {})
    };

    const storageUser: AuthUser = {
      ...normalizedUser,
      photoUrl:
        typeof normalizedUser.photoUrl === 'string' && normalizedUser.photoUrl.startsWith('data:')
          ? ''
          : normalizedUser.photoUrl,
      avatar:
        typeof normalizedUser.avatar === 'string' && normalizedUser.avatar.startsWith('data:')
          ? ''
          : normalizedUser.avatar
    };

    const serializedUser = JSON.stringify(storageUser);
    safeStorageSet('authUser', serializedUser);
    safeStorageSet('user', serializedUser);
    safeStorageSet('current_user', serializedUser);
    if (token) {
      safeStorageSet('token', token);
    }
    onLoginSuccess(normalizedUser);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIdentifier = username.trim();
    const cleanPassword = password.trim();

    if (!cleanIdentifier || !cleanPassword) {
      setErrorMessage('Please enter both ID/name/username and password.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    setLightingCaution('');

    const adminResetPassword =
      role === 'teacher' ? resolveLocalTeacherOverridePassword(cleanIdentifier) : null;

    try {
      const { ok, data } = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          studentCode: cleanIdentifier,
          username: cleanIdentifier,
          idNumber: cleanIdentifier,
          password: cleanPassword,
          role
        })
      });

      if (ok && data?.success && data?.user) {
        if (data.user.role !== role) {
          setErrorMessage('Access Denied for selected role.');
          return;
        }

        if (role === 'teacher' && adminResetPassword && cleanPassword !== adminResetPassword) {
          setErrorMessage('Invalid ID/username or password');
          return;
        }

        const mustChange =
          data.user.role === 'student' &&
          Boolean(data?.mustChangePassword ?? data?.user?.mustChangePassword);

        if (mustChange) {
          setPendingAuthPayload({
            user: data.user,
            token: data.token,
            currentTempPassword: cleanPassword
          });
          setNewPersonalPassword('');
          setConfirmPersonalPassword('');
          setMustChangeStudentPw(true);
          return;
        }

        if (data.user.role === 'student') {
          const inPending = isStudentInPendingFaceVerification(data.user);
          const needsEnroll = isStudentNeedsFaceEnrollment(data.user);
          if (inPending || needsEnroll) {
            if (inPending || needsEnroll) {
              clearStudentFaceVerification(data.user);
            }
            setPendingFaceMode(inPending ? 'PENDING_VERIFY' : 'ENROLL');
            setPendingStudentData(data);
            setNeedsVerification(true);
            return;
          }
        }

        const finalUser =
          role === 'teacher' && adminResetPassword
            ? { ...data.user, password: adminResetPassword }
            : data.user;

        completeUserLogin(finalUser, data.token);
        return;
      }

      const localMatch = findLocalAccountLogin(cleanIdentifier, cleanPassword, role);
      if (localMatch) {
        if (role === 'teacher' && adminResetPassword && cleanPassword !== adminResetPassword) {
          setErrorMessage('Invalid ID/username or password');
          return;
        }

        if (role === 'student') {
          const inPending = isStudentInPendingFaceVerification(localMatch);
          const needsEnroll = isStudentNeedsFaceEnrollment(localMatch);
          if (inPending || needsEnroll) {
            clearStudentFaceVerification(localMatch);
            setPendingFaceMode(inPending ? 'PENDING_VERIFY' : 'ENROLL');
            setPendingStudentData({ user: localMatch });
            setNeedsVerification(true);
            return;
          }
        }

        completeUserLogin(localMatch);
        return;
      }

      setErrorMessage(
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : typeof data?.message === 'string' && data.message.trim()
          ? data.message.trim()
          : 'Invalid ID/username or password'
      );
    } catch (err: any) {
      const localMatch = findLocalAccountLogin(cleanIdentifier, cleanPassword, role);
      if (localMatch) {
        if (role === 'student') {
          const inPending = isStudentInPendingFaceVerification(localMatch);
          const needsEnroll = isStudentNeedsFaceEnrollment(localMatch);
          if (inPending || needsEnroll) {
            clearStudentFaceVerification(localMatch);
            setPendingFaceMode(inPending ? 'PENDING_VERIFY' : 'ENROLL');
            setPendingStudentData({ user: localMatch });
            setNeedsVerification(true);
            return;
          }
        }
        completeUserLogin(localMatch);
        return;
      }
      if (err?.name === 'AbortError') {
        setErrorMessage('Sign-in timed out. Server is taking too long to respond.');
      } else {
        setErrorMessage('Invalid ID/username or password');
      }
    } finally {
      setIsLoading(false);
    }
  };

  if (mustChangeStudentPw && pendingAuthPayload) {
    return (
      <div className="max-w-md mx-auto bg-white dark:bg-gray-900 rounded-3xl border border-amber-200 dark:border-amber-800/60 p-8 shadow-xl space-y-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setMustChangeStudentPw(false);
              setPendingAuthPayload(null);
              setNewPersonalPassword('');
              setConfirmPersonalPassword('');
              setErrorMessage('');
            }}
            className="flex items-center gap-1 text-xs font-bold text-gray-500 hover:text-indigo-600 transition cursor-pointer"
          >
            <ArrowLeft size={16} /> <span>Back to Sign In</span>
          </button>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[10px] font-mono font-bold uppercase">
            <KeyRound size={12} /> Temporary Password
          </span>
        </div>

        <div className="text-center space-y-1">
          <h2 className="text-xl font-black text-gray-900 dark:text-white">
            Set Your Personal Password
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Update your temporary password before continuing to the student portal.
          </p>
        </div>

        <form onSubmit={handleCompleteMandatoryPasswordChange} className="space-y-4 text-xs">
          <div className="space-y-1">
            <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
              NEW PASSWORD (MIN. 6 CHARACTERS)
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={6}
              value={newPersonalPassword}
              onChange={(e) => setNewPersonalPassword(e.target.value)}
              placeholder="Enter new personal password"
              className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
            />
          </div>

          <div className="space-y-1">
            <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
              CONFIRM NEW PASSWORD
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={6}
              value={confirmPersonalPassword}
              onChange={(e) => setConfirmPersonalPassword(e.target.value)}
              placeholder="Re-enter new personal password"
              className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
            />
          </div>

          {errorMessage && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-300 rounded-2xl font-bold flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 rounded-2xl shadow-lg transition cursor-pointer text-sm disabled:opacity-50"
          >
            {isLoading ? 'Updating Password...' : 'Save & Continue'}
          </button>
        </form>
      </div>
    );
  }

  if (isTeacherResetRequest) {
    return (
      <div className="max-w-md mx-auto bg-white dark:bg-gray-900 rounded-3xl border border-gray-100 dark:border-gray-800 p-8 shadow-xl space-y-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setIsTeacherResetRequest(false);
              setTeacherAccountVerified(false);
              setVerifiedTeacherRef(null);
              setErrorMessage('');
              setSuccessMessage('');
            }}
            className="flex items-center gap-1.5 text-xs font-bold text-gray-500 hover:text-indigo-600 transition cursor-pointer"
          >
            <ArrowLeft size={16} /> <span>Back to Sign In</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300 text-[10px] font-mono font-bold uppercase">
            <KeyRound size={12} /> Account Check
          </span>
        </div>

        <div className="text-center space-y-1">
          <h2 className="text-xl font-black text-gray-900 dark:text-white">
            Teacher Password Recovery
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Enter your registered full name and email address to verify your account.
          </p>
        </div>

        <form onSubmit={handleVerifyTeacherAccount} className="space-y-4 text-xs">
          <div className="space-y-1">
            <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
              TEACHER FULL NAME
            </label>
            <input
              type="text"
              required
              value={teacherResetFullName}
              onChange={(e) => {
                setTeacherResetFullName(e.target.value);
                setTeacherAccountVerified(false);
                setVerifiedTeacherRef(null);
              }}
              placeholder="Enter registered full name"
              className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
            />
          </div>

          <div className="space-y-1">
            <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
              REGISTERED EMAIL ADDRESS
            </label>
            <input
              type="email"
              required
              value={teacherResetEmail}
              onChange={(e) => {
                setTeacherResetEmail(e.target.value);
                setTeacherAccountVerified(false);
                setVerifiedTeacherRef(null);
              }}
              placeholder="Enter registered email address"
              className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
            />
          </div>

          {errorMessage && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200 rounded-2xl font-bold flex items-center gap-2 text-xs">
              <AlertTriangle size={16} className="text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-200 rounded-2xl font-bold flex items-center gap-2 text-xs">
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {!teacherAccountVerified && (
            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 rounded-2xl shadow-lg transition cursor-pointer text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send size={16} />
              <span>{isLoading ? 'Checking Account...' : 'Verify Account'}</span>
            </button>
          )}
        </form>

        {teacherAccountVerified && (
          <form
            onSubmit={handleSubmitTeacherResetRequest}
            className="space-y-3 text-xs pt-2 border-t border-gray-100 dark:border-gray-800"
          >
            <div className="space-y-1">
              <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
                VERIFICATION / RECOVERY NOTE (OPTIONAL)
              </label>
              <input
                type="text"
                value={teacherResetNote}
                onChange={(e) => setTeacherResetNote(e.target.value)}
                placeholder="Additional verification details for review"
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-2xl shadow-lg transition cursor-pointer text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <CheckCircle2 size={16} />
              <span>{isLoading ? 'Submitting...' : 'Continue Verification Step'}</span>
            </button>
          </form>
        )}
      </div>
    );
  }

  if (isForgotPassword) {
    return (
      <div className="max-w-md mx-auto bg-gray-950 text-white rounded-3xl border border-indigo-500/30 p-8 shadow-2xl space-y-6 relative overflow-hidden">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={handleCloseForgotModal}
            className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white transition cursor-pointer"
          >
            <ArrowLeft size={16} /> <span>Back to Sign In</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-400 text-[10px] font-mono font-bold uppercase">
            <KeyRound size={12} /> Student Recovery
          </span>
        </div>

        <div className="text-center space-y-1">
          <h2 className="text-2xl font-black tracking-tight">Recover Student Account</h2>
          <p className="text-xs text-gray-400">
            {forgotStep === 'lookup' &&
              'Enter your ID number or full name to send a request to Admin for a 6-digit one-time OTP (valid for 1 week).'}
            {forgotStep === 'otp_reset' &&
              'Enter the 6-digit OTP (numbers only) from Admin to verify and unlock password change.'}
            {forgotStep === 'set_new_password' &&
              'OTP verified! Set your new password below. Your old password will be permanently replaced.'}
          </p>
        </div>

        {forgotStep === 'lookup' && (
          <form onSubmit={handleLookupForgotAccount} className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <label className="font-bold text-gray-400 uppercase tracking-wider">
                STUDENT ID NUMBER OR FULL NAME
              </label>
              <input
                type="text"
                required
                value={forgotUsername}
                onChange={(e) => {
                  setForgotUsername(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="Enter student ID number or registered full name"
                className="w-full bg-gray-900 border border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            {errorMessage && (
              <div className="p-3 bg-rose-950/60 border border-rose-700/60 text-rose-200 rounded-2xl font-bold flex items-center gap-2">
                <AlertTriangle size={16} className="text-rose-400 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3.5 rounded-2xl shadow-lg transition cursor-pointer text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send size={16} />
              <span>{isLoading ? 'Checking Account...' : 'Check Account & Request OTP'}</span>
            </button>
          </form>
        )}

        {forgotStep === 'otp_reset' && (
          <form onSubmit={handleVerifyOtpOnly} className="space-y-3 text-xs">
            {successMessage && (
              <div className="p-3 bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 rounded-2xl font-bold flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}

            <div className="space-y-1">
              <label className="font-bold text-gray-400 uppercase tracking-wider">
                STUDENT ID NUMBER OR FULL NAME
              </label>
              <input
                type="text"
                required
                value={resolvedStudentCode || forgotUsername}
                onChange={(e) => setResolvedStudentCode(e.target.value)}
                placeholder="Student ID or full name"
                className="w-full bg-gray-900 border border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-gray-400 uppercase tracking-wider">
                6-DIGIT VERIFICATION CODE / OTP (FROM ADMIN)
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                required
                maxLength={6}
                value={recoveryVerificationCode}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (/[^\d]/.test(raw)) {
                    setErrorMessage(
                      'Invalid OTP: digits only (6 numbers). Letters are not allowed.'
                    );
                  } else if (errorMessage) {
                    setErrorMessage('');
                  }
                  setRecoveryVerificationCode(raw.replace(/\D/g, '').slice(0, 6));
                }}
                placeholder="Enter 6-digit OTP (digits only)"
                className="w-full bg-gray-900 border border-gray-700 rounded-2xl px-4 py-3 font-mono font-bold text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            {errorMessage && (
              <div className="p-3 bg-rose-950/60 border border-rose-700/60 text-rose-200 rounded-2xl font-bold flex items-center gap-2">
                <AlertTriangle size={16} className="text-rose-400 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setForgotStep('lookup');
                  setErrorMessage('');
                }}
                className="w-1/3 bg-gray-800 hover:bg-gray-700 text-gray-300 font-bold py-3 rounded-2xl text-xs transition cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={isLoading}
                className="w-2/3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 rounded-2xl text-xs shadow-lg flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 size={16} />
                <span>{isLoading ? 'Verifying...' : 'Verify OTP'}</span>
              </button>
            </div>
          </form>
        )}

        {forgotStep === 'set_new_password' && (
          <form onSubmit={handleResetPasswordWithOtp} className="space-y-3 text-xs">
            {successMessage && (
              <div className="p-3 bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 rounded-2xl font-bold flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}

            <div className="space-y-1">
              <label className="font-bold text-gray-400 uppercase tracking-wider">
                NEW PASSWORD (MIN. 6 CHARACTERS)
              </label>
              <div className="relative">
                <input
                  type={showResetPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newResetPassword}
                  onChange={(e) => setNewResetPassword(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full bg-gray-900 border border-gray-700 rounded-2xl px-4 py-3 pr-11 font-bold text-sm text-white focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowResetPassword((prev) => !prev)}
                  title={showResetPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white cursor-pointer"
                >
                  {showResetPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-gray-400 uppercase tracking-wider">
                CONFIRM NEW PASSWORD
              </label>
              <div className="relative">
                <input
                  type={showResetPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmResetPassword}
                  onChange={(e) => setConfirmResetPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full bg-gray-900 border border-gray-700 rounded-2xl px-4 py-3 pr-11 font-bold text-sm text-white focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowResetPassword((prev) => !prev)}
                  title={showResetPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white cursor-pointer"
                >
                  {showResetPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {errorMessage && (
              <div className="p-3 bg-rose-950/60 border border-rose-700/60 text-rose-200 rounded-2xl font-bold flex items-center gap-2">
                <AlertTriangle size={16} className="text-rose-400 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3.5 rounded-2xl text-xs shadow-lg flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 size={16} />
              <span>{isLoading ? 'Saving Password...' : 'Save New Password'}</span>
            </button>
          </form>
        )}
      </div>
    );
  }

  if (needsVerification) {
    return (
      <div className="max-w-lg mx-auto bg-gray-950 text-white rounded-3xl border border-emerald-500/30 p-8 shadow-2xl space-y-6 text-center relative overflow-hidden">
        <div className="flex items-center justify-between relative z-10">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-400 text-xs font-mono font-bold tracking-widest uppercase">
            <Shield size={14} />{' '}
            {pendingFaceMode === 'PENDING_VERIFY'
              ? 'Pending Face Verification'
              : 'Biometric Security Required'}
          </span>
          <button
            type="button"
            onClick={handleCloseFaceVerification}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gray-900 hover:bg-gray-800 text-gray-300 border border-gray-700 text-xs font-bold transition cursor-pointer"
          >
            <X size={15} /> <span>Close</span>
          </button>
        </div>

        <div className="space-y-2 relative z-10">
          <h2 className="text-2xl font-black tracking-tight text-white">
            {pendingFaceMode === 'PENDING_VERIFY'
              ? 'Facial Verification Required'
              : 'First-Time Facial Identity Lock'}
          </h2>
          <p className="text-xs text-gray-400">
            {pendingFaceMode === 'PENDING_VERIFY'
              ? 'Your account requires facial verification. Complete camera verification in a bright area to continue.'
              : 'Position your face clearly inside the circle in a well-lit area. Dark or unclear scans will show a caution.'}
          </p>
        </div>

        {lightingCaution && (
          <div className="p-3 bg-amber-500/15 border border-amber-400/40 text-amber-200 rounded-2xl font-bold text-xs flex items-center justify-center gap-2 relative z-10">
            <Sun size={16} className="text-amber-300 shrink-0" />
            <span>{lightingCaution}</span>
          </div>
        )}

        <div className="flex flex-col items-center justify-center py-1 relative z-10">
          <div className="relative w-60 h-60 sm:w-72 sm:h-72 rounded-full overflow-hidden bg-black flex items-center justify-center border-4 border-emerald-400/80 shadow-[0_0_35px_rgba(16,185,129,0.3)]">
            {capturedPhoto ? (
              <img
                src={capturedPhoto}
                alt="Captured Face"
                className="w-full h-full object-cover"
              />
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover transform -scale-x-100"
              />
            )}
          </div>
        </div>

        {errorMessage && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-400 rounded-2xl font-bold text-xs relative z-10">
            {errorMessage}
          </div>
        )}

        <div className="flex gap-3 relative z-10">
          {capturedPhoto ? (
            <>
              <button
                type="button"
                onClick={handleRetake}
                className="w-1/2 bg-gray-900 hover:bg-gray-800 text-gray-300 border border-gray-700 font-bold py-3.5 rounded-2xl text-xs flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <RefreshCw size={14} /> Retake Scan
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={handleVerifyAndCompleteLogin}
                className="w-1/2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3.5 rounded-2xl text-xs shadow-lg flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 size={16} /> {isLoading ? 'Verifying...' : 'Verify & Enter'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleCapturePhoto}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-4 rounded-2xl text-xs shadow-lg flex items-center justify-center gap-2 transition cursor-pointer uppercase tracking-wider"
            >
              <Camera size={18} /> Capture Biometric Face
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleCloseFaceVerification}
          className="w-full bg-gray-900 hover:bg-gray-800 text-gray-300 border border-gray-700 font-bold py-3 rounded-2xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer relative z-10"
        >
          <X size={15} /> <span>Cancel</span>
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto bg-white dark:bg-gray-900 rounded-3xl border border-gray-100 dark:border-gray-800 p-8 shadow-xl space-y-6">
      <div className="flex items-center justify-between">
        <button
          onClick={onBackToCheckin}
          className="flex items-center gap-1 text-xs font-bold text-gray-500 hover:text-indigo-600 transition cursor-pointer"
        >
          <ArrowLeft size={16} /> <span>Back to Check-In</span>
        </button>
        <span className="text-xs font-mono bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded-full font-bold">
          Secure Portal
        </span>
      </div>

      <div className="text-center space-y-1">
        <h2 className="text-2xl font-black text-gray-900 dark:text-white">Sign In</h2>
      </div>

      <div className="grid grid-cols-3 gap-1.5 bg-gray-100 dark:bg-gray-800 p-1.5 rounded-2xl">
        <button
          type="button"
          onClick={() => {
            setRole('teacher');
            setErrorMessage('');
            setSuccessMessage('');
          }}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
            role === 'teacher'
              ? 'bg-white dark:bg-gray-700 text-indigo-600 shadow-sm'
              : 'text-gray-500'
          }`}
        >
          <UserCheck size={16} />
          <span>Teacher</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setRole('student');
            setErrorMessage('');
            setSuccessMessage('');
          }}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
            role === 'student'
              ? 'bg-white dark:bg-gray-700 text-indigo-600 shadow-sm'
              : 'text-gray-500'
          }`}
        >
          <GraduationCap size={16} />
          <span>Student</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setRole('admin');
            setErrorMessage('');
            setSuccessMessage('');
          }}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
            role === 'admin'
              ? 'bg-white dark:bg-gray-700 text-indigo-600 shadow-sm'
              : 'text-gray-500'
          }`}
        >
          <Shield size={16} />
          <span>Admin</span>
        </button>
      </div>

      <form onSubmit={handleLogin} className="space-y-4 text-xs">
        <div className="space-y-1">
          <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
            {role === 'student' ? 'STUDENT ID NUMBER OR FULL NAME' : 'USERNAME'}
          </label>
          <input
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={
              role === 'student'
                ? 'Enter student ID number or registered full name'
                : 'Enter username'
            }
            className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label className="font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
              PASSWORD
            </label>
            {role === 'student' && (
              <button
                type="button"
                onClick={() => {
                  const currentVal = username.trim();
                  setForgotUsername(currentVal);
                  setResolvedStudentCode(currentVal);
                  setForgotStep('lookup');
                  setErrorMessage('');
                  setSuccessMessage('');
                  setIsForgotPassword(true);
                }}
                className="text-indigo-500 hover:text-indigo-400 font-bold cursor-pointer"
              >
                Forgot Password?
              </button>
            )}
            {role === 'teacher' && (
              <button
                type="button"
                onClick={() => {
                  setTeacherResetFullName(username.trim());
                  setTeacherResetEmail('');
                  setTeacherAccountVerified(false);
                  setVerifiedTeacherRef(null);
                  setErrorMessage('');
                  setSuccessMessage('');
                  setIsTeacherResetRequest(true);
                }}
                className="text-indigo-500 hover:text-indigo-400 font-bold cursor-pointer"
              >
                Forgot Password?
              </button>
            )}
          </div>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 pr-11 font-bold text-sm text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        {successMessage && (
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 rounded-2xl font-bold flex items-center gap-2">
            <CheckCircle2 size={16} className="shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-300 rounded-2xl font-bold flex items-center gap-2">
            <AlertTriangle size={16} className="shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isLoading}
          className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 rounded-2xl shadow-lg transition cursor-pointer text-sm disabled:opacity-50"
        >
          {isLoading ? 'Signing In...' : 'Sign In'}
        </button>
      </form>
    </div>
  );
}