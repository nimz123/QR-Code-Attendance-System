import 'dotenv/config';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';
import prisma from './src/lib/prisma';
import { deletePhoto, isBadPhoto, prepareStorage, readPhoto, savePhoto } from './src/lib/storage';

const app = express();

const PORT = Number(process.env.PORT || 5001);
const JWT_SECRET = process.env.JWT_SECRET || '';
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

if (!JWT_SECRET || !ADMIN_PASSWORD) {
  console.error('JWT_SECRET and ADMIN_PASSWORD must be set (see .env.example).');
  process.exit(1);
}

// Snapshot of the lookup tables, newest first. Writes go straight through Prisma.
async function loadDb() {
  const newest = { orderBy: { createdAt: 'desc' as const } };
  const [teachers, students, subjects, sections, schedules] = await Promise.all([
    prisma.teacher.findMany(newest),
    prisma.student.findMany(newest),
    prisma.subject.findMany(newest),
    prisma.section.findMany(newest),
    prisma.sectionSchedule.findMany(newest)
  ]);
  return {
    teachers: teachers as any[],
    students: students as any[],
    subjects: subjects as any[],
    sections: sections as any[],
    schedules: schedules as any[]
  };
}

type DbSnapshot = Awaited<ReturnType<typeof loadDb>>;

// Strip secrets before a row is sent to a client.
function withoutSecrets(row: any) {
  if (!row) return null;
  const { passwordHash, faceTemplateEncrypted, ...safe } = row;
  return safe;
}

const recordInclude = {
  student: { select: { id: true, studentCode: true, name: true } }
};

function formatRecord(record: any) {
  return { ...record, studentCode: record.student?.studentCode };
}

function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

// ==========================================
// EXPRESS & DATABASE HELPERS
// ==========================================
// Behind a hosting proxy (e.g. Railway) use the visitor's address, not the proxy's
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));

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

function requireRole(...roles: string[]) {
  return [
    verifyToken,
    (req: any, res: any, next: any) =>
      roles.includes(String(req.user?.role))
        ? next()
        : res.status(403).json({ success: false, error: 'Access Denied' })
  ];
}

// Admins manage every section; teachers only their own.
async function canManageSection(user: any, sectionId: string | null | undefined) {
  if (!sectionId) return false;
  const section = await prisma.section.findUnique({ where: { id: String(sectionId) } });
  if (!section) return false;
  return user.role === 'admin' || section.teacherId === String(user.id);
}

function forbidden(res: any) {
  return res.status(403).json({ success: false, error: 'You do not manage this section.' });
}

// Blocks password and code guessing: failed attempts only, per address and account.
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function limitFailures(req: any, res: any, next: any) {
  const account = String(
    req.body?.studentCode || req.body?.studentId || req.body?.username || req.body?.identifier || ''
  ).toLowerCase();
  const key = `${req.ip}|${req.path}|${account}`;
  const now = Date.now();
  let entry = failedAttempts.get(key);
  if (!entry || entry.resetAt < now) entry = { count: 0, resetAt: now + 15 * 60 * 1000 };
  if (entry.count >= 10) {
    return res
      .status(429)
      .json({ success: false, error: 'Too many failed attempts. Try again in 15 minutes.' });
  }
  res.on('finish', () => {
    if (res.statusCode === 400 || res.statusCode === 401) {
      entry!.count += 1;
      failedAttempts.set(key, entry!);
    }
  });
  return next();
}

// Removes stored photo files that no student, teacher or attendance record still uses.
async function deleteUnusedPhotos(urls: (string | null | undefined)[]) {
  for (const url of new Set(urls)) {
    if (!url?.startsWith('/api/photos/')) continue;
    const uses = await Promise.all([
      prisma.student.count({ where: { photoUrl: url } }),
      prisma.teacher.count({ where: { photo: url } }),
      prisma.attendanceRecord.count({ where: { photoUrl: url } })
    ]);
    if (uses.every((n) => n === 0)) {
      await deletePhoto(url).catch((err) => console.error('Could not delete photo:', err));
    }
  }
}

function randomPassword(): string {
  return crypto.randomBytes(6).toString('base64url');
}

function isBcryptHashValue(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (value.startsWith('$2a$') || value.startsWith('$2b$') || value.startsWith('$2y$'))
  );
}

function generateUnique6DigitId(model: 'teacher' | 'student', dbData: DbSnapshot): string {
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

function resolveValidTeacherId(rawTeacherId: unknown, dbData: DbSnapshot): string | null {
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
  dbData: DbSnapshot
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

function enrichStudentRelations(student: any, dbData: DbSnapshot) {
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
  const safeTeacher = withoutSecrets(teacher);

  const schedules = section
    ? dbData.schedules.filter((sch) => String(sch.sectionId) === String(section.id))
    : [];

  return {
    ...student,
    section: section
      ? {
          ...section,
          subject,
          teacher: safeTeacher,
          schedules
        }
      : null,
    subject: subject
      ? {
          ...subject,
          teacher: safeTeacher
        }
      : null,
    teacher: safeTeacher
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

function resolveFullStudentAssignment(student: any, dbData: DbSnapshot) {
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
    teacher: withoutSecrets(effectiveTeacher),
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
app.get('/api/health', async (_req, res) => {
  try {
    const [teachers, students, sections, records] = await Promise.all([
      prisma.teacher.count(),
      prisma.student.count(),
      prisma.section.count(),
      prisma.attendanceRecord.count()
    ]);
    return res.json({
      success: true,
      status: 'ok',
      database: 'postgresql',
      counts: { teachers, students, sections, records }
    });
  } catch (err) {
    console.error('Health check failed:', err);
    return res.status(503).json({ success: false, status: 'error', database: 'postgresql' });
  }
});

// File names are random and unguessable, so <img> tags can load them without a token
app.get('/api/photos/:key', async (req, res) => {
  try {
    const photo = await readPhoto(String(req.params.key));
    if (!photo) return res.status(404).json({ success: false, error: 'Photo not found' });
    res.set({
      'Content-Type': photo.type,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    });
    return photo.body.pipe(res);
  } catch (err) {
    console.error('GET /api/photos error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load photo' });
  }
});

// ==========================================
// FACE ROUTES (DISABLED - PHOTO & CREDENTIAL MODE)
// ==========================================
app.post('/api/face/challenge', async (_req, res) => {
  return res.json({
    success: true,
    disabled: true,
    nonce: crypto.randomBytes(16).toString('hex')
  });
});

app.post('/api/face/enroll', async (_req, res) => {
  return res.json({
    success: true,
    verified: true,
    disabled: true,
    status: 'DISABLED'
  });
});

app.post('/api/face/verify', async (_req, res) => {
  return res.json({
    success: true,
    verified: true,
    disabled: true,
    status: 'DISABLED'
  });
});

app.post('/api/admin/students/:studentId/reset-face', requireRole('admin'), async (req: any, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin access only' });
    }

    const rawId = String(req.params?.studentId || '').trim();
    const adminId = String(req.user?.id || req.body?.adminId || 'admin').trim();
    const dbData = await loadDb();

    const idx = dbData.students.findIndex(
      (s) => String(s.id) === rawId || String(s.studentCode) === rawId
    );
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Student not found.' });
    }

    const updated = await prisma.student.update({
      where: { id: dbData.students[idx].id },
      data: {
        faceTemplateEncrypted: null,
        faceVerificationStatus: 'DISABLED',
        isVerified: true,
        faceResetAt: new Date(),
        faceResetByAdminId: adminId
      }
    });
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
app.post('/api/attendance/scan', limitFailures, async (req, res) => {
  try {
    const studentId = String(req.body?.studentId || '').trim();
    const password = String(req.body?.password || '').trim();
    const capturedPhoto = String(
      req.body?.capturedPhoto || req.body?.photoDataUrl || req.body?.photoUrl || ''
    ).trim();
    const qrToken = String(req.body?.qrToken || '').trim();

    let parsedQr: any = {};
    try {
      parsedQr =
        typeof req.body?.qrData === 'string'
          ? JSON.parse(req.body.qrData)
          : req.body?.qrData || {};
    } catch {}
    const type = parsedQr?.type === 'Out' ? 'Out' : 'In';

    if (!studentId || !password) {
      return res
        .status(400)
        .json({ success: false, error: 'Student ID and password are required.' });
    }

    const dbData = await loadDb();
    const found = dbData.students.find(
      (s) => s.isActive !== false && (s.id === studentId || s.studentCode === studentId)
    );
    const passOk = found ? await bcrypt.compare(password, found.passwordHash) : false;
    if (!found || !passOk) {
      return res.status(401).json({ success: false, error: 'Invalid password!' });
    }
    const student = enrichStudentRelations(found, dbData);

    let sectionId: string | null;
    if (qrToken) {
      const session = await prisma.qRSession.findUnique({ where: { token: qrToken } });
      if (!session) {
        return res.status(400).json({ success: false, error: 'This QR code is not valid.' });
      }
      if (session.type !== type) {
        return res
          .status(400)
          .json({ success: false, error: `This QR code is for Time-${session.type}.` });
      }
      sectionId = session.sectionId;
    } else {
      sectionId = resolveValidSectionId(
        parsedQr?.sectionId || req.body?.sectionId,
        student.sectionId,
        student,
        dbData
      );
    }

    if (!sectionId) {
      return res.status(400).json({
        success: false,
        error: 'No section found. Ask your teacher to assign one.'
      });
    }

    if (isBadPhoto(capturedPhoto)) {
      return res.status(400).json({ success: false, error: 'Photo must be a JPEG, PNG or WebP image.' });
    }
    const storedPhoto = await savePhoto(capturedPhoto);
    if (storedPhoto) {
      await prisma.student.update({
        where: { id: found.id },
        data: { photoUrl: storedPhoto }
      });
    }

    const now = new Date();
    const finalPhoto = storedPhoto || found.photoUrl || '';
    const record = formatRecord(
      await prisma.attendanceRecord.create({
        data: {
          id: makeId('att'),
          studentId: found.id,
          sectionId,
          date: now.toISOString().split('T')[0],
          time: now.toTimeString().slice(0, 5),
          type,
          status: 'Present',
          photoUrl: finalPhoto
        },
        include: recordInclude
      })
    );

    return res.json({ success: true, photoUrl: finalPhoto, record });
  } catch (err) {
    console.error('POST /api/attendance/scan error:', err);
    return res.status(500).json({ success: false, error: 'Failed to record attendance.' });
  }
});

app.post('/api/attendance/qr-session', requireRole('teacher', 'admin'), async (req: any, res) => {
  try {
    const sectionId = String(req.body?.sectionId || '').trim();
    const type = /out/i.test(String(req.body?.type || '')) ? 'Out' : 'In';
    if (!(await canManageSection(req.user, sectionId))) return forbidden(res);

    const section = await prisma.section.findUniqueOrThrow({
      where: { id: sectionId },
      include: { subject: true, teacher: true }
    });

    // One reusable code per section and type
    const session =
      (await prisma.qRSession.findFirst({ where: { sectionId, type } })) ||
      (await prisma.qRSession.create({
        data: { sectionId, type, token: crypto.randomBytes(24).toString('hex') }
      }));

    const content = JSON.stringify({
      system: 'KHLARESKWELA_ATTENDANCE_QR',
      token: session.token,
      mode: type === 'Out' ? 'TIME_OUT' : 'TIME_IN',
      teacherId: section.teacherId,
      sectionId: section.id,
      sectionName: section.name,
      subjectId: section.subjectId
    });

    return res.json({
      success: true,
      qrImageUrl: await QRCode.toDataURL(content, { width: 512, margin: 2 })
    });
  } catch (err) {
    console.error('POST /api/attendance/qr-session error:', err);
    return res.status(500).json({ success: false, error: 'Failed to generate QR code.' });
  }
});

app.post('/api/student/verify-attendance', requireRole('student'), async (req: any, res) => {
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

    const dbData = await loadDb();
    const userKey = String(req.user?.id || req.user?.studentCode || '').trim();
    const studentIdx = dbData.students.findIndex(
      (s) => s.isActive !== false && (String(s.id) === userKey || String(s.studentCode) === userKey)
    );

    if (studentIdx === -1) {
      return res.status(404).json({ success: false, error: 'Student account not found.' });
    }

    const student = enrichStudentRelations(dbData.students[studentIdx], dbData);

    let session = await prisma.qRSession.findUnique({ where: { token: qrToken } });
    if (!session) {
      try {
        const token = String(JSON.parse(qrToken)?.token || '');
        if (token) session = await prisma.qRSession.findUnique({ where: { token } });
      } catch {}
    }
    if (!session) {
      return res.status(400).json({ success: false, error: 'This QR code is not valid.' });
    }
    const validSectionId = session.sectionId;

    if (isBadPhoto(capturedPhoto)) {
      return res.status(400).json({ success: false, error: 'Photo must be a JPEG, PNG or WebP image.' });
    }
    const storedPhoto = await savePhoto(capturedPhoto);
    await prisma.student.update({
      where: { id: dbData.students[studentIdx].id },
      data: { photoUrl: storedPhoto }
    });

    const now = new Date();
    const finalPhoto = storedPhoto;

    const record = formatRecord(
      await prisma.attendanceRecord.create({
        data: {
          id: makeId('att'),
          studentId: dbData.students[studentIdx].id,
          sectionId: validSectionId,
          date: now.toISOString().split('T')[0],
          time: now.toTimeString().slice(0, 5),
          type: session.type,
          status: 'Present',
          photoUrl: finalPhoto
        },
        include: recordInclude
      })
    );

    const updatedSection = dbData.sections.find((s) => String(s.id) === String(validSectionId));

    return res.json({
      success: true,
      verified: true,
      status: 'Present',
      sectionName: updatedSection?.name || '',
      type: session.type,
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
app.post('/api/auth/login', limitFailures, async (req, res) => {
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

    const adminUser = ADMIN_USERNAME;

    if (rawIdentifier.toLowerCase() === adminUser.toLowerCase() && password === ADMIN_PASSWORD) {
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

    const dbData = await loadDb();
    const teacher = dbData.teachers.find(
      (t) =>
        String(t.id) === rawIdentifier ||
        String(t.username || '').toLowerCase() === rawIdentifier.toLowerCase() ||
        String(t.email || '').toLowerCase() === rawIdentifier.toLowerCase()
    );

    if (teacher) {
      const isTeacherPasswordValid = isBcryptHashValue(teacher.passwordHash)
        ? await bcrypt.compare(password, teacher.passwordHash).catch(() => false)
        : false;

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
        : false;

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

app.get('/api/auth/me', verifyToken, async (req: any, res) => {
  try {
    const id = String(req.user?.id || '');
    const role = String(req.user?.role || '').toLowerCase();

    if (role === 'admin') {
      return res.json({
        success: true,
        user: {
          id: 'admin',
          username: ADMIN_USERNAME,
          role: 'admin',
          name: 'Administrator',
          email: 'admin@edu.com'
        }
      });
    }

    const dbData = await loadDb();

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

    const dbData = await loadDb();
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
      : false;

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
    dbData.students[studentIdx] = await prisma.student.update({
      where: { id: student.id },
      data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() }
    });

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

app.post('/api/auth/forgot-password', limitFailures, async (req, res) => {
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

    const dbData = await loadDb();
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

    const existingPending = await prisma.passwordResetRequest.findFirst({
      where: { studentId: student.id, status: { in: ['PENDING', 'APPROVED'] } }
    });

    if (!existingPending) {
      await prisma.passwordResetRequest.create({
        data: {
          id: makeId('pwd_rst'),
          studentId: student.id,
          studentCode: student.studentCode
        }
      });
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

app.post('/api/auth/reset-password', limitFailures, async (req, res) => {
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

    const dbData = await loadDb();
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
    const resetReq = await prisma.passwordResetRequest.findFirst({
      where: { studentId: student.id, status: 'APPROVED', resetCode: code }
    });

    if (!resetReq) {
      return res.status(400).json({
        success: false,
        error: 'Verification code is invalid or expired. Request a new code from the Admin.'
      });
    }

    if (!resetReq.expiresAt || new Date() > new Date(resetReq.expiresAt)) {
      await prisma.passwordResetRequest.update({
        where: { id: resetReq.id },
        data: { status: 'EXPIRED' }
      });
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
    await prisma.student.update({
      where: { id: student.id },
      data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() }
    });
    await prisma.passwordResetRequest.update({
      where: { id: resetReq.id },
      data: { status: 'USED', usedAt: new Date() }
    });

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
app.get('/api/admin/password-resets', requireRole('admin'), async (req: any, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin access only' });
    }

    const dbData = await loadDb();
    const openRequests = await prisma.passwordResetRequest.findMany({
      where: { status: { in: ['PENDING', 'APPROVED'] } },
      orderBy: { createdAt: 'desc' }
    });
    const requests = openRequests.map((r) => {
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

app.post('/api/admin/password-resets/:requestId/approve', requireRole('admin'), async (req: any, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin access only' });
    }

    const requestId = String(req.params.requestId || '').trim();
    const dbData = await loadDb();
    const existingRequest = await prisma.passwordResetRequest.findUnique({
      where: { id: requestId }
    });
    if (!existingRequest) {
      return res.status(404).json({ success: false, error: 'Recovery request not found' });
    }

    const resetCode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const updated = await prisma.passwordResetRequest.update({
      where: { id: requestId },
      data: { status: 'APPROVED', resetCode, expiresAt: new Date(expiresAt) }
    });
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

    const dbData = await loadDb();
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

    await prisma.teacher.update({
      where: { id: teacherId },
      data: {
        name: updateData.name,
        username: updateData.username,
        email: updateData.email,
        passwordHash: updateData.passwordHash
      }
    });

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

app.put('/api/admin/teachers/:id', requireRole('admin'), handleUpdateTeacher);
app.patch('/api/admin/teachers/:id', requireRole('admin'), handleUpdateTeacher);
app.post('/api/admin/teachers/:id/change-password', requireRole('admin'), handleUpdateTeacher);
app.post('/api/admin/teachers/:id/reset-password', requireRole('admin'), handleUpdateTeacher);

app.get('/api/state/admin', requireRole('admin'), async (_req, res) => {
  try {
    const dbData = await loadDb();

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
        students: subStudents.map(withoutSecrets)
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
        students: secStudents.map(withoutSecrets),
        schedules: secSchedules
      };
    });

    const activeStudentIds = new Set(activeStudents.map((s) => String(s.id)));
    const records = (
      await prisma.attendanceRecord.findMany({
        where: { studentId: { in: [...activeStudentIds] } },
        include: recordInclude,
        orderBy: { createdAt: 'desc' },
        take: 500
      })
    ).map(formatRecord);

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

app.post('/api/admin/teachers', requireRole('admin'), async (req, res) => {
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

    const dbData = await loadDb();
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
      await prisma.teacher.update({
        where: { id: existingTeacher.id },
        data: {
          name: updatePayload.name,
          email: updatePayload.email,
          passwordHash: updatePayload.passwordHash
        }
      });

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
    const passwordToHash = rawPassword || randomPassword();
    const passwordHash = await bcrypt.hash(passwordToHash, 10);

    const teacher = await prisma.teacher.create({
      data: { id, name, username, email, passwordHash, photo: '' }
    });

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

app.delete('/api/admin/teachers/:id', requireRole('admin'), async (req, res) => {
  try {
    const teacherId = String(req.params.id);
    const teacher = await prisma.teacher.findUnique({ where: { id: teacherId } });
    await prisma.teacher.deleteMany({ where: { id: teacherId } });
    await deleteUnusedPhotos([teacher?.photo]);
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/admin/teachers/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete teacher' });
  }
});

app.post('/api/admin/subjects/bulk', requireRole('admin'), async (req, res) => {
  try {
    const dbData = await loadDb();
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
        dbData.subjects[idx] = await prisma.subject.update({
          where: { id: dbData.subjects[idx].id },
          data: validTeacherId ? { teacherId: validTeacherId } : {}
        });
        createdSubjects.push(dbData.subjects[idx]);
      } else {
        const newSub = await prisma.subject.create({
          data: { id: makeId('sub'), name: subName, teacherId: validTeacherId }
        });
        dbData.subjects.unshift(newSub);
        createdSubjects.push(newSub);
      }
    }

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

app.delete('/api/admin/subjects/:id', requireRole('admin'), async (req, res) => {
  try {
    const subjectId = String(req.params.id);
    await prisma.subject.deleteMany({ where: { id: subjectId } });
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/admin/subjects/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete subject' });
  }
});

app.put('/api/admin/subjects/:id/assign-teacher', requireRole('admin'), async (req, res) => {
  try {
    const subjectId = String(req.params.id);
    const dbData = await loadDb();
    const validTeacherId = resolveValidTeacherId(req.body?.teacherId, dbData);
    const idx = dbData.subjects.findIndex((s) => String(s.id) === subjectId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Subject not found' });
    }

    const subject = await prisma.subject.update({
      where: { id: subjectId },
      data: { teacherId: validTeacherId }
    });

    return res.json({ success: true, subject });
  } catch (err: any) {
    console.error('PUT /api/admin/subjects/:id/assign-teacher error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to assign teacher' });
  }
});

app.post('/api/admin/students', requireRole('admin'), async (req, res) => {
  try {
    const name = String(req.body?.name ?? req.body?.fullName ?? '').trim();
    if (!name) {
      return res.status(400).json({ success: false, error: 'Student name is required' });
    }

    const dbData = await loadDb();
    const providedCode = String(req.body?.studentCode ?? '').trim();
    const desiredUsername = String(req.body?.username || name).trim();
    const email = req.body?.email ? String(req.body.email).trim() : null;
    const teacherId = resolveValidTeacherId(req.body?.teacherId, dbData);
    const rawSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : null;
    const sectionId = req.body?.sectionId ? String(req.body.sectionId).trim() : null;
    const rawPhoto =
      typeof req.body?.photoUrl === 'string' ? req.body.photoUrl.trim() : '';
    if (isBadPhoto(rawPhoto)) {
      return res.status(400).json({ success: false, error: 'Photo must be a JPEG, PNG or WebP image.' });
    }
    const photoUrl = (await savePhoto(rawPhoto)) || null;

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
      dbData.students[existingIdx] = await prisma.student.update({
      where: { id: dbData.students[existingIdx].id },
      data: {
        name: existingStudent.name || name,
        isActive: true,
        ...(teacherId ? { teacherId } : {}),
        ...(validSubjectId ? { subjectId: validSubjectId } : {}),
        ...(validSectionId ? { sectionId: validSectionId } : {}),
        ...(photoUrl ? { photoUrl, isVerified: true } : {})
      }
    });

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

    const tempPassword = randomPassword();
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    const usernameExists = dbData.students.some(
      (s) => String(s.username || '').toLowerCase() === desiredUsername.toLowerCase()
    );
    const finalUsername = usernameExists
      ? `${desiredUsername} (${studentCode})`
      : desiredUsername;

    const createdStudent = await prisma.student.create({
      data: {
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
      sectionId: validSectionId
      }
    });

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

app.delete('/api/admin/students/:id', requireRole('admin'), async (req, res) => {
  try {
    const key = String(req.params.id).trim();
    const dbData = await loadDb();
    const existing = dbData.students.find(
      (s) => String(s.id) === key || String(s.studentCode) === key
    );
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    const records = await prisma.attendanceRecord.findMany({
      where: { studentId: existing.id },
      select: { photoUrl: true }
    });
    // attendance records and reset requests are removed by cascade
    await prisma.student.delete({ where: { id: existing.id } });
    await deleteUnusedPhotos([existing.photoUrl, ...records.map((r) => r.photoUrl)]);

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

app.put('/api/admin/students/:id/enroll-subject', requireRole('admin'), async (req, res) => {
  try {
    const key = String(req.params.id).trim();
    const rawSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : null;
    const dbData = await loadDb();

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

    dbData.students[idx] = await prisma.student.update({
      where: { id: dbData.students[idx].id },
      data: { subjectId: validSubjectId }
    });

    const enriched = enrichStudentRelations(dbData.students[idx], dbData);
    return res.json({ success: true, student: formatStudentResponse(enriched) });
  } catch (err: any) {
    console.error('PUT /api/admin/students/:id/enroll-subject error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to enroll student' });
  }
});

app.post('/api/admin/assign-student-teacher', requireRole('admin'), async (req, res) => {
  try {
    const key = String(req.body?.studentId || req.body?.studentCode || '').trim();
    const rawSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : '';
    const subjectName = String(req.body?.subjectName || '').trim();
    const rawSectionId = req.body?.sectionId ? String(req.body.sectionId).trim() : '';

    if (!key) {
      return res.status(400).json({ success: false, error: 'Student ID or code is required' });
    }

    const dbData = await loadDb();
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
        const createdSub = await prisma.subject.create({
          data: { id: makeId('sub'), name: subjectName, teacherId: validTeacherId }
        });
        dbData.subjects.unshift(createdSub);
        validSubjectId = createdSub.id;
      }
    }

    let validSectionId: string | undefined;
    if (rawSectionId && dbData.sections.some((sec) => String(sec.id) === rawSectionId)) {
      validSectionId = rawSectionId;
    }

    dbData.students[idx] = await prisma.student.update({
      where: { id: dbData.students[idx].id },
      data: {
        ...(validTeacherId ? { teacherId: validTeacherId } : {}),
        ...(validSubjectId ? { subjectId: validSubjectId } : {}),
        ...(validSectionId ? { sectionId: validSectionId } : {})
      }
    });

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
app.get('/api/state/teacher', requireRole('teacher'), async (req: any, res) => {
  try {
    const teacherId = String(req.user?.id || '').trim();
    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'Teacher ID is required' });
    }

    const dbData = await loadDb();
    const teacherRecord = dbData.teachers.find((t) => String(t.id) === teacherId) || null;
    const activeStudents = dbData.students.filter((s) => s.isActive !== false);

    const assignedSubjects = dbData.subjects
      .filter((sub) => String(sub.teacherId || '') === teacherId)
      .map((sub) => ({
        ...sub,
        students: activeStudents
          .filter((st) => String(st.subjectId || '') === String(sub.id))
          .map(withoutSecrets)
      }));

    const sections = dbData.sections
      .filter((sec) => String(sec.teacherId || '') === teacherId)
      .map((sec) => {
        const sub = dbData.subjects.find((s) => String(s.id) === String(sec.subjectId || ''));
        return {
          ...sec,
          subject: sub ? { id: sub.id, name: sub.name } : null,
          students: activeStudents
            .filter((st) => String(st.sectionId || '') === String(sec.id))
            .map(withoutSecrets),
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
    const records = (
      await prisma.attendanceRecord.findMany({
        where: {
          sectionId: { in: [...sectionIds] },
          studentId: { in: [...activeStudentIds] }
        },
        include: recordInclude,
        orderBy: { createdAt: 'desc' },
        take: 500
      })
    ).map(formatRecord);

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

app.get('/api/state/public', async (_req, res) => {
  try {
    const dbData = await loadDb();
    const publicTeacher = (id: unknown) => {
      const t = dbData.teachers.find((item) => item.id === id);
      return t ? { id: t.id, name: t.name, photo: t.photo || '' } : null;
    };
    const publicSubject = (id: unknown) => {
      const sub = dbData.subjects.find((item) => item.id === id);
      return sub ? { id: sub.id, name: sub.name, teacherId: sub.teacherId } : null;
    };

    const subjects = dbData.subjects.map((sub) => ({
      ...publicSubject(sub.id),
      teacher: publicTeacher(sub.teacherId)
    }));

    const sections = dbData.sections.map((sec) => ({
      ...sec,
      teacher: publicTeacher(sec.teacherId),
      subject: publicSubject(sec.subjectId),
      schedules: dbData.schedules.filter((sch) => sch.sectionId === sec.id)
    }));

    // No student codes, photos, emails or usernames without signing in
    const students = dbData.students
      .filter((s) => s.isActive !== false)
      .map((st) => {
        const resolved = resolveFullStudentAssignment(st, dbData);
        const teacher = publicTeacher(resolved.mergedStudent.teacherId);
        return {
          id: st.id,
          name: st.name,
          teacherId: resolved.mergedStudent.teacherId,
          subjectId: resolved.mergedStudent.subjectId,
          sectionId: resolved.mergedStudent.sectionId,
          sectionName: resolved.sectionName,
          subjectName: resolved.subjectName,
          roomName: resolved.roomName,
          teacher,
          assignedTeachers: teacher ? [teacher] : []
        };
      });

    return res.json({ success: true, subjects, sections, students });
  } catch (err) {
    console.error('GET /api/state/public error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load public state' });
  }
});

app.post('/api/auth/logout', async (_req, res) => {
  return res.json({ success: true, message: 'Logged out' });
});

app.put('/api/teacher/profile', requireRole('teacher'), async (req: any, res) => {
  try {
    const teacherId = String(req.user?.id || '');
    const photoValue = String(req.body?.photoUrl ?? req.body?.avatar ?? req.body?.photo ?? '');
    const existing = await prisma.teacher.findUnique({ where: { id: teacherId } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }
    if (isBadPhoto(photoValue)) {
      return res.status(400).json({ success: false, error: 'Photo must be a JPEG, PNG or WebP image.' });
    }

    const updated = await prisma.teacher.update({
      where: { id: teacherId },
      data: { photo: await savePhoto(photoValue) }
    });
    await deleteUnusedPhotos([existing.photo]);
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

app.post('/api/sections', requireRole('teacher'), async (req: any, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const requestedSubjectId = req.body?.subjectId ? String(req.body.subjectId).trim() : null;
    const room = String(req.body?.room || '').trim();
    const date = String(req.body?.date || new Date().toISOString().split('T')[0]).trim();
    const startTime = String(req.body?.startTime || '08:00').trim();
    const endTime = String(req.body?.endTime || '17:00').trim();
    const absentCutoffTime = String(req.body?.absentCutoffTime || '08:30').trim();
    const requireTeacherApproval = Boolean(req.body?.requireTeacherApproval);

    if (!name) {
      return res.status(400).json({ success: false, error: 'Section name is required' });
    }

    const dbData = await loadDb();
    const teacherId = resolveValidTeacherId(req.user?.id, dbData);
    const subjectId =
      dbData.subjects.find((s) => String(s.id) === requestedSubjectId)?.id || null;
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
      requireTeacherApproval
    };

    await prisma.$transaction([
      prisma.section.create({ data: newSection }),
      prisma.sectionSchedule.create({ data: initialSchedule })
    ]);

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

app.delete('/api/sections/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (!(await canManageSection(req.user, req.params.id))) return forbidden(res);
    const sectionId = String(req.params.id);
    // schedules and QR sessions cascade; students and records are unlinked
    await prisma.section.deleteMany({ where: { id: sectionId } });
    return res.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/sections/:id error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to delete section' });
  }
});

app.put('/api/sections/:id/toggle-verification', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (!(await canManageSection(req.user, req.params.id))) return forbidden(res);
    const sectionId = String(req.params.id);
    const requireTeacherApproval = Boolean(req.body?.requireTeacherApproval);
    const dbData = await loadDb();
    const idx = dbData.sections.findIndex((s) => String(s.id) === sectionId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Section not found' });
    }

    const section = await prisma.section.update({
      where: { id: sectionId },
      data: { requireTeacherApproval }
    });

    return res.json({ success: true, section });
  } catch (err: any) {
    console.error('PUT /api/sections/:id/toggle-verification error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to toggle approval' });
  }
});

app.post('/api/sections/:id/schedules', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (!(await canManageSection(req.user, req.params.id))) return forbidden(res);
    const sectionId = String(req.params.id);
    const date = String(req.body?.date || new Date().toISOString().split('T')[0]).trim();
    const room = String(req.body?.room || '').trim();
    const startTime = String(req.body?.startTime || '08:00').trim();
    const absentCutoffTime = String(req.body?.absentCutoffTime || '08:30').trim();
    const endTime = String(req.body?.endTime || '17:00').trim();

    const section = await prisma.section.findUnique({ where: { id: sectionId } });
    if (!section) {
      return res.status(404).json({ success: false, error: 'Section not found' });
    }

    const schedule = {
      id: makeId('sch'),
      sectionId,
      date,
      room,
      startTime,
      absentCutoffTime,
      endTime
    };
    await prisma.sectionSchedule.create({ data: schedule });

    return res.json({ success: true, schedule });
  } catch (err: any) {
    console.error('POST /api/sections/:id/schedules error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to add schedule' });
  }
});

app.delete('/api/schedules/clear', requireRole('teacher', 'admin'), async (req: any, res) => {
  try {
    await prisma.sectionSchedule.deleteMany({
      where: req.user.role === 'admin' ? {} : { section: { teacherId: String(req.user.id) } }
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/schedules/clear error:', err);
    return res.status(500).json({ success: false, error: 'Failed to clear schedule logs' });
  }
});

app.delete('/api/schedules/:id', requireRole('teacher', 'admin'), async (req: any, res) => {
  try {
    const schedule = await prisma.sectionSchedule.findUnique({
      where: { id: String(req.params.id) }
    });
    if (schedule) {
      if (!(await canManageSection(req.user, schedule.sectionId))) return forbidden(res);
      await prisma.sectionSchedule.delete({ where: { id: schedule.id } });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/schedules/:id error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete schedule' });
  }
});

app.put('/api/teacher/students/:studentId/assign-section', requireRole('teacher'), async (req, res) => {
  try {
    const rawStudentKey = String(req.params.studentId || '').trim();
    const sectionId = req.body?.sectionId ? String(req.body.sectionId).trim() : null;

    if (!rawStudentKey) {
      return res.status(400).json({ success: false, error: 'Student ID or code is required' });
    }

    const dbData = await loadDb();
    const idx = dbData.students.findIndex(
      (s) => String(s.id) === rawStudentKey || String(s.studentCode) === rawStudentKey
    );

    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    if (sectionId && !dbData.sections.some((s) => String(s.id) === sectionId)) {
      return res.status(404).json({ success: false, error: 'Section not found' });
    }

    const target = dbData.students[idx];
    const mine = (list: any[], id: unknown) =>
      list.some((item) => item.id === id && item.teacherId === String((req as any).user.id));
    const isMyStudent =
      target.teacherId === String((req as any).user.id) ||
      mine(dbData.sections, target.sectionId) ||
      mine(dbData.subjects, target.subjectId);
    if (!isMyStudent || (sectionId && !mine(dbData.sections, sectionId))) {
      return res.status(403).json({ success: false, error: 'Access Denied' });
    }

    dbData.students[idx] = await prisma.student.update({
      where: { id: dbData.students[idx].id },
      data: { sectionId }
    });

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

app.post('/api/teacher/approve-attendance', requireRole('teacher'), async (req: any, res) => {
  try {
    const recordId = String(req.body?.recordId || '').trim();
    const status = String(req.body?.status || 'Present').trim();

    if (!recordId) {
      return res.status(400).json({ success: false, error: 'Record ID is required' });
    }

    const existing = await prisma.attendanceRecord.findUnique({ where: { id: recordId } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Attendance record not found' });
    }

    if (!(await canManageSection(req.user, existing.sectionId))) return forbidden(res);

    const record = formatRecord(
      await prisma.attendanceRecord.update({
        where: { id: recordId },
        data: { status },
        include: recordInclude
      })
    );

    return res.json({ success: true, record });
  } catch (err: any) {
    console.error('POST /api/teacher/approve-attendance error:', err);
    return res
      .status(500)
      .json({ success: false, error: err?.message || 'Failed to approve attendance' });
  }
});

app.delete('/api/attendance/logs/clear', verifyToken, async (req: any, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (role !== 'admin' && role !== 'teacher') {
      return res.status(403).json({ success: false, error: 'Forbidden: Insufficient role' });
    }

    const where = role === 'admin' ? {} : { section: { teacherId: String(req.user.id) } };
    const records = await prisma.attendanceRecord.findMany({ where, select: { photoUrl: true } });
    await prisma.attendanceRecord.deleteMany({ where });
    await deleteUnusedPhotos(records.map((r) => r.photoUrl));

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
  app.get('*', async (req, res, next) => {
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

Promise.all([prisma.$connect(), prepareStorage()])
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running on http://0.0.0.0:${PORT} (PostgreSQL connected)`);
    });
  })
  .catch((err) => {
    console.error('Could not start. Check DATABASE_URL and the S3_* settings.', err);
    process.exit(1);
  });
