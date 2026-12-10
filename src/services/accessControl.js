import { normalizePhone } from '../config.js';

/**
 * Handles admin authorization, blacklist/whitelist modes, sliding-window rate limits,
 * daily AI quotas, and per-chat sequential execution queues.
 */
export class AccessControlService {
  constructor(config, db) {
    this.config = config;
    this.db = db;
    // Map<userId, number[]> timestamps in ms within last 60s
    this._rateWindows = new Map();
    // Map<chatId, Promise<void>> per-chat sequential processing chain
    this._chatQueues = new Map();
  }

  isAdmin(senderPhone) {
    const normalized = normalizePhone(senderPhone);
    if (!normalized) return false;
    return this.config.adminNumbers.includes(normalized);
  }

  /**
   * Checks whether a sender/chat is permitted to interact with the bot right now.
   */
  checkAccess({ chatId, senderPhone, isGroup }) {
    const phone = normalizePhone(senderPhone);
    if (this.isAdmin(phone)) {
      return { allowed: true, isAdmin: true };
    }

    if (this.config.paused) {
      return { allowed: false, reason: 'paused', silent: true };
    }

    const userRule = phone ? this.db.getAccessRule(phone) : null;
    const chatRule = chatId ? this.db.getAccessRule(chatId) : null;

    if (userRule?.list_type === 'blacklist' || chatRule?.list_type === 'blacklist') {
      return { allowed: false, reason: 'blacklisted', silent: true };
    }

    if (this.config.accessMode === 'whitelist') {
      const whitelisted =
        userRule?.list_type === 'whitelist' || (isGroup && chatRule?.list_type === 'whitelist');
      if (!whitelisted) {
        return { allowed: false, reason: 'not_whitelisted', silent: true };
      }
    }

    return { allowed: true, isAdmin: false };
  }

  /**
   * Sliding-window per-user rate limit (requests per 60 seconds).
   */
  checkRateLimit(senderPhone, now = Date.now()) {
    const phone = normalizePhone(senderPhone);
    if (this.isAdmin(phone)) return { allowed: true, retryAfterSec: 0 };

    const limit = this.config.rateLimitPerMinute;
    const windowMs = 60_000;
    const timestamps = (this._rateWindows.get(phone) || []).filter((ts) => now - ts < windowMs);

    if (timestamps.length >= limit) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      this._rateWindows.set(phone, timestamps);
      return { allowed: false, retryAfterSec };
    }

    timestamps.push(now);
    this._rateWindows.set(phone, timestamps);
    return { allowed: true, retryAfterSec: 0 };
  }

  /**
   * Checks daily quota for costly actions ('image' | 'tts').
   */
  checkDailyQuota(senderPhone, kind) {
    const phone = normalizePhone(senderPhone);
    if (this.isAdmin(phone)) return { allowed: true, used: 0, limit: Infinity };

    const usage = this.db.getDailyUsage(phone);
    if (kind === 'image') {
      const limit = this.config.dailyImageLimit;
      if (limit > 0 && usage.images_count >= limit) {
        return { allowed: false, used: usage.images_count, limit };
      }
      return { allowed: true, used: usage.images_count, limit };
    }
    if (kind === 'tts') {
      const limit = this.config.dailyTtsLimit;
      if (limit > 0 && usage.tts_count >= limit) {
        return { allowed: false, used: usage.tts_count, limit };
      }
      return { allowed: true, used: usage.tts_count, limit };
    }
    return { allowed: true, used: 0, limit: Infinity };
  }

  /**
   * Serializes concurrent incoming messages per chatId so memory & replies never race.
   */
  enqueue(chatId, taskFn) {
    const prev = this._chatQueues.get(chatId) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => taskFn())
      .finally(() => {
        if (this._chatQueues.get(chatId) === next) {
          this._chatQueues.delete(chatId);
        }
      });
    this._chatQueues.set(chatId, next);
    return next;
  }
}
