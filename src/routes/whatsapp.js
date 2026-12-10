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

const router = Router();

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
  const payload = JSON.stringify(req.body);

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
            await handleIncomingMessage(message, value.metadata);
          }
        }

        // Handle message status updates
        if (value.statuses) {
          for (const status of value.statuses) {
            await handleMessageStatus(status);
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

// Helper: Handle incoming message
async function handleIncomingMessage(message, metadata) {
  const phone = message.from;
  const messageId = message.id;
  const timestamp = new Date(parseInt(message.timestamp) * 1000);
  const type = message.type;

  console.log(`📨 Incoming ${type} message from ${phone}`);

  // Find or create conversation
  let conversation = await supabaseAdmin
    .from('conversations')
    .select('*')
    .eq('phone_number', phone)
    .single();

  if (!conversation.data) {
    // Create new conversation
    conversation = await supabaseAdmin
      .from('conversations')
      .insert({
        phone_number: phone,
        status: 'open'
      })
      .select()
      .single();
  }

  // Extract message content based on type
  let content = '';
  let mediaUrl = null;

  switch (type) {
    case 'text':
      content = message.text?.body;
      break;
    case 'image':
      content = message.image?.caption || 'Image';
      mediaUrl = message.image?.id;
      break;
    case 'video':
      content = message.video?.caption || 'Video';
      mediaUrl = message.video?.id;
      break;
    case 'audio':
      content = 'Voice message';
      mediaUrl = message.audio?.id;
      break;
    case 'document':
      content = message.document?.filename || 'Document';
      mediaUrl = message.document?.id;
      break;
  }

  // Store message
  await supabaseAdmin.from('messages').insert({
    conversation_id: conversation.data.id,
    whatsapp_message_id: messageId,
    direction: 'inbound',
    type,
    content,
    media_url: mediaUrl,
    status: 'delivered',
    sent_at: timestamp
  });

  // Update conversation
  await supabaseAdmin
    .from('conversations')
    .update({
      last_message_at: timestamp,
      unread_count: conversation.data.unread_count + 1
    })
    .eq('id', conversation.data.id);
}

// Helper: Handle message status update
async function handleMessageStatus(status) {
  const messageId = status.id;
  const newStatus = status.status;
  const timestamp = new Date(parseInt(status.timestamp) * 1000);

  console.log(`📊 Message ${messageId} status: ${newStatus}`);

  const updates = { status: newStatus };
  
  if (newStatus === 'delivered') {
    updates.delivered_at = timestamp;
  } else if (newStatus === 'read') {
    updates.read_at = timestamp;
  }

  await supabaseAdmin
    .from('messages')
    .update(updates)
    .eq('whatsapp_message_id', messageId);
}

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

/**
 * @route   GET /api/whatsapp/conversations
 * @desc    Get all conversations
 */
router.get('/conversations', asyncHandler(async (req, res) => {
  const { status, page = 1, limit = 50 } = req.query;

  let query = supabase
    .from('conversations')
    .select(`
      *,
      messages (
        id, content, type, direction, created_at, status
      )
    `, { count: 'exact' })
    .eq('user_id', req.user.userId)
    .order('last_message_at', { ascending: false });

  if (status) query = query.eq('status', status);

  const offset = (page - 1) * limit;
  query = query.range(offset, offset + limit - 1);

  const { data, error, count } = await query;

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({
    success: true,
    data,
    pagination: {
      page: parseInt(page),
      limit: parseInt(limit),
      total: count
    }
  });
}));

/**
 * @route   GET /api/whatsapp/conversations/:id/messages
 * @desc    Get messages for a conversation
 */
router.get('/conversations/:id/messages', asyncHandler(async (req, res) => {
  const { page = 1, limit = 100 } = req.query;

  const offset = (page - 1) * limit;

  // Only the owner of the conversation may read its messages
  const { data: owned } = await supabase
    .from('conversations')
    .select('id')
    .eq('id', req.params.id)
    .eq('user_id', req.user.userId)
    .maybeSingle();

  if (!owned) {
    return res.status(404).json({
      success: false,
      error: { message: 'Conversation not found' }
    });
  }

  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', req.params.id)
    .order('created_at', { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) {
    return res.status(400).json({
      success: false,
      error: { message: error.message }
    });
  }

  res.json({ success: true, data });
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
