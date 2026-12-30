/**
 * WhatsApp conversations: who may see them, and storing what Meta sends us.
 *
 * A conversation belongs to the one user who has that phone number on a lead or contact.
 * When nobody, or more than one user, has it, user_id stays empty and only admins see it.
 */

import { supabaseAdmin as supabase } from './supabase.js';
import { isUuid } from './links.js';

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

// Same rule as Utils.waNumber in the app: local Malaysian numbers get their country code
export function waNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  return d.startsWith('0') && !d.startsWith('00') ? '6' + d : d.replace(/^00/, '');
}

// supabase-js returns errors instead of throwing them
const check = ({ data, error }) => {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
};

// One at a time, so two quick messages can't create two conversations or lose an unread count
let tail = Promise.resolve();
export function inOrder(job) {
  const run = tail.then(job);
  tail = run.catch(() => {});
  return run;
}

// ---------- Access ----------

export const visibleTo = (query, user) => (user.role === 'admin'
  ? query.or(`user_id.eq.${user.userId},user_id.is.null`)
  : query.eq('user_id', user.userId));

export async function getConversation(id, user) {
  if (!isUuid(id)) return null;
  return check(await visibleTo(supabase.from('conversations').select('*').eq('id', id), user).maybeSingle());
}

// ---------- Matching ----------

// Saved numbers may contain spaces and dashes, so allow anything between the last 8 digits, then compare exactly
async function withNumber(table, phone) {
  const number = waNumber(phone);
  if (number.length < 8) return [];
  const pattern = `%${number.slice(-8).split('').join('%')}%`;
  return check(await supabase.from(table).select('id, user_id, phone').ilike('phone', pattern).limit(1000))
    .filter((r) => r.user_id && waNumber(r.phone) === number);
}

async function isActive(userId) {
  const { data, error } = await supabase.from('profiles').select('is_active').eq('id', userId).maybeSingle();
  return !!error || (!!data && data.is_active !== false);
}

async function findOwner(phone) {
  const [contacts, leads] = await Promise.all([withNumber('contacts', phone), withNumber('leads', phone)]);

  let owners = [...new Set([...contacts, ...leads].map((r) => r.user_id))];
  if (!owners.length) return null;
  const active = await supabase.from('profiles').select('id, is_active').in('id', owners);
  if (!active.error) owners = active.data.filter((p) => p.is_active !== false).map((p) => p.id);
  if (owners.length !== 1) return null;
  return { user_id: owners[0], contact_id: contacts.find((c) => c.user_id === owners[0])?.id || null };
}

// ---------- Incoming ----------

const MEDIA = { image: 'Photo', video: 'Video', audio: 'Voice message', document: 'Document' };

// The type column only allows text and media, so everything else is stored as readable text
function readMessage(m) {
  if (MEDIA[m.type]) {
    const file = m[m.type] || {};
    return { type: m.type, content: file.caption || file.filename || MEDIA[m.type], media_url: file.id || null };
  }
  const text = {
    text: () => m.text?.body,
    button: () => m.button?.text,
    interactive: () => m.interactive?.button_reply?.title || m.interactive?.list_reply?.title,
    sticker: () => 'Sticker',
    location: () => ['Location', m.location?.name, m.location?.address, m.location && `${m.location.latitude}, ${m.location.longitude}`].filter(Boolean).join(': '),
    contacts: () => `Contact card: ${(m.contacts || []).map((c) => [c.name?.formatted_name, c.phones?.[0]?.phone].filter(Boolean).join(' ')).join(', ')}`
  }[m.type]?.();
  return { type: 'text', content: text || 'A message that can’t be shown here', media_url: null };
}

export async function receiveMessage(message) {
  if (message.type === 'reaction' || !message.from) return;
  const phone = waNumber(message.from);
  const at = new Date(Number(message.timestamp) * 1000 || Date.now()).toISOString();

  let conversation = check(await supabase.from('conversations').select('*').eq('phone_number', phone)
    .order('created_at', { ascending: true }).limit(1).maybeSingle());

  if (!conversation) {
    conversation = check(await supabase.from('conversations')
      .insert({ phone_number: phone, status: 'open', ...(await findOwner(phone)) }).select().single());
  } else if (!conversation.user_id || !(await isActive(conversation.user_id))) {
    // The number may have been saved to a lead since the last message, or the agent may have left
    const owner = (await findOwner(phone)) || { user_id: null, contact_id: null };
    if (owner.user_id !== conversation.user_id) conversation = check(await supabase.from('conversations').update(owner).eq('id', conversation.id).select().single());
  }

  const { error } = await supabase.from('messages').insert({
    conversation_id: conversation.id,
    whatsapp_message_id: message.id,
    direction: 'inbound',
    status: 'delivered',
    sent_at: at,
    ...readMessage(message)
  });
  if (error?.code === '23505') return; // Meta sent it twice
  if (error) throw new Error(error.message); // answer 500 so Meta tries again

  check(await supabase.from('conversations')
    .update({ last_message_at: at, unread_count: (conversation.unread_count || 0) + 1 })
    .eq('id', conversation.id));
}

// Updates can arrive out of order, so a message never goes back from read to delivered
const COMES_AFTER = { delivered: ['sent'], read: ['sent', 'delivered'], failed: ['sent', 'delivered'] };

export async function receiveStatus({ id, status, timestamp }) {
  if (!COMES_AFTER[status]) return;
  const at = new Date(Number(timestamp) * 1000 || Date.now()).toISOString();
  check(await supabase.from('messages')
    .update({ status, ...(status === 'delivered' && { delivered_at: at }), ...(status === 'read' && { read_at: at }) })
    .eq('whatsapp_message_id', id).in('status', COMES_AFTER[status]));
}

// ---------- Reading and replying ----------

// A reply counts as being in touch, the same as a logged call
export async function markContacted(phone, userId) {
  const mine = (await withNumber('contacts', phone)).filter((c) => c.user_id === userId).map((c) => c.id);
  if (mine.length) check(await supabase.from('contacts').update({ last_contact_at: new Date().toISOString() }).in('id', mine));
}

export async function lastInboundAt(conversationId) {
  const m = check(await supabase.from('messages').select('sent_at, created_at')
    .eq('conversation_id', conversationId).eq('direction', 'inbound')
    .order('created_at', { ascending: false }).limit(1).maybeSingle());
  return m ? m.sent_at || m.created_at : null;
}
