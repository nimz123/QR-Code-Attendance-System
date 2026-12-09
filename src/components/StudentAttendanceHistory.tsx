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
  Printer,
  QrCode
} from 'lucide-react';
import CheckInQrModal from './CheckInQrModal';
import { cleanPhotoUrl, compressImageFile } from './photoSync';
import { apiFetch } from '../lib/api';
import { localDate, formatTime } from '../lib/dates';
import { useServerRefresh } from '../hooks/useServerRefresh';

interface StudentAttendanceHistoryProps {
  studentName: string;
  onLogOut: () => void;
}

type AttendanceStatusType =
  | 'Present'
  | 'Late'
  | 'Absent'
  | 'Pending Approval'
  | 'No Class'
  | 'Time Out';

interface AttendanceRecord {
  id: string;
  classId: string | null;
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
  timeIn?: string;
  timeOut?: string;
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
  roomName: string;
}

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

// With several subjects in a day, the calendar shows the one that needs attention
const WORST_FIRST: AttendanceStatusType[] = ['Absent', 'Late', 'Pending Approval', 'Present'];

// A note counts as new again when the teacher changes its text
function noteKey(note: TeacherCalendarNote): string {
  return `${note.id}:${note.note}`;
}

export default function StudentAttendanceHistory({
  studentName,
  onLogOut
}: StudentAttendanceHistoryProps) {
  const [allRecords, setRecords] = useState<AttendanceRecord[]>([]);
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [isQrOpen, setIsQrOpen] = useState(false);
  const [calendarNotes, setCalendarNotes] = useState<TeacherCalendarNote[]>([]);
  const [openedNoteIds, setOpenedNoteIds] = useState<string[]>([]);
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
    return localDate(todayDate);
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
  const [currentPassword, setCurrentPassword] = useState('');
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
          nextSet.add(noteKey(n));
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

  // Everything on this screen comes from the server
  const fetchHistory = async () => {
    const [me, history] = await Promise.all([
      apiFetch('/api/auth/me'),
      apiFetch('/api/student/records')
    ]);
    setLoading(false);
    if (!me.ok || !history.ok || !history.data?.success) {
      setError(
        (me.ok ? history.data?.error : me.data?.error) || 'Could not load your attendance.'
      );
      return;
    }
    setError('');
    setCurrentPhotoUrl(cleanPhotoUrl(history.data.studentPhotoUrl));
    setAssignedTeachers(
      me.data.assignedTeachers.map((t: any) => ({
        id: t.id,
        name: t.name,
        email: t.email,
        avatar: cleanPhotoUrl(t.photoUrl),
        sectionName: t.sectionName,
        subjectName: t.subjectName,
        roomName: t.roomName
      }))
    );
    setCalendarNotes(
      [...history.data.notes].sort((a: TeacherCalendarNote, b: TeacherCalendarNote) =>
        b.date.localeCompare(a.date)
      )
    );
    applyMergedRecordsWithPopup(history.data.records);
  };

  useServerRefresh(fetchHistory);

  const subjectOptions = useMemo(
    () => [...new Set(allRecords.map((r) => r.subject || ''))].filter(Boolean).sort(),
    [allRecords]
  );
  const records = useMemo(
    () => allRecords.filter((r) => subjectFilter === 'ALL' || r.subject === subjectFilter),
    [allRecords, subjectFilter]
  );

  const recordsByDate = useMemo(() => {
    const map: Record<string, AttendanceRecord[]> = {};
    records.forEach((r) => (map[r.date] ||= []).push(r));
    return map;
  }, [records]);

  // The Time In decides, not the Time Out
  const dayStatus = (dateStr: string) =>
    WORST_FIRST.find((status) =>
      recordsByDate[dateStr]?.some((r) => r.type === 'In' && r.status === status)
    );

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
        if (item.type === 'Out') return acc; // one count per attendance, not per scan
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

  const selectedDayRecords = (selectedDateStr && recordsByDate[selectedDateStr]) || [];
  const selectedDayNotes = selectedDateStr ? notesByDate[selectedDateStr] || [] : [];

  const getStatusBadgeClasses = (status?: AttendanceStatusType) => {
    switch (status) {
      case 'Present':
        return 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40';
      case 'Late':
      case 'Pending Approval':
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
        setNewPhotoUrl(await compressImageFile(file, 320, 0.8));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveSecurityAndProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    setSuccessMsg('');

    const password = newPassword.trim();
    if (!newPhotoUrl && !password) {
      setModalError('Choose a photo or enter a new password.');
      return;
    }
    if (password && password.length < 6) {
      setModalError('New password must be at least 6 characters.');
      return;
    }
    if (password && password !== confirmPassword.trim()) {
      setModalError('Passwords do not match.');
      return;
    }

    setIsSavingSecurity(true);
    const saved: string[] = [];
    const problems: string[] = [];
    if (password) {
      const { ok, data } = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: currentPassword.trim(), newPassword: password })
      });
      if (ok && data?.success) {
        saved.push('Password changed.');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        problems.push(data?.error || 'The password was not changed.');
      }
    }
    if (newPhotoUrl) {
      const { ok, data } = await apiFetch('/api/student/profile', {
        method: 'PUT',
        body: JSON.stringify({ photoUrl: newPhotoUrl })
      });
      if (ok && data?.success) {
        saved.push('Photo updated.');
        setCurrentPhotoUrl(cleanPhotoUrl(data.photoUrl));
        setNewPhotoUrl('');
      } else {
        problems.push(data?.error || 'The photo was not saved.');
      }
    }
    setIsSavingSecurity(false);
    setSuccessMsg(saved.join(' '));
    setModalError(problems.join(' '));
  };

  const hasAssignedTeachers = assignedTeachers.length > 0;

  // One row for each class and day, with its Time In and Time Out
  const printableRows = useMemo<PrintableLogRow[]>(() => {
    const rows = new Map<string, PrintableLogRow>();
    records.forEach((rec) => {
      const key = `${rec.date}::${rec.classId || `${rec.subject}::${rec.teacherName}`}`;
      const row = rows.get(key) || {
        key,
        teacher: rec.teacherName || '--',
        subject: rec.subject || '--',
        section: rec.sectionName || '--',
        date: rec.date,
        timeIn: '--',
        timeOut: '--',
        status: rec.status
      };
      if (rec.type === 'Out') {
        row.timeOut = rec.time || '--';
      } else {
        row.timeIn = rec.time || '--';
        row.status = rec.status;
      }
      rows.set(key, row);
    });
    return Array.from(rows.values());
  }, [records]);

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
                  <td className="py-2 px-2.5 text-black">{formatTime(row.timeIn)}</td>
                  <td className="py-2 px-2.5 text-black">{formatTime(row.timeOut)}</td>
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
                Time: {formatTime(attendancePopup.time || attendancePopup.timeIn) || 'Recorded'}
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
              onClick={() => setIsQrOpen(true)}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-2xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <QrCode size={14} />
              <span>My Check-in QR</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setNewPhotoUrl('');
                setCurrentPassword('');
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
                const displaySubject = teacher.subjectName || 'None';
                const displaySection = teacher.sectionName || 'None';

                const safeTeacherAvatar =
                  teacher.avatar;

                const teacherNotes = calendarNotes.filter((n) => {
                  const nId = cleanDisplayText(n.teacherId).toLowerCase();
                  const nName = normalizeCompareName(n.teacherName);
                  const tId = cleanDisplayText(teacher.id).toLowerCase();
                  const tName = normalizeCompareName(teacher.name);
                  return (tId && nId && tId === nId) || (tName && nName && tName === nName);
                });

                const unreadTeacherNotes = teacherNotes.filter(
                  (n) => !openedNoteIds.includes(noteKey(n))
                );

                return (
                  <div
                    key={teacher.id || index}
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
              {subjectOptions.length > 1 && (
                <select
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                  aria-label="Subject"
                  className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-3 py-2 text-xs font-bold text-gray-900 dark:text-white cursor-pointer"
                >
                  <option value="ALL">All subjects</option>
                  {subjectOptions.map((subject) => (
                    <option key={subject} value={subject}>
                      {subject}
                    </option>
                  ))}
                </select>
              )}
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
                  const status = dayStatus(cell.dateStr);
                  const dayNotes = notesByDate[cell.dateStr] || [];
                  const isSelected = selectedDateStr === cell.dateStr;
                  const isToday = cell.dateStr === todayDateStr;

                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      onClick={() => handleSelectCalendarDate(cell.dateStr!)}
                      className={`h-16 rounded-2xl border p-2 flex flex-col justify-between text-left transition cursor-pointer ${getStatusBadgeClasses(
                        status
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
                        {status
                          ? status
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

                  {selectedDayRecords.map((rec) => (
                    <p key={rec.id} className="text-xs text-gray-700 dark:text-gray-200">
                      <strong>{rec.subject || 'No subject'}</strong> • Time {rec.type}:{' '}
                      <strong>{formatTime(rec.time) || '--'}</strong>
                      {rec.type === 'In' && (
                        <>
                          {' '}
                          • <strong>{rec.status}</strong>
                        </>
                      )}
                    </p>
                  ))}
                  {selectedDayRecords.length === 0 && (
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
                          className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200"
                        >
                          <span className="font-bold">
                            {n.teacherName || 'Teacher'}
                            {n.subject ? ` (${n.subject})` : ''}:{' '}
                          </span>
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
                          <td className="py-3 text-gray-600 dark:text-gray-300">{formatTime(row.timeIn)}</td>
                          <td className="py-3 text-gray-600 dark:text-gray-300">{formatTime(row.timeOut)}</td>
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

      {isQrOpen && <CheckInQrModal studentName={studentName} onClose={() => setIsQrOpen(false)} />}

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
              {selectedTeacherModal.avatar ? (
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
                    No notes from this teacher.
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
                        <span>Date: {n.date}</span>
                        {n.timeIn && (
                          <span>
                            {formatTime(n.timeIn)} - {formatTime(n.timeOut)}
                          </span>
                        )}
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
                  <span>{newPhotoUrl ? 'Photo chosen (Save Changes to keep it)' : 'Choose Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleProfilePhotoChange}
                    className="hidden"
                  />
                </label>
              </div>

              <div>
                <label className="text-slate-400 font-bold block mb-1">
                  Current Password (needed to change it)
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white"
                />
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