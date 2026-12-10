import { evaluateTrigger, detectImageIntent } from './triggers.js';
import { formatFriendlyAIError } from '../ai/index.js';

/**
 * Main message orchestration pipeline connecting WhatsApp, Access Control,
 * Triggering, Commands, Media Analysis, AI Chat, TTS, and SQLite Memory.
 */
export class MessageHandler {
  constructor({ config, db, aiManager, memory, accessControl, mediaService, commandRouter, waClient, logger }) {
    this.config = config;
    this.db = db;
    this.aiManager = aiManager;
    this.memory = memory;
    this.accessControl = accessControl;
    this.mediaService = mediaService;
    this.commandRouter = commandRouter;
    this.waClient = waClient;
    this.logger = logger;
  }

  async onMessage(msg) {
    const trigger = evaluateTrigger(msg, this.config);
    if (!trigger.shouldRespond) {
      return;
    }

    const access = this.accessControl.checkAccess({
      chatId: msg.chatId,
      senderPhone: msg.senderPhone,
      isGroup: msg.isGroup,
    });
    if (!access.allowed) {
      this.logger.debug('Mesaj erişim kontrolü nedeniyle engellendi', {
        chatId: msg.chatId,
        sender: msg.senderPhone,
        reason: access.reason,
      });
      return;
    }

    // Serialize processing per chat so rapid messages never race on history or replies
    await this.accessControl.enqueue(msg.chatId, async () => {
      const rate = this.accessControl.checkRateLimit(msg.senderPhone);
      if (!rate.allowed) {
        await this.waClient.sendText(
          msg.chatId,
          `⏳ Çok hızlı mesaj gönderiyorsun. Lütfen ${rate.retryAfterSec} saniye sonra tekrar dene.`,
          msg.rawMsg
        );
        return;
      }

      const chatTitle = msg.isGroup
        ? await this.waClient.getGroupTitle(msg.chatId)
        : msg.senderName;

      try {
        // 1. Explicit slash commands
        if (trigger.command) {
          const handled = await this.commandRouter.handle(trigger.command, msg);
          if (handled) return;
        }

        // 2. Media messages (Image, PDF, DOCX, TXT, Audio/Voice Note, Video)
        if (msg.mediaType) {
          await this._handleMediaMessage(msg, trigger.cleanText, chatTitle);
          return;
        }

        const userText = trigger.cleanText;
        if (!userText || userText.length < 1) {
          return;
        }

        // 3. Natural-language image generation intent
        const imagePrompt = detectImageIntent(userText);
        if (imagePrompt) {
          await this.commandRouter.generateAndSendImage(imagePrompt, msg);
          return;
        }

        // 4. Standard AI Chat (with optional quoted message context & Google Search)
        await this._handleTextChat(msg, userText, chatTitle);
      } catch (error) {
        this.logger.error('Mesaj işlenirken beklenmeyen hata', {
          chatId: msg.chatId,
          sender: msg.senderPhone,
          error: error.message,
        });
        try {
          await this.waClient.sendText(msg.chatId, formatFriendlyAIError(error), msg.rawMsg);
        } catch {
          // Ignore secondary send error
        }
      }
    });
  }

  async _handleMediaMessage(msg, caption, chatTitle) {
    await this.waClient.setPresence(msg.chatId, 'composing');
    try {
      const ingested = await this.mediaService.ingestMedia(msg, (raw) =>
        this.waClient.downloadMedia(raw)
      );
      if (!ingested.ok) {
        await this.waClient.sendText(msg.chatId, ingested.error, msg.rawMsg);
        return;
      }

      const ctx = this.memory.getContext(msg.chatId);
      const effectiveCaption = msg.quotedText
        ? `[Alıntılanan Mesaj: "${msg.quotedText}"]\n${caption}`
        : caption;

      const analysis = await this.aiManager.analyzeMedia({
        buffer: ingested.buffer,
        mimeType: ingested.mimeType,
        fileName: ingested.fileName,
        caption: effectiveCaption,
        history: ctx.history,
        summary: ctx.summary,
        isGroup: msg.isGroup,
        isVoiceNote: msg.isVoiceNote,
      });

      const prefix = msg.isVoiceNote ? '' : this._mediaHeader(msg.mediaType, ingested.fileName);
      const replyText = prefix ? `${prefix}\n\n${analysis.text}` : analysis.text;

      await this.waClient.sendText(msg.chatId, replyText, msg.rawMsg);
      this.db.incrementUsage(msg.senderPhone, 'media_count');
      this.db.incrementUsage(msg.senderPhone, 'messages_count');

      // Record media analysis in memory so follow-up questions about the file work!
      const userMemoryNote = msg.isVoiceNote
        ? `[SESLİ MESAJ${caption ? `: ${caption}` : ''}]`
        : `[${msg.mediaType.toUpperCase()} DOSYASI: ${ingested.fileName}${caption ? ` — Not: ${caption}` : ''}]`;

      this.memory.recordTurn({
        chatId: msg.chatId,
        senderId: msg.senderPhone,
        senderName: msg.senderName,
        userText: userMemoryNote,
        assistantText: analysis.text,
        mediaType: msg.mediaType,
        provider: analysis.provider,
        model: analysis.model,
        isGroup: msg.isGroup,
        title: chatTitle,
      });

      if (ctx.voiceReplyEnabled) {
        await this._sendOptionalVoiceReply(analysis.text, msg);
      }
    } finally {
      await this.waClient.setPresence(msg.chatId, 'paused');
    }
  }

  async _handleTextChat(msg, userText, chatTitle) {
    await this.waClient.setPresence(msg.chatId, 'composing');
    try {
      const ctx = this.memory.getContext(msg.chatId);
      const messageWithQuote = msg.quotedText
        ? `[Alıntılanan Mesaj: "${msg.quotedText}"]\n${userText}`
        : userText;

      const res = await this.aiManager.chat({
        history: ctx.history,
        summary: ctx.summary,
        message: messageWithQuote,
        isGroup: msg.isGroup,
        senderName: msg.senderName,
      });

      let replyText = res.text;
      if (res.sources?.length) {
        const sourceLines = res.sources.map((s) => `• ${s.title}: ${s.uri}`).join('\n');
        replyText += `\n\n🌐 *Kaynaklar:*\n${sourceLines}`;
      }

      await this.waClient.sendText(msg.chatId, replyText, msg.rawMsg);
      this.db.incrementUsage(msg.senderPhone, 'messages_count');

      this.memory.recordTurn({
        chatId: msg.chatId,
        senderId: msg.senderPhone,
        senderName: msg.senderName,
        userText,
        assistantText: res.text,
        provider: res.provider,
        model: res.model,
        isGroup: msg.isGroup,
        title: chatTitle,
      });

      if (ctx.voiceReplyEnabled) {
        await this._sendOptionalVoiceReply(res.text, msg);
      }
    } finally {
      await this.waClient.setPresence(msg.chatId, 'paused');
    }
  }

  async _sendOptionalVoiceReply(text, msg) {
    const quota = this.accessControl.checkDailyQuota(msg.senderPhone, 'tts');
    if (!quota.allowed) return;
    try {
      await this.waClient.setPresence(msg.chatId, 'recording');
      const audio = await this.aiManager.synthesizeSpeech({ text });
      await this.waClient.sendAudio(msg.chatId, audio.buffer, audio.mimeType, audio.ptt, msg.rawMsg);
      this.db.incrementUsage(msg.senderPhone, 'tts_count');
    } catch (err) {
      this.logger.warn('Otomatik sesli yanıt üretilemedi (metin gönderildi)', { error: err.message });
    }
  }

  _mediaHeader(mediaType, fileName) {
    switch (mediaType) {
      case 'image':
        return '🖼️ *Görsel Analizi*';
      case 'document':
        return `📄 *Belge Analizi* (${fileName})`;
      case 'audio':
        return '🎵 *Ses Analizi*';
      case 'video':
        return '🎬 *Video Analizi*';
      default:
        return '📎 *Dosya Analizi*';
    }
  }
}
