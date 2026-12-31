/**
 * WhatsApp routes - Full integration with Meta Cloud API
 */

import { Router } from 'express';
import { supabaseAdmin } from '../services/supabase.js';

// Service client bypasses RLS, so every query below must filter by the signed-in user
const supabase = supabaseAdmin;
import whatsapp from '../services/whatsapp.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { REPLY_WINDOW_MS, getConversation, inOrder, lastInboundAt, markContacted, receiveMessage, receiveStatus, visibleTo } from '../services/inbox.js';

const router = Router();
router.use(asyncHandler(async (req, res, next) => { await whatsapp.loadKeys(); next(); }));

// Webhook endpoint (no auth required - called by Meta)
/**
 * @route   GET /api/whatsapp/webhook
 * @desc    Webhook verification from Meta
 */
router.get('/webhook', asyncHandler(async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  const result = whatsapp.verifyWebhook(mode, token, challenge);
  
  if (result) {
    console.log('✅ WhatsApp webhook verified');
    res.status(200).send(result);
  } else {
    console.log('❌ WhatsApp webhook verification failed');
    res.status(403).send('Verification failed');
  }
}));

/**
 * @route   POST /api/whatsapp/webhook
 * @desc    Receive webhook events from Meta
 */
router.post('/webhook', asyncHandler(async (req, res) => {
  const signature = req.headers['x-hub-signature-256'];
  // Meta signs the exact bytes it sent, so the parsed body can't be used here
  const payload = req.rawBody || '';

  // Verify signature
  if (!whatsapp.verifySignature(payload, signature)) {
    console.warn('⚠️ Invalid webhook signature');
    return res.status(401).send('Invalid signature');
  }

  const body = req.body;

  // Handle different webhook events
  if (body.object === 'whatsapp_business_account') {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value;

        // Handle incoming messages
        if (value.messages) {
          for (const message of value.messages) {
            await inOrder(() => receiveMessage(message));
          }
        }

        // Handle message status updates
        if (value.statuses) {
          for (const status of value.statuses) {
            await inOrder(() => receiveStatus(status));
          }
        }

        // Handle template status updates
        if (value.message_template_status_update) {
          await handleTemplateStatusUpdate(value.message_template_status_update);
        }
      }
    }
  }

  // Always respond 200 to acknowledge receipt
  res.status(200).send('OK');
}));

// Helper: Handle template status update
async function handleTemplateStatusUpdate(update) {
  console.log(`📝 Template ${update.message_template_name} status: ${update.event}`);
  
  await supabaseAdmin
    .from('whatsapp_templates')
    .update({
      status: update.event.toLowerCase(),
      updated_at: new Date().toISOString()
    })
    .eq('name', update.message_template_name);
}

// Authenticated routes below
router.use(authenticate);

const fail = (res, status, message) => res.status(status).json({ success: false, error: { message } });

/**
 * @route   GET /api/whatsapp/conversations
 * @desc    The user's conversations, newest first, each with its latest message
 */
router.get('/conversations', asyncHandler(async (req, res) => {
  const { data, error, count } = await visibleTo(
    supabase.from('conversations').select('*, messages (content, type, direction, status, created_at)', { count: 'exact' }),
    req.user
  )
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(100)
    .order('created_at', { referencedTable: 'messages', ascending: false })
    .limit(1, { referencedTable: 'messages' });

  if (error) return fail(res, 400, error.message);
  res.json({ success: true, data, total: count });
}));

/**
 * @route   GET /api/whatsapp/conversations/:id/messages
 * @desc    The newest 100 messages, oldest first
 */
router.get('/conversations/:id/messages', asyncHandler(async (req, res) => {
  const conversation = await getConversation(req.params.id, req.user);
  if (!conversation) return fail(res, 404, 'Conversation not found');

  const [{ data, error, count }, lastInbound] = await Promise.all([
    supabase.from('messages').select('*', { count: 'exact' }).eq('conversation_id', conversation.id)
      .order('created_at', { ascending: false }).limit(100),
    lastInboundAt(conversation.id)
  ]);
  if (error) return fail(res, 400, error.message);
  res.json({ success: true, data: data.reverse(), total: count, lastInboundAt: lastInbound });
}));

/**
 * @route   POST /api/whatsapp/conversations/:id/read
 * @desc    Clear the unread count
 */
router.post('/conversations/:id/read', asyncHandler(async (req, res) => {
  const conversation = await getConversation(req.params.id, req.user);
  if (!conversation) return fail(res, 404, 'Conversation not found');
  const { error } = await supabase.from('conversations').update({ unread_count: 0 }).eq('id', conversation.id);
  if (error) return fail(res, 400, error.message);
  res.json({ success: true });
}));

/**
 * @route   POST /api/whatsapp/conversations/:id/reply
 * @desc    Reply in a conversation. An admin replying to one without an owner takes it over.
 */
router.post('/conversations/:id/reply', asyncHandler(async (req, res) => {
  const text = String(req.body.message || '').trim();
  if (!text) return fail(res, 400, 'Write a message first');
  if (text.length > 4096) return fail(res, 400, 'WhatsApp messages can be up to 4,096 characters');

  // In order with incoming updates, so "delivered" can't arrive before the message is stored
  await inOrder(async () => {
    const conversation = await getConversation(req.params.id, req.user);
    if (!conversation) return fail(res, 404, 'Conversation not found');
    const last = await lastInboundAt(conversation.id);
    if (!last || Date.now() - new Date(last) > REPLY_WINDOW_MS) {
      return fail(res, 409, 'WhatsApp only allows replies within 24 hours of the client’s last message');
    }

    let result;
    try { result = await whatsapp.sendTextMessage(conversation.phone_number, text); } catch (e) {
      return fail(res, 400, e.name === 'TimeoutError' ? 'WhatsApp did not answer in time, so it may or may not have been sent. Check before sending again' : e.message);
    }

    const now = new Date().toISOString();
    const row = {
      conversation_id: conversation.id, user_id: req.user.userId, whatsapp_message_id: result.messages?.[0]?.id,
      direction: 'outbound', type: 'text', content: text, status: 'sent', sent_at: now
    };
    const saved = await supabase.from('messages').insert(row).select().single();
    if (saved.error) console.error('WhatsApp reply sent but not stored:', saved.error.message);
    const updated = await supabase.from('conversations')
      .update({ last_message_at: now, unread_count: 0, user_id: conversation.user_id || req.user.userId }).eq('id', conversation.id);
    if (updated.error) console.error('Conversation not updated after reply:', updated.error.message);

    await markContacted(conversation.phone_number, req.user.userId).catch((e) => console.error('Last contact not updated:', e.message));

    // It has gone out either way, so never report a failure that would make someone send it twice
    res.status(201).json({ success: true, data: saved.data || { ...row, id: row.whatsapp_message_id, created_at: now } });
  });
}));

/**
 * @route   POST /api/whatsapp/send
 * @desc    Send a text message
 */
router.post('/send', asyncHandler(async (req, res) => {
  const { to, message } = req.body;

  if (!to || !message) {
    return res.status(400).json({
      success: false,
      error: { message: 'Phone number and message are required' }
    });
  }

  try {
    const result = await whatsapp.sendTextMessage(to, message);

    // Find or create conversation
    const { data: conversation } = await supabase
      .from('conversations')
      .select('*')
      .eq('phone_number', to.replace(/[^0-9]/g, ''))
      .eq('user_id', req.user.userId)
      .single();

    if (conversation) {
      // Store sent message
      await supabase.from('messages').insert({
        conversation_id: conversation.id,
        user_id: req.user.userId,
        whatsapp_message_id: result.messages?.[0]?.id,
        direction: 'outbound',
        type: 'text',
        content: message,
        status: 'sent',
        sent_at: new Date().toISOString()
      });

      // Update conversation
      await supabase
        .from('conversations')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', conversation.id);
    }

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

/**
 * @route   POST /api/whatsapp/send-template
 * @desc    Send a template message
 */
router.post('/send-template', asyncHandler(async (req, res) => {
  const { to, templateName, parameters, languageCode = 'en' } = req.body;

  if (!to || !templateName) {
    return res.status(400).json({
      success: false,
      error: { message: 'Phone number and template name are required' }
    });
  }

  try {
    const components = parameters ? [
      {
        type: 'body',
        parameters: parameters.map(p => ({ type: 'text', text: p }))
      }
    ] : [];

    const result = await whatsapp.sendTemplateMessage(to, templateName, languageCode, components);

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

/**
 * @route   POST /api/whatsapp/viewing-reminder
 * @desc    Send property viewing reminder
 */
router.post('/viewing-reminder', asyncHandler(async (req, res) => {
  const { to, clientName, propertyAddress, date, time } = req.body;

  try {
    const result = await whatsapp.sendViewingReminder(to, clientName, propertyAddress, date, time);

    // Log activity
    await supabase.from('activities').insert({
      user_id: req.user.userId,
      type: 'whatsapp_sent',
      title: 'Viewing reminder sent',
      description: `Reminder sent to ${clientName} for ${propertyAddress}`,
      metadata: { to, property_address: propertyAddress, date, time }
    });

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

/**
 * @route   POST /api/whatsapp/property-alert
 * @desc    Send new property alert
 */
router.post('/property-alert', asyncHandler(async (req, res) => {
  const { to, clientName, propertyTitle, area, price } = req.body;

  try {
    const result = await whatsapp.sendPropertyAlert(to, clientName, propertyTitle, area, price);

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

/**
 * @route   GET /api/whatsapp/templates
 * @desc    Get message templates
 */
router.get('/templates', asyncHandler(async (req, res) => {
  try {
    const templates = await whatsapp.getTemplates();
    res.json({ success: true, data: templates });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

/**
 * @route   POST /api/whatsapp/templates
 * @desc    Create message template
 */
router.post('/templates', asyncHandler(async (req, res) => {
  const { name, category, language, body } = req.body;

  try {
    const result = await whatsapp.createTemplate({
      name,
      category,
      language,
      components: [
        {
          type: 'BODY',
          text: body
        }
      ]
    });

    // Store in database
    await supabase.from('whatsapp_templates').insert({
      user_id: req.user.userId,
      name,
      category,
      language,
      body,
      whatsapp_id: result.id
    });

    res.status(201).json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

/**
 * @route   GET /api/whatsapp/test
 * @desc    Test WhatsApp connection
 */
router.get('/test', asyncHandler(async (req, res) => {
  const result = await whatsapp.testConnection();
  res.json(result);
}));

/**
 * @route   POST /api/whatsapp/mark-read
 * @desc    Mark message as read
 */
router.post('/mark-read', asyncHandler(async (req, res) => {
  const { messageId } = req.body;

  try {
    const result = await whatsapp.markAsRead(messageId);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }
}));

export default router;
