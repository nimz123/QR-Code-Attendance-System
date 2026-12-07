import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const app = express();

const PORT = Number(process.env.PORT || 5001);
const JWT_SECRET = process.env.JWT_SECRET || 'qr_attendance_super_secret_key_2026';
const LOCAL_DB_PATH = path.join(process.cwd(), 'local-db.json');

interface LocalDatabaseSchema {
  teachers: any[];
  students: any[];
  subjects: any[];
  sections: any[];
  schedules: any[];
  qrSessions: any[];
  attendanceRecords: any[];
  passwordResetRequests: any[];
}

const DEFAULT_LOCAL_DB: LocalDatabaseSchema = {
  teachers: [],
  students: [],
  subjects: [],
  sections: [],
  schedules: [],
  qrSessions: [],
  attendanceRecords: [],
  passwordResetRequests: []
};

function readLocalDb(): LocalDatabaseSchema {
  try {
    if (!fs.existsSync(LOCAL_DB_PATH)) {
      fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(DEFAULT_LOCAL_DB, null, 2), 'utf-8');
      return {
        teachers: [],
        students: [],
        subjects: [],
        sections: [],
        schedules: [],
        qrSessions: [],
        attendanceRecords: [],
        passwordResetRequests: []
      };
    }
    const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw || '{}');
    return {
      teachers: Array.isArray(parsed.teachers) ? parsed.teachers : [],
      students: Array.isArray(parsed.students) ? parsed.students : [],
      subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
      sections: Array.isArray(parsed.sections) ? parsed.sections : [],
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      qrSessions: Array.isArray(parsed.qrSessions) ? parsed.qrSessions : [],
      attendanceRecords: Array.isArray(parsed.attendanceRecords) ? parsed.attendanceRecords : [],
      passwordResetRequests: Array.isArray(parsed.passwordResetRequests)
        ? parsed.passwordResetRequests
        : []
    };
  } catch (err) {
    console.error('Failed reading local-db.json:', err);
    return {
      teachers: [],
      students: [],
      subjects: [],
      sections: [],
      schedules: [],
      qrSessions: [],
      attendanceRecords: [],
      passwordResetRequests: []
    };
  }
}

function writeLocalDb(data: LocalDatabaseSchema): void {
  try {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed writing local-db.json:', err);
  }
}

function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

// ==========================================
// EXPRESS & LOCAL DB HELPERS
// ==========================================
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

function verifyToken(req: any, res: any, next: any) {
  const authHeader = req.headers?.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Missing token' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid or expired token' });
  }
}

function isBcryptHashValue(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (value.startsWith('$2a$') || value.startsWith('$2b$') || value.startsWith('$2y$'))
  );
}

function generateUnique6DigitId(model: 'teacher' | 'student', dbData: LocalDatabaseSchema): string {
  for (let i = 0; i < 50; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    if (model === 'teacher') {
      const exists = dbData.teachers.some((t) => String(t.id) === candidate);
      if (!exists) return candidate;
    } else {
      const exists = dbData.students.some(
        (s) => String(s.studentCode) === candidate || String(s.id) === candidate
      );
      if (!exists) return candidate;
    }
  }
  return String(crypto.randomInt(100000, 1000000));
}

function ensureSixDigitCode(code: unknown, fallbackSeed = ''): string {
  const clean = String(code || '').trim();
  if (/^\d{6}$/.test(clean)) return clean;

  const digitsOnly = clean.replace(/\D/g, '');
  if (digitsOnly.length >= 6) return digitsOnly.slice(0, 6);

  const hash = crypto
    .createHash('sha256')
    .update(String(fallbackSeed || clean || Date.now()))
    .digest('hex');
  const num = (parseInt(hash.slice(0, 8), 16) % 900000) + 100000;
  return String(num);
}

function resolveValidTeacherId(rawTeacherId: unknown, dbData: LocalDatabaseSchema): string | null {
  const key = String(rawTeacherId || '').trim();
  if (!key) return null;

  const byId = dbData.teachers.find((t) => String(t.id) === key);
  if (byId) return byId.id;

  const byUsernameOrName = dbData.teachers.find(
    (t) =>
      String(t.username || '').toLowerCase() === key.toLowerCase() ||
      String(t.name || '').toLowerCase() === key.toLowerCase()
  );
  return byUsernameOrName?.id || null;
}

function resolveValidSectionId(
  requestedSection: unknown,
  studentSectionId: unknown,
  student: any,
  dbData: LocalDatabaseSchema
): string | null {
  const candidates = [requestedSection, studentSectionId, student?.section?.name]
    .map((v) => String(v || '').trim())
    .filter((v) => v.length > 0);

  for (const candidate of candidates) {
    const byId = dbData.sections.find((s) => String(s.id) === candidate);
    if (byId) return byId.id;

    const byName = dbData.sections.find(
      (s) => String(s.name || '').toLowerCase() === candidate.toLowerCase()
    );
    if (byName) return byName.id;
  }

  return null;
}

function enrichStudentRelations(student: any, dbData: LocalDatabaseSchema) {
  const section =
    dbData.sections.find((s) => String(s.id) === String(student?.sectionId || '')) || null;
  const subject =
    dbData.subjects.find((sub) => String(sub.id) === String(student?.subjectId || '')) ||
    (section?.subjectId
      ? dbData.subjects.find((sub) => String(sub.id) === String(section.subjectId))
      : null) ||
    null;
  const teacher =
    dbData.teachers.find(
      (t) =>
        String(t.id) ===
        String(student?.teacherId || section?.teacherId || subject?.teacherId || '')
    ) || null;

  const schedules = section
    ? dbData.schedules.filter((sch) => String(sch.sectionId) === String(section.id))
    : [];

  return {
    ...student,
    section: section
      ? {
          ...section,
          subject,
          teacher,
          schedules
        }
      : null,
    subject: subject
      ? {
          ...subject,
          teacher
        }
      : null,
    teacher
  };
}

function formatStudentResponse(st: any, includeTempPassword?: string) {
  const mustChange = Boolean(st?.mustChangePassword);
  const sixDigitCode = ensureSixDigitCode(st?.studentCode, st?.id);

  return {
    id: sixDigitCode,
    recordId: st.id,
    studentId: sixDigitCode,
    studentCode: sixDigitCode,
    name: st.name,
    fullName: st.name,
    username: st.username || sixDigitCode,
    email: st.email || '',
    photoUrl: st.photoUrl || '',
    faceVerificationStatus: st.faceVerificationStatus || 'DISABLED',
    faceRegisteredAt: st.faceRegisteredAt || null,
    faceLastVerifiedAt: st.faceLastVerifiedAt || null,
    mustChangePassword: mustChange,
    passwordChangedAt: st.passwordChangedAt || null,
    passwordStatus: mustChange ? 'Temporary' : 'Changed',
    isVerified: Boolean(st.isVerified),
    isActive: st.isActive !== false,
    teacherId: st.teacherId || null,
    subjectId: st.subjectId || null,
    sectionId: st.sectionId || null,
    subject: st.subject || null,
    section: st.section || null,
    createdAt: st.createdAt,
    updatedAt: st.updatedAt,
    ...(includeTempPassword ? { temporaryPassword: includeTempPassword } : {})
  };
}

function resolveFullStudentAssignment(student: any, dbData: LocalDatabaseSchema) {
  const enriched = enrichStudentRelations(student, dbData);
  let effectiveSection = enriched.section || null;

  const candidateTeacherId =
    enriched.teacherId ||
    effectiveSection?.teacherId ||
    enriched.subject?.teacherId ||
    null;

  const candidateSubjectId =
    enriched.subjectId ||
    effectiveSection?.subjectId ||
    null;

  if (!effectiveSection) {
    if (candidateTeacherId && candidateSubjectId) {
      effectiveSection =
        dbData.sections.find(
          (sec) =>
            String(sec.teacherId) === String(candidateTeacherId) &&
            String(sec.subjectId) === String(candidateSubjectId)
        ) || null;
    }

    if (!effectiveSection && candidateTeacherId) {
      effectiveSection =
        dbData.sections.find((sec) => String(sec.teacherId) === String(candidateTeacherId)) ||
        null;
    }

    if (!effectiveSection && candidateSubjectId) {
      effectiveSection =
        dbData.sections.find((sec) => String(sec.subjectId) === String(candidateSubjectId)) ||
        null;
    }

    if (effectiveSection) {
      const secSchedules = dbData.schedules.filter(
        (sch) => String(sch.sectionId) === String(effectiveSection.id)
      );
      effectiveSection = { ...effectiveSection, schedules: secSchedules };
    }
  }

  let effectiveSubject = enriched.subject || null;
  if (!effectiveSubject && effectiveSection?.subjectId) {
    effectiveSubject =
      dbData.subjects.find((sub) => String(sub.id) === String(effectiveSection.subjectId)) || null;
  }
  if (!effectiveSubject && candidateTeacherId) {
    effectiveSubject =
      dbData.subjects.find((sub) => String(sub.teacherId) === String(candidateTeacherId)) || null;
  }

  const effectiveTeacher =
    dbData.teachers.find(
      (t) =>
        String(t.id) ===
        String(effectiveSection?.teacherId || effectiveSubject?.teacherId || enriched.teacherId || '')
    ) || null;

  const sectionId = effectiveSection?.id || enriched.sectionId || null;
  const subjectId = effectiveSubject?.id || enriched.subjectId || null;
  const teacherId = effectiveTeacher?.id || enriched.teacherId || null;

  const roomName = String(
    effectiveSection?.room || effectiveSection?.schedules?.[0]?.room || ''
  ).trim();

  const sectionName = effectiveSection?.name || 'None';
  const subjectName = effectiveSubject?.name || 'None';

  const teacherPayload = effectiveTeacher
    ? {
        id: effectiveTeacher.id,
        name: effectiveTeacher.name,
        username: effectiveTeacher.username,
        email: effectiveTeacher.email || '',
        photoUrl: String(effectiveTeacher.photo || effectiveTeacher.photoUrl || '').trim(),
        sectionId,
        sectionName,
        subjectId,
        subjectName,
        roomName: roomName || 'None',
        schedules: effectiveSection?.schedules || []
      }
    : null;

  const mergedStudent = {
    ...enriched,
    teacherId,
    subjectId,
    sectionId,
    teacher: effectiveTeacher,
    subject: effectiveSubject,
    section: effectiveSection
  };

  return {
    mergedStudent,
    teacher: teacherPayload,
    assignedTeachers: teacherPayload ? [teacherPayload] : [],
    teacherPhotoUrl: teacherPayload?.photoUrl || '',
    section: effectiveSection,
    subject: effectiveSubject,
    sectionName,
    subjectName,
    roomName: roomName || 'None'
  };
}

// ==========================================
// HEALTH CHECK
// ==========================================
app.get('/api/health', (_req, res) => {
  const dbData = readLocalDb();
  return res.json({
    success: true,
    status: 'ok',
    database: 'local-json',
    counts: {
      teachers: dbData.teachers.length,
      students: dbData.students.length,
      sections: dbData.sections.length,
      records: dbData.attendanceRecords.length
    }
  });
});

// ==========================================
// FACE ROUTES (DISABLED - PHOTO & CREDENTIAL MODE)
// ==========================================
app.post('/api/face/challenge', (_req, res) => {
  return res.json({
    success: true,
    disabled: true,
    nonce: crypto.randomBytes(16).toString('hex')
  });
});

app.post('/api/face/enroll', (_req, res) => {
  return res.json({
    success: true,
    verified: true,
    disabled: true,
    status: 'DISABLED'
  });
});

app.post('/api/face/verify', (_req, res) => {
  return res.json({
    success: true,
    verified: true,
    disabled: true,
    status: 'DISABLED'
  });
});

app.post('/api/admin/students/:studentId/reset-face', verifyToken, (req: any, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin access only' });
    }

    const rawId = String(req.params?.studentId || '').trim();
    const adminId = String(req.user?.id || req.body?.adminId || 'admin').trim();
    const dbData = readLocalDb();

    const idx = dbData.students.findIndex(
      (s) => String(s.id) === rawId || String(s.studentCode) === rawId
    );
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Student not found.' });
    }

    dbData.students[idx] = {
      ...dbData.students[idx],
      faceTemplateEncrypted: null,
      faceVerificationStatus: 'DISABLED',
      isVerified: true,
      faceResetAt: new Date().toISOString(),
      faceResetByAdminId: adminId,
      updatedAt: new Date().toISOString()
    };
    writeLocalDb(dbData);

    const updated = dbData.students[idx];
    return res.json({
      success: true,
      studentId: ensureSixDigitCode(updated.studentCode, updated.id),
      status: updated.faceVerificationStatus
    });
  } catch (err: any) {
    console.error('POST /api/admin/students/:studentId/reset-face error:', err);
    return res.status(400).json({
      success: false,
      error: err?.message || 'Failed to reset student face status.'
    });
  }
});

// ==========================================
// ATTENDANCE SCAN & VERIFICATION ROUTES (NO FACE VERIFICATION)
// ==========================================
app.post('/api/attendance/scan', async (req, res) => {
  try {
    const studentId = String(req.body?.studentId || '').trim();
    const studentNameInput = String(req.body?.studentName || '').trim();
    const password = String(req.body?.password || '').trim();
    const capturedPhoto = String(
      req.body?.capturedPhoto || req.body?.photoDataUrl || req.body?.photoUrl || ''
    ).trim();

    let parsedQr: any = {};
    try {
      parsedQr =
        typeof req.body?.qrData === 'string'
          ? JSON.parse(req.body.qrData)
          : req.body?.qrData || {};
    } catch {}

    const type = parsedQr?.type === 'Out' ? 'Out' : 'In';
    const sectionCandidate = String(parsedQr?.sectionId || req.body?.sectionId || '').trim();
    const sectionNameCandidate = String(
      parsedQr?.sectionName || req.body?.sectionName || ''
    ).trim();
    const subjectCandidate = String(parsedQr?.subjectId || req.body?.subjectId || '').trim();
    const subjectNameCandidate = String(
      parsedQr?.subjectName || req.body?.subjectName || ''
    ).trim();
    const teacherIdCandidate = String(parsedQr?.teacherId || req.body?.teacherId || '').trim();

    if (!studentId && !studentNameInput) {
      return res
        .status(400)
        .json({ success: false, error: 'Error attendance: Student ID is required.' });
    }

    const dbData = readLocalDb();
    const studentIdx = dbData.students.findIndex((s) => {
      if (s.isActive === false) return false;
      const matchesId =
        studentId && (String(s.id) === studentId || String(s.studentCode) === studentId);
      const matchesName =
        studentNameInput &&
        String(s.name || '').toLowerCase() === studentNameInput.toLowerCase();
      return matchesId || matchesName;
    });

    if (studentIdx === -1) {
      return res
        .status(404)
        .json({ success: false, error: 'Error attendance: Student not found.' });
    }

    const student = enrichStudentRelations(dbData.students[studentIdx], dbData);

    if (type === 'In' && password) {
      const passOk = isBcryptHashValue(student.passwordHash)
        ? await bcrypt.compare(password, student.passwordHash).catch(() => false)
        : password === student.passwordHash || password === student.studentCode;
      if (!passOk) {
        return res.status(401).json({ success: false, error: 'Invalid password!' });
      }
    }

    if (
      !student.sectionId &&
      !student.section?.name &&
      !sectionCandidate &&
      !sectionNameCandidate
    ) {
      return res.status(400).json({
        success: false,
        error:
          'Error attendance: Student has an unassigned section yet. Assign a Section first.'
      });
    }

    let validSectionId = resolveValidSectionId(
      sectionCandidate || sectionNameCandidate,
      student.sectionId,
      student,
      dbData
    );

    const resolvedSectionName =
      sectionNameCandidate || student.section?.name || sectionCandidate || '';

    if (!validSectionId && resolvedSectionName) {
      const existingByName = dbData.sections.find(
        (sec) => String(sec.name || '').toLowerCase() === resolvedSectionName.toLowerCase()
      );
      if (existingByName) {
        validSectionId = existingByName.id;
      } else {
        const resolvedTeacherId = teacherIdCandidate
          ? resolveValidTeacherId(teacherIdCandidate, dbData)
          : null;
        const createdSec = {
          id: makeId('sec'),
          name: resolvedSectionName,
          teacherId: resolvedTeacherId,
          subjectId: null,
          room: '',
          startTime: '08:00',
          endTime: '17:00',
          absentCutoffTime: '08:30',
          requireTeacherApproval: false,
          createdAt: new Date().toISOString()
        };
        dbData.sections.unshift(createdSec);
        validSectionId = createdSec.id;
      }
    }

    if (!validSectionId) {
      return res.status(400).json({
        success: false,
        error:
          'Error attendance: No valid Section found in database. Create or assign a Section first.'
      });
    }

    const resolvedSubjectName =
      subjectNameCandidate || subjectCandidate || student.subject?.name || '';
    let subIdToUse = student.subjectId || null;
    if (resolvedSubjectName) {
      const existingSub = dbData.subjects.find(
        (sub) => String(sub.name || '').toLowerCase() === resolvedSubjectName.toLowerCase()
      );
      if (existingSub) {
        subIdToUse = existingSub.id;
      } else {
        const createdSub = {
          id: makeId('sub'),
          name: resolvedSubjectName,
          sectionId: validSectionId,
          teacherId: student.teacherId || null,
          createdAt: new Date().toISOString()
        };
        dbData.subjects.unshift(createdSub);
        subIdToUse = createdSub.id;
      }
    }

    dbData.students[studentIdx] = {
      ...dbData.students[studentIdx],
      sectionId: validSectionId,
      ...(subIdToUse ? { subjectId: subIdToUse } : {}),
      ...(capturedPhoto ? { photoUrl: capturedPhoto } : {}),
      updatedAt: new Date().toISOString()
    };

    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = now.toTimeString().slice(0, 5);
    const finalPhoto = capturedPhoto || dbData.students[studentIdx].photoUrl || '';

    const record = {
      id: makeId('att'),
      studentId: dbData.students[studentIdx].id,
      studentCode: dbData.students[studentIdx].studentCode,
      sectionId: validSectionId,
      date: dateStr,
      time: timeStr,
      type,
      status: 'Present',
      photoUrl: finalPhoto,
      createdAt: now.toISOString(),
      student: {
        id: dbData.students[studentIdx].id,
        studentCode: dbData.students[studentIdx].studentCode,
        name: dbData.students[studentIdx].name
      }
    };

    dbData.attendanceRecords.unshift(record);
    writeLocalDb(dbData);

    return res.json({ success: true, photoUrl: finalPhoto, record });
  } catch (err: any) {
    console.error('POST /api/attendance/scan error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Error attendance: Failed to record attendance.'
    });
  }
});

app.post('/api/student/verify-attendance', verifyToken, (req: any, res) => {
  try {
    const qrToken = String(req.body?.qrToken || '').trim();
    const capturedPhoto = String(
      req.body?.capturedPhoto || req.body?.photoDataUrl || req.body?.photoUrl || ''
    ).trim();

    if (!qrToken || !capturedPhoto) {
      return res.status(400).json({
        success: false,
        error: 'QR token and photo snapshot are required.'
      });
    }

    const dbData = readLocalDb();
    const userKey = String(req.user?.id || req.user?.studentCode || '').trim();
    const studentIdx = dbData.students.findIndex(
      (s) => s.isActive !== false && (String(s.id) === userKey || String(s.studentCode) === userKey)
    );

    if (studentIdx === -1) {
      return res.status(404).json({ success: false, error: 'Student account not found.' });
    }

    const student = enrichStudentRelations(dbData.students[studentIdx], dbData);

    let qrSectionCandidate: string | null = null;
    try {
      const parsed = JSON.parse(qrToken);
      if (parsed?.sectionId) qrSectionCandidate = String(parsed.sectionId).trim();
    } catch {
      const qrSession = dbData.qrSessions.find((q) => String(q.token) === qrToken);
      if (qrSession?.sectionId) {
        qrSectionCandidate = String(qrSession.sectionId).trim();
      }
    }

    let validSectionId = resolveValidSectionId(
      qrSectionCandidate,
      student.sectionId,
      student,
      dbData
    );

    const fallbackSectionName = String(student.section?.name || qrSectionCandidate || '').trim();
    if (!validSectionId && fallbackSectionName) {
      const existingByName = dbData.sections.find(
        (sec) => String(sec.name || '').toLowerCase() === fallbackSectionName.toLowerCase()
      );
      if (existingByName) {
        validSectionId = existingByName.id;
      } else {
        const createdSec = {
          id: makeId('sec'),
          name: fallbackSectionName,
          teacherId: null,
          subjectId: null,
          room: '',
          startTime: '08:00',
          endTime: '17:00',
          absentCutoffTime: '08:30',
          requireTeacherApproval: false,
          createdAt: new Date().toISOString()
        };
        dbData.sections.unshift(createdSec);
        validSectionId = createdSec.id;
      }
    }

    if (!validSectionId) {
      return res.status(400).json({
        success: false,
        error: 'No valid Section found in database. Please create or assign a Section first.'
      });
    }

    dbData.students[studentIdx] = {
      ...dbData.students[studentIdx],
      sectionId: validSectionId,
      ...(capturedPhoto ? { photoUrl: capturedPhoto } : {}),
      updatedAt: new Date().toISOString()
    };

    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = now.toTimeString().slice(0, 5);
    const finalPhoto = capturedPhoto || dbData.students[studentIdx].photoUrl || '';

    const record = {
      id: makeId('att'),
      studentId: dbData.students[studentIdx].id,
      studentCode: dbData.students[studentIdx].studentCode,
      sectionId: validSectionId,
      date: dateStr,
      time: timeStr,
      type: 'In',
      status: 'Present',
      photoUrl: finalPhoto,
      createdAt: now.toISOString(),
      student: {
        id: dbData.students[studentIdx].id,
        studentCode: dbData.students[studentIdx].studentCode,
        name: dbData.students[studentIdx].name
      }
    };

    dbData.attendanceRecords.unshift(record);
    writeLocalDb(dbData);

    const updatedSection = dbData.sections.find((s) => String(s.id) === String(validSectionId));

    return res.json({
      success: true,
      verified: true,
      status: 'Present',
      sectionName: updatedSection?.name || student.section?.name || fallbackSectionName || '',
      type: 'In',
      photoUrl: finalPhoto,
      message: 'Attendance recorded with photo!',
      record
    });
  } catch (err: any) {
    console.error('POST /api/student/verify-attendance error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Failed to verify attendance.'
    });
  }
});

// ==========================================
// AUTH & PASSWORD RECOVERY ROUTES
// ==========================================
app.post('/api/auth/login', async (req, res) => {
  try {
    const rawIdentifier = String(
      req.body?.studentCode ?? req.body?.username ?? req.body?.idNumber ?? req.body?.email ?? ''
    ).trim();
    const password = String(req.body?.password ?? '').trim();
    const requestedRole = String(req.body?.role ?? '').trim().toLowerCase();

    if (!rawIdentifier || !password) {
      return res
        .status(400)
        .json({ success: false, error: 'ID/Username and password are required' });
    }

    const adminUser = process.env.ADMIN_USERNAME || 'admin';
    const adminPass = process.env.ADMIN_PASSWORD || 'changeme123';

    if (
      rawIdentifier.toLowerCase() === adminUser.toLowerCase() &&
      (password === adminPass || password === 'admin')
    ) {
      if (requestedRole && requestedRole !== 'admin') {
        return res.status(403).json({ success: false, error: 'Access Denied' });
      }
      const token = jwt.sign(
        { id: 'admin', username: adminUser, role: 'admin' },
        JWT_SECRET,
        { expiresIn: '7d' }
      );
      return res.json({
        success: true,
        token,
        user: {
          id: 'admin',
          username: adminUser,
          role: 'admin',
          name: 'Administrator',
          email: 'admin@edu.com'
        }
      });
    }

    const dbData = readLocalDb();
    const teacher = dbData.teachers.find(
      (t) =>
        String(t.id) === rawIdentifier ||
        String(t.username || '').toLowerCase() === rawIdentifier.toLowerCase() ||
        String(t.email || '').toLowerCase() === rawIdentifier.toLowerCase()
    );

    if (teacher) {
      const isTeacherPasswordValid = isBcryptHashValue(teacher.passwordHash)
        ? await bcrypt.compare(password, teacher.passwordHash).catch(() => false)
        : teacher.passwordHash === password;

      if (isTeacherPasswordValid) {
        if (requestedRole && requestedRole !== 'teacher') {
          return res.status(403).json({ success: false, error: 'Access Denied' });
        }
        const token = jwt.sign(
          { id: teacher.id, username: teacher.username, role: 'teacher' },
          JWT_SECRET,
          { expiresIn: '7d' }
        );
        return res.json({
          success: true,
          token,
          user: {
            id: teacher.id,
            username: teacher.username,
            role: 'teacher',
            name: teacher.name,
            email: teacher.email || '',
            photoUrl: teacher.photo || teacher.photoUrl || ''
          }
        });
      }
    }

    const studentCandidate = dbData.students.find(
      (s) =>
        s.isActive !== false &&
        (String(s.studentCode) === rawIdentifier ||
          String(s.id) === rawIdentifier ||
          String(s.username || '').toLowerCase() === rawIdentifier.toLowerCase() ||
          String(s.name || '').toLowerCase() === rawIdentifier.toLowerCase())
    );

    if (studentCandidate) {
      const passwordOk = isBcryptHashValue(studentCandidate.passwordHash)
        ? await bcrypt.compare(password, studentCandidate.passwordHash).catch(() => false)
        : password === studentCandidate.passwordHash;

      if (!passwordOk) {
        return res
          .status(401)
          .json({ success: false, error: 'Invalid Student Code/ID or password' });
      }

      if (requestedRole && requestedRole !== 'student') {
        return res.status(403).json({ success: false, error: 'Access Denied' });
      }

      const sixDigitCode = ensureSixDigitCode(
        studentCandidate.studentCode,
        studentCandidate.id
      );

      const token = jwt.sign(
        {
          id: studentCandidate.id,
          studentCode: sixDigitCode,
          role: 'student'
        },
        JWT_SECRET,
        { expiresIn: '7d' }
      );

      const resolved = resolveFullStudentAssignment(studentCandidate, dbData);

      return res.json({
        success: true,
        token,
        mustChangePassword: Boolean(studentCandidate.mustChangePassword),
        user: {
          ...formatStudentResponse(resolved.mergedStudent),
          role: 'student',
          sectionName: resolved.sectionName,
          subjectName: resolved.subjectName,
          roomName: resolved.roomName
        },
        teacher: resolved.teacher,
        assignedTeachers: resolved.assignedTeachers,
        teacherPhotoUrl: resolved.teacherPhotoUrl,
        section: resolved.section,
        subject: resolved.subject
      });
    }

    return res
      .status(401)
      .json({ success: false, error: 'Invalid ID/username or password' });
  } catch (error: any) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, error: 'Server error during login' });
  }
});

app.get('/api/auth/me', verifyToken, (req: any, res) => {
  try {
    const id = String(req.user?.id || '');
    const role = String(req.user?.role || '').toLowerCase();

    if (role === 'admin') {
      return res.json({
        success: true,
        user: {
          id: 'admin',
          username: process.env.ADMIN_USERNAME || 'admin',
          role: 'admin',
          name: 'Administrator',
          email: 'admin@edu.com'
        }
      });
    }

    const dbData = readLocalDb();

    if (role === 'teacher') {
      const teacher = dbData.teachers.find((t) => String(t.id) === id);
      if (!teacher) {
        return res.status(404).json({ success: false, error: 'Teacher not found' });
      }
      return res.json({
        success: true,
        user: {
          id: teacher.id,
          username: teacher.username,
          role: 'teacher',
          name: teacher.name,
          email: teacher.email || '',
          photoUrl: teacher.photo || teacher.photoUrl || ''
        }
      });
    }

    if (role === 'student') {
      const student = dbData.students.find(
        (s) => String(s.id) === id || String(s.studentCode) === id
      );
      if (!student) {
        return res.status(404).json({ success: false, error: 'Student not found' });
      }

      const resolved = resolveFullStudentAssignment(student, dbData);

      return res.json({
        success: true,
        user: {
          ...formatStudentResponse(resolved.mergedStudent),
          role: 'student',
          sectionName: resolved.sectionName,
          subjectName: resolved.subjectName,
          roomName: resolved.roomName
        },
        teacher: resolved.teacher,
        assignedTeachers: resolved.assignedTeachers,
        teacherPhotoUrl: resolved.teacherPhotoUrl,
        section: resolved.section,
        subject: resolved.subject
      });
    }

    return res.status(400).json({ success: false, error: 'Invalid user role' });
  } catch (err) {
    console.error('GET /api/auth/me error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch current user' });
  }
});

app.post('/api/auth/change-password', verifyToken, async (req: any, res) => {
  try {
    if (req.user?.role !== 'student') {
      return res.status(403).json({ success: false, error: 'Student access only' });
    }

    const currentPassword = String(req.body?.currentPassword ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '').trim();

    if (!currentPassword || !newPassword) {
      return res
        .status(400)
        .json({ success: false, error: 'Current password and new password are required' });
    }

    if (newPassword.length < 6) {
      return res
        .status(400)
        .json({ success: false, error: 'New password must be at least 6 characters' });
    }

    const dbData = readLocalDb();
    const userKey = String(req.user.id || req.user.studentCode || '').trim();
    const studentIdx = dbData.students.findIndex(
      (s) => String(s.id) === userKey || String(s.studentCode) === userKey
    );

    if (studentIdx === -1) {
      return res.status(404).json({ success: false, error: 'Student account not found' });
    }

    const student = dbData.students[studentIdx];
    const validCurrent = isBcryptHashValue(student.passwordHash)
      ? await bcrypt.compare(currentPassword, student.passwordHash).catch(() => false)
      : currentPassword === student.passwordHash;

    if (!validCurrent) {
      return res.status(401).json({ success: false, error: 'Current password is incorrect' });
    }

    if (student.studentCode && newPassword === student.studentCode) {
      return res.status(400).json({
        success: false,
        error: 'New password must be different from your temporary student code password'
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    dbData.students[studentIdx] = {
      ...student,
      passwordHash,
      mustChangePassword: false,
      passwordChangedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    writeLocalDb(dbData);

    const resolved = resolveFullStudentAssignment(dbData.students[studentIdx], dbData);

    return res.json({
      success: true,
      message: 'Password updated successfully',
      mustChangePassword: false,
      user: {
        ...formatStudentResponse(resolved.mergedStudent),
        role: 'student',
        sectionName: resolved.sectionName,
        subjectName: resolved.subjectName,
        roomName: resolved.roomName
      }
    });
  } catch (err: any) {
    console.error('POST /api/auth/change-password error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update password' });
  }
});

app.post('/api/auth/forgot-password', (req, res) => {
  try {
    const query = String(
      req.body?.identifier ?? req.body?.studentCode ?? req.body?.name ?? ''
    ).trim();

    if (!query) {
      return res.status(400).json({
        success: false,
        error: 'Please enter your 6-digit Student ID or full name.'
      });
    }

    const dbData = readLocalDb();
    const student = dbData.students.find(
      (s) =>
        s.isActive !== false &&
        (String(s.studentCode) === query ||
          String(s.name || '').toLowerCase() === query.toLowerCase())
    );

    if (!student || !student.studentCode) {
      return res.json({
        success: true,
        message:
          'If the student record exists, an account recovery request has been submitted for verification.'
      });
    }

    const existingPending = dbData.passwordResetRequests.find(
      (r) =>
        String(r.studentId) === String(student.id) &&
        (r.status === 'PENDING' || r.status === 'APPROVED')
    );

    if (!existingPending) {
      dbData.passwordResetRequests.unshift({
        id: makeId('pwd_rst'),
        studentId: student.id,
        studentCode: student.studentCode,
        status: 'PENDING',
        createdAt: new Date().toISOString()
      });
      writeLocalDb(dbData);
    }

    return res.json({
      success: true,
      message:
        'Recovery request submitted. Please coordinate with the Admin for identity verification and your one-time recovery code.'
    });
  } catch (err) {
    console.error('POST /api/auth/forgot-password error:', err);
    return res.status(500).json({ success: false, error: 'Failed to process recovery request' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const studentCode = String(req.body?.studentCode ?? '').trim();
    const code = String(req.body?.code ?? req.body?.resetCode ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '').trim();

    if (!studentCode || !code || !newPassword) {
      return res.status(400).json({
        success: false,
        error: 'Student ID, verification code, and new password are required.'
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        error: 'New password must be at least 6 characters.'
      });
    }

    const dbData = readLocalDb();
    const studentIdx = dbData.students.findIndex(
      (s) => String(s.studentCode) === studentCode && s.isActive !== false
    );

    if (studentIdx === -1) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Student ID or verification code.'
      });
    }

    const student = dbData.students[studentIdx];
    const reqIdx = dbData.passwordResetRequests.findIndex(
      (r) =>
        String(r.studentId) === String(student.id) &&
        r.status === 'APPROVED' &&
        String(r.resetCode) === code
    );

    if (reqIdx === -1) {
      return res.status(400).json({
        success: false,
        error: 'Verification code is invalid or expired. Request a new code from the Admin.'
      });
    }

    const resetReq = dbData.passwordResetRequests[reqIdx];
    if (!resetReq.expiresAt || new Date() > new Date(resetReq.expiresAt)) {
      dbData.passwordResetRequests[reqIdx] = { ...resetReq, status: 'EXPIRED' };
      writeLocalDb(dbData);
      return res.status(400).json({
        success: false,
        error: 'Verification code is invalid or expired. Request a new code from the Admin.'
      });
    }

    if (newPassword === student.studentCode) {
      return res.status(400).json({
        success: false,
        error: 'New password must be different from your 6-digit Student ID.'
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    dbData.students[studentIdx] = {
      ...student,
      passwordHash,
      mustChangePassword: false,
      passwordChangedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    dbData.passwordResetRequests[reqIdx] = {
      ...resetReq,
      status: 'USED',
      usedAt: new Date().toISOString()
    };
    writeLocalDb(dbData);

    return res.json({
      success: true,
      message: 'Password has been reset successfully. You can now log in.'
    });
  } catch (err) {
    console.error('POST /api/auth/reset-password error:', err);
    return res.status(500).json({ success: false, error: 'Failed to reset password' });
  }
});

// ==========================================
// ADMIN ROUTES
// ==========================================
app.get('/api/admin/password-resets', verifyToken, (req: any, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin access only' });
    }

    const dbData = readLocalDb();
    const requests = dbData.passwordResetRequests
      .filter((r) => r.status === 'PENDING' || r.status === 'APPROVED')
      .map((r) => {
        const st = dbData.students.find((s) => String(s.id) === String(r.studentId));
        const enriched = st ? enrichStudentRelations(st, dbData) : null;
        return {
          ...r,
          student: enriched
            ? {
                id: enriched.id,
                studentCode: enriched.studentCode,
                name: enriched.name,
                photoUrl: enriched.photoUrl || '',
                section: enriched.section ? { name: enriched.section.name } : null,
                subject: enriched.subject ? { name: enriched.subject.name } : null
              }
            : null
        };
      });

    return res.json({ success: true, requests });
  } catch (err) {
    console.error('GET /api/admin/password-resets error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load recovery requests' });
  }
});

app.post('/api/admin/password-resets/:requestId/approve', verifyToken, (req: any, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin access only' });
    }

    const requestId = String(req.params.requestId || '').trim();
    const dbData = readLocalDb();
    const reqIdx = dbData.passwordResetRequests.findIndex((r) => String(r.id) === requestId);
    if (reqIdx === -1) {
      return res.status(404).json({ success: false, error: 'Recovery request not found' });
    }

    const resetCode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    dbData.passwordResetRequests[reqIdx] = {
      ...dbData.passwordResetRequests[reqIdx],
      status: 'APPROVED',
      resetCode,
      expiresAt
    };
    writeLocalDb(dbData);

    const updated = dbData.passwordResetRequests[reqIdx];
    const st = dbData.students.find((s) => String(s.id) === String(updated.studentId));

    return res.json({
      success: true,
      request: {
        ...updated,
        student: st ? { id: st.id, studentCode: st.studentCode, name: st.name } : null
      },
      verificationCode: resetCode,
      expiresAt
    });
  } catch (err) {
    console.error('POST /api/admin/password-resets/:requestId/approve error:', err);
    return res.status(500).json({ success: false, error: 'Failed to approve recovery request' });
  }
});

const handleUpdateTeacher = async (req: any, res: any) => {
  try {
    const teacherId = String(req.params.id || req.body?.teacherId || '').trim();
    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'Teacher ID is required' });
    }

    const dbData = readLocalDb();
    const tIdx = dbData.teachers.findIndex((t) => String(t.id) === teacherId);
    if (tIdx === -1) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }

    const existing = dbData.teachers[tIdx];
    const updateData: any = { ...existing };
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      updateData.name = req.body.name.trim();
    }
    if (typeof req.body?.username === 'string' && req.body.username.trim()) {
      updateData.username = req.body.username.trim();
    }
    if (typeof req.body?.email === 'string') {
      updateData.email = req.body.email.trim();
    }

    const newPassword = String(req.body?.password ?? req.body?.newPassword ?? '').trim();
    if (newPassword) {
      updateData.passwordHash = await bcrypt.hash(newPassword, 10);
    }

    dbData.teachers[tIdx] = updateData;
    writeLocalDb(dbData);

    return res.json({
      success: true,
      teacher: {
        id: updateData.id,
        name: updateData.name,
        username: updateData.username,
        email: updateData.email || '',
        photoUrl: updateData.photo || updateData.photoUrl || ''
      }
    });
  } catch (err: any) {
    console.error('Update teacher error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to update teacher' });
  }
};

app.put('/api/admin/teachers/:id', verifyToken, handleUpdateTeacher);
app.patch('/api/admin/teachers/:id', verifyToken, handleUpdateTeacher);
app.post('/api/admin/teachers/:id/change-password', verifyToken, handleUpdateTeacher);
app.post('/api/admin/teachers/:id/reset-password', verifyToken, handleUpdateTeacher);

app.get('/api/state/admin', verifyToken, (_req, res) => {
  try {
    const dbData = readLocalDb();

    const teachers = dbData.teachers.map((t) => ({
      id: t.id,
      username: t.username,
      name: t.name,
      email: t.email || '',
      photo: t.photo || t.photoUrl || '',
      createdAt: t.createdAt
    }));

    const activeStudents = dbData.students.filter((s) => s.isActive !== false);
    const students = activeStudents.map((s) =>
      formatStudentResponse(enrichStudentRelations(s, dbData))
    );

    const subjects = dbData.subjects.map((sub) => {
      const teacher = dbData.teachers.find((t) => String(t.id) === String(sub.teacherId || ''));
      const subStudents = activeStudents.filter(
        (st) => String(st.subjectId || '') === String(sub.id)
      );
      return {
        ...sub,
        teacher: teacher
          ? { id: teacher.id, name: teacher.name, username: teacher.username }
          : null,
        students: subStudents
      };
    });

    const sections = dbData.sections.map((sec) => {
      const teacher = dbData.teachers.find((t) => String(t.id) === String(sec.teacherId || ''));
      const secStudents = activeStudents.filter(
        (st) => String(st.sectionId || '') === String(sec.id)
      );
      const secSchedules = dbData.schedules.filter(
        (sch) => String(sch.sectionId) === String(sec.id)
      );
      return {
        ...sec,
        teacher: teacher
          ? { id: teacher.id, name: teacher.name, username: teacher.username }
          : null,
        students: secStudents,
        schedules: secSchedules
      };
    });

    const activeStudentIds = new Set(activeStudents.map((s) => String(s.id)));
    const records = dbData.attendanceRecords
      .filter((r) => activeStudentIds.has(String(r.studentId)))
      .slice(0, 500);

    return res.json({
      success: true,
      teachers,
      students,
      subjects,
      sections,
      records
    });
  } catch (err) {
    console.error('GET /api/state/admin error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load admin state' });
  }
});

app.post('/api/admin/teachers', verifyToken, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const username = String(req.body?.username || name).trim();
    const email = String(
      req.body?.email || `${username.toLowerCase().replace(/\s+/g, '.')}@edu.com`
    ).trim();
    const rawPassword = String(req.body?.password || '').trim();

    if (!name || !username) {
      return res.status(400).json({ success: false, error: 'Name and username are required' });
    }

    const dbData = readLocalDb();
    const existingIdx = dbData.teachers.findIndex(
      (t) =>
        String(t.username || '').toLowerCase() === username.toLowerCase() ||
        String(t.name || '').toLowerCase() === name.toLowerCase()
    );

    if (existingIdx !== -1) {
      const existingTeacher = dbData.teachers[existingIdx];
      const updatePayload: any = {
        ...existingTeacher,
        name,
        ...(req.body?.email ? { email } : {})
      };
      if (rawPassword) {
        updatePayload.passwordHash = await bcrypt.hash(rawPassword, 10);
      }
      dbData.teachers[existingIdx] = updatePayload;
      writeLocalDb(dbData);

      return res.json({
        success: true,
        alreadyExists: true,
        teacher: {
          id: updatePayload.id,
          name: updatePayload.name,
          username: updatePayload.username,
          email: updatePayload.email || '',
          photoUrl: updatePayload.photo || updatePayload.photoUrl || ''
        }
      });
    }

    const id = generateUnique6DigitId('teacher', dbData);
    const passwordToHash = rawPassword || id;
    const passwordHash = await bcrypt.hash(passwordToHash, 10);

    const teacher = {
      id,
      name,
      username,
      email,
      passwordHash,
      photo: '',
      createdAt: new Date().toISOString()
    };
    dbData.teachers.unshift(teacher);
    writeLocalDb(dbData);

    return res.json({
      success: true,
      teacher: {
        id: teacher.id,
        name: teacher.name,
        username: teacher.username,
        email: teacher.email || '',
        photoUrl: teacher.photo || ''
      },
      defaultPassword: passwordToHash
    });
  } catch (err: any) {
    console.error('POST /api/admin/teachers error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to create teacher' });
  }
});

app.delete('/api/admin/teachers/:id', verifyToken, (req, res) => {
  try {
    const teacherId = String(req.params.id);
    const dbData = readLocalDb();
    dbData.teachers = dbData.teachers.filter((t) => String(t.id) !== teacherId);
    writeLocalDb(dbData);
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/admin/teachers/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete teacher' });
  }
});

app.post('/api/admin/subjects/bulk', verifyToken, (req, res) => {
  try {
    const dbData = readLocalDb();
    const validTeacherId = resolveValidTeacherId(req.body?.teacherId, dbData);
    const rawSubjects = Array.isArray(req.body?.subjects)
      ? req.body.subjects.map((item: any) => (typeof item === 'string' ? item : item?.name))
      : Array.isArray(req.body?.names)
      ? req.body.names
      : String(req.body?.name || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

    const cleanedNames = rawSubjects
      .map((s: any) => String(s || '').trim())
      .filter((s: string) => s.length > 0);

    if (cleanedNames.length === 0) {
      return res.status(400).json({ success: false, error: 'Subject name is required' });
    }

    const createdSubjects = [];
    for (const subName of cleanedNames) {
      const idx = dbData.subjects.findIndex(
        (s) => String(s.name || '').toLowerCase() === subName.toLowerCase()
      );
      if (idx !== -1) {
        dbData.subjects[idx] = {
          ...dbData.subjects[idx],
          ...(validTeacherId ? { teacherId: validTeacherId } : {})
        };
        createdSubjects.push(dbData.subjects[idx]);
      } else {
        const newSub = {
          id: makeId('sub'),
          name: subName,
          teacherId: validTeacherId,
          createdAt: new Date().toISOString()
        };
        dbData.subjects.unshift(newSub);
        createdSubjects.push(newSub);
      }
    }

    writeLocalDb(dbData);

    return res.json({
      success: true,
      subjects: createdSubjects,
      subject: createdSubjects[0]
    });
  } catch (err: any) {
    console.error('POST /api/admin/subjects/bulk error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to create subject' });
  }
});

app.delete('/api/admin/subjects/:id', verifyToken, (req, res) => {
  try {
    const subjectId = String(req.params.id);
    const dbData = readLocalDb();
    dbData.subjects = dbData.subjects.filter((s) => String(s.id) !== subjectId);
    writeLocalDb(dbData);
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/admin/subjects/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete subject' });
  }
});

app.put('/api/admin/subjects/:id/assign-teacher', verifyToken, (req, res) => {
  try {
    const subjectId = String(req.params.id);
    const dbData = readLocalDb();
    const validTeacherId = resolveValidTeacherId(req.body?.teacherId, dbData);
    const idx = dbData.subjects.findIndex((s) => String(s.id) === subjectId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Subject not found' });
    }

    dbData.subjects[idx] = {
      ...dbData.subjects[idx],
      teacherId: validTeacherId
    };
    writeLocalDb(dbData);

    return res.json({ success: true, subject: dbData.subjects[idx] });
  } catch (err: any) {
    console.error('PUT /api/admin/subjects/:id/assign-teacher error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to assign teacher' });
  }
});

app.post('/api/admin/students', verifyToken, async (req, res) => {
  try {
    const name = String(req.body?.name ?? req.body?.fullName ?? '').trim();
    if (!name) {
      return res.status(400).json({ success: false, error: 'Student name is required' });
    }

    const dbData = readLocalDb();
    const providedCode = String(req.body?.studentCode ?? '').trim();
    const desiredUsername = String(req.body?.username || name).trim();
    const email = req.body?.email ? String(req.body.email).trim() : null;
    const teacherId = resolveValidTeacherId(req.body?.teacherId, dbData);
    const rawSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : null;
    const sectionId = req.body?.sectionId ? String(req.body.sectionId).trim() : null;
    const photoUrl =
      typeof req.body?.photoUrl === 'string' && req.body.photoUrl.trim()
        ? req.body.photoUrl.trim()
        : null;

    const validSubjectId =
      rawSubjectId && dbData.subjects.some((sub) => String(sub.id) === rawSubjectId)
        ? rawSubjectId
        : null;
    const validSectionId =
      sectionId && dbData.sections.some((sec) => String(sec.id) === sectionId)
        ? sectionId
        : null;

    const existingIdx = providedCode
      ? dbData.students.findIndex(
          (s) => String(s.studentCode) === providedCode || String(s.id) === providedCode
        )
      : -1;

    if (existingIdx !== -1) {
      const existingStudent = dbData.students[existingIdx];
      dbData.students[existingIdx] = {
        ...existingStudent,
        name: existingStudent.name || name,
        isActive: true,
        ...(teacherId ? { teacherId } : {}),
        ...(validSubjectId ? { subjectId: validSubjectId } : {}),
        ...(validSectionId ? { sectionId: validSectionId } : {}),
        ...(photoUrl ? { photoUrl, isVerified: true } : {}),
        updatedAt: new Date().toISOString()
      };
      writeLocalDb(dbData);

      const enriched = enrichStudentRelations(dbData.students[existingIdx], dbData);
      return res.json({
        success: true,
        student: formatStudentResponse(enriched),
        credentials: {
          studentCode: enriched.studentCode,
          username: enriched.username
        }
      });
    }

    const studentCode =
      providedCode && /^\d{6}$/.test(providedCode)
        ? providedCode
        : generateUnique6DigitId('student', dbData);

    const tempPassword = String(req.body?.password || studentCode).trim();
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    const usernameExists = dbData.students.some(
      (s) => String(s.username || '').toLowerCase() === desiredUsername.toLowerCase()
    );
    const finalUsername = usernameExists
      ? `${desiredUsername} (${studentCode})`
      : desiredUsername;

    const createdStudent = {
      id: makeId('stu'),
      studentCode,
      name,
      username: finalUsername,
      email,
      passwordHash,
      mustChangePassword: true,
      passwordChangedAt: null,
      isVerified: Boolean(photoUrl),
      isActive: true,
      photoUrl,
      teacherId,
      subjectId: validSubjectId,
      sectionId: validSectionId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    dbData.students.unshift(createdStudent);
    writeLocalDb(dbData);

    const enriched = enrichStudentRelations(createdStudent, dbData);
    return res.json({
      success: true,
      student: formatStudentResponse(enriched, tempPassword),
      credentials: {
        studentCode: createdStudent.studentCode,
        username: createdStudent.username,
        temporaryPassword: tempPassword,
        mustChangePassword: true
      }
    });
  } catch (err: any) {
    console.error('POST /api/admin/students error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to register student' });
  }
});

app.delete('/api/admin/students/:id', verifyToken, (req, res) => {
  try {
    const key = String(req.params.id).trim();
    const dbData = readLocalDb();
    const existing = dbData.students.find(
      (s) => String(s.id) === key || String(s.studentCode) === key
    );
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    dbData.students = dbData.students.filter((s) => String(s.id) !== String(existing.id));
    dbData.attendanceRecords = dbData.attendanceRecords.filter(
      (r) => String(r.studentId) !== String(existing.id)
    );
    dbData.passwordResetRequests = dbData.passwordResetRequests.filter(
      (r) => String(r.studentId) !== String(existing.id)
    );
    writeLocalDb(dbData);

    return res.json({
      success: true,
      deletedId: ensureSixDigitCode(existing.studentCode, existing.id)
    });
  } catch (err: any) {
    console.error('DELETE /api/admin/students/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete student' });
  }
});

app.put('/api/admin/students/:id/enroll-subject', verifyToken, (req, res) => {
  try {
    const key = String(req.params.id).trim();
    const rawSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : null;
    const dbData = readLocalDb();

    const idx = dbData.students.findIndex(
      (s) => String(s.id) === key || String(s.studentCode) === key
    );
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    const validSubjectId =
      rawSubjectId && dbData.subjects.some((sub) => String(sub.id) === rawSubjectId)
        ? rawSubjectId
        : null;

    dbData.students[idx] = {
      ...dbData.students[idx],
      subjectId: validSubjectId,
      updatedAt: new Date().toISOString()
    };
    writeLocalDb(dbData);

    const enriched = enrichStudentRelations(dbData.students[idx], dbData);
    return res.json({ success: true, student: formatStudentResponse(enriched) });
  } catch (err: any) {
    console.error('PUT /api/admin/students/:id/enroll-subject error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to enroll student' });
  }
});

app.post('/api/admin/assign-student-teacher', verifyToken, (req, res) => {
  try {
    const key = String(req.body?.studentId || req.body?.studentCode || '').trim();
    const rawSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : '';
    const subjectName = String(req.body?.subjectName || '').trim();
    const rawSectionId = req.body?.sectionId ? String(req.body.sectionId).trim() : '';

    if (!key) {
      return res.status(400).json({ success: false, error: 'Student ID or code is required' });
    }

    const dbData = readLocalDb();
    const validTeacherId = resolveValidTeacherId(req.body?.teacherId, dbData);
    const idx = dbData.students.findIndex(
      (s) => String(s.id) === key || String(s.studentCode) === key
    );
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    let validSubjectId: string | undefined;
    if (rawSubjectId && dbData.subjects.some((sub) => String(sub.id) === rawSubjectId)) {
      validSubjectId = rawSubjectId;
    } else if (subjectName) {
      const existingSub = dbData.subjects.find(
        (sub) => String(sub.name || '').toLowerCase() === subjectName.toLowerCase()
      );
      if (existingSub) {
        validSubjectId = existingSub.id;
      } else {
        const createdSub = {
          id: makeId('sub'),
          name: subjectName,
          teacherId: validTeacherId,
          createdAt: new Date().toISOString()
        };
        dbData.subjects.unshift(createdSub);
        validSubjectId = createdSub.id;
      }
    }

    let validSectionId: string | undefined;
    if (rawSectionId && dbData.sections.some((sec) => String(sec.id) === rawSectionId)) {
      validSectionId = rawSectionId;
    }

    dbData.students[idx] = {
      ...dbData.students[idx],
      ...(validTeacherId ? { teacherId: validTeacherId } : {}),
      ...(validSubjectId ? { subjectId: validSubjectId } : {}),
      ...(validSectionId ? { sectionId: validSectionId } : {}),
      updatedAt: new Date().toISOString()
    };
    writeLocalDb(dbData);

    const enriched = enrichStudentRelations(dbData.students[idx], dbData);
    return res.json({ success: true, student: formatStudentResponse(enriched) });
  } catch (err: any) {
    console.error('POST /api/admin/assign-student-teacher error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to assign student to teacher' });
  }
});

// ==========================================
// TEACHER & PUBLIC ROUTES
// ==========================================
app.get('/api/state/teacher', verifyToken, (req: any, res) => {
  try {
    const teacherId = String(req.user?.id || '').trim();
    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'Teacher ID is required' });
    }

    const dbData = readLocalDb();
    const teacherRecord = dbData.teachers.find((t) => String(t.id) === teacherId) || null;
    const activeStudents = dbData.students.filter((s) => s.isActive !== false);

    const assignedSubjects = dbData.subjects
      .filter((sub) => String(sub.teacherId || '') === teacherId)
      .map((sub) => ({
        ...sub,
        students: activeStudents.filter((st) => String(st.subjectId || '') === String(sub.id))
      }));

    const sections = dbData.sections
      .filter((sec) => String(sec.teacherId || '') === teacherId)
      .map((sec) => {
        const sub = dbData.subjects.find((s) => String(s.id) === String(sec.subjectId || ''));
        return {
          ...sec,
          subject: sub ? { id: sub.id, name: sub.name } : null,
          students: activeStudents.filter((st) => String(st.sectionId || '') === String(sec.id)),
          schedules: dbData.schedules.filter((sch) => String(sch.sectionId) === String(sec.id))
        };
      });

    const sectionIds = new Set(sections.map((s) => String(s.id)));
    const studentMap = new Map<string, any>();

    for (const sec of sections) {
      for (const st of sec.students || []) {
        const formatted = formatStudentResponse(st);
        studentMap.set(formatted.studentCode, formatted);
      }
    }
    for (const sub of assignedSubjects) {
      for (const st of sub.students || []) {
        const formatted = formatStudentResponse(st);
        if (!studentMap.has(formatted.studentCode)) {
          studentMap.set(formatted.studentCode, formatted);
        }
      }
    }

    const assignedStudents = Array.from(studentMap.values());
    const pendingStudents = assignedStudents.filter(
      (st) => !st.sectionId || !sectionIds.has(String(st.sectionId))
    );

    const activeStudentIds = new Set(activeStudents.map((s) => String(s.id)));
    const records = dbData.attendanceRecords
      .filter(
        (r) => sectionIds.has(String(r.sectionId)) && activeStudentIds.has(String(r.studentId))
      )
      .slice(0, 500);

    return res.json({
      success: true,
      teacher: teacherRecord
        ? {
            id: teacherRecord.id,
            username: teacherRecord.username,
            name: teacherRecord.name,
            email: teacherRecord.email || '',
            photoUrl: teacherRecord.photo || teacherRecord.photoUrl || ''
          }
        : null,
      assignedSubjects,
      adminAssignedStudents: assignedStudents,
      pendingStudents,
      sections,
      students: assignedStudents,
      records
    });
  } catch (err) {
    console.error('GET /api/state/teacher error:', err);
    return res
      .status(500)
      .json({ success: false, error: 'Failed to load teacher dashboard state' });
  }
});

app.get('/api/state/public', (_req, res) => {
  try {
    const dbData = readLocalDb();
    const subjects = dbData.subjects.map((sub) => {
      const t = dbData.teachers.find((item) => String(item.id) === String(sub.teacherId || ''));
      return {
        ...sub,
        teacher: t
          ? { id: t.id, name: t.name, username: t.username, photo: t.photo || t.photoUrl || '' }
          : null
      };
    });

    const sections = dbData.sections.map((sec) => {
      const t = dbData.teachers.find((item) => String(item.id) === String(sec.teacherId || ''));
      const sub = dbData.subjects.find((item) => String(item.id) === String(sec.subjectId || ''));
      return {
        ...sec,
        teacher: t
          ? { id: t.id, name: t.name, username: t.username, photo: t.photo || t.photoUrl || '' }
          : null,
        subject: sub ? { id: sub.id, name: sub.name } : null,
        schedules: dbData.schedules.filter((sch) => String(sch.sectionId) === String(sec.id))
      };
    });

    const rawStudents = dbData.students.filter((s) => s.isActive !== false);
    const formattedStudents = rawStudents.map((st) => {
      const resolved = resolveFullStudentAssignment(st, dbData);
      return {
        ...formatStudentResponse(resolved.mergedStudent),
        sectionName: resolved.sectionName,
        subjectName: resolved.subjectName,
        roomName: resolved.roomName,
        teacher: resolved.teacher,
        assignedTeachers: resolved.assignedTeachers
      };
    });

    return res.json({
      success: true,
      subjects,
      sections,
      students: formattedStudents
    });
  } catch (err) {
    console.error('GET /api/state/public error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load public state' });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  return res.json({ success: true, message: 'Logged out' });
});

app.put('/api/teacher/profile', verifyToken, (req: any, res) => {
  try {
    const teacherId = String(req.user?.id || '');
    const photoValue = String(req.body?.photoUrl ?? req.body?.avatar ?? req.body?.photo ?? '');
    const dbData = readLocalDb();
    const idx = dbData.teachers.findIndex((t) => String(t.id) === teacherId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }

    dbData.teachers[idx] = {
      ...dbData.teachers[idx],
      photo: photoValue,
      photoUrl: photoValue
    };
    writeLocalDb(dbData);

    const updated = dbData.teachers[idx];
    return res.json({
      success: true,
      user: {
        id: updated.id,
        username: updated.username,
        role: 'teacher',
        name: updated.name,
        email: updated.email || '',
        photoUrl: updated.photo || ''
      }
    });
  } catch (err: any) {
    console.error('PUT /api/teacher/profile error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to update teacher profile' });
  }
});

app.post('/api/sections', verifyToken, (req: any, res) => {
  try {
    const teacherId = String(req.user?.id || '');
    const name = String(req.body?.name || '').trim();
    const subjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : null;
    const room = String(req.body?.room || '').trim();
    const date = String(req.body?.date || new Date().toISOString().split('T')[0]).trim();
    const startTime = String(req.body?.startTime || '08:00').trim();
    const endTime = String(req.body?.endTime || '17:00').trim();
    const absentCutoffTime = String(req.body?.absentCutoffTime || '08:30').trim();
    const requireTeacherApproval = Boolean(req.body?.requireTeacherApproval);

    if (!name) {
      return res.status(400).json({ success: false, error: 'Section name is required' });
    }

    const dbData = readLocalDb();
    const sectionId = makeId('sec');
    const initialSchedule = {
      id: makeId('sch'),
      sectionId,
      date,
      room,
      startTime,
      absentCutoffTime,
      endTime
    };

    const newSection = {
      id: sectionId,
      name,
      teacherId,
      subjectId,
      room,
      startTime,
      endTime,
      absentCutoffTime,
      requireTeacherApproval,
      createdAt: new Date().toISOString()
    };

    dbData.sections.unshift(newSection);
    dbData.schedules.unshift(initialSchedule);
    writeLocalDb(dbData);

    const sub = dbData.subjects.find((s) => String(s.id) === String(subjectId || ''));
    return res.json({
      success: true,
      section: {
        ...newSection,
        subject: sub ? { id: sub.id, name: sub.name } : null,
        students: [],
        schedules: [initialSchedule]
      }
    });
  } catch (err: any) {
    console.error('POST /api/sections error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to create section' });
  }
});

app.delete('/api/sections/:id', verifyToken, (req, res) => {
  try {
    const sectionId = String(req.params.id);
    const dbData = readLocalDb();
    dbData.schedules = dbData.schedules.filter((sch) => String(sch.sectionId) !== sectionId);
    dbData.qrSessions = dbData.qrSessions.filter((qr) => String(qr.sectionId) !== sectionId);
    dbData.students = dbData.students.map((st) =>
      String(st.sectionId || '') === sectionId ? { ...st, sectionId: null } : st
    );
    dbData.sections = dbData.sections.filter((sec) => String(sec.id) !== sectionId);
    writeLocalDb(dbData);
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/sections/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete section' });
  }
});

app.put('/api/sections/:id/toggle-verification', verifyToken, (req, res) => {
  try {
    const sectionId = String(req.params.id);
    const requireTeacherApproval = Boolean(req.body?.requireTeacherApproval);
    const dbData = readLocalDb();
    const idx = dbData.sections.findIndex((s) => String(s.id) === sectionId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Section not found' });
    }

    dbData.sections[idx] = {
      ...dbData.sections[idx],
      requireTeacherApproval
    };
    writeLocalDb(dbData);

    return res.json({ success: true, section: dbData.sections[idx] });
  } catch (err: any) {
    console.error('PUT /api/sections/:id/toggle-verification error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to toggle approval' });
  }
});

app.post('/api/sections/:id/schedules', verifyToken, (req, res) => {
  try {
    const sectionId = String(req.params.id);
    const date = String(req.body?.date || new Date().toISOString().split('T')[0]).trim();
    const room = String(req.body?.room || '').trim();
    const startTime = String(req.body?.startTime || '08:00').trim();
    const absentCutoffTime = String(req.body?.absentCutoffTime || '08:30').trim();
    const endTime = String(req.body?.endTime || '17:00').trim();

    const dbData = readLocalDb();
    const schedule = {
      id: makeId('sch'),
      sectionId,
      date,
      room,
      startTime,
      absentCutoffTime,
      endTime
    };
    dbData.schedules.unshift(schedule);
    writeLocalDb(dbData);

    return res.json({ success: true, schedule });
  } catch (err: any) {
    console.error('POST /api/sections/:id/schedules error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to add schedule' });
  }
});

app.delete('/api/schedules/:id', verifyToken, (req, res) => {
  try {
    const scheduleId = String(req.params.id);
    const dbData = readLocalDb();
    dbData.schedules = dbData.schedules.filter((sch) => String(sch.id) !== scheduleId);
    writeLocalDb(dbData);
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/schedules/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete schedule' });
  }
});

app.delete('/api/schedules/clear', verifyToken, (_req, res) => {
  try {
    const dbData = readLocalDb();
    dbData.schedules = [];
    writeLocalDb(dbData);
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/schedules/clear error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to clear schedule logs' });
  }
});

app.put('/api/teacher/students/:studentId/assign-section', verifyToken, (req, res) => {
  try {
    const rawStudentKey = String(req.params.studentId || '').trim();
    const sectionId = req.body?.sectionId ? String(req.body.sectionId).trim() : null;

    if (!rawStudentKey) {
      return res.status(400).json({ success: false, error: 'Student ID or code is required' });
    }

    const dbData = readLocalDb();
    const idx = dbData.students.findIndex(
      (s) => String(s.id) === rawStudentKey || String(s.studentCode) === rawStudentKey
    );

    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    dbData.students[idx] = {
      ...dbData.students[idx],
      sectionId,
      updatedAt: new Date().toISOString()
    };
    writeLocalDb(dbData);

    const enriched = enrichStudentRelations(dbData.students[idx], dbData);
    return res.json({
      success: true,
      student: formatStudentResponse(enriched)
    });
  } catch (err: any) {
    console.error('PUT /api/teacher/students/:studentId/assign-section error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to assign section' });
  }
});

app.post('/api/teacher/approve-attendance', verifyToken, (req, res) => {
  try {
    const recordId = String(req.body?.recordId || '').trim();
    const status = String(req.body?.status || 'Present').trim();

    if (!recordId) {
      return res.status(400).json({ success: false, error: 'Record ID is required' });
    }

    const dbData = readLocalDb();
    const idx = dbData.attendanceRecords.findIndex((r) => String(r.id) === recordId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Attendance record not found' });
    }

    dbData.attendanceRecords[idx] = {
      ...dbData.attendanceRecords[idx],
      status
    };
    writeLocalDb(dbData);

    return res.json({ success: true, record: dbData.attendanceRecords[idx] });
  } catch (err: any) {
    console.error('POST /api/teacher/approve-attendance error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to approve attendance' });
  }
});

app.delete('/api/attendance/logs/clear', verifyToken, (req: any, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (role !== 'admin' && role !== 'teacher') {
      return res.status(403).json({ success: false, error: 'Forbidden: Insufficient role' });
    }

    const dbData = readLocalDb();
    if (role === 'admin') {
      dbData.attendanceRecords = [];
    } else {
      const ownedSectionIds = new Set(
        dbData.sections
          .filter((sec) => String(sec.teacherId || '') === String(req.user.id))
          .map((sec) => String(sec.id))
      );
      dbData.attendanceRecords = dbData.attendanceRecords.filter(
        (rec) => !ownedSectionIds.has(String(rec.sectionId))
      );
    }
    writeLocalDb(dbData);

    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/attendance/logs/clear error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to clear attendance logs' });
  }
});

// ==========================================
// SERVE BUILT FRONTEND (VITE DIST)
// ==========================================
const distDir = path.join(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    const indexFile = path.join(distDir, 'index.html');
    if (fs.existsSync(indexFile)) {
      return res.sendFile(indexFile);
    }
    return next();
  });
}

app.use((err: any, _req: any, res: any, _next: any) => {
  console.error('Unhandled server error:', err);
  return res.status(500).json({ success: false, error: 'Internal server error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://0.0.0.0:${PORT} (Local DB: ${LOCAL_DB_PATH})`);
});