# AMA Voter — PWA MVP

An installable, responsive village-administration workspace built from the supplied **PRD AMA VOTER** requirements. It covers authentication, role-based access, geography management, administrative records, search and filters, a dashboard, audit logging, aggregate reports, Leader-assigned voting booths, and a Puri Panchayat and village reference hierarchy.

## Stack

- **Frontend:** React 19, Vite, responsive CSS, installable PWA manifest and offline service worker
- **Backend:** Node.js, Express, REST APIs under `/api/v1`
- **Local database:** SQLite through Node's built-in `node:sqlite` module (zero-config development)
- **Authentication:** bcrypt password hashes, opaque HTTP-only session cookies, account lockout, password reset
- **Security:** parameterized SQL, validation, rate limiting, Helmet headers, geographical RBAC, append-only audit records

The local SQLite choice keeps this MVP runnable without an external database service. A production deployment should move the data layer to PostgreSQL (or MySQL), enable HTTPS and secure cookies, configure backups, and complete the legal/privacy review described in the PRD.

## Run locally

Requirements: **Node.js 22.5 or newer** (Node 24 is recommended for the built-in SQLite module).

```bash
npm install
npm install --prefix client
npm run dev
```

Open **http://localhost:5173**. The Vite development server proxies `/api` to the Express server on port `3001`.

To run the production build instead:

```bash
npm run build
npm start
```

Open **http://localhost:3001**. The Express server serves both the API and the built React client. The production build registers `/sw.js` for offline app-shell caching and PWA installation. Use HTTPS in a deployed environment; localhost is the development exception for secure-context features.

### Demo accounts

All data is synthetic. Use these accounts to explore the different access levels:

| Role | Email | Password | Access |
| --- | --- | --- | --- |
| Super Administrator | `admin@amavoter.local` | `Admin@123` | Full geography, records, users, reports, audit |
| Block Administrator | `block@amavoter.local` | `Block@123` | Khordha Block records and assigned user view |
| Leader | `leader@amavoter.local` | `Leader@123` | Scoped dashboard/reports and assigned voting booths |

The legacy `reports@amavoter.local` / `Reports@123` account remains available for backward compatibility and is also displayed as **Leader**. The login page can autofill the demo accounts. The database is created at `data/ama-voter.db` on first start. To start with a fresh demo dataset, stop the server and remove that file, then run `npm run seed` or start the server again.

## Puri Panchayat and village reference

The app includes **268 Gram Panchayats and 1,717 mapped villages across 11 blocks in Puri district, Odisha**. The **Puri Panchayats** navigation view and `GET /api/v1/puri-panchayats` expose the block → GP → village hierarchy, village counts, source notes, and unresolved records. The existing `total: 268` field continues to count GPs.

### Brahmagiri electoral roll import

The local seed database includes 821 entries from the supplied **2027 draft electoral roll** for Brahmagiri (Assembly Constituency 108, Part 174). Names and supporting voter fields are retained in Odia. Each entry is available through the records API under the Brahmagiri village, with `electoralRoll` metadata for the EPIC number, serial number, relation, house number, age, gender, roll year, constituency, and part number. The source data is `server/data/brahmagiri-electoral-roll-2027.json`.

Super Administrators can use **Records → Import electoral-roll PDF** to import any text-based Brahmagiri Assembly Constituency 108 part directly into Brahmagiri village, Brahmagiri Panchayat. The importer detects the part number, checks the constituency, retains the extracted Odia fields, and updates entries by EPIC number. No OCR or vision model is needed for official PDFs with an embedded text layer. A scanned/image-only PDF is detected and is rejected with a clear message because reliable Odia OCR must be completed before importing it.

- Complete coded GP list: [PURI_PANCHAYATS.md](PURI_PANCHAYATS.md).
- Complete block-wise village list: [PURI_VILLAGES.md](PURI_VILLAGES.md).
- Structured data: `server/data/puri-panchayats.json`, `server/data/puri-villages.json`, and the reviewed `server/data/puri-gp-crosswalk.json`.

GP names/codes come from the [official Puri district Block Wise GP List](https://puri.odisha.gov.in/sites/default/files/2023-07/Gram%20Panchayat%20list.pdf); Delang and Nimapara use the common names Delanga and Nimapada. Village rows come from the [2022 LGD village directory dump](https://raw.githubusercontent.com/planemad/india-local-government-directory/main/village-directory.csv.zip), supplemented only by explicit mappings and six newer records from the [LGD open-data snapshot observed 2026-12-08](https://ramseraph.github.io/opendata/lgd/data/villages_by_blocks.ab8e3af3762cf414.parquet). Forty-seven blank 2022 mappings were recovered only where the newer village code had one unambiguous GP mapping.

Four named source records—`Kothabada-8`, `Siripur Naujodi`, `Dohitakhand`, and `Panchamuhan`—have no supported GP mapping. They are returned as unresolved and shown in the UI, not guessed or silently omitted. One blank source row is excluded. Two distinct LGD codes named `Kalyanapur` in the same GP are both retained; seven duplicate current-source rows resolve to one explicit mapping, and no multi-GP conflicts were found.

## Implemented API surface

Base URL: `http://localhost:3001/api/v1`

Successful responses use `{ "success": true, "data": ... }`. Errors use the PRD's standard shape:

```json
{
  "success": false,
  "error_code": "VALIDATION_ERROR",
  "message": "Invalid request information",
  "details": [{ "field": "villageId", "message": "Please select a valid village" }]
}
```

List endpoints support `page` and `limit` (maximum 100) and return `items` plus `pagination`.

| Area | Endpoints |
| --- | --- |
| Authentication | `POST /auth/login`, `POST /auth/logout`, `POST /auth/refresh`, `GET /auth/me`, `POST /auth/forgot-password`, `POST /auth/reset-password` |
| Users | `GET /users`, `POST /users`, `GET /users/:id`, `PUT /users/:id`, `PATCH /users/:id/status`, `DELETE /users/:id` |
| Geography | `GET/POST /states`, `GET/POST /districts`, `GET/POST /blocks`, `GET/POST /panchayats`, `GET/POST /villages`; `PUT /:level/:id` for each level |
| Puri reference | `GET /puri-panchayats` (268 GPs with nested villages and `villageTotal: 1717` for Super Administrators; scoped for other roles) |
| Voting booths | `GET/POST /voting-booths`, `GET/PUT /voting-booths/:id`, `PATCH /voting-booths/:id/leader`; `/polling-areas` aliases are also available |
| Leaders | `GET /leaders` (Super Administrator; active Leader accounts for booth assignment) |
| Records | `GET/POST /records`, `GET/PATCH /records/:id`, `POST /records/:id/corrections`, `POST /records/:id/deletion-requests`, `GET /records/:id/history` |
| Dashboard | `GET /dashboard/summary` |
| Reports | `GET /reports/village-summary`, `/reports/panchayat-summary`, `/reports/block-summary`, `/reports/district-summary`, `/reports/data-quality`, `/reports/civic-issues` |
| Audit | `GET /audit-logs` (Super Administrator) |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` |

Reports and audit logs accept `format=csv` for CSV export. Record search supports `search`, `stateId`, `districtId`, `blockId`, `panchayatId`, `villageId`, `status`, `dateFrom`, and `dateTo`.

Health check: `GET /api/health`.

### Example

```bash
curl -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"identifier":"admin@amavoter.local","password":"Admin@123"}' \
  http://localhost:3001/api/v1/auth/login

curl -b cookies.txt http://localhost:3001/api/v1/dashboard/summary
```

In non-production, `POST /auth/forgot-password` returns a `devResetToken` and `devResetUrl` because no email provider is connected. Production mode hides these values; connect a verified email/SMS provider before using password recovery publicly.

## MVP behavior

- Users are restricted by their assigned state, district, block, Panchayat, or village scope. The API enforces this scope on records and reports; hiding a UI control is not the only protection.
- Geography create/update operations are restricted to Super Administrators, matching the PRD permission matrix.
- The former Reporting User is exposed as **Leader** in the API and UI. Every voting booth has a required active Leader foreign key, leader changes are audit logged, and assigned Leaders cannot be suspended or have their role changed until their booths are reassigned.
- The Puri directory is reference data only; it contains no voter identities or political affiliations. Imported Puri villages have unique IDs/codes and valid GP parents; unresolved source rows remain explicitly listed. Automatic demo booth seeding is restricted to the four synthetic villages, so importing the hierarchy does not create thousands of booths.
- Duplicate record names within a village are flagged and placed in review rather than silently duplicated.
- Corrections and deletions create pending requests; they do not destructively change or remove records.
- Dashboard and report values are aggregate and reconcile with the records visible to the current user.
- Audit events cover login, record changes, user administration, geography changes, and requests.
- The interface includes loading, error, empty, success, confirmation, responsive, and keyboard-focus states.

## Deliberately deferred to later releases

The PRD labels these as Release 2 or future work, so they are not presented as completed MVP features:

- Contact/consent UI and consent-withdrawal workflow (database tables are prepared)
- Full civic-issue creation/attachment workflow (aggregate report endpoint is prepared)
- Email/SMS delivery, advanced notification preferences, MFA, and production session hardening
- Excel/PDF import/export, advanced retention controls, and unrestricted administrative workflows
- Multilingual support, advanced analytics, cloud deployment, backup/monitoring setup

## Verify

```bash
npm test
npm run build
```

The integration suite starts an isolated in-memory database and checks authentication, geography duplicates, record creation/update, duplicate flagging, correction/deletion requests, dashboard/report totals, CSV output, audit events, cross-block RBAC denial, Leader naming, all 268 Puri Panchayats and 1,717 mapped villages, valid village parents and unique codes, unresolved-record reporting, no imported-village booths, mandatory active booth Leaders, password reset, and PWA asset integrity.

## Project layout

```text
server/
  app.js                 Express app and middleware
  db.js                  Schema, migrations, and synthetic seed data
  auth.js                Session and RBAC middleware
  data/puri-panchayats.json  Official Puri GP reference data
  data/puri-villages.json    Puri village hierarchy, provenance and unresolved rows
  data/puri-gp-crosswalk.json Reviewed official-GP to LGD-GP mapping
  routes/                Auth, geography, records, users, reports, booths, audit, notifications
  tests/                 Isolated API and PWA integration tests
client/
  public/                PWA manifest, service worker and icons
  src/pages/             Login, dashboard, geography, Puri, booths, records, reports, admin pages
  src/components/        Shared icons, UI primitives and PWA controls
  src/styles.css         Responsive design system
PURI_PANCHAYATS.md       Complete block-wise Puri GP list
PURI_VILLAGES.md         Complete block/GP/village list and import notes
data/                    Local SQLite database (ignored by git)
```

## Privacy and deployment note

Do not load real electoral-roll, Aadhaar, EPIC, political-preference, or other sensitive personal data into this demo. The PRD requires legal and privacy review before collecting or processing electoral data. Production deployment also needs HTTPS, a secure session secret, PostgreSQL/backups, monitoring, role approval, and the compliance controls described in the PRD.
