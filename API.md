# TFI Portal API

Base path `/api`. Requests with bodies use JSON. Send `Authorization: Bearer <token>` on authenticated requests. Server timestamps are JSON ISO 8601 UTC values. Training and attendance day fields are `YYYY-MM-DD` interpreted in IST.

Managers can use the same training workspace endpoints as administrators. Only the first administrator can create managers.

| Method and route | Access | Behavior |
| --- | --- | --- |
| GET `/health` | Public | Database readiness, as `{ok}` |
| POST `/login` | Public | Body `{email,password}`; returns `{token,user}` |
| GET `/me` | Authenticated | Current account |
| POST `/logout` | Authenticated | Closes the session, records trainer logout and returns 204 |
| POST `/password` | Authenticated | Body `{current,password}`; invalidates existing tokens and returns 204 |
| GET `/options` | Authenticated | Role-scoped lookup data and the `canCreateManagers` permission |
| POST `/managers` | First administrator | Create a manager with `{name,email,password}`. Returns 201 with the public account. |
| GET `/dashboard` | Authenticated | Includes `attendedDays` keyed by trainer ID for distinct filtered IST check-in dates. Missing entries indicate zero. |
| GET `/trainers`, `/colleges`, `/departments`, `/batches` | Admin or manager | Paginated catalogue |
| GET `/programmes`, `/syllabus` | Authenticated | Admin sees matching records; trainers see assigned programmes and syllabus |
| POST `/{resource}` | Admin or manager | Create a catalogue record; returns 201 |
| PUT `/{resource}/:id` | Admin or manager | Update a catalogue record using the complete editable payload |
| GET `/attendance` | Authenticated | Attendance shifts with recorded and effective times, shift minutes and daily total |
| GET `/attendance/current` | Trainer | Today's attendance in IST, as `{_id, login, logout, autoCheckoutAt}` or `null`. Open daily shifts close eight hours after check-in. |
| POST `/taught` | Assigned trainer or administrator | Record `{programme, batch, day, date, topics, practical}`. Batch accepts an ID or array of IDs. Administrators must supply an assigned `trainer` ID. Returns 201 with `{lesson, lessons}`. |
| PUT `/trainers/:id/password` | Administrator | Submit `{password}` to reset a trainer password and invalidate previous sessions. Returns 204. |
| POST `/syllabus/import` | Admin or manager | Import up to 200 syllabus days for each selected batch from `{programme, batch, days}` where `batch` is an ID or an array of IDs. Each day has `day`, `date`, `topics`, `practical`, and `assignment`. Returns 201 with `{count}`. |
| PUT `/programmes/:id/syllabus-pdf?batch=:batchId` | Admin or manager | Repeat the `batch` parameter for multiple batches. Save or replace the original document using a raw `application/pdf` body up to 10 MB. Returns 204. |
| GET `/programmes/:id/syllabus-pdf?batch=:batchId` | Admin, manager or assigned trainer | Download the original PDF for the selected batch. |
| POST `/attendance/check-in` | Trainer | Create or return today's open attendance record; returns 409 after check-out |
| POST `/attendance/:id/check-out` | Trainer | Close the trainer's shift for today and return 204 |
| POST `/attendance/:id/correction` | Trainer | Propose a correction on their attendance record; returns 201 |
| PATCH `/attendance/:id/correction` | Admin or manager | Approve or reject a pending correction; returns 204 |
| GET `/progress` | Authenticated | Plan and delivery status by trainer and syllabus day |
| GET `/reports` | Authenticated | Submitted daily reports |
| PUT `/reports/:lessonId` | Trainer | Create or update their report for the assigned syllabus day |
| GET `/feedback` | Authenticated | Programme feedback; trainers see feedback associated with them |
| POST `/feedback` | Authenticated | Submit trainer feedback or record admin-entered student/faculty feedback; returns 201 |
| GET `/summaries` | Admin or manager | College rollups for DPR preparation |
| GET `/export/attendance`, `/export/reports`, `/export/progress` | Admin or manager | Download all matching rows as CSV, independent of pagination |

Use the `batch` query parameter to filter syllabus, reports, progress and the corresponding exports. For programmes with a single batch the server can infer its ID on submission.

## Request fields

Catalogue resource names are `trainers`, `colleges`, `departments`, `batches`, `programmes` and `syllabus`. Relationship fields accept MongoDB ObjectId strings.

| Request | Fields |
| --- | --- |
| Trainer | `name,email,active,password`. Supply password during creation. Edit access with `active: false` to deactivate the account. |
| College | `name,location` |
| Department | `name,college` |
| Batch | `name,college,department,size`. Size is a positive integer. |
| Programme | `name,college,batches,start,end,trainers,description`. Supply unique batch IDs from the selected college and an array of trainer IDs. |
| Syllabus | `programme,batch,day,date,topics,practical,assignment`. Each batch has independent day numbers within its programme. |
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
