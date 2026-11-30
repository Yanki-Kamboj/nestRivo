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
- **File storage:** Local uploads for development; durable object storage is needed for production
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
CLIENT_URL=https://your‑client‑domain.netlify.app
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA # Local testing only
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

## MongoDB Atlas
Create a free Atlas cluster, add a DB user, whitelist IPs, and use the connection string in `MONGODB_URI`.

## Listing photo uploads
Hosts can add up to five JPG, PNG, or WebP photos from a phone or computer when creating a listing. During local development, image files are stored under the ignored `uploads/` directory and served by the API. Cloudinary or another durable object-storage integration is not configured yet; add one before deploying to an ephemeral server filesystem.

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
cd server && npm test

```
The server has Jest tests. No frontend test suite is configured; `npm test --prefix client` currently reports that there are no tests.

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
4. Health‑check endpoint: `GET /api/health` returns HTTP 200 with `{success:true,message:"OK"}` when MongoDB is connected, or HTTP 503 when it is unavailable.
5. Set all environment variables in the Render dashboard (same as `.env.example`).
6. Configure CORS to allow the Netlify domain (`origin: https://your‑site.netlify.app`).
7. Enable **Always Use HTTPS**.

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
Configure the server's `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` variables to enable real transactional email. Without SMTP settings, development sends are previewed in the server log; production rejects fallback delivery and reports the email failure. Booking database updates still succeed when delivery fails, and each attempt is retained in `booking.emailNotifications`.

The implemented lifecycle emails cover booking requests, confirmations, rejections, and cancellations. Configure `CLIENT_URL` so email buttons link to the deployed frontend.

## Known Limitations
- Booking date conflict checks are not atomic across concurrent requests; production booking needs a transaction or equivalent reservation mechanism backed by a MongoDB replica set.
- Payment processing and a refund provider are not implemented; cancellation refunds are simulated.
- No admin dashboard/API is implemented.
- Listing photos are uploaded locally during development; configure durable object storage before deploying to an ephemeral filesystem.
- Install production SMTP credentials to send lifecycle emails; email-provider failures are recorded but are not retried automatically.
- Dependency audits report unresolved advisories. Review the audit report before deployment; major upgrades were not applied automatically.
- Frontend automated tests and full production-domain end-to-end testing remain to be done.

---
*Happy coding!*