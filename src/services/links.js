/**
 * Links between records (tasks, deals, history -> leads, contacts, deals, properties)
 */

import { supabaseAdmin as supabase } from './supabase.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => UUID.test(String(v));

// True once 002_link_people.sql has been run. Only a positive answer is cached.
let linked = false;
export async function linksReady() {
  if (linked) return true;
  const checks = await Promise.all(['tasks', 'deals', 'activities'].map(
    (table) => supabase.from(table).select('lead_id').limit(1)
  ));
  linked = checks.every((r) => !r.error);
  // Only a missing column means the update hasn't been run. A slow database doesn't.
  return !checks.some((r) => ['42703', 'PGRST204'].includes(r.error?.code));
}

const TABLES = { leadId: 'leads', contactId: 'contacts', dealId: 'deals', propertyId: 'properties' };

/**
 * Check that every linked record belongs to the user.
 * Returns an error message, or null when all links are fine.
 */
export async function checkLinks(userId, links) {
  for (const [key, table] of Object.entries(TABLES)) {
    const id = links[key];
    if (!id) continue;
    if (!isUuid(id)) return `Invalid ${key}`;
    const { data, error } = await supabase.from(table).select('id').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error) throw Object.assign(new Error(error.message), { status: 503 });
    if (!data) return `That ${table.replace(/ies$/, 'y').replace(/s$/, '')} was not found`;
  }
  if (links.leadId && !(await linksReady())) return 'Linking to leads needs the database update 002_link_people.sql';
  return null;
}

/**
 * Add a history entry. Before the database update the links are kept in metadata only.
 */
export async function logActivity(userId, { type, title, description, metadata = {}, leadId, contactId, dealId }) {
  const row = { user_id: userId, type, title, description, metadata };
  if (await linksReady()) {
    row.lead_id = leadId || null;
    row.contact_id = contactId || null;
    row.deal_id = dealId || null;
  }
  return supabase.from('activities').insert(row).select().single();
}
