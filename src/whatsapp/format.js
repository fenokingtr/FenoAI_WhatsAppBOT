import { getContentType, isJidGroup, jidNormalizedUser } from '@whiskeysockets/baileys';

/**
 * Converts standard Markdown into clean WhatsApp-compatible formatting
 * while leaving fenced code blocks untouched.
 */
export function formatForWhatsApp(text) {
  if (!text) return '';
  const segments = String(text).split(/(```[\s\S]*?```)/g);
  return segments
    .map((segment, idx) => {
      // Preserve fenced code blocks verbatim
      if (idx % 2 === 1) return segment;
      return segment
        // Convert markdown headings (# Title) to WhatsApp *Title*
        .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
        // Convert **bold** to *bold*
        .replace(/\*\*(.+?)\*\*/g, '*$1*')
        // Convert ~~strike~~ to ~strike~
        .replace(/~~(.+?)~~/g, '~$1~')
        // Convert markdown links [label](url) to label (url)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
    })
    .join('')
    .trim();
}

/**
 * Splits a long message into WhatsApp-safe chunks on paragraph/line/word boundaries.
 */
export function splitWhatsAppMessage(text, maxLength = 3800) {
  const input = String(text || '').trim();
  if (!input) return [];
  if (input.length <= maxLength) return [input];

  const chunks = [];
  let remaining = input;

  while (remaining.length > maxLength) {
    let splitIdx = remaining.lastIndexOf('\n\n', maxLength);
    if (splitIdx < maxLength * 0.4) {
      splitIdx = remaining.lastIndexOf('\n', maxLength);
    }
    if (splitIdx < maxLength * 0.4) {
      splitIdx = remaining.lastIndexOf(' ', maxLength);
    }
    if (splitIdx <= 0) {
      splitIdx = maxLength;
    }

    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

/**
 * Extracts raw phone/user identifier from a WhatsApp JID (@s.whatsapp.net, @lid, @g.us).
 */
export function jidToUserId(jid) {
  if (!jid) return '';
  const normalized = jidNormalizedUser(jid);
  return normalized.split('@')[0].split(':')[0];
}

/**
 * Unwraps nested Baileys message envelopes (ephemeral, viewOnce, documentWithCaption, etc.).
 */
export function unwrapMessageContent(message) {
  let current = message;
  let depth = 0;
  while (current && depth < 5) {
    depth += 1;
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
    } else if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
    } else {
      break;
    }
  }
  return current;
}

/**
 * Normalizes a Baileys WAMessage into a clean structured object for the bot pipeline.
 */
export function extractMessageDetails(rawMsg, botJids = []) {
  const key = rawMsg?.key || {};
  const chatId = key.remoteJid || '';
  if (!chatId || chatId === 'status@broadcast') return null;

  const content = unwrapMessageContent(rawMsg.message);
  if (!content) return null;

  const contentType = getContentType(content);
  if (!contentType || contentType === 'protocolMessage' || contentType === 'senderKeyDistributionMessage') {
    return null;
  }

  const isGroup = Boolean(isJidGroup(chatId));
  // Baileys v7 may populate participantAlt / remoteJidAlt when LID addressing is used
  const rawSenderJid = isGroup
    ? key.participantAlt || key.participant || ''
    : key.remoteJidAlt || chatId;
  const senderJid = rawSenderJid ? jidNormalizedUser(rawSenderJid) : '';
  const senderPhone = jidToUserId(senderJid);
  const senderName = (rawMsg.pushName || '').trim() || senderPhone || 'Kullanıcı';

  let text = '';
  let mediaType = null;
  let mimeType = '';
  let fileName = '';
  let fileLength = 0;
  let isVoiceNote = false;
  let contextInfo = null;

  switch (contentType) {
    case 'conversation':
      text = content.conversation || '';
      break;
    case 'extendedTextMessage':
      text = content.extendedTextMessage?.text || '';
      contextInfo = content.extendedTextMessage?.contextInfo;
      break;
    case 'imageMessage':
      mediaType = 'image';
      text = content.imageMessage?.caption || '';
      mimeType = content.imageMessage?.mimetype || 'image/jpeg';
      fileLength = Number(content.imageMessage?.fileLength || 0);
      contextInfo = content.imageMessage?.contextInfo;
      break;
    case 'documentMessage':
      mediaType = 'document';
      text = content.documentMessage?.caption || '';
      mimeType = content.documentMessage?.mimetype || 'application/octet-stream';
      fileName = content.documentMessage?.fileName || '';
      fileLength = Number(content.documentMessage?.fileLength || 0);
      contextInfo = content.documentMessage?.contextInfo;
      break;
    case 'audioMessage':
      mediaType = 'audio';
      isVoiceNote = Boolean(content.audioMessage?.ptt);
      mimeType = content.audioMessage?.mimetype || 'audio/ogg; codecs=opus';
      fileLength = Number(content.audioMessage?.fileLength || 0);
      contextInfo = content.audioMessage?.contextInfo;
      break;
    case 'videoMessage':
      mediaType = 'video';
      text = content.videoMessage?.caption || '';
      mimeType = content.videoMessage?.mimetype || 'video/mp4';
      fileLength = Number(content.videoMessage?.fileLength || 0);
      contextInfo = content.videoMessage?.contextInfo;
      break;
    default:
      return null;
  }

  const normalizedBotIds = new Set(botJids.filter(Boolean).map((j) => jidToUserId(j)));
  const mentionedJids = contextInfo?.mentionedJid || [];
  const isBotMentioned = mentionedJids.some((jid) => normalizedBotIds.has(jidToUserId(jid)));

  const quotedParticipant = contextInfo?.participant || '';
  const isReplyToBot = Boolean(
    quotedParticipant && normalizedBotIds.has(jidToUserId(quotedParticipant))
  );

  let quotedText = '';
  const quotedContent = unwrapMessageContent(contextInfo?.quotedMessage);
  if (quotedContent) {
    quotedText =
      quotedContent.conversation ||
      quotedContent.extendedTextMessage?.text ||
      quotedContent.imageMessage?.caption ||
      quotedContent.documentMessage?.caption ||
      '';
  }

  return {
    id: key.id || '',
    fromMe: Boolean(key.fromMe),
    chatId,
    isGroup,
    senderJid,
    senderPhone,
    senderName,
    text: text.trim(),
    mediaType,
    isVoiceNote,
    mimeType,
    fileName,
    fileLength,
    mentionedJids,
    isBotMentioned,
    isReplyToBot,
    quotedText: quotedText.trim(),
    rawMsg,
  };
}
