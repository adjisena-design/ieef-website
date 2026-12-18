# IEEF Progress

The team's progress board for **Project**, **Hibah** and **Proposal**: an overview, and a detail page per item with
team leader, PIC, status, stages (tahapan), progress notes and full history. Bahasa Indonesia.

It is a separate Cloudflare Worker from the public site, so nothing here can touch ieef.or.id.

## Who gets in

- Every person has their own **6-digit code**, typed on a keypad (same idea as adjisena.com). There is no shared password.
- Codes are never stored: only SHA-256 of `<salt>:<code>`. Nobody, the owner included, can read a code back.
- Every sign-in, sign-out and wrong try is written to the **Log akses** (person, time, city, device, IP), visible to Pemilik and Admin under *Tim & Akses*.
- 8 wrong tries from one IP lock that IP for 15 minutes. The board locks again after 30 minutes without activity (`SESSION_IDLE_MIN`).
- Roles: **Pemilik** (owner) and **Admin** manage people, delete items and read the access log; **Editor** adds and edits; **Pemantau** only reads.
- The first owner comes from the `OWNER_CODE` secret. Everyone else is added from *Tim & Akses* (the app suggests a random code; hand it to the person directly).

## Many people at once

All data sits in one Durable Object (`Board`, SQLite). It runs one request at a time, and every edit is one small
operation (one field, one stage, one note), never a whole-page save. So people editing different things never overwrite
each other. If two people change the **same** field, the second save is refused and that person picks: keep theirs or keep mine.
Each open tab syncs every 4 seconds: changes, who is online, which item they have open and which field they are editing.

## Run and test

```bash
cd progress
npm install
echo "OWNER_CODE=482915" > .dev.vars   # local only, never commit
npm run dev                            # http://localhost:8787
npm test                               # API checks: codes, roles, parallel edits, clashes, revoke, rate limit (empty local DB)
```

## Deploy (IEEF's Cloudflare account)

1. Workers & Pages → Create → Import a repository → `ieef-website`. Worker name `ieef-progress`.
   Root directory: `progress` · Build command: empty · Deploy command: `npx wrangler deploy`.
2. Settings → Variables and Secrets → add `OWNER_CODE` (type **Secret**, 6 digits). That code is the first owner's.
3. Settings → Domains & Routes → Add custom domain → `progress.ieef.or.id`.
4. On the **ieef-website** Worker: Settings → Build → Build watch paths → exclude `progress/*`, so changes here never rebuild the public site.
