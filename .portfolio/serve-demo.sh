#!/usr/bin/env bash
# Build the site from the content snapshot, point the console and contact form at the
# fake Supabase (.portfolio/fake-supabase.mjs), and serve both for the portfolio capture.
set -e
cd "$(dirname "$0")/.."
PUBLIC_SUPABASE_URL= PUBLIC_SUPABASE_ANON_KEY= npm run build
for f in dist/console/index.html dist/contact-us/index.html dist/id/contact-us/index.html; do
  sed -i 's#data-url data-key#data-url="http://localhost:54321" data-key="demo-key"#' "$f"
done
node .portfolio/fake-supabase.mjs 54321 &
npx --yes http-server dist -p 4321 -s -c-1 &
wait
