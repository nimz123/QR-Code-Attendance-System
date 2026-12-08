
## Running with Docker Compose

First copy `.env.example` to `.env` and set `JWT_SECRET`, `ADMIN_PASSWORD` and the two `S3_` keys. Then start the app and its PostgreSQL database:

    docker compose up -d --build

Open http://localhost:5001. Data is kept in the `pgdata` volume and photos in `photodata`. `docker compose down` keeps it; `docker compose down -v` deletes it.

For development with hot reload, run only the database in Docker:

    cp .env.example .env
    docker compose up -d db storage
    npm install
    npm run db:migrate
    npm run dev

If the app container is running, stop it first (`docker compose stop app`) because both use port 5001.

## How it works

- A **section** is a group of students. A student has one section.
- A **class** is one subject of a section, with its own teacher, hours and attendance. A section can have many.
- **Irregular students** keep their section. The teacher of a class can add a student from another section, or mark one of the section as not taking the subject.

Setting up:

1. Admin: create teachers, give them subjects, create students.
2. Teacher, "My Classes": choose a section (or make a new one) and a subject, then pick the class dates. Check-in works only on those dates.
3. Admin or teacher: put each new student in a section.

Checking in:

1. The teacher opens "Tablet Setup" and scans the code with the check-in tablet (the Expo app, a separate project). The code works once, for 5 minutes.
2. Students check in on the tablet with the QR code from "My Check-in QR" on the website, or with their name and password. Both need a photo.
3. Check-in opens 30 minutes before the class. Time Out closes 30 minutes after it.

The server accepts check-ins only from a tablet that is set up. The app's API is described in [docs/TABLET_APP_PROMPT.md](docs/TABLET_APP_PROMPT.md).

## Updating an installed system

Database changes run by themselves when the app starts. Back up the database first. The update to classes keeps all sections, schedules and records, but:

- A student who had a teacher and no section now needs a section.
- Tablets and phones need the new version of the app; the old one no longer works.

## Demo data

    npm run db:seed                 # add or reset the demo teachers and students
    npm run db:seed -- --remove     # delete them again

This only touches its own demo accounts and prints their logins. Run it again to repeat a check-in test on the same day. When the app runs in Docker, use `docker compose exec app npm run db:seed`. For a database that is not local, set `DEMO_PASSWORD` first.

## Tests

    npm run services:up
    npm test

The tests start the real server on a temporary database (`attendance_test`) and delete it afterwards.
