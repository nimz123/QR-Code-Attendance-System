# Task: turn the Expo app into the check-in tablet

Change the existing Expo app (`qr-code-attendance-system-mobile`) into a check-in tablet. Work in that project; do not start a separate one. This file replaces `MOBILE_PROMPT.md` and every earlier instruction about the student phone app.

A teacher sets up the tablet by QR code. Students then check in to that teacher's current class. Read AGENTS.md / CLAUDE.md first and check the Expo docs for the version in package.json.

The server already has these endpoints. Do not edit the server project and do not leave fake data in the app. If something in the API below cannot work, stop and say so.

## Remove

- Student sign-in, password change, recovery, profile and history. Students do these on the website.
- The tabs, the Teacher / Section / Subject dropdowns, the old teacher attendance QR, "Upload QR", and the "requires QR" logic.
- Calls to `/api/state/public`, `/api/attendance/scan`, `/api/auth/*` and `/api/student/*`. The first two no longer exist.
- Then remove files, types and packages that nothing uses (check expo-image-picker and its plugin in app.json).

Keep and reuse what fits: the API client, UI components, theme, camera, QR scanner and photo capture. Keep the current look.

## Screen 1: Set up tablet (no teacher yet)

- Text: "Ask your teacher to open Tablet Setup on the website and scan the QR code." One button: Scan Teacher QR.
- On success, save `tabletToken` in expo-secure-store, open Screen 2 with the returned `state`, and show "Tablet is set up for <teacher name>" for a few seconds.
- After an app restart with a saved token, go straight to Screen 2.

## Screen 2: Current class

- Large live clock and date in Asia/Manila time, based on `serverTime`, not the tablet's own clock.
- Teacher name and photo.
- Current class card: subject, section, room, start time, absent cutoff, end time, and the note if any. Below it, the next class and the rest of today's classes. In landscape on a wide tablet, show today's classes beside the current class.
- If more than one class is open now, start with `currentClassId` and let the student switch.
- No class open: show "No class right now" and the next class. Check-in is closed. No classes today: say so.
- `noClass` is true: show "No class" and do not allow check-in.
- Time In / Time Out choice. Disable Time In after `timeInClosesAt`.
- Two buttons: "Scan My QR" and "Enter Manually".
- A "Teacher Schedule" button opens a read-only view with three parts, each with a clear message when empty:
  1. Today: all classes, with the current one highlighted.
  2. Upcoming: grouped by date, with subject, section, room, hours and note. Mark `noClass` dates as "No class".
  3. Subjects and sections: everything in `teacherClasses`, with the usual hours and number of students.
- A small "Change Teacher" menu:
  - Scan new teacher QR: replaces the current teacher. If it fails, keep the current one.
  - Remove teacher: ask for confirmation, call `DELETE /api/tablet`, delete the token, go to Screen 1. If the server cannot be reached, keep the token and show the error.
  - After a change or removal, clear all of the previous teacher's data from the screen and memory.
- Load the state when the screen opens, when the app returns to the front, every 30 seconds, and after each check-in. If a refresh fails, keep the last data and show "Not connected". Do not start a second refresh while one is running.

## Screen 3: Check in

- Manual: choose a name from a searchable list of this class, or type the 6-digit student ID. Then password, then photo, then submit.
- Student QR: scan, call `/api/tablet/identify`, show "Hi, <name>", take the photo, submit. No password.
- Show the subject, section and Time In/Out the whole time. Fix the class and type when the check-in starts, so a background refresh cannot change them.
- The photo is required and uses the front camera. Send it as a JPEG data URI, about 640 px wide.
- Prevent double taps while submitting.

## Screen 4: Result

- Name, subject, time and status: `Present` = on time, `Late`, `Absent` = arrived after the cutoff, `Pending Approval` = waiting for the teacher. For Time Out, only confirm that it was saved.
- Go back to Screen 2 after 5 seconds, or with a "Next Student" button.

This tablet is shared. Clear the name, password, photo and `studentToken` after success, on cancel, and after 60 seconds without a touch on Screen 3. Never store or log them.

## Tablet use

- Support portrait and landscape, with large text and touch targets.
- Keep the screen awake while a teacher is set up (expo-keep-awake, installed with `npx expo install`).
- Both scanners allow switching between the front and back camera. Start with the front camera for student QR codes.

## QR codes

The text is JSON: `{ "system": "EDULECTRICAL", "kind": "tablet-setup" | "student", "code": "..." }`

- `tablet-setup`: shown on the teacher's web account. Works once and expires after 5 minutes.
- `student`: shown on the student's web account. Expires after 2 minutes.

Check `system` and `kind`. If the wrong kind is scanned, say which one is needed. Handle each scan only once. The teacher QR holds only a setup code; the subjects and times come from the server.

## API

Base URL: `EXPO_PUBLIC_API_URL`. Every request except the first setup sends `Authorization: Bearer <tabletToken>`.

Success: `{ success: true, ... }`. Error: `{ success: false, error: "text to show", code: "..." }`. A few general errors have no `code`; show their text. Add `code` to the app's API error and `DELETE` to its client. Photo paths that start with "/" need the base URL in front.

```text
POST /api/tablet/setup   body { code }
  -> { tabletToken, teacher: { id, name, photo }, state }     // state = the GET /api/tablet/state answer
  When changing teacher, also send the old token. The server disconnects it after the new setup succeeds.
  400 SETUP_CODE_INVALID

GET /api/tablet/state
  -> {
    serverTime,                       // ISO
    date,                             // "YYYY-MM-DD"
    teacher: { id, name, photo },     // photo is "" when there is none
    currentClassId, nextClassId,      // string or null
    classes: [{                       // today only, sorted by start time
      id,
      subject: { id, name } | null,
      section: { id, name },
      room, startTime, absentCutoffTime, endTime,   // times are "HH:mm"
      note, noClass,
      opensAt, timeInClosesAt, closesAt,            // ISO; use these to decide what is open
      students: [{ id, studentCode, name }]
    }],
    teacherClasses: [{                // every class of this teacher, also without a date today
      id, subject: { id, name } | null, section: { id, name },
      room, startTime, absentCutoffTime, endTime,   // usual hours
      studentCount
    }],
    upcoming: [{                      // dates the teacher picked, next 30 days, after today, sorted
      classId,                        // matches teacherClasses.id
      date, room, startTime, absentCutoffTime, endTime, note, noClass
    }]
  }

POST /api/tablet/identify   body { classId, code }
  -> { student: { id, studentCode, name }, studentToken }     // works for 5 minutes, on this tablet only
  400 STUDENT_QR_INVALID, 403 NOT_IN_CLASS

POST /api/tablet/attendance
  Manual:     { classId, type: "In" | "Out", photo, studentId, password }
              // studentId = the student's id or the 6-digit studentCode
  Student QR: { classId, type: "In" | "Out", photo, studentToken }
  -> { record: { id, date, time, type, status, photoUrl }, student: { id, name } }
  status: "Present" | "Late" | "Absent" | "Pending Approval"

DELETE /api/tablet  -> { success: true }
```

Check-in opens 30 minutes before the start and closes 30 minutes after the end. After the end, only Time Out is accepted. The server decides the status and the time; do not calculate them in the app.

## Errors: show the server's text, then

- 401 `TABLET_REMOVED` (any request): delete the token, go to Screen 1, say the tablet was disconnected.
- 401 `WRONG_PASSWORD`: keep the name and photo, clear the password. Do not disconnect the tablet.
- 400 `STUDENT_QR_INVALID` or `STUDENT_TOKEN_INVALID`: scan the student QR again.
- 400 `PHOTO_INVALID`: take the photo again.
- 403 `MUST_CHANGE_PASSWORD`: tell the student to sign in on the website and set their own password first.
- 403 `NOT_IN_CLASS`: back to Screen 2.
- 409 `ALREADY_RECORDED`, `TIME_IN_FIRST`, `MARKED_ABSENT` or `CLASS_NOT_OPEN`: back to Screen 2 and refresh.
- 429 `TOO_MANY_ATTEMPTS`: show the message and allow the next student.
- No answer from the server: say the attendance is NOT confirmed and allow another try. Do not save check-ins offline. If the retry returns `ALREADY_RECORDED`, the first one was saved, so say that.

## Test data

The local server runs on port 5001 of the computer (`docker compose up -d` in the web project). Demo accounts, made by `docker compose exec app npm run db:seed` in the web project, all have the password `demo1234`. Run that command again to repeat a check-in on the same day.

Teachers sign in on the website and open Tablet Setup to get the QR code.

| Teacher | Class | Time In gives |
| --- | --- | --- |
| demo.teacher1 | Demo Earth, Electrical Wiring | Late |
| demo.teacher1 | Demo Earth, Electronics (starts 25 minutes after the command was run) | Present before the start, Late for 15 minutes, then Absent |
| demo.teacher1 | Demo Mars, Electrical Wiring | Pending Approval |
| demo.teacher2 | Demo Earth, Circuits | Late |
| demo.teacher2 | Demo Mars, Circuits | Absent |

| Student ID | Name | Section |
| --- | --- | --- |
| 900001, 900002, 900003 | Ana, Ben, Carla | Demo Earth |
| 900004 | Dino | Demo Mars, but takes Electrical Wiring with Demo Earth |
| 900005 | Ella | Demo Mars |
| 900006 | Nico | Demo Earth; must set a new password on the website first |

Students sign in on the website and press "My Check-in QR" to get their QR code. Both teachers also have dates for the next 7 days, including one "Exam" and one "No Class".

## Finish

- Update the README and the camera permission text in app.json.
- Run `npx tsc --noEmit`, `npx expo lint` and `npx expo-doctor`.
- Say what was tested and what was not. Do not commit unless asked.
