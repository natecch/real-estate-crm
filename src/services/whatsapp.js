/**
 * WhatsApp Business API Service
 * Full integration with Meta Cloud API
 */

import crypto from 'crypto';
import { getKeys } from './whatsappKeys.js';

const GRAPH_API_VERSION = 'v18.0';
const GRAPH_API_BASE = 'https://graph.facebook.com';

class WhatsAppService {
  // Run before every WhatsApp request, so keys changed in the CRM are used straight away
  async loadKeys() {
    const { accessToken, phoneNumberId, wabaId, appSecret, verifyToken } = await getKeys();
    Object.assign(this, { accessToken, phoneNumberId, wabaId, appSecret, verifyToken });
  }

  /**
   * Verify webhook signature from Meta
   */
  verifySignature(payload, signature) {
    // Fail closed: without an app secret we cannot trust any webhook call
    if (!this.appSecret) {
      console.warn('WhatsApp App Secret not configured - rejecting webhook');
      return false;
    }

    if (!signature) {
      return false;
    }

    const expected = Buffer.from(
      `sha256=${crypto.createHmac('sha256', this.appSecret).update(payload).digest('hex')}`
    );
    const given = Buffer.from(String(signature));

    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  }

  /**
   * Verify webhook challenge from Meta
   */
  verifyWebhook(mode, token, challenge) {
    if (this.verifyToken && mode === 'subscribe' && token === this.verifyToken) {
      return challenge;
    }
    return null;
  }

  /**
   * Send a text message
   */
  async sendTextMessage(to, text) {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.phoneNumberId}/messages`;
    
    const response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: to.replace(/[^0-9]/g, ''), // Clean phone number
        type: 'text',
        text: {
          preview_url: false,
          body: text
        }
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to send message');
    }

    return data;
  }

  /**
   * Send a template message
   */
  async sendTemplateMessage(to, templateName, languageCode = 'en', components = []) {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.phoneNumberId}/messages`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to.replace(/[^0-9]/g, ''),
        type: 'template',
        template: {
          name: templateName,
          language: {
            code: languageCode
          },
          components
        }
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to send template message');
    }

    return data;
  }

  /**
   * Send property viewing reminder template
   */
  async sendViewingReminder(to, clientName, propertyAddress, date, time) {
    return this.sendTemplateMessage(
      to,
      'property_viewing_reminder',
      'en',
      [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: clientName },
            { type: 'text', text: propertyAddress },
            { type: 'text', text: date },
            { type: 'text', text: time }
          ]
        }
      ]
    );
  }

  /**
   * Send new property alert template
   */
  async sendPropertyAlert(to, clientName, propertyTitle, area, price) {
    return this.sendTemplateMessage(
      to,
      'new_property_alert',
      'en',
      [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: clientName },
            { type: 'text', text: propertyTitle },
            { type: 'text', text: area },
            { type: 'text', text: price }
          ]
        }
      ]
    );
  }

  /**
   * Send follow-up message template
   */
  async sendFollowUp(to, clientName, topic) {
    return this.sendTemplateMessage(
      to,
      'follow_up',
      'en',
      [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: clientName },
            { type: 'text', text: topic }
          ]
        }
      ]
    );
  }

  /**
   * Mark message as read
   */
  async markAsRead(messageId) {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.phoneNumberId}/messages`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId
      })
    });

    return response.json();
  }

  /**
   * Get message templates
   */
  async getTemplates() {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.wabaId}/message_templates`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`
      }
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to get templates');
    }

    return data.data || [];
  }

  /**
   * Create message template
   */
  async createTemplate(template) {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.wabaId}/message_templates`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(template)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to create template');
    }

    return data;
  }

  /**
   * Get phone number info
   */
  async getPhoneNumberInfo() {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.phoneNumberId}`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`
      }
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to get phone number info');
    }

    return data;
  }

  /**
   * Test connection
   */
  async testConnection() {
    if (!this.accessToken || !this.phoneNumberId) {
      return { success: false, error: 'The WhatsApp keys have not been added yet.' };
    }
    try {
      const info = await this.getPhoneNumberInfo();
      return {
        success: true,
        data: {
          verifiedName: info.verified_name,
          displayPhoneNumber: info.display_phone_number,
          qualityRating: info.quality_rating
        }
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Upload media
   */
  async uploadMedia(file, filename, mimeType) {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.phoneNumberId}/media`;
    
    const formData = new FormData();
    formData.append('file', new Blob([file], { type: mimeType }), filename);
    formData.append('messaging_product', 'whatsapp');
    formData.append('type', mimeType);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`
      },
      body: formData
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to upload media');
    }

    return data;
  }

  /**
   * Send media message
   */
  async sendMediaMessage(to, mediaId, type = 'image', caption = null) {
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${this.phoneNumberId}/messages`;
    
    const body = {
      messaging_product: 'whatsapp',
      to: to.replace(/[^0-9]/g, ''),
      type,
      [type]: {
        id: mediaId,
        ...(caption && { caption })
      }
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to send media message');
    }

    return data;
  }

  /**
   * Download media
   */
  async downloadMedia(mediaId) {
    // First get the media URL
    const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${mediaId}`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`
      }
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Failed to get media URL');
    }

    // Download the actual file
    const fileResponse = await fetch(data.url, {
      headers: {
        'Authorization': `Bearer ${this.accessToken}`
      }
    });

    return {
      mimeType: data.mime_type,
      data: await fileResponse.arrayBuffer()
    };
  }
}

// Export singleton instance
export const whatsapp = new WhatsAppService();
export default whatsapp;
