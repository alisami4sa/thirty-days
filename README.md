# Thirty Days

Personal Progressive Web App — a shared 30-day competitive challenge tracker for two people. No login. Identity is picked once per device and stored in `localStorage` (+ cookie).

> This app does not authenticate either profile. The Supabase policies intentionally permit anonymous access to tracker data, and the photo bucket is public. The profile picker and a private URL do not protect notes, photos, or check-ins. Use local mode for sensitive data; shared private use needs authentication and restricted database and storage policies.

## Stack

- Next.js App Router + TypeScript + Tailwind CSS
- Supabase Postgres + Realtime + Storage (no Auth)
- PWA via `@ducanh2912/next-pwa` (production) + Web Manifest / Apple touch icons
- Deploy: Vercel

Without Supabase env vars the app runs in **local demo mode** (data in `localStorage`).

## Setup

### 1. Install

```bash
npm ci
npm run dev
```

Local mode needs no environment file. To enable shared mode, copy `.env.example` to `.env.local` and follow the steps below.

### 2. Optional: Supabase (no Auth)

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run, in order:
   - `supabase/migrations/001_schema.sql`
   - `supabase/migrations/002_start_new_cycle.sql`
   - `supabase/migrations/003_notes.sql`
   - `supabase/migrations/004_proofs.sql` (Gym photo storage)
   - `supabase/migrations/005_atomic_cycle_changes.sql` (transactional start/reset)
   - `supabase/seed.sql`
3. Confirm **Realtime** for `daily_checkins` / `notes`.
4. Copy Project URL + publishable (or anon) key into `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-or-anon-key
NEXT_PUBLIC_USER_ALI_ID=a1111111-1111-1111-1111-111111111111
NEXT_PUBLIC_USER_HAJAR_ID=b2222222-2222-2222-2222-222222222222
```

Default challenges: No Sugar (both), Gym (user A + photo proof), Protein (per-user targets), Walk (both).

For an existing shared installation, apply migration 005 before releasing this version. Do not rerun the seed on an existing installation.

### 3. Run / deploy

```bash
npm run dev
```

Checks: `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. The production build installs the PWA service worker; development mode does not. The standalone kit is available at `/kit`.

## Features

- Today check-ins with sticky next-up actions
- Competitive board, streaks, %
- History for current and archived cycles (only the active cycle’s current local day is editable)
- Partner notes + in-app popup / optional notifications
- Gym photo proof
- CSV export + weekly summary (Settings)
- Live sync status on Today

## iOS PWA

Safari → Share → **Add to Home Screen**. In-app notes appear while the app is open. Optional browser notifications require browser support and permission; the app does not send background push notifications.

## New cycle

Settings → edit challenges → **Start new cycle** (archives previous; history kept).

To review previous check-ins, choose an archived cycle in **History**. **Reset & start fresh** clears the active cycle's check-ins and all partner notes without deleting archived check-ins.
