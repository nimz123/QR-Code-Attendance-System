import React, { useState } from 'react';
import {
  TeacherAccount,
  SubjectEntry,
  SectionEntry,
  ClassEntry,
  StudentEntry,
  TeacherClassDay,
  InspectedProfile,
  TeacherResetRequest,
  validateStrictStudentNameSurname,
  AdminDashboardProps
} from './shared';
import { StudentRecoveryRequest, findRequestForStudent } from '../StudentRecoveryBadge';
import { apiFetch } from '../../lib/api';
import { useServerRefresh } from '../../hooks/useServerRefresh';

// All data and actions of the screen; the components next to this file only show them
export function useAdminDashboard({ onLogout, onLogOut }: AdminDashboardProps) {
  const [flowStep, setFlowStep] = useState<1 | 2 | 3 | 4>(1);

  const [teachers, setTeachers] = useState<TeacherAccount[]>([]);
  const [subjects, setSubjects] = useState<SubjectEntry[]>([]);
  const [sections, setSections] = useState<SectionEntry[]>([]);
  const [classes, setClasses] = useState<ClassEntry[]>([]);
  const [students, setStudents] = useState<StudentEntry[]>([]);
  const [classDays, setClassDays] = useState<TeacherClassDay[]>([]);
  const [loadError, setLoadError] = useState('');

  const [studentRecoveryRequests, setStudentRecoveryRequests] = useState<StudentRecoveryRequest[]>(
    []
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
  const [pickedSubjects, setPickedSubjects] = useState<string[]>([]);

  // Step 3: Create Student Verification
  const [newStudentName, setNewStudentName] = useState('');
  const [newStudentEmail, setNewStudentEmail] = useState('');
  const [enrolledStudentSearch, setEnrolledStudentSearch] = useState('');

  // Step 4: put a student in a section
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [assignStudentSearch, setAssignStudentSearch] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('');

  const [inspectedProfile, setInspectedProfile] = useState<InspectedProfile>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [resetRequests, setResetRequests] = useState<TeacherResetRequest[]>([]);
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

  // The server is the only source for everything on this screen
  const fetchAdminState = async () => {
    const [state, resets] = await Promise.all([
      apiFetch('/api/state/admin'),
      apiFetch('/api/admin/password-resets')
    ]);
    if (!state.ok || !resets.ok) {
      setLoadError(
        (state.ok ? resets.data?.error : state.data?.error) || 'Could not load the admin data.'
      );
      return;
    }
    setLoadError('');

    const { data } = state;
    setTeachers(data.teachers);
    setSubjects(data.subjects);
    setSections(data.sections);
    setClasses(data.classes);
    setStudents(data.students);
    setClassDays(data.classDays);
    setResetRequests(resets.data.teacherRequests);
    setStudentRecoveryRequests(
      resets.data.requests.map((r: any) => ({
        id: r.id,
        studentCode: r.student?.studentCode || r.studentCode || '',
        studentName: r.student?.name || 'Student',
        status: r.status === 'APPROVED' ? 'approved' : 'pending',
        otpCode: r.resetCode || '',
        otpExpiresAt: r.expiresAt || '',
        requestedAt: r.createdAt
      }))
    );
  };

  useServerRefresh(fetchAdminState);

  // Saves on the server, then reloads. Returns null and shows the error if it was not saved.
  const saveChange = async (path: string, method: string, body?: unknown): Promise<any | null> => {
    setError('');
    setSuccessMsg('');
    setLoading(true);
    const { ok, data } = await apiFetch(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const saved = ok && data?.success;
    if (saved) await fetchAdminState();
    else setError(data?.error || 'The change was not saved.');
    setLoading(false);
    return saved ? data : null;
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

    const saved = await saveChange(
      `/api/admin/teachers/${encodeURIComponent(req.teacherId)}/reset-password`,
      'POST',
      { newPassword: cleanPass }
    );
    if (!saved) return false;

    setActiveResetFormId(null);
    setResetNewPasswords((prev) => ({ ...prev, [req.id]: '' }));
    setResetRetypePasswords((prev) => ({ ...prev, [req.id]: '' }));
    setSuccessMsg(`New password applied for ${req.name}.`);
    return true;
  };

  const handleDeleteSubject = async (subject: SubjectEntry) => {
    const used = classes.filter((c) => c.subject?.id === subject.id).length;
    const warning = used ? ` ${used} class(es) use it and will have no subject.` : '';
    if (!window.confirm(`Delete subject "${subject.name}"?${warning}`)) return;

    if (!(await saveChange(`/api/admin/subjects/${encodeURIComponent(subject.id)}`, 'DELETE'))) {
      return;
    }
    setSuccessMsg(`Deleted subject "${subject.name}".`);
  };

  const handleRemoveSubjectTeacher = async (subject: SubjectEntry, teacher: TeacherAccount) => {
    if (!window.confirm(`${teacher.name} no longer teaches ${subject.name}?`)) return;
    const saved = await saveChange(
      `/api/admin/subjects/${encodeURIComponent(subject.id)}/teachers/${encodeURIComponent(teacher.id)}`,
      'DELETE'
    );
    if (saved) setSuccessMsg(`${teacher.name} no longer teaches ${subject.name}.`);
  };

  const handleCreateTeacherPortal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherFullName.trim()) return;

    const password = teacherPassword.trim();
    const data = await saveChange('/api/admin/teachers', 'POST', {
      name: teacherFullName.trim(),
      username: (teacherUsername || teacherFullName).trim(),
      email: teacherEmail.trim(),
      password
    });
    if (!data) return;

    setTeacherFullName('');
    setTeacherUsername('');
    setTeacherEmail('');
    setTeacherPassword('');
    setShowTeacherPassword(false);
    setSuccessMsg(
      `Teacher account portal created for ${data.teacher.name}!${
        password ? '' : ` | Password: ${data.defaultPassword} (write it down now)`
      }`
    );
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

    if (!(await saveChange(`/api/admin/teachers/${encodeURIComponent(teacher.id)}`, 'DELETE'))) {
      return;
    }
    if (newSubjectTeacherId === teacher.id) setNewSubjectTeacherId('');
    setInspectedProfile(null);
    setSuccessMsg(`Deleted teacher "${label}".`);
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

    if (!(await saveChange(`/api/admin/students/${encodeURIComponent(student.id)}`, 'DELETE'))) {
      return;
    }
    if (selectedStudentId === student.id) setSelectedStudentId('');
    setInspectedProfile(null);
    setSuccessMsg(`Deleted student "${label}".`);
  };

  const handleNewTemporaryPassword = async (student: StudentEntry) => {
    if (
      !window.confirm(
        `Create a new temporary password for ${student.name}? The old one will stop working.`
      )
    ) {
      return;
    }
    const data = await saveChange(
      `/api/admin/students/${encodeURIComponent(student.id)}/temporary-password`,
      'POST'
    );
    if (!data) return;
    setInspectedProfile({
      kind: 'student',
      data: { ...student, temporaryPassword: data.temporaryPassword }
    });
  };

  const handleIssueRecoveryCode = async (req: StudentRecoveryRequest) => {
    const data = await saveChange(
      `/api/admin/password-resets/${encodeURIComponent(req.id)}/approve`,
      'POST'
    );
    if (!data) return;
    setSuccessMsg(
      `6-digit code for ${req.studentName}: ${data.verificationCode} (valid for 15 minutes)`
    );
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

  const togglePickedSubject = (name: string) => {
    setPickedSubjects((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    );
  };

  const handleCreateMultipleSubjects = async (e: React.FormEvent) => {
    e.preventDefault();
    const assigning = subjectMode === 'existing';
    const sourceNames = assigning ? pickedSubjects : subjectDrafts;
    const cleanedNames = sourceNames.map((s) => s.trim()).filter((s) => s.length > 0);

    if (cleanedNames.length === 0) {
      setError(assigning ? 'Please select at least one subject.' : 'Please enter at least one subject name.');
      return;
    }

    if (assigning && !newSubjectTeacherId) {
      setError('Please select a teacher first.');
      return;
    }

    const saved = await saveChange('/api/admin/subjects/bulk', 'POST', {
      teacherId: newSubjectTeacherId,
      subjects: cleanedNames
    });
    if (!saved) return;

    const assignedTeacher = teachers.find((t) => t.id === newSubjectTeacherId);
    setSubjectDrafts(['']);
    setPickedSubjects([]);
    // So the next subjects do not go to the same teacher by accident
    setNewSubjectTeacherId('');
    setSubjectTeacherSearch('');
    setSuccessMsg(
      `Saved ${cleanedNames.join(', ')} ${
        assignedTeacher ? `for ${assignedTeacher.name}` : 'without a teacher'
      }.`
    );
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

    const data = await saveChange('/api/admin/students', 'POST', {
      name: fullNameClean,
      email: newStudentEmail.trim()
    });
    if (!data) return;

    setNewStudentName('');
    setNewStudentEmail('');
    setSuccessMsg(
      `Created "${data.student.name}" | Student ID: ${data.student.studentCode} | Temporary password: ${data.credentials?.temporaryPassword} (also shown in the student's Profile)`
    );
  };

  const selectStudent = (student: StudentEntry) => {
    const unselect = student.id === selectedStudentId;
    setSelectedStudentId(unselect ? '' : student.id);
    setSelectedSectionId(unselect ? '' : student.sectionId || '');
  };

  const handleAssignSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentObj) {
      setError('Please select a student first.');
      return;
    }
    const section = sections.find((s) => s.id === selectedSectionId);
    const saved = await saveChange(
      `/api/admin/students/${encodeURIComponent(selectedStudentObj.id)}/section`,
      'PUT',
      { sectionId: section?.id || null }
    );
    if (!saved) return;
    setSuccessMsg(
      section
        ? `${selectedStudentObj.name} is now in section ${section.name} and takes its subjects.`
        : `${selectedStudentObj.name} is no longer in a section.`
    );
  };

  const teacherName = (id: string | null) => teachers.find((t) => t.id === id)?.name || 'No teacher';

  const handleDeleteClass = async (cls: ClassEntry) => {
    const label = `${cls.section.name} - ${cls.subject?.name || 'No subject'}`;
    const question = `Delete ${label} (${teacherName(cls.teacherId)}) and its schedule? The students stay in the section.`;
    if (!window.confirm(question)) return;
    if (await saveChange(`/api/classes/${encodeURIComponent(cls.id)}`, 'DELETE')) {
      setSuccessMsg(`Deleted ${label}.`);
    }
  };

  const handleDeleteSection = async (section: SectionEntry) => {
    if (!window.confirm(`Delete section ${section.name}?`)) return;
    if (await saveChange(`/api/admin/sections/${encodeURIComponent(section.id)}`, 'DELETE')) {
      setSuccessMsg(`Deleted section ${section.name}.`);
    }
  };

  const triggerLogout = () => {
    if (onLogout) onLogout();
    else if (onLogOut) onLogOut();
  };

  const filteredTeachers = teachers.filter((t) => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.name || '').toLowerCase().includes(q) ||
      String(t.username || '').toLowerCase().includes(q) ||
      String(t.email || '').toLowerCase().includes(q)
    );
  });

  const filteredSubjectTeachers = teachers.filter((t) => {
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

  const filteredAssignStudents = students.filter((st) =>
    `${st.name} ${st.id} ${st.section?.name || ''}`
      .toLowerCase()
      .includes(assignStudentSearch.trim().toLowerCase())
  );
  const selectedStudentObj = students.find((s) => s.id === selectedStudentId) || null;

  const inspectedStudentRequest =
    inspectedProfile?.kind === 'student'
      ? findRequestForStudent(inspectedProfile.data, studentRecoveryRequests)
      : undefined;

  return {
    flowStep,
    setFlowStep,
    teachers,
    subjects,
    sections,
    classes,
    students,
    classDays,
    loadError,
    studentRecoveryRequests,
    teacherFullName,
    setTeacherFullName,
    teacherUsername,
    setTeacherUsername,
    teacherEmail,
    setTeacherEmail,
    teacherPassword,
    setTeacherPassword,
    showTeacherPassword,
    setShowTeacherPassword,
    teacherSearch,
    setTeacherSearch,
    subjectDrafts,
    subjectTeacherSearch,
    setSubjectTeacherSearch,
    newSubjectTeacherId,
    setNewSubjectTeacherId,
    subjectMode,
    setSubjectMode,
    pickedSubjects,
    togglePickedSubject,
    newStudentName,
    setNewStudentName,
    newStudentEmail,
    setNewStudentEmail,
    enrolledStudentSearch,
    setEnrolledStudentSearch,
    selectedStudentId,
    setSelectedStudentId,
    selectStudent,
    assignStudentSearch,
    setAssignStudentSearch,
    selectedSectionId,
    setSelectedSectionId,
    inspectedProfile,
    setInspectedProfile,
    loading,
    error,
    successMsg,
    resetRequests,
    activeResetFormId,
    setActiveResetFormId,
    resetNewPasswords,
    setResetNewPasswords,
    resetRetypePasswords,
    setResetRetypePasswords,
    showResetPasswords,
    setShowResetPasswords,
    showResetRetypePasswords,
    setShowResetRetypePasswords,
    pendingStudentRequestCount,
    fetchAdminState,
    saveChange,
    applyAdminNewPasswordToTeacher,
    handleDeleteSubject,
    handleRemoveSubjectTeacher,
    handleCreateTeacherPortal,
    handleDeleteTeacherAccount,
    handleDeleteStudentAccount,
    handleIssueRecoveryCode,
    handleNewTemporaryPassword,
    handleAddSubjectRow,
    handleUpdateSubjectRow,
    handleRemoveSubjectRow,
    handleCreateMultipleSubjects,
    handleCreateStudentVerification,
    handleAssignSection,
    handleDeleteClass,
    handleDeleteSection,
    teacherName,
    triggerLogout,
    filteredTeachers,
    filteredSubjectTeachers,
    filteredEnrolledStudents,
    filteredAssignStudents,
    selectedStudentObj,
    inspectedStudentRequest
  };
}

export type AdminDashboardState = ReturnType<typeof useAdminDashboard>;
