/**
 * WhatsApp keys. An administrator can enter them in the CRM; any that are missing there
 * come from the server's environment variables.
 *
 * Stored encrypted with a key made from JWT_SECRET, so a copy of the database alone does
 * not reveal them. If JWT_SECRET changes they can't be read and must be entered again.
 */

import crypto from 'crypto';
import { supabaseAdmin } from './supabase.js';

const ENV = {
  accessToken: 'WHATSAPP_ACCESS_TOKEN',
  phoneNumberId: 'WHATSAPP_PHONE_NUMBER_ID',
  wabaId: 'WHATSAPP_WABA_ID',
  appSecret: 'WHATSAPP_APP_SECRET',
  verifyToken: 'WHATSAPP_VERIFY_TOKEN'
};
export const FIELDS = Object.keys(ENV);
const NOT_SECRET = ['phoneNumberId', 'wabaId'];
const ROW = 'whatsapp';
const TTL_MS = 60 * 1000;

const cipherKey = () => {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not set');
  return Buffer.from(crypto.hkdfSync('sha256', process.env.JWT_SECRET, '', 'whatsapp-keys', 32));
};

// The field name is authenticated too, so one stored value can't be passed off as another
function encrypt(field, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv).setAAD(Buffer.from(field));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), body].map((x) => (typeof x === 'string' ? x : x.toString('base64'))).join('.');
}

function decrypt(field, stored) {
  const [version, iv, tag, body] = String(stored).split('.');
  if (version !== 'v1') throw new Error('Unknown format');
  const d = crypto.createDecipheriv('aes-256-gcm', cipherKey(), Buffer.from(iv, 'base64'), { authTagLength: 16 })
    .setAAD(Buffer.from(field)).setAuthTag(Buffer.from(tag, 'base64'));
  return d.update(Buffer.from(body, 'base64'), undefined, 'utf8') + d.final('utf8');
}

const noTable = (error) => ['42P01', 'PGRST205'].includes(error?.code);

async function readRow() {
  const { data, error } = await supabaseAdmin.from('app_settings').select('*').eq('key', ROW).maybeSingle();
  if (noTable(error)) return { ready: false, row: null };
  if (error) throw Object.assign(new Error(error.message), { status: 503 });
  return { ready: true, row: data };
}

function resolve({ ready, row }) {
  const values = {}, sources = {};
  for (const field of FIELDS) {
    const stored = row?.value?.[field];
    if (stored) {
      try { values[field] = decrypt(field, stored); sources[field] = 'crm'; continue; } catch (e) {
        console.error(`Stored WhatsApp ${field} can't be read. Was JWT_SECRET changed?`);
        sources[field] = 'unreadable'; // not replaced by the server's value, which may be for another number
        continue;
      }
    }
    values[field] = process.env[ENV[field]] || undefined;
    sources[field] = values[field] ? 'server' : null;
  }
  return { ready, values, sources, updatedAt: row?.updated_at || null, updatedBy: row?.updated_by || null };
}

let cached = null, cachedAt = 0;

/** The keys in use. When the database can't be reached, the last known ones. */
export async function getKeys() {
  if (cached && Date.now() - cachedAt < TTL_MS) return cached.values;
  try {
    cached = resolve(await readRow());
    cachedAt = Date.now();
  } catch (e) {
    if (!cached) throw e;
  }
  return cached.values;
}

/** For the admin screen: where each key comes from. Secrets themselves are left out. */
export async function describeKeys() {
  const { ready, values, sources, updatedAt, updatedBy } = resolve(await readRow());
  let changedBy = null;
  if (updatedBy) {
    const { data } = await supabaseAdmin.from('profiles').select('full_name, email').eq('id', updatedBy).maybeSingle();
    changedBy = data?.full_name || data?.email || null;
  }
  const fields = Object.fromEntries(FIELDS.map((f) => [f, {
    source: sources[f], ...(NOT_SECRET.includes(f) && { value: values[f] || '' })
  }]));
  return { ready, fields, updatedAt, changedBy };
}

/** Returns an error message, or null. */
export function checkKeys(input) {
  for (const field of FIELDS) {
    const v = input[field];
    if (v === undefined) continue;
    if (typeof v !== 'string' || v.length > 2000) return `Invalid ${field}`;
    if (/\s/.test(v)) return 'Keys can’t contain spaces or line breaks. Check what was pasted.';
  }
  if (input.phoneNumberId && !/^\d{5,25}$/.test(input.phoneNumberId)) return 'The phone number ID is a long number from Meta, not the phone number itself.';
  if (input.wabaId && !/^\d{5,25}$/.test(input.wabaId)) return 'The business account ID is a long number from Meta.';
  if (input.appSecret && !/^[0-9a-f]{32}$/i.test(input.appSecret)) return 'The app secret has 32 letters and digits. Check that all of it was copied.';
  if (input.verifyToken && input.verifyToken.length < 12) return 'The verify token needs at least 12 characters.';
  return null;
}

/** Fields left out keep their value. */
export async function saveKeys(input, userId) {
  const { ready, row } = await readRow();
  if (!ready) throw Object.assign(new Error('The database update 003_app_settings.sql has not been run yet.'), { status: 409 });
  const value = { ...(row?.value || {}) };
  for (const field of FIELDS) if (input[field]) value[field] = encrypt(field, input[field]);
  const { error } = await supabaseAdmin.from('app_settings')
    .upsert({ key: ROW, value, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  cachedAt = 0;
  if (error) throw Object.assign(new Error(error.message), { status: 503 });
}

export async function removeKeys() {
  const { error } = await supabaseAdmin.from('app_settings').delete().eq('key', ROW);
  cachedAt = 0;
  if (error && !noTable(error)) throw Object.assign(new Error(error.message), { status: 503 });
}
