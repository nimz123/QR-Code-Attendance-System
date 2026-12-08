export interface StudentNote {
  id: string;
  studentCode: string;
  date: string;
  tag: string;
  message: string;
}

export type StrictAttendanceStatus = "Present" | "Late" | "Absent" | "Pending";

export interface Student {
  id: string; // the 6-digit student ID
  name: string;
  email?: string;
  photoUrl?: string;
  sectionId: string | null;
  section: { id: string; name: string } | null;
  irregular?: boolean; // takes this class from another section
}

export interface ClassSchedule {
  id: string;
  date: string;
  room: string;
  startTime: string;
  absentCutoffTime: string;
  endTime: string;
  note?: string;
}

// One subject of one section, with its own teacher, hours and attendance
export interface TeacherClass {
  id: string;
  sectionId: string;
  section: { id: string; name: string };
  subject: { id: string; name: string } | null;
  room?: string;
  startTime: string;
  endTime: string;
  absentCutoffTime: string;
  requireTeacherApproval: boolean;
  students: Student[];
  notTaking: Student[]; // in the section, but not in this class
  schedules: ClassSchedule[];
}

export interface Named {
  id: string;
  name: string;
}

export interface AttendanceRecord {
  id: string;
  studentCode: string;
  student?: { name: string };
  classId: string | null;
  sectionName: string;
  subjectName: string;
  type: "In" | "Out";
  status: string;
  date: string;
  time: string;
  photoUrl?: string;
}

export interface TeacherProfileState {
  id: string;
  name: string;
  username: string;
  email: string;
  photoUrl: string;
}

export interface TeacherDashboardProps {
  onLogout?: () => void;
  onLogOut?: () => void;
}

// A student in one class. Someone with two subjects of this teacher is listed twice.
export interface ClassStudent {
  key: string;
  student: Student;
  cls: TeacherClass;
}

export type SelectedProfileView =
  | { kind: "teacher" }
  | { kind: "student"; student: Student; cls?: TeacherClass }
  | { kind: "class"; cls: TeacherClass }
  | null;

export const normToken = (v: unknown): string =>
  String(v ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export const subjectLabel = (cls: TeacherClass): string => cls.subject?.name || "No subject";

export const classLabel = (cls: TeacherClass): string =>
  `${cls.section.name} - ${subjectLabel(cls)}`;

export const initialOf = (name: string): string => (name || "?").charAt(0).toUpperCase();

export const normalizeStrictAttendanceStatus = (raw: unknown): StrictAttendanceStatus => {
  const status = normToken(raw);
  if (status === "pending approval" || status === "pending") return "Pending";
  if (status === "late") return "Late";
  if (status === "absent") return "Absent";
  return "Present";
};

const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  );

// Fills a window that was opened by the click, and prints it
export function printTable(
  win: Window,
  report: {
    title: string;
    details: Record<string, string>;
    headers: string[];
    rows: string[][];
    empty: string;
  }
) {
  const { title, details, headers, rows, empty } = report;
  const cells = (tag: string, values: string[]) =>
    `<tr>${values.map((v) => `<${tag}>${escapeHtml(v)}</${tag}>`).join("")}</tr>`;
  win.document.write(`
    <html>
      <head>
        <title>${escapeHtml(title)}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
          h2 { margin: 0 0 6px 0; }
          p { margin: 0 0 14px 0; font-size: 12px; color: #334155; }
          span { margin-right: 16px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
          th { background: #f1f5f9; }
        </style>
      </head>
      <body>
        <h2>${escapeHtml(title)}</h2>
        <p>${Object.entries(details)
          .map(([name, value]) => `<span>${escapeHtml(name)}: <strong>${escapeHtml(value)}</strong></span>`)
          .join("")}</p>
        <table>
          <thead>${cells("th", headers)}</thead>
          <tbody>${
            rows.map((row) => cells("td", row)).join("") ||
            `<tr><td colspan="${headers.length}">${escapeHtml(empty)}</td></tr>`
          }</tbody>
        </table>
      </body>
    </html>
  `);
  win.document.close();
  win.focus();
  win.print();
}
