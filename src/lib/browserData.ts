// Older versions kept copies of the school's data (and passwords) in the browser. The server is
// now the only source, so those copies are removed once at startup. Calendar notes that were only
// ever saved in the browser (teacher_calendar_notes_v1, teacher_student_date_notes_v1,
// teacher_class_calendar) are left in place so they are not lost, but nothing reads them.
const KEYS = new Set([
  'user', 'current_user', 'edulectrical_token', 'authToken', 'teacher_username',
  'users', 'registered_users', 'accounts',
  'teachers', 'registered_teachers', 'admin_teachers', 'admin_registered_teachers', 'teachers_list',
  'teacher_accounts', 'teacher_credentials', 'portal_teachers', 'deleted_teacher_registry',
  'students', 'registered_students', 'students_list', 'enrolled_students', 'admin_enrolled_students',
  'verified_students', 'student_verifications', 'student_accounts', 'deleted_student_registry',
  'subjects', 'teacher_subjects', 'assigned_subjects', 'admin_subjects', 'admin_subjects_list',
  'sections', 'teacher_sections', 'admin_sections', 'created_sections', 'class_sections',
  'teacher_class_sections',
  'admin_assigned_teacher_students', 'assigned_teacher_students', 'teacher_student_assignments',
  'student_assignments', 'admin_student_assignments',
  'attendance_records', 'student_attendance_records', 'teacher_attendance_records',
  'admin_attendance_records', 'portal_attendance_records', 'attendance_logs',
  'qr_attendance_records', 'student_dashboard_attendance', 'student_attendance_one_attempt_locks_v1',
  'teacher_photos_map', 'student_photos_map', 'teacher_notifications_v1',
  'teacher_password_overrides', 'student_password_overrides', 'teacher_password_reset_requests',
  'teacher_password_reset_cooldowns', 'teacher_reset_cooldowns', 'student_password_reset_requests'
]);
const PREFIXES =
  /^(student_pass_|student_default_pass_|student_photo_|student_avatar_|studentPhoto_|photo_|teacher_photo_|student_face_verified_|reusable_qr_section_)/;

export function removeOldBrowserData() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (KEYS.has(key) || PREFIXES.test(key)) localStorage.removeItem(key);
    }
  } catch {}
}
