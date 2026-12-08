import { studentPhoto } from '../photoSync';

export interface TeacherResetRequest {
  id: string;
  teacherId: string;
  username: string;
  name: string;
  email?: string;
  note?: string;
  status: 'PENDING' | 'DONE' | 'REJECTED';
}

export interface TeacherClassDay {
  teacherId: string;
  date: string;
  status: 'present' | 'no-class';
}

export interface TeacherAccount {
  id: string;
  name: string;
  fullName?: string;
  username?: string;
  email?: string;
  photo?: string;
}

export interface SubjectEntry {
  id: string;
  name: string;
  teacherIds: string[];
}

export interface SectionEntry {
  id: string;
  name: string;
}

// One subject of one section, with its teacher
export interface ClassEntry {
  id: string;
  sectionId: string;
  section: SectionEntry;
  subject: { id: string; name: string } | null;
  teacherId: string | null;
  room?: string;
  startTime?: string;
  endTime?: string;
}

export type AttendanceMark = 'present' | 'late' | 'absent' | 'no-class';

export interface StudentEntry {
  id: string;
  name?: string;
  username?: string;
  email?: string;
  passwordStatus?: 'Temporary' | 'Changed';
  temporaryPassword?: string;
  photoUrl?: string;
  isVerified?: boolean;
  sectionId: string | null;
  section: SectionEntry | null;
  classIds: string[];
}

export interface AdminDashboardProps {
  onLogout?: () => void;
  onLogOut?: () => void;
}

export type InspectedProfile =
  | { kind: 'student'; data: StudentEntry }
  | { kind: 'teacher'; data: TeacherAccount }
  | null;

export function normalizeNameStrict(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function getNameAndSurnameParts(fullName: unknown): { firstPart: string; surname: string } {
  const tokens = normalizeNameStrict(fullName).split(' ').filter(Boolean);
  if (tokens.length <= 1) {
    return { firstPart: tokens[0] || '', surname: '' };
  }
  return {
    firstPart: tokens.slice(0, -1).join(' '),
    surname: tokens[tokens.length - 1]
  };
}

export function isSameNameAndSurname(nameA: unknown, nameB: unknown): boolean {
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

export function validateStrictStudentNameSurname(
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

export function verifiedStudentPhoto(st?: StudentEntry | null): string {
  return st?.isVerified ? studentPhoto(st) : '';
}

export function formatDateKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

export function normalizeAttendanceStatus(rawStatus: any): AttendanceMark | null {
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
