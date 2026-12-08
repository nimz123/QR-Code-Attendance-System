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
import { studentPhoto, teacherPhoto } from './photoSync';

export interface AuthUser {
  id: string;
  studentCode?: string;
  name: string;
  username?: string;
  email?: string;
  role: 'teacher' | 'student' | 'admin';
  photoUrl?: string;
  avatar?: string;
  isVerified?: boolean;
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
}

const API_TIMEOUT_MS = 6500;
const LOW_LIGHT_LUMA_THRESHOLD = 55;

const MSG_ACCOUNT_FOUND = 'Account Found. Please proceed with account verification.';
const MSG_ACCOUNT_NOT_FOUND = 'Account Not Found. Please check your information and try again.';
const MSG_ID_NOT_EXIST = 'Account not found. ID does not exist.';
const MSG_NO_CONNECTION = 'Could not reach the server. Nothing was saved. Please try again.';
const MSG_BRIGHTER_AREA_CAUTION =
  'Caution: The area is too dark or unclear. Please move to a brighter area.';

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

// Students take one photo at their first sign-in; the server remembers that it was done
function needsFirstPhoto(student: any): boolean {
  return student?.role === 'student' && !student.isVerified;
}

export default function LoginPage({ onLoginSuccess }: LoginProps) {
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
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  const [needsVerification, setNeedsVerification] = useState(false);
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
    if (token && !headers['Authorization']) headers['Authorization'] = `Bearer ${token}`;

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
    setNewResetPassword('');
    setConfirmResetPassword('');
    setShowResetPassword(false);
    setErrorMessage('');
    setSuccessMessage('');
    setLightingCaution('');
  };

  const handleClosePhotoStep = () => {
    stopCamera();
    setNeedsVerification(false);
    setPendingStudentData(null);
    setCapturedPhoto(null);
    setLightingCaution('');
    setErrorMessage('Photo cancelled. You need one photo to continue.');
  };

  const handleLookupForgotAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const identifier = forgotUsername.trim();
    if (!identifier) {
      setErrorMessage(MSG_ID_NOT_EXIST);
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    setRecoveryVerificationCode('');
    try {
      const { ok, data } = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier })
      });
      if (!ok || !data?.success) {
        setErrorMessage(data?.error || 'The request was not sent. Please try again.');
        return;
      }
      setResolvedStudentCode(identifier);
      setForgotStep('otp_reset');
      setSuccessMessage(data.message);
    } catch {
      setErrorMessage(MSG_NO_CONNECTION);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtpOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = recoveryVerificationCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(code)) {
      setErrorMessage('Invalid OTP: must be 6 digits only (numbers only, no letters).');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    try {
      const { ok, data } = await apiFetch('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ studentCode: (resolvedStudentCode || forgotUsername).trim(), code })
      });
      if (!ok || !data?.success) {
        setErrorMessage(data?.error || 'The code could not be checked. Please try again.');
        return;
      }
      setNewResetPassword('');
      setConfirmResetPassword('');
      setShowResetPassword(false);
      setForgotStep('set_new_password');
      setSuccessMessage('OTP verified! You can now set your new password.');
    } catch {
      setErrorMessage(MSG_NO_CONNECTION);
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetPasswordWithOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const studentCode = (resolvedStudentCode || forgotUsername).trim();
    const newPassword = newResetPassword.trim();
    if (newPassword.length < 6) {
      setErrorMessage('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmResetPassword.trim()) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    try {
      const { ok, data } = await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          studentCode,
          code: recoveryVerificationCode.replace(/\D/g, ''),
          newPassword
        })
      });
      if (!ok || !data?.success) {
        setErrorMessage(data?.error || 'The password was not changed. Please try again.');
        return;
      }
      handleCloseForgotModal();
      setRole('student');
      setUsername(studentCode);
      setPassword('');
      setSuccessMessage(data.message);
    } catch {
      setErrorMessage(MSG_NO_CONNECTION);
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

      const updatedStudent = data.user || pendingAuthPayload.user;
      const token = pendingAuthPayload.token;

      setMustChangeStudentPw(false);
      setPendingAuthPayload(null);
      setNewPersonalPassword('');
      setConfirmPersonalPassword('');
      setPassword('');

      if (needsFirstPhoto(updatedStudent)) {
        setPendingStudentData({ user: updatedStudent, token });
        setNeedsVerification(true);
        return;
      }

      completeUserLogin(updatedStudent, token);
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
      const { ok, data } = await apiFetch('/api/student/profile', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${pendingStudentData?.token}` },
        body: JSON.stringify({ photoUrl: capturedPhoto })
      });
      if (!ok || !data?.success) {
        setErrorMessage(data?.error || 'Your photo was not saved. Please try again.');
        return;
      }

      const { user, token } = pendingStudentData;
      stopCamera();
      setNeedsVerification(false);
      setPendingStudentData(null);
      setCapturedPhoto(null);
      completeUserLogin({ ...user, isVerified: true, photoUrl: data.photoUrl }, token);
    } catch {
      setErrorMessage('Verification failed. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyTeacherAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    setTeacherAccountVerified(false);
    try {
      const { ok, data } = await apiFetch('/api/auth/verify-teacher-account', {
        method: 'POST',
        body: JSON.stringify({
          fullName: teacherResetFullName.trim(),
          email: teacherResetEmail.trim()
        })
      });
      if (!ok || !data?.matched) {
        setErrorMessage(data?.error || MSG_ACCOUNT_NOT_FOUND);
        return;
      }
      setTeacherAccountVerified(true);
      setSuccessMessage(MSG_ACCOUNT_FOUND);
    } catch {
      setErrorMessage(MSG_NO_CONNECTION);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitTeacherResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherAccountVerified) {
      setErrorMessage(MSG_ACCOUNT_NOT_FOUND);
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    try {
      const { ok, data } = await apiFetch('/api/auth/teacher-password-reset-request', {
        method: 'POST',
        body: JSON.stringify({
          fullName: teacherResetFullName.trim(),
          email: teacherResetEmail.trim(),
          note: teacherResetNote.trim()
        })
      });
      if (!ok || !data?.success) {
        setErrorMessage(data?.error || 'The request was not sent. Please try again.');
        return;
      }
      setIsTeacherResetRequest(false);
      setTeacherAccountVerified(false);
      setTeacherResetFullName('');
      setTeacherResetEmail('');
      setTeacherResetNote('');
      setPassword('');
      setSuccessMessage(data.message);
    } catch {
      setErrorMessage(MSG_NO_CONNECTION);
    } finally {
      setIsLoading(false);
    }
  };

  const completeUserLogin = (user: any, token: string) => {
    localStorage.setItem('token', token);
    const photoUrl = user.role === 'teacher' ? teacherPhoto(user) : studentPhoto(user);
    onLoginSuccess({ ...user, photoUrl });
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

        if (needsFirstPhoto(data.user)) {
          setPendingStudentData(data);
          setNeedsVerification(true);
          return;
        }

        completeUserLogin(data.user, data.token);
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
      if (err?.name === 'AbortError') {
        setErrorMessage('Sign-in timed out. Server is taking too long to respond.');
      } else {
        setErrorMessage('Could not reach the server. Please try again.');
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
              'Enter your ID number or full name to send a request to Admin for a 6-digit one-time OTP. The code works for 15 minutes after the Admin gives it to you.'}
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
            Photo Required
          </span>
          <button
            type="button"
            onClick={handleClosePhotoStep}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gray-900 hover:bg-gray-800 text-gray-300 border border-gray-700 text-xs font-bold transition cursor-pointer"
          >
            <X size={15} /> <span>Close</span>
          </button>
        </div>

        <div className="space-y-2 relative z-10">
          <h2 className="text-2xl font-black tracking-tight text-white">
            Take Your Profile Photo
          </h2>
          <p className="text-xs text-gray-400">
            Your teacher compares it with your check-in photos. Keep your face inside the circle, in a
            well-lit area.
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
                <RefreshCw size={14} /> Retake Photo
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={handleVerifyAndCompleteLogin}
                className="w-1/2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3.5 rounded-2xl text-xs shadow-lg flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 size={16} /> {isLoading ? 'Saving...' : 'Save & Enter'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleCapturePhoto}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-4 rounded-2xl text-xs shadow-lg flex items-center justify-center gap-2 transition cursor-pointer uppercase tracking-wider"
            >
              <Camera size={18} /> Take Photo
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleClosePhotoStep}
          className="w-full bg-gray-900 hover:bg-gray-800 text-gray-300 border border-gray-700 font-bold py-3 rounded-2xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer relative z-10"
        >
          <X size={15} /> <span>Cancel</span>
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto bg-white dark:bg-gray-900 rounded-3xl border border-gray-100 dark:border-gray-800 p-8 shadow-xl space-y-6">
      <div className="flex justify-end">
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