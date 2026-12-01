# NEST RIVO

## Overview
NEST RIVO is a full‑stack vacation‑rental marketplace built with **React + Vite** on the frontend and **Node / Express** + **MongoDB** on the backend. It supports property listings, bookings, wishlists, reviews, host dashboards, notifications, and a public storefront.

## One account for guests and hosts
Each person registers once and keeps one MongoDB user ID. All accounts retain guest capabilities; completing host onboarding adds host capabilities and a host profile to that same account. The dashboard switcher changes views without signing out. Properties reference their host user ID, and bookings store guest and host user IDs separately. The API enforces ownership and permissions, rejects self-bookings, and keeps admin assignment server-controlled. Host listings become visible to guests as soon as they are published. An admin dashboard and payment processing are not implemented.

Guests provide a contact number with each booking request. Hosts can view the booking contact details after confirming the stay. Once checkout day arrives, guests receive an in-app reminder to review their stay; host listings and guest bookings are available in separate host-dashboard sections.

For databases with existing accounts, run the idempotent capability migration from the `server` directory:
```bash
npm run migrate:capabilities
```

## Stack
- **Frontend:** React 18, Vite, TailwindCSS, React‑Router, TanStack Query, Framer Motion
- **Backend:** Node.js, Express, Mongoose, JWT authentication, Socket.IO, Supertest, Jest
- **Database:** MongoDB Atlas (or local MongoDB for development)
- **File storage:** Local uploads for development; Cloudinary-backed durable storage in production
- **Payments:** Not integrated; displayed refund amounts are simulated and no money is moved
- **Hosting:** Client – Netlify (SPA redirect). Server – Render (or Railway) with health‑check endpoint.

## Screenshots
*(Add screenshots of the homepage, property listings, booking flow, admin panel, messaging UI, etc.)*

## Folder Structure
```
NEST_RIVO/
│   README.md                     # *This file*
│   netlify.toml                  # Netlify SPA config
│   render.yaml                   # Render service config
│   .eslintrc.json
│   .prettierrc
│
├─ client/                         # React app
│   ├─ src/
│   ├─ public/
│   └─ vite.config.ts
│
├─ server/                         # Express API
│   ├─ models/                     # Mongoose schemas
│   ├─ controllers/                # Route handlers
│   ├─ routes/                     # Express routers
│   ├─ middleware/                 # Auth, error handling, socket auth
│   ├─ seed/seed.js                # Database seed script
│   └─ .env.example                # Server env template
│
└─ docs/
    ├─ PROGRESS.md                # Phase‑by‑phase log
    └─ FINAL_REPORT.md            # Final implementation report
```

## Installation
```bash
# Clone the repository
git clone <repo‑url>
cd NEST_RIVO

# Install root dev tools (ESLint, Prettier)
npm install

# Install client dependencies
cd client && npm install && cd ..

# Install server dependencies
cd server && npm install && cd ..
```

## Environment Setup
Create `.env` files for both client and server based on the examples provided:
- `client/.env.example`
- `server/.env.example`

### Required server variables
```
MONGODB_URI=your‑mongodb‑atlas‑connection‑string
JWT_SECRET=generate‑a‑random‑secret‑of‑at‑least‑32‑bytes
EMAIL_OUTBOX_ENCRYPTION_KEY=generate‑a-separate-random‑secret-of-at-least‑32‑bytes
CLIENT_URL=https://your‑client‑domain.netlify.app
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA # Local testing only
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
EMAIL_PROVIDER=smtp              # Use "resend" on Render Free; "smtp" for local Gmail SMTP
RESEND_API_KEY=...               # Required when EMAIL_PROVIDER=resend
RESEND_FROM=NestRivo <onboarding@resend.dev> # Replace with verified domain sender for live users
SMTP_HOST=...
SMTP_PORT=...
SMTP_USER=...
SMTP_PASS=...
CONTACT_RECEIVER=support@nest‑rivo.com
```

### Required client variables
```
VITE_API_URL=http://localhost:5000/api   # or your production API URL
VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA # Local testing only
```

### Authentication protections
The environment examples use Cloudflare's public test keys, which work on localhost. In production, replace both with your own Turnstile site and secret keys; never use the test secret in production or commit your real secret. The login endpoint verifies the token server-side and limits each IP to five sign-in attempts per 15 minutes. New passwords must be at least 8 characters and include a lowercase letter, an uppercase letter, a number, and a special character; passwords are limited to 72 UTF-8 bytes for bcrypt compatibility. When deployed behind a reverse proxy, set `TRUST_PROXY_HOPS` to the number of trusted proxy hops so IP-based limits use the client IP.

Authentication uses JWTs in HTTP-only cookies, not Express Sessions. Access cookies last 15 minutes and refresh cookies last 7 days; production cookies use `Secure` and `SameSite=None` for cross-site client/API deployments. Logging out increments the account's token version in MongoDB, invalidating all of that user's active cookies across backend instances. Password changes and resets also invalidate existing tokens. Production requires a strong `JWT_SECRET` and HTTPS.

## MongoDB Atlas
Create a free Atlas cluster, add a DB user, whitelist IPs, and use the connection string in `MONGODB_URI`.
Booking, cancellation, confirmation, and availability mutations use MongoDB transactions and therefore require a replica set or sharded cluster. Atlas provides this topology. Local development should use a replica set (the server example URI includes `replicaSet=rs0`); standalone MongoDB can serve reads but those mutations return HTTP 503.

## Listing photo uploads
Hosts can add up to five JPG, PNG, or WebP photos from a phone or computer when creating a listing. File signatures are checked server-side. Local development uses the ignored `uploads/` directory when Cloudinary variables are absent; production requires `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. MongoDB retains image URLs and provider asset IDs so replaced/deleted owned listings can clean up their Cloudinary assets. Existing listing URL records remain readable; historical local files are not automatically migrated.

## Seeding the Database
**Do not run the seed script against an existing or production database.** The current script deletes listings belonging to a hard-coded host before seeding demo data, and its demo credentials are not suitable for real users. The seed behavior must be reviewed before it is safe to use.

```bash
# Only use after reviewing the script and pointing to a disposable local database.
npm run seed
```
Demo‑account credentials are listed in the **Demo Accounts** section below.

## Running Locally
```bash
# Start backend
cd server && npm run dev

# Start frontend
cd client && npm run dev
```
Client runs on `http://localhost:5173` and proxies API requests to `http://localhost:5000`.

## Testing
```bash
# Lint & format check
npm run lint

# Backend tests
npm test --prefix server -- --runInBand

# Frontend tests
npm test --prefix client

# Production frontend build
npm run build --prefix client
```
The backend uses Jest and MongoDB Memory Server replica sets for transaction/concurrency tests. The frontend uses Vitest, React Testing Library, and jsdom.

## Building for Production
```bash
# Client build
cd client && npm run build

# Server start (already compiled, just run)
cd server && npm start
```

## Deployment
### Client – Netlify
1. Connect the repository in Netlify.
2. Build command: `npm run build` (run inside the `client` folder).
3. Publish directory: `client/dist`.
4. Netlify reads `netlify.toml` for SPA redirect (`/* → /index.html`).

### Server – Render (or Railway)
1. Add a **Web Service** pointing to the `server` directory.
2. Build command: `npm install && npm run lint`.
3. Start command: `npm start` (runs `node server.js`).
4. Health‑check endpoint: `GET /api/health` returns HTTP 200 when MongoDB is connected, or HTTP 503 when it is unavailable.
5. Set all environment variables in the Render dashboard (same as `.env.example`), including `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `RESEND_FROM`. Render Free restricts outbound SMTP ports, so use Resend's HTTPS API in production instead of Gmail SMTP.
6. Configure CORS to allow the Netlify domain (`origin: https://your‑site.netlify.app`).
7. Enable **Always Use HTTPS**.
8. Use a replica-set or sharded MongoDB URI, configure real Cloudinary and Turnstile credentials, and set a random `JWT_SECRET` of at least 32 bytes.
9. Verify transactional email delivery: initial onboarding tests can use `RESEND_FROM=NestRivo <onboarding@resend.dev>` to Resend's test address (`delivered@resend.dev`) or your Resend account email; **delivering emails to real guests and hosts requires verifying a custom domain in Resend** and setting `RESEND_FROM` to an address on that domain.

There is no default admin account in a fresh database. The repository has an admin-creation script, but there are no admin dashboard/API routes. Create an admin only for controlled local use:
```powershell
$env:ADMIN_EMAIL = Read-Host "Admin email"
$env:ADMIN_NAME = Read-Host "Admin name (only needed for a new account)"
$securePassword = Read-Host "Current account password or new admin password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  npm run admin:create --prefix server
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_NAME, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
```
If `ADMIN_EMAIL` belongs to an existing account, enter that account's current password to promote it while retaining its guest/host access. Otherwise, a new admin account is created and requires a 12-character minimum password. This local command only works when no admin already exists; ordinary registration cannot grant admin privileges.

## Booking email delivery
Configure either:
- **Local development (Gmail SMTP):** `EMAIL_PROVIDER=smtp` (or omit `EMAIL_PROVIDER`) with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`.
- **Production on Render Free (Resend HTTPS API):** `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `RESEND_FROM` (`NestRivo <onboarding@resend.dev>` for initial sandbox tests to `delivered@resend.dev`; a verified custom domain sender in `RESEND_FROM` is required to email real users).

Without provider credentials in development, `emailService` logs only a preview subject and marks delivery as skipped; production records a failure (`status: 'failed'`) rather than claiming delivery. Booking status changes and unique email-outbox jobs are committed together; actual delivery occurs afterward and cannot roll back the booking. Booking, verification, and password-reset emails are retried up to five times with exponential backoff by a MongoDB-backed worker. The outbox records attempt counts and the latest safe error; booking delivery status is also reflected in `booking.emailNotifications`. Reset/verification tokens are encrypted at rest using `EMAIL_OUTBOX_ENCRYPTION_KEY`. Unique job keys prevent duplicate enqueue; delivery remains at-least-once, so a process crash after provider acceptance but before the success record can cause a retry duplicate.

The implemented lifecycle emails cover booking requests, confirmations, rejections, and cancellations. Configure `CLIENT_URL` so email buttons link to the deployed frontend. New accounts must verify their email before login or protected API access; verification links expire after 24 hours, and users can request a replacement from the login page. Verification tokens are stored as hashes, and the resend endpoint returns the same response whether or not an account needs verification.

Before enabling verification restrictions on a database that contains accounts created by earlier versions, run:
```powershell
npm run migrate:email-verification --prefix server
```
That compatibility migration marks existing legacy accounts verified so they are not locked out; new registrations remain unverified. `/api/health` reports whether SMTP variables are configured under `services.email`.

## Known Limitations
- Booking conflicts are serialized by an atomic per-property write inside transactions. The automated test suite verifies simultaneous requests on an in-memory replica set; a deployment-specific Atlas concurrency test is still required before launch.
- Payment processing and a refund provider are not implemented; cancellation refunds are simulated.
- No admin dashboard/API is implemented.
- Real Cloudinary uploads/deletions and SMTP delivery must be verified with production credentials; those external services are mocked or unavailable in local tests.
- JWT logout invalidates all active login tokens for the account rather than only one device.
- Production-domain browser testing, production HTTPS/cookie behavior, backups, and monitoring remain manual deployment tasks.

---
*Happy coding!*