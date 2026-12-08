import 'dotenv/config';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';
import prisma from './src/lib/prisma';
import {
  classTimes,
  isNoClassNote,
  markAbsences,
  minutesOfDay,
  statusForTimeIn
} from './src/lib/attendance';
import { classesOfStudent, isInClass, studentsOfClass, studentsOfTeacher } from './src/lib/classes';
import { localDate } from './src/lib/dates';
import { deletePhoto, isBadPhoto, prepareStorage, readPhoto, savePhoto } from './src/lib/storage';
import { tabletState } from './src/lib/tablet';

// School time, whatever the host's clock is set to
process.env.TZ ||= 'Asia/Manila';

const app = express();

const PORT = Number(process.env.PORT || 5001);
const JWT_SECRET = process.env.JWT_SECRET || '';
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

if (!JWT_SECRET || !ADMIN_PASSWORD) {
  console.error('JWT_SECRET and ADMIN_PASSWORD must be set (see .env.example).');
  process.exit(1);
}

// By database id or 6-digit student ID
function findStudent(key: unknown) {
  const id = String(key || '').trim();
  return prisma.student.findFirst({ where: { OR: [{ id }, { studentCode: id }] } });
}

const classInclude = {
  section: { select: { id: true, name: true } },
  subject: { select: { id: true, name: true } }
};

// A student with their section, every class they take and those classes' teachers
async function studentProfile(student: any) {
  const [section, classes] = await Promise.all([
    student.sectionId
      ? prisma.section.findUnique({
          where: { id: student.sectionId },
          select: { id: true, name: true }
        })
      : null,
    prisma.class.findMany({
      where: classesOfStudent(student),
      include: {
        ...classInclude,
        teacher: { select: { id: true, name: true, email: true, photo: true } }
      },
      orderBy: { startTime: 'asc' }
    })
  ]);

  const names = (values: (string | undefined)[]) =>
    [...new Set(values.filter(Boolean))].join(', ') || 'None';
  const teachers = new Map(classes.flatMap((c) => (c.teacher ? [[c.teacher.id, c.teacher]] : [])));
  const assignedTeachers = [...teachers.values()].map((t) => {
    const theirs = classes.filter((c) => c.teacherId === t.id);
    return {
      id: t.id,
      name: t.name,
      email: t.email || '',
      photoUrl: t.photo || '',
      subjectName: names(theirs.map((c) => c.subject?.name)),
      sectionName: names(theirs.map((c) => c.section.name)),
      roomName: names(theirs.map((c) => c.room || ''))
    };
  });

  return {
    user: {
      ...formatStudentResponse({ ...student, section }),
      role: 'student',
      sectionName: section?.name || 'None',
      classes: classes.map((c) => ({
        id: c.id,
        section: c.section,
        subject: c.subject,
        teacher: c.teacher ? { id: c.teacher.id, name: c.teacher.name } : null,
        room: c.room || '',
        startTime: c.startTime || '',
        endTime: c.endTime || ''
      }))
    },
    assignedTeachers
  };
}

const recordInclude = {
  student: { select: { id: true, studentCode: true, name: true } },
  class: { include: classInclude }
};

function formatRecord({ class: cls, ...record }: any) {
  return {
    ...record,
    studentCode: record.student?.studentCode,
    sectionName: cls?.section.name || '',
    subjectName: cls?.subject?.name || ''
  };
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

const MUST_CHANGE_PASSWORD =
  'Sign in and replace your temporary password with your own first.';

function requireRole(...roles: string[]) {
  return [
    verifyToken,
    async (req: any, res: any, next: any) => {
      if (!roles.includes(String(req.user?.role))) {
        return res.status(403).json({ success: false, error: 'Access Denied' });
      }
      if (req.user.role !== 'student') return next();
      try {
        const student = await prisma.student.findUnique({
          where: { id: String(req.user.id) },
          select: { isActive: true, mustChangePassword: true }
        });
        if (!student?.isActive) {
          return res.status(404).json({ success: false, error: 'Student not found' });
        }
        if (student.mustChangePassword) {
          return res
            .status(403)
            .json({ success: false, mustChangePassword: true, error: MUST_CHANGE_PASSWORD });
        }
        return next();
      } catch (err) {
        return next(err);
      }
    }
  ];
}

// Admins manage every class; teachers only their own. Answers the request itself when refused.
async function classDenied(req: any, res: any, classId: string | null | undefined) {
  const cls = classId ? await prisma.class.findUnique({ where: { id: String(classId) } }) : null;
  if (!cls) {
    res.status(404).json({ success: false, error: 'Class not found. Refresh the page.' });
    return true;
  }
  if (req.user.role !== 'admin' && cls.teacherId !== String(req.user.id)) {
    res.status(403).json({ success: false, error: 'You do not teach this class.' });
    return true;
  }
  return false;
}

// One Time In and one Time Out per student, class and day; Time In comes first.
async function attendanceConflict(
  db: Pick<typeof prisma, 'attendanceRecord'>,
  studentId: string,
  classId: string,
  type: string
) {
  const today = await db.attendanceRecord.findMany({
    where: { studentId, classId, date: localDate() },
    select: { type: true, time: true }
  });
  // Only the automatic absence has no time
  if (today.some((r) => r.type === 'In' && !r.time)) {
    return {
      code: 'MARKED_ABSENT',
      error: 'This class has ended and you were marked absent. Ask your teacher to correct it.'
    };
  }
  if (today.some((r) => r.type === type)) {
    return {
      code: 'ALREADY_RECORDED',
      error: `You've already submitted your Time ${type} for this class today.`
    };
  }
  if (type === 'Out' && !today.some((r) => r.type === 'In')) {
    return { code: 'TIME_IN_FIRST', error: 'Submit your Time In before your Time Out.' };
  }
  return null;
}

// Blocks password and code guessing: failed attempts only, per address and account.
async function limitFailures(req: any, res: any, next: any) {
  // A shared tablet: only wrong passwords count, and only against the student they were typed for
  const onTablet = Boolean(req.tablet);
  if (onTablet && !req.body?.password) return next();
  const account = String(
    req.body?.studentCode || req.body?.studentId || req.body?.username || req.body?.identifier || ''
  ).toLowerCase();
  const key = crypto.createHash('sha256').update(`${req.ip}|${req.path}|${account}`).digest('hex');
  try {
    const entry = await prisma.failedAttempt.findUnique({ where: { key } });
    const active = Boolean(entry && entry.resetAt > new Date());
    if (active && entry!.count >= 10) {
      return res
        .status(429)
        .json({
          success: false,
          code: 'TOO_MANY_ATTEMPTS',
          error: 'Too many failed attempts. Try again in 15 minutes.'
        });
    }
    res.on('finish', () => {
      if (res.statusCode !== 401 && (onTablet || res.statusCode !== 400)) return;
      const first = { count: 1, resetAt: new Date(Date.now() + 15 * 60 * 1000) };
      prisma.failedAttempt
        .upsert({
          where: { key },
          create: { key, ...first },
          update: !entry || active ? { count: { increment: 1 } } : first
        })
        .catch((err) => console.error('Could not save a failed attempt:', err));
    });
    return next();
  } catch (err) {
    return next(err);
  }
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

// Puts a student in a section, or in none. Exceptions that no longer mean anything are removed.
async function moveStudent(studentId: string, sectionId: string | null) {
  const [, student] = await prisma.$transaction([
    prisma.classException.deleteMany({
      where: {
        studentId,
        OR: [
          { type: 'DROPPED', class: { sectionId: { not: sectionId || '' } } },
          { type: 'ADDED', class: { sectionId: sectionId || '' } }
        ]
      }
    }),
    prisma.student.update({ where: { id: studentId }, data: { sectionId } })
  ]);
  return student;
}

function randomPassword(): string {
  return crypto.randomBytes(6).toString('base64url');
}

// Temporary passwords are stored encrypted so that the admin can look them up again
const TEMP_PASSWORD_KEY = crypto.createHash('sha256').update(`${JWT_SECRET}:temp-password`).digest();

function encryptTempPassword(password: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', TEMP_PASSWORD_KEY, iv);
  const text = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64');
}

// Empty when there is none, or when JWT_SECRET was changed since it was saved
function decryptTempPassword(stored: string | null): string {
  if (!stored) return '';
  try {
    const raw = Buffer.from(stored, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', TEMP_PASSWORD_KEY, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function isBcryptHashValue(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (value.startsWith('$2a$') || value.startsWith('$2b$') || value.startsWith('$2y$'))
  );
}

async function generateUnique6DigitId(model: 'teacher' | 'student'): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    const taken =
      model === 'teacher'
        ? await prisma.teacher.findUnique({ where: { id: candidate } })
        : await findStudent(candidate);
    if (!taken) return candidate;
  }
  throw new Error('Could not find a free 6-digit ID.');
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

// Accepts a teacher's id, username or name
async function resolveValidTeacherId(rawTeacherId: unknown): Promise<string | null> {
  const key = String(rawTeacherId || '').trim();
  if (!key) return null;
  const byId = await prisma.teacher.findUnique({ where: { id: key } });
  if (byId) return byId.id;
  const same = { equals: key, mode: 'insensitive' as const };
  const byName = await prisma.teacher.findFirst({ where: { OR: [{ username: same }, { name: same }] } });
  return byName?.id || null;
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
    mustChangePassword: mustChange,
    passwordChangedAt: st.passwordChangedAt || null,
    passwordStatus: mustChange ? 'Temporary' : 'Changed',
    isVerified: Boolean(st.isVerified),
    isActive: st.isActive !== false,
    sectionId: st.sectionId || null,
    section: st.section || null,
    createdAt: st.createdAt,
    updatedAt: st.updatedAt,
    ...(includeTempPassword ? { temporaryPassword: includeTempPassword } : {})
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
// CHECK-IN TABLETS
// ==========================================
const SETUP_CODE_VALID_MS = 5 * 60 * 1000;
// Never the sign-in secret, so a code from a QR cannot be used to sign in
const CHECKIN_SECRET = `${JWT_SECRET}:check-in`;

const hashOf = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const bearerToken = (req: any) =>
  String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();

function checkInQr(kind: 'tablet-setup' | 'student', code: string) {
  return QRCode.toDataURL(JSON.stringify({ system: 'EDULECTRICAL', kind, code }), {
    width: 512,
    margin: 2
  });
}

function refuse(res: any, status: number, code: string, error: string, extra: object = {}) {
  return res.status(status).json({ success: false, code, error, ...extra });
}

// The database id of the student a check-in token was made for, or '' when it is not valid
function studentIdFrom(token: unknown, use: string, tabletId?: string): string {
  try {
    const data = jwt.verify(String(token || ''), CHECKIN_SECRET) as any;
    return data.use === use && data.tabletId === tabletId ? String(data.sub) : '';
  } catch {
    return '';
  }
}

async function requireTablet(req: any, res: any, next: any) {
  try {
    const token = bearerToken(req);
    const tablet = token
      ? await prisma.tablet.findUnique({ where: { tokenHash: hashOf(token) } })
      : null;
    if (!tablet) {
      return refuse(
        res,
        401,
        'TABLET_REMOVED',
        "This tablet is not set up. Scan the teacher's Tablet Setup QR code."
      );
    }
    if (!tablet.lastSeenAt || Date.now() - tablet.lastSeenAt.getTime() > 60 * 1000) {
      await prisma.tablet.updateMany({ where: { id: tablet.id }, data: { lastSeenAt: new Date() } });
    }
    req.tablet = tablet;
    return next();
  } catch (err) {
    return next(err);
  }
}

// The QR code on the teacher's screen. Only the newest unused code of a teacher works.
app.post('/api/teacher/tablets', requireRole('teacher'), async (req: any, res) => {
  try {
    const teacherId = String(req.user.id);
    const code = crypto.randomBytes(24).toString('base64url');
    const codeExpiresAt = new Date(Date.now() + SETUP_CODE_VALID_MS);
    const [, tablet] = await prisma.$transaction([
      prisma.tablet.deleteMany({ where: { teacherId, tokenHash: null } }),
      prisma.tablet.create({ data: { teacherId, codeHash: hashOf(code), codeExpiresAt } })
    ]);
    return res.json({
      success: true,
      tabletId: tablet.id,
      expiresAt: codeExpiresAt,
      qrImageUrl: await checkInQr('tablet-setup', code)
    });
  } catch (err) {
    console.error('POST /api/teacher/tablets error:', err);
    return res.status(500).json({ success: false, error: 'Failed to make the QR code.' });
  }
});

app.get('/api/teacher/tablets', requireRole('teacher'), async (req: any, res) => {
  try {
    const tablets = await prisma.tablet.findMany({
      where: { teacherId: String(req.user.id), tokenHash: { not: null } },
      select: { id: true, connectedAt: true, lastSeenAt: true },
      orderBy: { connectedAt: 'desc' }
    });
    return res.json({ success: true, tablets });
  } catch (err) {
    console.error('GET /api/teacher/tablets error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load the tablets.' });
  }
});

app.delete('/api/teacher/tablets/:id', requireRole('teacher'), async (req: any, res) => {
  try {
    await prisma.tablet.deleteMany({
      where: { id: String(req.params.id), teacherId: String(req.user.id) }
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/teacher/tablets/:id error:', err);
    return res.status(500).json({ success: false, error: 'Failed to disconnect the tablet.' });
  }
});

app.post('/api/tablet/setup', async (req, res) => {
  try {
    const codeHash = hashOf(String(req.body?.code || ''));
    const tabletToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashOf(tabletToken);
    const now = new Date();
    // One statement, so two tablets cannot both use the same code
    const { count } = await prisma.tablet.updateMany({
      where: { codeHash, codeExpiresAt: { gt: now } },
      data: { codeHash: null, codeExpiresAt: null, tokenHash, connectedAt: now, lastSeenAt: now }
    });
    if (!count) {
      return refuse(
        res,
        400,
        'SETUP_CODE_INVALID',
        'This setup code was already used or has expired. Ask your teacher to show a new one.'
      );
    }
    const tablet = await prisma.tablet.findUniqueOrThrow({ where: { tokenHash } });
    const oldToken = bearerToken(req);
    if (oldToken) await prisma.tablet.deleteMany({ where: { tokenHash: hashOf(oldToken) } });

    const state = await tabletState(tablet.teacherId);
    return res.json({ success: true, tabletToken, teacher: state.teacher, state });
  } catch (err) {
    console.error('POST /api/tablet/setup error:', err);
    return res.status(500).json({ success: false, error: 'Failed to set up the tablet.' });
  }
});

app.get('/api/tablet/state', requireTablet, async (req: any, res) => {
  try {
    return res.json({ success: true, ...(await tabletState(req.tablet.teacherId)) });
  } catch (err) {
    console.error('GET /api/tablet/state error:', err);
    return res.status(500).json({ success: false, error: "Failed to load the teacher's schedule." });
  }
});

app.delete('/api/tablet', requireTablet, async (req: any, res) => {
  try {
    await prisma.tablet.deleteMany({ where: { id: req.tablet.id } });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/tablet error:', err);
    return res.status(500).json({ success: false, error: 'Failed to remove the teacher.' });
  }
});

// A student's own QR code, shown on the website after signing in
app.get('/api/student/checkin-qr', requireRole('student'), async (req: any, res) => {
  try {
    const code = jwt.sign({ sub: String(req.user.id), use: 'qr' }, CHECKIN_SECRET, {
      expiresIn: '2m'
    });
    return res.json({ success: true, qrImageUrl: await checkInQr('student', code) });
  } catch (err) {
    console.error('GET /api/student/checkin-qr error:', err);
    return res.status(500).json({ success: false, error: 'Failed to make your QR code.' });
  }
});

// The tablet's class and the student, when both are right. Answers the request itself otherwise.
async function findInClass(req: any, res: any, studentId: string) {
  const cls = await prisma.class.findFirst({
    where: { id: String(req.body?.classId || ''), teacherId: req.tablet.teacherId },
    include: { ...classInclude, schedules: { where: { date: localDate() } } }
  });
  if (!cls) {
    refuse(res, 409, 'CLASS_NOT_OPEN', 'This class is not available on this tablet.');
    return null;
  }
  const student = await prisma.student.findFirst({
    where: { AND: [{ id: studentId }, studentsOfClass(cls)] }
  });
  if (!student) {
    refuse(
      res,
      403,
      'NOT_IN_CLASS',
      `You are not in this class: ${cls.section.name}, ${cls.subject?.name || 'no subject'}.`
    );
    return null;
  }
  return { cls, student };
}

app.post('/api/tablet/identify', requireTablet, async (req: any, res) => {
  try {
    const studentId = studentIdFrom(req.body?.code, 'qr');
    if (!studentId) {
      return refuse(
        res,
        400,
        'STUDENT_QR_INVALID',
        'This QR code is not valid or has expired. Open your check-in QR on the website and scan again.'
      );
    }
    const found = await findInClass(req, res, studentId);
    if (!found) return;
    const { id, studentCode, name } = found.student;
    return res.json({
      success: true,
      student: { id, studentCode, name },
      // Time to take the photo, on this tablet only
      studentToken: jwt.sign({ sub: id, use: 'photo', tabletId: req.tablet.id }, CHECKIN_SECRET, {
        expiresIn: '5m'
      })
    });
  } catch (err) {
    console.error('POST /api/tablet/identify error:', err);
    return res.status(500).json({ success: false, error: 'Failed to check the QR code.' });
  }
});

// Password and photo, or the student's QR code and photo. The photo is for the teacher to check.
app.post('/api/tablet/attendance', requireTablet, limitFailures, async (req: any, res) => {
  try {
    const type = req.body?.type;
    const photo = String(req.body?.photo || '').trim();
    if (type !== 'In' && type !== 'Out') {
      return res.status(400).json({ success: false, error: 'Choose Time In or Time Out.' });
    }

    let studentId = '';
    if (req.body?.studentToken) {
      studentId = studentIdFrom(req.body.studentToken, 'photo', req.tablet.id);
      if (!studentId) {
        return refuse(res, 400, 'STUDENT_TOKEN_INVALID', 'This took too long. Scan your QR code again.');
      }
    } else {
      const student = await findStudent(req.body?.studentId);
      const password = String(req.body?.password || '').trim();
      if (!student?.isActive || !(await bcrypt.compare(password, student.passwordHash))) {
        return refuse(res, 401, 'WRONG_PASSWORD', 'Wrong student ID or password.');
      }
      studentId = student.id;
    }

    const found = await findInClass(req, res, studentId);
    if (!found) return;
    const { cls, student } = found;
    if (student.mustChangePassword) {
      return refuse(res, 403, 'MUST_CHANGE_PASSWORD', MUST_CHANGE_PASSWORD, {
        mustChangePassword: true
      });
    }

    const conflict = await attendanceConflict(prisma, student.id, cls.id, type);
    if (conflict) return res.status(409).json({ success: false, ...conflict });

    const now = new Date();
    const date = localDate(now);
    const schedule = cls.schedules.find((sch) => sch.date === date);
    const times = schedule && classTimes(schedule);
    const dayOff =
      isNoClassNote(schedule?.note) ||
      (await prisma.teacherClassDay.count({
        where: { teacherId: req.tablet.teacherId, date, status: 'no-class' }
      }));
    if (!schedule || !times || dayOff || now < times.opensAt || now >= times.closesAt) {
      return refuse(res, 409, 'CLASS_NOT_OPEN', 'Check-in for this class is not open now.');
    }
    if (type === 'In' && now > times.endsAt) {
      return refuse(res, 409, 'CLASS_NOT_OPEN', 'This class has ended, so Time In is closed.');
    }

    if (!photo.startsWith('data:') || isBadPhoto(photo)) {
      return refuse(res, 400, 'PHOTO_INVALID', 'Take a photo first (JPEG, PNG or WebP).');
    }
    const photoUrl = await savePhoto(photo);
    const time = now.toTimeString().slice(0, 5);
    const status =
      type === 'Out'
        ? 'Present'
        : cls.requireTeacherApproval
        ? 'Pending Approval'
        : statusForTimeIn(schedule, time);

    const saved = await prisma.$transaction(async (tx) => {
      // One at a time per student, so a double tap cannot save two records
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${student.id}))`;
      const late = await attendanceConflict(tx, student.id, cls.id, type);
      if (late) return { conflict: late, record: null };
      // The profile photo is what the teacher compares with, so a check-in never replaces it
      if (!student.photoUrl) {
        await tx.student.update({ where: { id: student.id }, data: { photoUrl } });
      }
      const record = await tx.attendanceRecord.create({
        data: {
          id: makeId('att'),
          studentId: student.id,
          classId: cls.id,
          date,
          time,
          type,
          status,
          photoUrl
        }
      });
      return { conflict: null, record };
    });
    if (!saved.record) {
      await deleteUnusedPhotos([photoUrl]);
      return res.status(409).json({ success: false, ...saved.conflict });
    }

    const { id } = saved.record;
    return res.json({
      success: true,
      record: { id, date, time, type, status, photoUrl },
      student: { id: student.id, name: student.name }
    });
  } catch (err) {
    console.error('POST /api/tablet/attendance error:', err);
    return res.status(500).json({ success: false, error: 'Failed to record attendance.' });
  }
});

app.get('/api/student/records', requireRole('student'), async (req: any, res) => {
  try {
    const withTeacher = { ...classInclude, teacher: { select: { id: true, name: true } } };
    const student = await prisma.student.findUnique({
      where: { id: String(req.user.id) },
      include: {
        section: true,
        notes: { include: { teacher: true } },
        records: {
          include: { class: { include: withTeacher } },
          orderBy: { createdAt: 'desc' },
          take: 500
        }
      }
    });
    if (!student) return res.status(404).json({ success: false, error: 'Student not found' });
    const classes = await prisma.class.findMany({
      where: classesOfStudent(student),
      include: { ...withTeacher, schedules: { where: { note: { not: null } } } }
    });

    const describe = (cls: any) => ({
      teacherId: cls?.teacherId || null,
      teacherName: cls?.teacher?.name || '',
      sectionName: cls?.section?.name || '',
      subject: cls?.subject?.name || '',
      roomName: cls?.room || ''
    });
    const records = student.records.map(({ class: cls, ...record }) => ({
      ...record,
      ...describe(cls)
    }));
    // Class notes from the schedules, plus messages meant for this student only
    const notes = [
      ...classes.flatMap((cls) =>
        cls.schedules
          .filter((sch) => sch.note)
          .map((sch) => ({
            id: sch.id,
            date: sch.date,
            note: sch.note,
            timeIn: sch.startTime,
            timeOut: sch.endTime,
            createdAt: sch.createdAt,
            ...describe(cls)
          }))
      ),
      ...student.notes.map((n) => ({
        id: n.id,
        date: n.date,
        note: n.message === n.tag ? n.tag : `${n.tag}: ${n.message}`,
        createdAt: n.updatedAt,
        teacherId: n.teacherId,
        teacherName: n.teacher.name,
        sectionName: student.section?.name || '',
        subject: '',
        roomName: ''
      }))
    ];
    return res.json({ success: true, records, notes, studentPhotoUrl: student.photoUrl || '' });
  } catch (err) {
    console.error('GET /api/student/records error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load attendance history' });
  }
});

app.put('/api/student/profile', requireRole('student'), async (req: any, res) => {
  try {
    const photo = String(req.body?.photoUrl || '').trim();
    if (!photo.startsWith('data:') || isBadPhoto(photo)) {
      return res.status(400).json({ success: false, error: 'Photo must be a JPEG, PNG or WebP image.' });
    }
    const existing = await prisma.student.findUnique({ where: { id: String(req.user.id) } });
    if (!existing) return res.status(404).json({ success: false, error: 'Student not found' });

    const updated = await prisma.student.update({
      where: { id: existing.id },
      data: { photoUrl: await savePhoto(photo), isVerified: true }
    });
    await deleteUnusedPhotos([existing.photoUrl]);
    return res.json({ success: true, photoUrl: updated.photoUrl });
  } catch (err) {
    console.error('PUT /api/student/profile error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update profile photo' });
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

    const same = { equals: rawIdentifier, mode: 'insensitive' as const };
    const teacher = await prisma.teacher.findFirst({
      where: { OR: [{ id: rawIdentifier }, { username: same }, { email: same }] },
      orderBy: { createdAt: 'desc' }
    });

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
            photoUrl: teacher.photo || ''
          }
        });
      }
    }

    const studentCandidate = await prisma.student.findFirst({
      where: {
        isActive: true,
        OR: [
          { studentCode: rawIdentifier },
          { id: rawIdentifier },
          { username: same },
          { name: same }
        ]
      },
      orderBy: { createdAt: 'desc' }
    });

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

      return res.json({
        success: true,
        token,
        mustChangePassword: Boolean(studentCandidate.mustChangePassword),
        ...(await studentProfile(studentCandidate))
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

    if (role === 'teacher') {
      const teacher = await prisma.teacher.findUnique({ where: { id } });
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
          photoUrl: teacher.photo || ''
        }
      });
    }

    if (role === 'student') {
      const student = await findStudent(id);
      if (!student) {
        return res.status(404).json({ success: false, error: 'Student not found' });
      }

      return res.json({ success: true, ...(await studentProfile(student)) });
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

    const student = await findStudent(req.user.id);
    if (!student) {
      return res.status(404).json({ success: false, error: 'Student account not found' });
    }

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
    const updated = await prisma.student.update({
      where: { id: student.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        tempPasswordEncrypted: null,
        passwordChangedAt: new Date()
      }
    });

    return res.json({
      success: true,
      message: 'Password updated successfully',
      mustChangePassword: false,
      ...(await studentProfile(updated))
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

    const student = await prisma.student.findFirst({
      where: {
        isActive: true,
        OR: [{ studentCode: query }, { name: { equals: query, mode: 'insensitive' } }]
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!student || !student.studentCode) {
      return res.json({
        success: true,
        message:
          'If the student record exists, an account recovery request has been submitted for verification.'
      });
    }

    await prisma.passwordResetRequest.updateMany({
      where: { studentId: student.id, status: 'APPROVED', expiresAt: { lt: new Date() } },
      data: { status: 'EXPIRED' }
    });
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

const BAD_RESET_CODE =
  'Verification code is invalid or expired. Request a new code from the Admin.';

// The identifier may be the student ID or full name, as on the forgot-password form
function findValidReset(identifier: string, code: string) {
  return prisma.passwordResetRequest.findFirst({
    where: {
      status: 'APPROVED',
      resetCode: code,
      expiresAt: { gt: new Date() },
      student: {
        isActive: true,
        OR: [
          { studentCode: identifier },
          { name: { equals: identifier, mode: 'insensitive' } }
        ]
      }
    },
    include: { student: true }
  });
}

// Checks a code without using it up
app.post('/api/auth/verify-otp', limitFailures, async (req, res) => {
  try {
    const studentCode = String(req.body?.studentCode ?? '').trim();
    const code = String(req.body?.code ?? '').trim();
    if (!studentCode || !code || !(await findValidReset(studentCode, code))) {
      return res.status(400).json({ success: false, error: BAD_RESET_CODE });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('POST /api/auth/verify-otp error:', err);
    return res.status(500).json({ success: false, error: 'Failed to check the code' });
  }
});

function findTeacherForReset(body: any) {
  const name = String(body?.fullName ?? '').trim();
  const email = String(body?.email ?? '').trim();
  if (!name || !email) return null;
  return prisma.teacher.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      email: { equals: email, mode: 'insensitive' }
    }
  });
}

const TEACHER_NOT_FOUND = 'Account Not Found. Please check your information and try again.';

app.post('/api/auth/verify-teacher-account', limitFailures, async (req, res) => {
  try {
    if (!(await findTeacherForReset(req.body))) {
      return res.status(400).json({ success: false, error: TEACHER_NOT_FOUND });
    }
    return res.json({ success: true, matched: true });
  } catch (err) {
    console.error('POST /api/auth/verify-teacher-account error:', err);
    return res.status(500).json({ success: false, error: 'Failed to check the account' });
  }
});

app.post('/api/auth/teacher-password-reset-request', limitFailures, async (req, res) => {
  try {
    const teacher = await findTeacherForReset(req.body);
    if (!teacher) return res.status(400).json({ success: false, error: TEACHER_NOT_FOUND });

    const open = await prisma.teacherResetRequest.findFirst({
      where: { teacherId: teacher.id, status: 'PENDING' }
    });
    if (!open) {
      const note = String(req.body?.note ?? '').trim().slice(0, 500);
      await prisma.teacherResetRequest.create({ data: { teacherId: teacher.id, note } });
    }
    return res.json({
      success: true,
      message: 'Password reset request sent. The Admin will give you a new password.'
    });
  } catch (err) {
    console.error('POST /api/auth/teacher-password-reset-request error:', err);
    return res.status(500).json({ success: false, error: 'Failed to send the request' });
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

    const resetReq = await findValidReset(studentCode, code);
    if (!resetReq) return res.status(400).json({ success: false, error: BAD_RESET_CODE });
    const student = resetReq.student;

    if (newPassword === student.studentCode) {
      return res.status(400).json({
        success: false,
        error: 'New password must be different from your 6-digit Student ID.'
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.student.update({
      where: { id: student.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        tempPasswordEncrypted: null,
        passwordChangedAt: new Date()
      }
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

    const requests = await prisma.passwordResetRequest.findMany({
      where: { status: { in: ['PENDING', 'APPROVED'] } },
      include: {
        student: {
          select: {
            id: true,
            studentCode: true,
            name: true,
            photoUrl: true,
            section: { select: { name: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const teacherRequests = (
      await prisma.teacherResetRequest.findMany({
        include: { teacher: { select: { username: true, name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 100
      })
    ).map(({ teacher, ...r }) => ({ ...r, ...teacher }));

    return res.json({ success: true, requests, teacherRequests });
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
      data: { status: 'APPROVED', resetCode, expiresAt: new Date(expiresAt) },
      include: { student: { select: { id: true, studentCode: true, name: true } } }
    });

    return res.json({
      success: true,
      request: updated,
      verificationCode: resetCode,
      expiresAt
    });
  } catch (err) {
    console.error('POST /api/admin/password-resets/:requestId/approve error:', err);
    return res.status(500).json({ success: false, error: 'Failed to approve recovery request' });
  }
});

app.put('/api/admin/teacher-resets/:id', requireRole('admin'), async (req, res) => {
  try {
    const status = String(req.body?.status || '');
    if (!['PENDING', 'REJECTED'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid status' });
    }
    const { count } = await prisma.teacherResetRequest.updateMany({
      where: { id: String(req.params.id) },
      data: { status }
    });
    if (!count) return res.status(404).json({ success: false, error: 'Request not found' });
    return res.json({ success: true });
  } catch (err) {
    console.error('PUT /api/admin/teacher-resets/:id error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update the request' });
  }
});

app.delete('/api/admin/teacher-resets/:id?', requireRole('admin'), async (req, res) => {
  try {
    await prisma.teacherResetRequest.deleteMany({
      where: req.params.id ? { id: String(req.params.id) } : {}
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/admin/teacher-resets error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete the request' });
  }
});

app.put('/api/admin/teachers/:id/class-days', requireRole('admin'), async (req, res) => {
  try {
    const teacherId = String(req.params.id);
    const date = String(req.body?.date || '');
    const status = String(req.body?.status || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['present', 'no-class'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid date or status' });
    }
    if (!(await prisma.teacher.findUnique({ where: { id: teacherId } }))) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }
    const classDay = await prisma.teacherClassDay.upsert({
      where: { teacherId_date: { teacherId, date } },
      create: { teacherId, date, status },
      update: { status }
    });
    return res.json({ success: true, classDay });
  } catch (err) {
    console.error('PUT /api/admin/teachers/:id/class-days error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save the class day' });
  }
});

const handleUpdateTeacher = async (req: any, res: any) => {
  try {
    const teacherId = String(req.params.id || req.body?.teacherId || '').trim();
    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'Teacher ID is required' });
    }

    const existing = await prisma.teacher.findUnique({ where: { id: teacherId } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }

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
    if (newPassword) {
      await prisma.teacherResetRequest.updateMany({
        where: { teacherId, status: 'PENDING' },
        data: { status: 'DONE' }
      });
    }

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
    const newest = { orderBy: { createdAt: 'desc' as const } };
    const [teachers, students, subjects, sections, classes, classDays] = await Promise.all([
      prisma.teacher.findMany(newest),
      prisma.student.findMany({
        where: { isActive: true },
        omit: { passwordHash: true, faceTemplateEncrypted: true },
        include: { section: { select: { id: true, name: true } } },
        ...newest
      }),
      prisma.subject.findMany({ include: { teachers: { select: { id: true } } }, ...newest }),
      prisma.section.findMany({ orderBy: { name: 'asc' } }),
      prisma.class.findMany({
        include: { ...classInclude, exceptions: { select: { studentId: true, type: true } } },
        ...newest
      }),
      prisma.teacherClassDay.findMany()
    ]);

    return res.json({
      success: true,
      teachers: teachers.map((t) => ({
        id: t.id,
        username: t.username,
        name: t.name,
        email: t.email || '',
        photo: t.photo || '',
        createdAt: t.createdAt
      })),
      students: students.map((s) => ({
        ...formatStudentResponse(
          s,
          s.mustChangePassword ? decryptTempPassword(s.tempPasswordEncrypted) : ''
        ),
        classIds: classes.filter((c) => isInClass(s, c)).map((c) => c.id)
      })),
      subjects: subjects.map(({ teachers: theirs, ...sub }) => ({
        ...sub,
        teacherIds: theirs.map((t) => t.id)
      })),
      sections,
      classes: classes.map(({ exceptions, ...c }) => c),
      classDays
    });
  } catch (err) {
    console.error('GET /api/state/admin error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load admin state' });
  }
});

app.get('/api/admin/students/:id/records', requireRole('admin'), async (req, res) => {
  try {
    const id = String(req.params.id);
    const records = await prisma.attendanceRecord.findMany({
      where: { student: { OR: [{ id }, { studentCode: id }] } },
      include: recordInclude,
      orderBy: { createdAt: 'desc' }
    });
    return res.json({ success: true, records: records.map(formatRecord) });
  } catch (err) {
    console.error('GET /api/admin/students/:id/records error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load attendance records' });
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

    const taken = await prisma.teacher.findFirst({
      where: {
        OR: [
          { username: { equals: username, mode: 'insensitive' } },
          { name: { equals: name, mode: 'insensitive' } }
        ]
      }
    });
    if (taken) {
      return res.status(409).json({
        success: false,
        error: 'A teacher with this name or username already exists.'
      });
    }

    const id = await generateUnique6DigitId('teacher');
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
    const validTeacherId = await resolveValidTeacherId(req.body?.teacherId);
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
      const existing = await prisma.subject.findFirst({
        where: { name: { equals: subName, mode: 'insensitive' } }
      });
      // Added to the teachers who already teach it
      const teachers = validTeacherId ? { connect: { id: validTeacherId } } : undefined;
      createdSubjects.push(
        existing
          ? await prisma.subject.update({ where: { id: existing.id }, data: { teachers } })
          : await prisma.subject.create({ data: { id: makeId('sub'), name: subName, teachers } })
      );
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

app.delete('/api/admin/subjects/:id/teachers/:teacherId', requireRole('admin'), async (req, res) => {
  try {
    const subjectId = String(req.params.id);
    const teacherId = String(req.params.teacherId);
    const used = await prisma.class.findFirst({
      where: { subjectId, teacherId },
      include: { section: true }
    });
    if (used) {
      return res.status(409).json({
        success: false,
        error: `This teacher still has this subject in ${used.section.name}. Delete that class first.`
      });
    }
    await prisma.subject.update({
      where: { id: subjectId },
      data: { teachers: { disconnect: { id: teacherId } } }
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/admin/subjects/:id/teachers error:', err);
    return res.status(500).json({ success: false, error: 'Failed to remove the teacher' });
  }
});

app.delete('/api/admin/sections/:id', requireRole('admin'), async (req, res) => {
  try {
    const { count } = await prisma.section.deleteMany({
      where: { id: String(req.params.id), classes: { none: {} }, students: { none: {} } }
    });
    if (!count) {
      return res.status(409).json({
        success: false,
        error: 'Only a section without students and classes can be deleted.'
      });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/admin/sections/:id error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete the section' });
  }
});

app.post('/api/admin/students', requireRole('admin'), async (req, res) => {
  try {
    const name = String(req.body?.name ?? req.body?.fullName ?? '').trim();
    if (!name) {
      return res.status(400).json({ success: false, error: 'Student name is required' });
    }

    const providedCode = String(req.body?.studentCode ?? '').trim();
    const desiredUsername = String(req.body?.username || name).trim();
    const email = req.body?.email ? String(req.body.email).trim() : null;
    const rawPhoto =
      typeof req.body?.photoUrl === 'string' ? req.body.photoUrl.trim() : '';
    if (isBadPhoto(rawPhoto)) {
      return res.status(400).json({ success: false, error: 'Photo must be a JPEG, PNG or WebP image.' });
    }
    const photoUrl = (await savePhoto(rawPhoto)) || null;

    const existingStudent = providedCode ? await findStudent(providedCode) : null;
    if (existingStudent) {
      const updated = await prisma.student.update({
        where: { id: existingStudent.id },
        data: {
          name: existingStudent.name || name,
          isActive: true,
          ...(photoUrl ? { photoUrl, isVerified: true } : {})
        }
      });
      return res.json({
        success: true,
        student: formatStudentResponse(updated),
        credentials: { studentCode: updated.studentCode, username: updated.username }
      });
    }

    const studentCode =
      providedCode && /^\d{6}$/.test(providedCode)
        ? providedCode
        : await generateUnique6DigitId('student');

    const tempPassword = randomPassword();
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    const usernameExists = await prisma.student.findFirst({
      where: { username: { equals: desiredUsername, mode: 'insensitive' } }
    });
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
      tempPasswordEncrypted: encryptTempPassword(tempPassword),
      passwordChangedAt: null,
      isVerified: Boolean(photoUrl),
      isActive: true,
      photoUrl
      }
    });

    return res.json({
      success: true,
      student: formatStudentResponse(createdStudent, tempPassword),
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
    const existing = await findStudent(req.params.id);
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

// Only for students who have not set their own password yet
app.post('/api/admin/students/:id/temporary-password', requireRole('admin'), async (req, res) => {
  try {
    const student = await findStudent(req.params.id);
    if (!student) return res.status(404).json({ success: false, error: 'Student not found' });
    const temporaryPassword = randomPassword();
    const { count } = await prisma.student.updateMany({
      where: { id: student.id, mustChangePassword: true },
      data: {
        passwordHash: await bcrypt.hash(temporaryPassword, 10),
        tempPasswordEncrypted: encryptTempPassword(temporaryPassword)
      }
    });
    if (!count) {
      return res
        .status(409)
        .json({ success: false, error: 'This student has already set their own password.' });
    }
    return res.json({ success: true, temporaryPassword });
  } catch (err) {
    console.error('POST /api/admin/students/:id/temporary-password error:', err);
    return res.status(500).json({ success: false, error: 'Failed to create a temporary password' });
  }
});

app.put('/api/admin/students/:id/section', requireRole('admin'), async (req, res) => {
  try {
    const sectionId = req.body?.sectionId ? String(req.body.sectionId) : null;
    const student = await findStudent(req.params.id);
    if (!student) return res.status(404).json({ success: false, error: 'Student not found' });
    if (sectionId && !(await prisma.section.findUnique({ where: { id: sectionId } }))) {
      return res.status(404).json({ success: false, error: 'Section not found. Refresh the page.' });
    }
    await moveStudent(student.id, sectionId);
    return res.json({ success: true });
  } catch (err) {
    console.error('PUT /api/admin/students/:id/section error:', err);
    return res.status(500).json({ success: false, error: 'Failed to change the section' });
  }
});

// ==========================================
// TEACHER ROUTES
// ==========================================
app.get('/api/state/teacher', requireRole('teacher'), async (req: any, res) => {
  try {
    const teacherId = String(req.user?.id || '').trim();
    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'Teacher ID is required' });
    }

    const newest = { orderBy: { createdAt: 'desc' as const } };
    const [teacherRecord, assignedSubjects, sections, ownClasses, students, records, notes] =
      await Promise.all([
        prisma.teacher.findUnique({ where: { id: teacherId } }),
        prisma.subject.findMany({ where: { teachers: { some: { id: teacherId } } }, ...newest }),
        prisma.section.findMany({ orderBy: { name: 'asc' } }),
        prisma.class.findMany({
          where: { teacherId },
          include: {
            ...classInclude,
            exceptions: { select: { studentId: true, type: true } },
            schedules: { orderBy: { date: 'desc' } }
          },
          ...newest
        }),
        // Theirs, and those waiting for a section
        prisma.student.findMany({
          where: { isActive: true, OR: [{ sectionId: null }, studentsOfTeacher(teacherId)] },
          omit: { passwordHash: true, tempPasswordEncrypted: true, faceTemplateEncrypted: true },
          include: { section: { select: { id: true, name: true } } },
          orderBy: { name: 'asc' }
        }),
        prisma.attendanceRecord.findMany({
          where: { class: { teacherId }, student: { isActive: true } },
          include: recordInclude,
          ...newest,
          take: 500 // the newest; /api/teacher/records has the rest
        }),
        prisma.studentNote.findMany({
          where: { teacherId },
          include: { student: { select: { studentCode: true } } }
        })
      ]);

    return res.json({
      success: true,
      teacher: teacherRecord
        ? {
            id: teacherRecord.id,
            username: teacherRecord.username,
            name: teacherRecord.name,
            email: teacherRecord.email || '',
            photoUrl: teacherRecord.photo || ''
          }
        : null,
      assignedSubjects,
      sections,
      classes: ownClasses.map(({ exceptions, ...cls }) => ({
        ...cls,
        students: students.filter((st) => isInClass(st, { ...cls, exceptions })).map((st) => ({
          ...formatStudentResponse(st),
          irregular: st.sectionId !== cls.sectionId
        })),
        // In the section, but not taking this subject
        notTaking: students
          .filter((st) => st.sectionId === cls.sectionId && !isInClass(st, { ...cls, exceptions }))
          .map((st) => formatStudentResponse(st))
      })),
      pendingStudents: students.filter((st) => !st.sectionId).map((st) => formatStudentResponse(st)),
      records: records.map(formatRecord),
      studentNotes: notes.map(({ student, ...note }) => ({
        ...note,
        studentCode: student.studentCode
      }))
    });
  } catch (err) {
    console.error('GET /api/state/teacher error:', err);
    return res
      .status(500)
      .json({ success: false, error: 'Failed to load teacher dashboard state' });
  }
});

// Every record of one month or one student, for reports and calendars
app.get('/api/teacher/records', requireRole('teacher'), async (req: any, res) => {
  try {
    const month = String(req.query.month || '');
    const studentCode = String(req.query.studentCode || '');
    if (!studentCode && !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ success: false, error: 'Choose a month or a student.' });
    }
    const records = await prisma.attendanceRecord.findMany({
      where: {
        class: { teacherId: String(req.user.id) },
        student: { isActive: true, ...(studentCode ? { studentCode } : {}) },
        ...(month ? { date: { startsWith: month } } : {})
      },
      include: recordInclude,
      orderBy: { createdAt: 'desc' }
    });
    return res.json({ success: true, records: records.map(formatRecord) });
  } catch (err) {
    console.error('GET /api/teacher/records error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load attendance records' });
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

// Change the login username and/or password; the current password is required
app.put('/api/teacher/me', limitFailures, requireRole('teacher'), async (req: any, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const currentPassword = String(req.body?.currentPassword || '').trim();
    const newPassword = String(req.body?.newPassword || '').trim();
    const teacher = await prisma.teacher.findUnique({ where: { id: String(req.user.id) } });
    if (!teacher) return res.status(404).json({ success: false, error: 'Teacher not found' });
    if (!username) {
      return res.status(400).json({ success: false, error: 'Please enter a username.' });
    }
    if (!(await bcrypt.compare(currentPassword, teacher.passwordHash))) {
      return res.status(400).json({ success: false, error: 'Current password is incorrect' });
    }
    if (newPassword && newPassword.length < 6) {
      return res
        .status(400)
        .json({ success: false, error: 'New password must be at least 6 characters' });
    }
    const taken = await prisma.teacher.findFirst({
      where: { id: { not: teacher.id }, username: { equals: username, mode: 'insensitive' } }
    });
    if (taken || username.toLowerCase() === ADMIN_USERNAME.toLowerCase()) {
      return res.status(409).json({ success: false, error: 'That username is already taken.' });
    }

    await prisma.teacher.update({
      where: { id: teacher.id },
      data: {
        username,
        ...(newPassword ? { passwordHash: await bcrypt.hash(newPassword, 10) } : {})
      }
    });
    return res.json({ success: true, teacher: { username } });
  } catch (err) {
    console.error('PUT /api/teacher/me error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save security settings' });
  }
});

app.put('/api/teacher/student-notes', requireRole('teacher'), async (req: any, res) => {
  try {
    const teacherId = String(req.user.id);
    const date = String(req.body?.date || '');
    const tag = String(req.body?.tag || 'Note').trim().slice(0, 50);
    const message = String(req.body?.message || tag).trim().slice(0, 1000);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, error: 'Invalid date' });
    }
    const student = await prisma.student.findFirst({
      where: {
        studentCode: String(req.body?.studentCode || ''),
        ...studentsOfTeacher(teacherId)
      }
    });
    if (!student) return res.status(404).json({ success: false, error: 'Student not found' });

    const note = await prisma.studentNote.upsert({
      where: { teacherId_studentId_date: { teacherId, studentId: student.id, date } },
      create: { teacherId, studentId: student.id, date, tag, message },
      update: { tag, message }
    });
    return res.json({ success: true, note: { ...note, studentCode: student.studentCode } });
  } catch (err) {
    console.error('PUT /api/teacher/student-notes error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save the note' });
  }
});

// The room and hours sent by the teacher's forms, or an error message
function readHours(body: any) {
  const hours = {
    room: String(body?.room || '').trim().slice(0, 100),
    startTime: String(body?.startTime || '08:00').trim(),
    absentCutoffTime: String(body?.absentCutoffTime || '08:30').trim(),
    endTime: String(body?.endTime || '17:00').trim()
  };
  const [start, cutoff, end] = [hours.startTime, hours.absentCutoffTime, hours.endTime].map(
    minutesOfDay
  );
  let error = '';
  if (start === null || cutoff === null || end === null) error = 'Enter valid times.';
  else if (end <= start) error = 'The end time must be after the start time.';
  else if (cutoff < start || cutoff > end) {
    error = 'The absent cutoff must be between the start and the end time.';
  }
  return { hours, error };
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

// A subject of the teacher in an existing section (sectionId) or a new one (sectionName)
app.post('/api/classes', requireRole('teacher'), async (req: any, res) => {
  try {
    const teacherId = String(req.user.id);
    const sectionName = String(req.body?.sectionName || '').trim().replace(/\s+/g, ' ');
    const date = String(req.body?.date || localDate()).trim();
    const requireTeacherApproval = Boolean(req.body?.requireTeacherApproval);
    const { hours, error } = readHours(req.body);
    if (error || !isDate(date)) {
      return res.status(400).json({ success: false, error: error || 'Choose a valid date.' });
    }

    const subject = await prisma.subject.findFirst({
      where: { id: String(req.body?.subjectId || ''), teachers: { some: { id: teacherId } } }
    });
    if (!subject) {
      return res
        .status(400)
        .json({ success: false, error: 'Choose one of the subjects the Admin gave you.' });
    }

    let section = null;
    if (req.body?.sectionId) {
      section = await prisma.section.findUnique({ where: { id: String(req.body.sectionId) } });
      if (!section) {
        return res.status(404).json({ success: false, error: 'Section not found. Refresh the page.' });
      }
    } else if (!sectionName) {
      return res.status(400).json({ success: false, error: 'Choose a section or type a new name.' });
    } else {
      const same = await prisma.section.findFirst({
        where: { name: { equals: sectionName, mode: 'insensitive' } }
      });
      if (same) {
        return res.status(409).json({
          success: false,
          error: `Section ${same.name} already exists. Choose it from the list.`
        });
      }
    }

    const taken = section
      ? await prisma.class.findUnique({
          where: { sectionId_subjectId: { sectionId: section.id, subjectId: subject.id } },
          include: { teacher: true }
        })
      : null;
    if (section && taken?.teacher) {
      return res.status(409).json({
        success: false,
        error: `${section.name} already has ${subject.name} with ${
          taken.teacherId === teacherId ? 'you' : taken.teacher.name
        }.`
      });
    }

    const data = { teacherId, ...hours, requireTeacherApproval };
    const cls = await prisma.$transaction(async (tx) => {
      const { id: sectionId } =
        section || (await tx.section.create({ data: { id: makeId('sec'), name: sectionName } }));
      // A class whose teacher was deleted is taken over with its attendance
      const saved = taken
        ? await tx.class.update({ where: { id: taken.id }, data, include: classInclude })
        : await tx.class.create({
            data: { id: makeId('cls'), sectionId, subjectId: subject.id, ...data },
            include: classInclude
          });
      await tx.classSchedule.upsert({
        where: { classId_date: { classId: saved.id, date } },
        create: { id: makeId('sch'), classId: saved.id, date, ...hours },
        update: hours
      });
      return saved;
    });
    return res.json({ success: true, class: cls });
  } catch (err) {
    console.error('POST /api/classes error:', err);
    return res.status(500).json({ success: false, error: 'Failed to create the class' });
  }
});

app.delete('/api/classes/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (await classDenied(req, res, req.params.id)) return;
    // schedules and exceptions are removed with it; records are kept without a class
    const { sectionId } = await prisma.class.delete({ where: { id: String(req.params.id) } });
    // The section stays for its students and other teachers
    await prisma.section.deleteMany({
      where: { id: sectionId, classes: { none: {} }, students: { none: {} } }
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/classes/:id error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete the class' });
  }
});

app.put('/api/classes/:id/approval', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (await classDenied(req, res, req.params.id)) return;
    await prisma.class.update({
      where: { id: String(req.params.id) },
      data: { requireTeacherApproval: Boolean(req.body?.requireTeacherApproval) }
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('PUT /api/classes/:id/approval error:', err);
    return res.status(500).json({ success: false, error: 'Failed to change the approval setting' });
  }
});

// For irregular students: whether this student takes this class, whatever their section
app.put('/api/classes/:id/students/:studentCode', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (await classDenied(req, res, req.params.id)) return;
    const classId = String(req.params.id);
    const taking = req.body?.taking;
    if (typeof taking !== 'boolean') {
      return res.status(400).json({ success: false, error: 'Choose whether the student takes it.' });
    }
    const cls = await prisma.class.findUniqueOrThrow({ where: { id: classId } });
    const student = await prisma.student.findFirst({
      where: { studentCode: String(req.params.studentCode), isActive: true }
    });
    if (!student) {
      return res.status(404).json({ success: false, error: 'No student has this student ID.' });
    }

    const studentId = student.id;
    const key = { classId_studentId: { classId, studentId } };
    if (taking === (student.sectionId === cls.sectionId)) {
      // what their section already says, so there is no exception
      await prisma.classException.deleteMany({ where: { classId, studentId } });
    } else {
      const type = taking ? 'ADDED' : 'DROPPED';
      await prisma.classException.upsert({
        where: key,
        create: { classId, studentId, type },
        update: { type }
      });
    }
    return res.json({ success: true, student: { name: student.name } });
  } catch (err) {
    console.error('PUT /api/classes/:id/students error:', err);
    return res.status(500).json({ success: false, error: 'Failed to change the class list' });
  }
});

// Saves the same times for one or more dates, replacing what those dates had
app.put('/api/classes/:id/schedules', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    if (await classDenied(req, res, req.params.id)) return;
    const classId = String(req.params.id);
    const dates: string[] = Array.isArray(req.body?.dates) ? req.body.dates.map(String) : [];
    if (!dates.length || dates.length > 366 || !dates.every(isDate)) {
      return res.status(400).json({ success: false, error: 'Choose at least one valid date.' });
    }
    const { hours, error } = readHours(req.body);
    if (error) return res.status(400).json({ success: false, error });
    const data = {
      ...hours,
      // without one, a date keeps the note it has
      ...(typeof req.body?.note === 'string' ? { note: req.body.note.trim().slice(0, 1000) } : {})
    };
    await prisma.$transaction(
      [...new Set(dates)].map((date) =>
        prisma.classSchedule.upsert({
          where: { classId_date: { classId, date } },
          create: { id: makeId('sch'), classId, date, ...data },
          update: data
        })
      )
    );
    return res.json({ success: true });
  } catch (err) {
    console.error('PUT /api/classes/:id/schedules error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save the schedule' });
  }
});

app.delete('/api/schedules/clear', requireRole('teacher', 'admin'), async (req: any, res) => {
  try {
    await prisma.classSchedule.deleteMany({
      where: req.user.role === 'admin' ? {} : { class: { teacherId: String(req.user.id) } }
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/schedules/clear error:', err);
    return res.status(500).json({ success: false, error: 'Failed to clear schedule logs' });
  }
});

app.delete('/api/schedules/:id', requireRole('teacher', 'admin'), async (req: any, res) => {
  try {
    const schedule = await prisma.classSchedule.findUnique({
      where: { id: String(req.params.id) }
    });
    if (schedule) {
      if (await classDenied(req, res, schedule.classId)) return;
      await prisma.classSchedule.delete({ where: { id: schedule.id } });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/schedules/:id error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete schedule' });
  }
});

// A teacher can give a section to a student who has none. Moving a student to another section
// changes the classes of other teachers too, so only the admin does that.
app.put('/api/teacher/students/:studentCode/section', requireRole('teacher'), async (req: any, res) => {
  try {
    const sectionId = String(req.body?.sectionId || '');
    const teaches = await prisma.class.count({
      where: { sectionId, teacherId: String(req.user.id) }
    });
    if (!teaches) {
      return res.status(403).json({ success: false, error: 'You do not teach this section.' });
    }
    const student = await prisma.student.findFirst({
      where: { studentCode: String(req.params.studentCode), isActive: true }
    });
    if (!student) return res.status(404).json({ success: false, error: 'Student not found' });
    if (student.sectionId) {
      return res.status(409).json({
        success: false,
        error: 'This student already has a section. Ask the Admin to move them.'
      });
    }
    await moveStudent(student.id, sectionId);
    return res.json({ success: true });
  } catch (err) {
    console.error('PUT /api/teacher/students/:studentCode/section error:', err);
    return res.status(500).json({ success: false, error: 'Failed to assign the section' });
  }
});

app.post('/api/teacher/approve-attendance', requireRole('teacher'), async (req: any, res) => {
  try {
    const recordId = String(req.body?.recordId || '').trim();
    const status = String(req.body?.status || 'Present').trim();

    if (!recordId || !['Present', 'Late', 'Absent'].includes(status)) {
      return res
        .status(400)
        .json({ success: false, error: 'Choose Present, Late or Absent for a record.' });
    }

    const existing = await prisma.attendanceRecord.findUnique({ where: { id: recordId } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Attendance record not found' });
    }

    if (await classDenied(req, res, existing.classId)) return;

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

    const classIds = req.body?.classIds;
    const where = {
      ...(role === 'admin' ? {} : { class: { teacherId: String(req.user.id) } }),
      ...(Array.isArray(classIds) ? { classId: { in: classIds.map(String) } } : {})
    };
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

app.use('/api', (_req, res) =>
  res.status(404).json({ success: false, error: 'Not found. Update the app or refresh the page.' })
);

// ==========================================
// SERVE BUILT FRONTEND (VITE DIST)
// ==========================================
const distDir = path.join(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', async (_req, res, next) => {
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
      const housekeeping = () =>
        Promise.all([
          markAbsences(prisma),
          prisma.failedAttempt.deleteMany({ where: { resetAt: { lt: new Date() } } }),
          prisma.tablet.deleteMany({
            where: { tokenHash: null, codeExpiresAt: { lt: new Date() } }
          })
        ]).catch((err) => console.error('Housekeeping failed:', err));
      housekeeping();
      setInterval(housekeeping, 5 * 60 * 1000);
      console.log(`Server running on http://0.0.0.0:${PORT} (PostgreSQL connected)`);
    });
  })
  .catch((err) => {
    console.error('Could not start. Check DATABASE_URL and the S3_* settings.', err);
    process.exit(1);
  });
