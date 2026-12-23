# TFI – Trainer & Training Management Portal

Techno Future India · **Learn Today, Lead Tomorrow**

A React, Vite and Tailwind CSS frontend backed by Express and MongoDB. The portal tracks training delivery, attendance, reports and feedback for college programmes.

## Project structure

- `frontend/` contains the trainer and admin interfaces, the TFI logo and the production build configuration.
- `backend/` contains the Express API, MongoDB schemas, authentication, reporting, seeding and integration tests.
- [API reference](API.md) lists routes, request fields and response formats.
- [Deployment guide](DEPLOYMENT.md) covers MongoDB Atlas and the included [Render Blueprint](render.yaml).

## Run locally

Use Node.js 22 LTS (22.13 or later) and npm. Start a local MongoDB instance on port 27017, or provision an Atlas database for local development using the deployment guide.

1. Set up the backend.

   ```sh
   cd backend
   npm ci
   cp .env.example .env
   node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
   ```

   Enter the generated value as `JWT_SECRET` in `backend/.env`. The example uses `MONGODB_URI=mongodb://127.0.0.1:27017` and `DB_NAME=tfi_local`.

2. Set `ADMIN_NAME`, `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 8 characters in `backend/.env`. Create the first administrator and run Express.

   ```sh
   npm run seed
   npm start
   ```

3. In another terminal, start the frontend from the project root.

   ```sh
   cd frontend
   npm ci
   npm run dev
   ```

   Open **http://localhost:5173**. Vite proxies local API calls to port 4000.

## First workflow

The first administrator can open their account menu and choose **Create manager**. Managers can manage trainers, programmes, syllabus, attendance reviews and reports. Manager creation is reserved for the first administrator.

1. Sign in as an admin and create a college, department and batch. Select one or more batches from that college when adding or editing a programme. Assign trainers to the programme. Create syllabus days for each batch separately.
2. Sign in as that trainer. Open **Attendance** and select **Check in**.
3. On **Overview**, choose **Add taught syllabus**, select the programme and one or more batches, then enter the day, date, topics and practicals. Each batch can have its own Day 1. To report against an existing plan, open **Day-wise syllabus**, select **Record topics taught** for an assigned day, and save the daily report. Reports open on the scheduled day. Submit any training feedback under **Feedback**, then select **Check out** under **Attendance** when you finish.
4. Sign back in as admin to review **Attendance**, **Syllabus progress**, **Daily reports** and **Feedback**. Open **College summaries** for DPR figures, or export filtered data from the monitoring screens.

### Attendance and historical records

Overview counts each trainer's distinct IST check-in dates, including open shifts. Administrators can filter by college, programme, trainer and date range. Programme filters use trainer assignments and programme dates because check-ins are shared across batches.

Administrators can use **Add previous training record** in Overview or Daily reports for an assigned trainer. Choose a date within the programme through today. This records completed work without creating attendance. Select multiple batches only when the day, topics and practicals match. Multi-batch saves require Atlas or a MongoDB replica set and apply together.

Under **Trainers**, administrators can reset a trainer's password. This ends the trainer's signed-in sessions and preserves attendance and reports.

### Import a syllabus from PDF

As an administrator, open **Day-wise syllabus → Upload syllabus PDF**. Choosing a programme selects all its batches. Uncheck any sections to exclude, then choose a PDF with selectable text and headings such as `Day 1` and `Day 2`. Use `Topics:`, `Practicals:`, and `Assignment:` to label sections. Dates can be written as `YYYY-MM-DD` or `DD/MM/YYYY`. When dates are absent, the preview suggests consecutive dates starting from the programme start.

Review or correct the preview, then save the days together. Existing day numbers are protected from overwrite. PDF imports use MongoDB transactions, available on Atlas and on local replica sets.

Select **Save PDF for trainers** to publish the original document to all selected batches, including scans whose days could not be extracted. Assigned trainers can preview or download it under **Day-wise syllabus → View syllabus PDF**. Saving replaces the previous PDF in each selected batch. Saving to multiple batches requires a MongoDB replica set or Atlas.

## Attendance and reporting rules

- Trainers can check in and check out once per IST date. The server records both times. Daily totals include any historical shifts recorded before the once-per-day rule.
- Trainers can check out early on the day they checked in. The server automatically closes open daily shifts exactly eight hours after check-in, even after sign-out or across midnight. After downtime it records the original eight-hour deadline. Legacy incomplete shifts remain available for correction.
- A trainer proposes corrected login and logout times with a reason. An admin approves or rejects the request. Approval changes the effective times and duration while preserving the server-recorded timestamps. The latest decision and note are visible alongside the request. A rejected request can be resubmitted.
- Attendance belongs to a trainer. College and programme filters match trainers and dates covered by programme assignments, including trainers with historical reports for the programme. Overlapping programmes can therefore show the same shift in individual filtered views.
- Progress counts one planned entry per syllabus day and assigned trainer. Unassigned syllabus days appear as pending. Reports saved before reassignment remain in history. College participation totals count visits per report, so they can count a student on more than one training day.
- The portal retains records when a trainer is deactivated. Programme, syllabus, department and batch parent relationships are fixed after creation to preserve linked history. Names, schedule details, assignments and other editable fields can be updated subject to those links.

## Build and test

```sh
cd frontend
npm ci
npm run build
```

For the production build served locally by Express, set `FRONTEND_DIR=../frontend/dist` in `backend/.env`, start the backend and visit **http://localhost:4000**. Build with an empty `VITE_API_URL` for this same-origin setup.

From the project root, run the integration suite with a local MongoDB URI.

```sh
cd backend
npm ci
TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
```

The tests seed a generated `tfi_test_*` database and remove its collections afterward. Use an isolated MongoDB instance or a test account with permission to create and drop those collections. Without `TEST_MONGODB_URI` the MongoDB suite is reported as skipped.

## Environment variables

| Setting | Component | Purpose |
| --- | --- | --- |
| `MONGODB_URI`, `DB_NAME` | API | Connection URI and explicit database name |
| `JWT_SECRET` | API | At least 32 bytes of secret material; generate a random value |
| `CLIENT_ORIGINS` | API | Comma-separated exact origins allowed by CORS |
| `TRUST_PROXY` | API | Number of trusted reverse proxy hops; local default `0` |
| `PORT` | API | HTTP port, default `4000`; Render supplies its own value |
| `FRONTEND_DIR` | API | Optional filesystem path for serving a built frontend |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Seed only | Initial production administrator account |
| `TEST_MONGODB_URI` | Tests | Disposable MongoDB integration test server |
| `VITE_API_URL` | Frontend | Public API origin, including `https://` on production; empty for same origin |

### Assessments

Trainers assigned to **Data Structures and Algorithms-JAVA CSE 2026-27** can open **Training management > Assessments** after refreshing the portal. Select **Add assessment**, enter the exam name, date, maximum marks, topics and questions, then select one or more batches. For each selected batch, enter a final report and one to ten students with marks and optional roll numbers. Enter the top students only. The portal sorts submitted scores within each section.

Trainers can view their own submissions while assigned. Administrators have read-only access to all submissions. Programme eligibility uses the programme name, ignoring case and spacing around hyphens.
