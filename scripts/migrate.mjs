// Applies supabase/migrations/*.sql that haven't run yet, through the Supabase
// Management API. Applied files are tracked in fortoday.migrations, so this app's
// history never touches the habits app's tables.
//
//   SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/migrate.mjs
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ref = process.env.SUPABASE_PROJECT_REF;
const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!ref || !token) {
  console.error('SUPABASE_PROJECT_REF and SUPABASE_ACCESS_TOKEN are required.');
  process.exit(1);
}
const api = `https://api.supabase.com/v1/projects/${ref}`;
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const SCHEMA = 'fortoday';

async function sql(query) {
  const res = await fetch(`${api}/database/query`, { method: 'POST', headers, body: JSON.stringify({ query }) });
  const body = await res.text();
  if (!res.ok) throw new Error(`SQL failed (${res.status}): ${body}`);
  return body ? JSON.parse(body) : [];
}

const quote = (s) => `'${s.replace(/'/g, "''")}'`;

await sql(`
  create schema if not exists ${SCHEMA};
  create table if not exists ${SCHEMA}.migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  );
  revoke all on ${SCHEMA}.migrations from anon, authenticated;
`);

const applied = new Set((await sql(`select name from ${SCHEMA}.migrations`)).map((r) => r.name));
const dir = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

let count = 0;
for (const f of files) {
  if (applied.has(f)) continue;
  const body = await readFile(join(dir.pathname, f), 'utf8');
  console.log(`Applying ${f}…`);
  await sql(`begin;\n${body}\ninsert into ${SCHEMA}.migrations (name) values (${quote(f)});\ncommit;`);
  count++;
}
console.log(count ? `Applied ${count} migration(s).` : 'Database is up to date.');

// Make sure the API serves this schema (adds it without touching the others).
const pg = await (await fetch(`${api}/postgrest`, { headers })).json();
const schemas = String(pg.db_schema || 'public').split(',').map((s) => s.trim()).filter(Boolean);
if (!schemas.includes(SCHEMA)) {
  schemas.push(SCHEMA);
  const res = await fetch(`${api}/postgrest`, { method: 'PATCH', headers, body: JSON.stringify({ db_schema: schemas.join(',') }) });
  if (!res.ok) throw new Error(`Exposing schema failed (${res.status}): ${await res.text()}`);
  console.log(`Exposed schema "${SCHEMA}" to the API.`);
}
