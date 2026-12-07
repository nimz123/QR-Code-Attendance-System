export const TEACHER_LIST_KEYS = [
  "registered_teachers",
  "teachers",
  "admin_teachers",
  "teachers_list",
  "teacher_accounts"
];

export const STUDENT_LIST_KEYS = [
  "admin_enrolled_students",
  "enrolled_students",
  "students",
  "registered_students"
];

const TEACHER_PHOTOS_MAP_KEY = "teacher_photos_map";
const STUDENT_PHOTOS_MAP_KEY = "student_photos_map";
const SESSION_USER_KEYS = ["user", "authUser", "current_user"];

export function cleanPhotoUrl(val: unknown): string {
  try {
    if (typeof val !== "string") return "";
    const s = val.trim().replace(/^"+|"+$/g, "");
    if (!s || s.toLowerCase().includes("text/html")) return "";
    if (
      s.startsWith("data:image") ||
      s.startsWith("http://") ||
      s.startsWith("https://") ||
      s.startsWith("blob:") ||
      s.startsWith("/")
    ) {
      return s;
    }
    return "";
  } catch {
    return "";
  }
}

export function compressImageFile(file: File, size = 180, quality = 0.55): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      if (!raw) return reject(new Error("Empty image data"));

      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(raw);

          const minSide = Math.min(img.width, img.height);
          const sx = Math.max(0, (img.width - minSide) / 2);
          const sy = Math.max(0, (img.height - minSide) / 2);
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL("image/jpeg", quality) || raw);
        } catch {
          resolve(raw);
        }
      };
      img.onerror = () => resolve(raw);
      img.src = raw;
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function normalizePersonName(raw: unknown): string {
  return String(raw || "")
    .replace(/^Teacher\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function safeSetStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function syncSessionUserPhoto(
  expectedRole: "teacher" | "student",
  matchesIdentity: (existing: any) => boolean,
  cleanPhoto: string
): void {
  if (typeof window === "undefined") return;
  for (const key of SESSION_USER_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const existing = JSON.parse(raw);
      if (!existing || typeof existing !== "object") continue;
      if (String(existing?.role || "").toLowerCase() === expectedRole && matchesIdentity(existing)) {
        safeSetStorage(
          key,
          JSON.stringify({
            ...existing,
            photoUrl: cleanPhoto,
            avatar: cleanPhoto,
            photo: cleanPhoto
          })
        );
      }
    } catch {}
  }
}

function getTeacherIdentity(obj: any) {
  const id = String(obj?.id || obj?.teacherId || "").trim().toLowerCase();
  const email = String(obj?.email || obj?.teacherEmail || "").trim().toLowerCase();
  const name = normalizePersonName(obj?.name || obj?.teacherName || obj?.fullName);
  const username = normalizePersonName(obj?.username);
  return { id, email, name, username };
}

function isSameTeacherIdentity(
  a: { id: string; email: string; name: string; username: string },
  b: { id: string; email: string; name: string; username: string }
): boolean {
  if (a.id && b.id) {
    return a.id === b.id;
  }
  if (a.id || b.id) {
    return false;
  }
  if (a.email && b.email) {
    return a.email === b.email;
  }
  const aLabel = a.name || a.username;
  const bLabel = b.name || b.username;
  return Boolean(aLabel && bLabel && aLabel === bLabel);
}

function getTeacherCandidateKeys(ident: {
  id: string;
  email: string;
  name: string;
  username: string;
}): string[] {
  return Array.from(
    new Set([ident.id, ident.email, ident.name, ident.username].filter((k): k is string => Boolean(k)))
  );
}

export function clearTeacherPhotoCache(teacher?: any): void {
  if (typeof window === "undefined" || !teacher || typeof teacher !== "object") return;
  const ident = getTeacherIdentity(teacher);
  const candidateKeys = getTeacherCandidateKeys(ident);
  if (candidateKeys.length === 0) return;

  for (const k of candidateKeys) {
    try {
      localStorage.removeItem(`teacher_photo_${k}`);
    } catch {}
  }

  try {
    const mapRaw = localStorage.getItem(TEACHER_PHOTOS_MAP_KEY);
    if (mapRaw) {
      const parsedMap = JSON.parse(mapRaw);
      if (parsedMap && typeof parsedMap === "object") {
        const nextMap = { ...parsedMap };
        for (const k of candidateKeys) {
          delete nextMap[k];
        }
        safeSetStorage(TEACHER_PHOTOS_MAP_KEY, JSON.stringify(nextMap));
      }
    }
  } catch {}
}

export function saveTeacherPhotoGlobal(profile: any, photoUrl: string): string {
  if (typeof window === "undefined") return "";
  const clean = cleanPhotoUrl(photoUrl);
  const ident = getTeacherIdentity(profile);
  const candidateKeys = getTeacherCandidateKeys(ident);

  if (candidateKeys.length === 0) return "";

  if (!clean) {
    clearTeacherPhotoCache(profile);
    return "";
  }

  for (const k of candidateKeys) {
    safeSetStorage(`teacher_photo_${k}`, clean);
  }

  try {
    const mapRaw = localStorage.getItem(TEACHER_PHOTOS_MAP_KEY);
    const parsedMap = mapRaw ? JSON.parse(mapRaw) : {};
    const nextMap = parsedMap && typeof parsedMap === "object" ? { ...parsedMap } : {};
    for (const k of candidateKeys) {
      nextMap[k] = clean;
    }
    safeSetStorage(TEACHER_PHOTOS_MAP_KEY, JSON.stringify(nextMap));
  } catch {}

  syncSessionUserPhoto(
    "teacher",
    (existing) => isSameTeacherIdentity(ident, getTeacherIdentity(existing)),
    clean
  );

  for (const listKey of TEACHER_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(listKey);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;

      const updated = list.map((item: any) => {
        if (!item || typeof item !== "object") return item;
        const itemIdent = getTeacherIdentity(item);
        return isSameTeacherIdentity(ident, itemIdent)
          ? { ...item, photoUrl: clean, avatar: clean, photo: clean }
          : item;
      });

      safeSetStorage(listKey, JSON.stringify(updated));
    } catch {}
  }

  try {
    const assignedRaw = localStorage.getItem("admin_assigned_teacher_students");
    if (assignedRaw) {
      const assignedList = JSON.parse(assignedRaw);
      if (Array.isArray(assignedList)) {
        const updatedAssigned = assignedList.map((row: any) => {
          if (!row || typeof row !== "object") return row;
          const rowIdent = getTeacherIdentity({
            id: row?.teacherId,
            name: row?.teacherName,
            email: row?.teacherEmail
          });
          return isSameTeacherIdentity(ident, rowIdent)
            ? {
                ...row,
                teacherPhotoUrl: clean,
                teacherAvatar: clean,
                teacherPhoto: clean
              }
            : row;
        });
        safeSetStorage("admin_assigned_teacher_students", JSON.stringify(updatedAssigned));
      }
    }
  } catch {}

  try {
    window.dispatchEvent(
      new CustomEvent("teacher-profile-updated", {
        detail: {
          id: profile?.id || profile?.teacherId,
          name: profile?.name || profile?.teacherName,
          username: profile?.username,
          email: profile?.email,
          photoUrl: clean
        }
      })
    );
  } catch {}

  return clean;
}

export function readTeacherPhotoGlobal(teacher?: any): string {
  const directPhoto = cleanPhotoUrl(
    teacher?.photoUrl ??
      teacher?.photo ??
      teacher?.avatar ??
      teacher?.teacherPhotoUrl ??
      teacher?.teacherPhoto ??
      teacher?.teacherAvatar
  );

  if (directPhoto) return directPhoto;

  if (typeof window === "undefined" || !teacher || typeof teacher !== "object") {
    return "";
  }

  const ident = getTeacherIdentity(teacher);
  const candidateKeys = getTeacherCandidateKeys(ident);
  if (candidateKeys.length === 0) return "";

  for (const k of candidateKeys) {
    try {
      const directKeyVal = cleanPhotoUrl(localStorage.getItem(`teacher_photo_${k}`));
      if (directKeyVal) return directKeyVal;
    } catch {}
  }

  try {
    const mapRaw = localStorage.getItem(TEACHER_PHOTOS_MAP_KEY);
    if (mapRaw) {
      const parsedMap = JSON.parse(mapRaw);
      if (parsedMap && typeof parsedMap === "object") {
        for (const k of candidateKeys) {
          const mapVal = cleanPhotoUrl(parsedMap[k]);
          if (mapVal) return mapVal;
        }
      }
    }
  } catch {}

  for (const listKey of TEACHER_LIST_KEYS) {
    try {
      const raw = localStorage.getItem(listKey);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        if (isSameTeacherIdentity(ident, getTeacherIdentity(item))) {
          const p = cleanPhotoUrl(item?.photoUrl ?? item?.photo ?? item?.avatar);
          if (p) return p;
        }
      }
    } catch {}
  }

  for (const key of SESSION_USER_KEYS) {
    try {
      const rawUser = localStorage.getItem(key);
      if (!rawUser) continue;
      const parsedUser = JSON.parse(rawUser);
      if (String(parsedUser?.role || "").toLowerCase() === "teacher") {
        if (isSameTeacherIdentity(ident, getTeacherIdentity(parsedUser))) {
          const p = cleanPhotoUrl(parsedUser?.photoUrl ?? parsedUser?.photo ?? parsedUser?.avatar);
          if (p) return p;
        }
      }
    } catch {}
  }

  return "";
}

function getStudentIdentity(obj: any) {
  const studentNo = String(obj?.studentId || "").trim().toLowerCase();
  const recordId = String(obj?.id || "").trim().toLowerCase();
  const id = studentNo || recordId;
  const name = normalizePersonName(obj?.name || obj?.studentName || obj?.fullName);
  const username = normalizePersonName(obj?.username);
  return { id, studentNo, recordId, name, username };
}

function isSameStudentIdentity(
  a: { id: string; studentNo?: string; recordId?: string; name: string; username: string },
  b: { id: string; studentNo?: string; recordId?: string; name: string; username: string }
): boolean {
  const aIds = new Set([a.id, a.studentNo, a.recordId].filter((k): k is string => Boolean(k)));
  const bIds = new Set([b.id, b.studentNo, b.recordId].filter((k): k is string => Boolean(k)));

  if (aIds.size > 0 && bIds.size > 0) {
    for (const x of aIds) {
      if (bIds.has(x)) return true;
    }
    return false;
  }
  if (aIds.size > 0 || bIds.size > 0) {
    return false;
  }
  const aLabel = a.name || a.username;
  const bLabel = b.name || b.username;
  return Boolean(aLabel && bLabel && aLabel === bLabel);
}

function getStudentCandidateKeys(ident: {
  id: string;
  studentNo?: string;
  recordId?: string;
  name: string;
  username: string;
}): string[] {
  return Array.from(
    new Set(
      [ident.id, ident.studentNo, ident.recordId, ident.name, ident.username].filter(
        (k): k is string => Boolean(k)
      )
    )
  );
}

export function saveStudentPhotoGlobal(student: any, photoUrl: string): string {
  if (typeof window === "undefined") return "";
  const clean = cleanPhotoUrl(photoUrl);
  const ident = getStudentIdentity(student);
  const candidateKeys = getStudentCandidateKeys(ident);

  if (candidateKeys.length === 0 || !clean) return "";

  for (const k of candidateKeys) {
    safeSetStorage(`student_photo_${k}`, clean);
  }

  try {
    const mapRaw = localStorage.getItem(STUDENT_PHOTOS_MAP_KEY);
    const parsedMap = mapRaw ? JSON.parse(mapRaw) : {};
    const nextMap = parsedMap && typeof parsedMap === "object" ? { ...parsedMap } : {};
    for (const k of candidateKeys) {
      nextMap[k] = clean;
    }
    safeSetStorage(STUDENT_PHOTOS_MAP_KEY, JSON.stringify(nextMap));
  } catch {}

  syncSessionUserPhoto(
    "student",
    (existing) => isSameStudentIdentity(ident, getStudentIdentity(existing)),
    clean
  );

  for (const listKey of [...STUDENT_LIST_KEYS, "admin_assigned_teacher_students"]) {
    try {
      const raw = localStorage.getItem(listKey);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;

      const updated = list.map((item: any) => {
        if (!item || typeof item !== "object") return item;
        const itemIdent = getStudentIdentity({
          id: item?.id,
          studentId: item?.studentId,
          name: item?.studentName || item?.name || item?.fullName,
          username: item?.username
        });
        return isSameStudentIdentity(ident, itemIdent)
          ? { ...item, photoUrl: clean, avatar: clean }
          : item;
      });

      safeSetStorage(listKey, JSON.stringify(updated));
    } catch {}
  }

  try {
    window.dispatchEvent(
      new CustomEvent("student-profile-updated", {
        detail: { id: student?.id || student?.studentId, name: student?.name, photoUrl: clean }
      })
    );
  } catch {}

  return clean;
}

export function readStudentPhotoGlobal(student?: any): string {
  const directPhoto = cleanPhotoUrl(student?.photoUrl ?? student?.avatar);
  if (directPhoto) return directPhoto;

  if (typeof window === "undefined" || !student || typeof student !== "object") {
    return "";
  }

  const ident = getStudentIdentity(student);
  const candidateKeys = getStudentCandidateKeys(ident);
  if (candidateKeys.length === 0) return "";

  for (const k of candidateKeys) {
    try {
      const val = cleanPhotoUrl(localStorage.getItem(`student_photo_${k}`));
      if (val) return val;
    } catch {}
  }

  try {
    const mapRaw = localStorage.getItem(STUDENT_PHOTOS_MAP_KEY);
    if (mapRaw) {
      const parsedMap = JSON.parse(mapRaw);
      if (parsedMap && typeof parsedMap === "object") {
        for (const k of candidateKeys) {
          const val = cleanPhotoUrl(parsedMap[k]);
          if (val) return val;
        }
      }
    }
  } catch {}

  for (const listKey of [...STUDENT_LIST_KEYS, "admin_assigned_teacher_students"]) {
    try {
      const raw = localStorage.getItem(listKey);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const itemIdent = getStudentIdentity({
          id: item?.id,
          studentId: item?.studentId,
          name: item?.studentName || item?.name || item?.fullName,
          username: item?.username
        });
        if (isSameStudentIdentity(ident, itemIdent)) {
          const p = cleanPhotoUrl(item?.photoUrl ?? item?.avatar);
          if (p) return p;
        }
      }
    } catch {}
  }

  for (const key of SESSION_USER_KEYS) {
    try {
      const rawUser = localStorage.getItem(key);
      if (!rawUser) continue;
      const parsedUser = JSON.parse(rawUser);
      if (String(parsedUser?.role || "").toLowerCase() === "student") {
        if (isSameStudentIdentity(ident, getStudentIdentity(parsedUser))) {
          const p = cleanPhotoUrl(parsedUser?.photoUrl ?? parsedUser?.avatar);
          if (p) return p;
        }
      }
    } catch {}
  }

  return "";
}