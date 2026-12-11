# TFI Portal API

Base path `/api`. Requests with bodies use JSON. Send `Authorization: Bearer <token>` on authenticated requests. Server timestamps are JSON ISO 8601 UTC values. Training and attendance day fields are `YYYY-MM-DD` interpreted in IST.

| Method and route | Access | Behavior |
| --- | --- | --- |
| GET `/health` | Public | Database readiness, as `{ok}` |
| POST `/login` | Public | Body `{email,password}`; returns `{token,user}` |
| GET `/me` | Both roles | Current account |
| POST `/logout` | Both roles | Closes the session, records trainer logout and returns 204 |
| POST `/password` | Both roles | Body `{current,password}`; invalidates existing tokens and returns 204 |
| GET `/options` | Both roles | Role-scoped college, department, batch, programme and trainer lookup data |
| GET `/dashboard` | Both roles | Programme, attendance and report counts and recent reports |
| GET `/trainers`, `/colleges`, `/departments`, `/batches` | Admin | Paginated catalogue |
| GET `/programmes`, `/syllabus` | Both roles | Admin sees matching records; trainers see assigned programmes and syllabus |
| POST `/{resource}` | Admin | Create a catalogue record; returns 201 |
| PUT `/{resource}/:id` | Admin | Update a catalogue record using the complete editable payload |
| GET `/attendance` | Both roles | Attendance shifts with recorded and effective times, shift minutes and daily total |
| GET `/attendance/current` | Trainer | Today's attendance in IST, as `{_id, login, logout}` or `null` |
| POST `/syllabus/import` | Admin | Import up to 200 syllabus days for one programme from `{programme, days}`. Each day has `day`, `date`, `topics`, `practical`, and `assignment`. Returns 201 with `{count}`. |
| PUT `/programmes/:id/syllabus-pdf` | Admin | Save or replace the original document using a raw `application/pdf` body up to 10 MB. Returns 204. |
| GET `/programmes/:id/syllabus-pdf` | Admin or assigned trainer | Download the original PDF for the programme. |
| POST `/attendance/check-in` | Trainer | Create or return today's open attendance record; returns 409 after check-out |
| POST `/attendance/:id/check-out` | Trainer | Close the trainer's shift for today and return 204 |
| POST `/attendance/:id/correction` | Trainer | Propose a correction on their attendance record; returns 201 |
| PATCH `/attendance/:id/correction` | Admin | Approve or reject a pending correction; returns 204 |
| GET `/progress` | Both roles | Plan and delivery status by trainer and syllabus day |
| GET `/reports` | Both roles | Submitted daily reports |
| PUT `/reports/:lessonId` | Trainer | Create or update their report for the assigned syllabus day |
| GET `/feedback` | Both roles | Programme feedback; trainers see feedback associated with them |
| POST `/feedback` | Both roles | Submit trainer feedback or record admin-entered student/faculty feedback; returns 201 |
| GET `/summaries` | Admin | College rollups for DPR preparation |
| GET `/export/attendance`, `/export/reports`, `/export/progress` | Admin | Download all matching rows as CSV, independent of pagination |

## Request fields

Catalogue resource names are `trainers`, `colleges`, `departments`, `batches`, `programmes` and `syllabus`. Relationship fields accept MongoDB ObjectId strings.

| Request | Fields |
| --- | --- |
| Trainer | `name,email,active,password`. Supply password during creation. Edit access with `active: false` to deactivate the account. |
| College | `name,location` |
| Department | `name,college` |
| Batch | `name,college,department,size`. Size is a positive integer. |
| Programme | `name,college,batch,start,end,trainers,description`. `trainers` is an array of IDs. |
| Syllabus | `programme,day,date,topics,practical,assignment`. `day` is unique within the programme. |
| Daily report | `status,topics,practical,assignment,participation,summary,challenges`. Use `pending`, `partial` or `completed`; participation is an integer between zero and batch capacity. |
| Feedback | `programme,source,rating,students,facilities,session` and `trainer` for admin entry. Use `source: trainer` for a trainer submission or `student`/`faculty` for admin entry. Rating is an integer from 1 to 5. |
| Correction request | `proposedLogin,proposedLogout,reason`. Times include a timezone offset, for example `2026-06-15T09:00:00+05:30`. |
| Correction decision | `status,note`. Use `approved` or `rejected`. |

Use empty strings for optional descriptions, challenges, practicals, assignments and notes. Passwords must be at least 12 characters and at most 72 UTF-8 bytes.

## Filters and responses

List endpoints return `{items,total,page,limit}`. Defaults are page 1 and 15 items, with a maximum of 100 items per page. Set `q` for case-insensitive text search. Monitoring routes accept `college`, `programme`, `trainer`, `from` and `to` filters. Trainer routes scope results to the current account. For example:

```http
GET /api/reports?college=<college-id>&from=2026-06-01&to=2026-06-30&page=1&limit=15
Authorization: Bearer <token>
```

CSV date-time fields are serialized with the IST offset. Spreadsheet-sensitive cell prefixes are escaped. Attendance exports include recorded timestamps, effective timestamps and shift minutes.

Failures return `{message}` with status 400 for invalid requests, 401 for invalid or expired sessions, 403 for inaccessible operations, 404 for unavailable records, 409 for conflicts and 429 for rate-limited sign-in or password requests. Sessions expire after 16 hours. For requests using a reverse proxy, configure its trusted hops in `TRUST_PROXY`.
