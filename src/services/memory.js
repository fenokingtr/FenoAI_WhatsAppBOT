/**
 * SQLite-backed conversation memory service with automatic summarization for long chats.
 */
export class MemoryService {
  constructor(config, db, aiManager, logger) {
    this.config = config;
    this.db = db;
    this.aiManager = aiManager;
    this.logger = logger;
    this._summarizing = new Set();
  }

  getContext(chatId) {
    const state = this.db.getChatState(chatId);
    const messages = this.db.getRecentMessages(chatId, this.config.memoryMaxMessages);
    return {
      summary: state?.summary || '',
      voiceReplyEnabled: Boolean(state?.voice_reply),
      history: messages.map((m) => ({
        role: m.role,
        content: m.content,
        senderName: m.sender_name || '',
      })),
    };
  }

  recordTurn({
    chatId,
    senderId,
    senderName,
    userText,
    assistantText,
    mediaType = '',
    provider = '',
    model = '',
    isGroup = false,
    title = '',
  }) {
    if (userText) {
      this.db.addMessage({
        chatId,
        senderId,
        senderName,
        role: 'user',
        content: userText,
        mediaType,
        isGroup,
        title,
      });
      this.logger.logChatMessage(chatId, senderName || senderId, userText);
    }

    if (assistantText) {
      this.db.addMessage({
        chatId,
        senderId: 'assistant',
        senderName: this.config.botName,
        role: 'assistant',
        content: assistantText,
        provider,
        model,
        isGroup,
        title,
      });
      this.logger.logChatMessage(chatId, this.config.botName, assistantText);
    }

    this._maybeSummarize(chatId);
  }

  _maybeSummarize(chatId) {
    const threshold = this.config.memorySummarizeThreshold;
    const total = this.db.getMessageCount(chatId);
    if (total < threshold || this._summarizing.has(chatId)) return;

    this._summarizing.add(chatId);
    const keepRecent = Math.max(6, Math.floor(this.config.memoryMaxMessages / 3));
    const allRecent = this.db.getRecentMessages(chatId, total);
    const toSummarize = allRecent.slice(0, Math.max(0, allRecent.length - keepRecent));
    const currentSummary = this.db.getChatState(chatId)?.summary || '';

    if (toSummarize.length < 4) {
      this._summarizing.delete(chatId);
      return;
    }

    this.aiManager
      .summarizeConversation({ previousSummary: currentSummary, messages: toSummarize })
      .then((newSummary) => {
        if (newSummary) {
          this.db.setChatSummary(chatId, newSummary);
          this.db.trimOldMessages(chatId, keepRecent);
          this.logger.debug('Sohbet hafızası otomatik özetlendi', { chatId, kept: keepRecent });
        }
      })
      .catch((err) => {
        this.logger.warn('Otomatik sohbet özetleme atlandı', { chatId, error: err.message });
      })
      .finally(() => {
        this._summarizing.delete(chatId);
      });
  }

  clear(chatId) {
    this.db.clearChatHistory(chatId);
  }

  setVoiceReply(chatId, enabled) {
    this.db.setChatVoiceReply(chatId, enabled);
  }

  isVoiceReplyEnabled(chatId) {
    return Boolean(this.db.getChatState(chatId)?.voice_reply);
  }
}
