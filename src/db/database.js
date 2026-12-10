import fs from 'fs';
import path from 'path';
import initSqlJs from 'sql.js';

export function getDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Embedded zero-compile SQLite database (powered by sql.js WASM).
 * Works identically across Windows, Linux, and macOS with atomic disk persistence.
 */
export class AppDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this._saveTimer = null;
    this._dirty = false;
  }

  async init() {
    const SQL = await initSqlJs();
    if (this.dbPath && this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      if (fs.existsSync(this.dbPath)) {
        const buffer = fs.readFileSync(this.dbPath);
        this.db = new SQL.Database(buffer);
      } else {
        this.db = new SQL.Database();
      }
    } else {
      this.db = new SQL.Database();
    }

    this._migrate();
    this.flush();
    return this;
  }

  _migrate() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_state (
        chat_id TEXT PRIMARY KEY,
        is_group INTEGER NOT NULL DEFAULT 0,
        title TEXT DEFAULT '',
        summary TEXT DEFAULT '',
        voice_reply INTEGER NOT NULL DEFAULT 0,
        custom_model TEXT DEFAULT '',
        message_count INTEGER NOT NULL DEFAULT 0,
        last_active_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT DEFAULT '',
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        media_type TEXT DEFAULT '',
        provider TEXT DEFAULT '',
        model TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_chat_created
        ON messages (chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS access_rules (
        target_id TEXT PRIMARY KEY,
        list_type TEXT NOT NULL,
        reason TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_daily (
        user_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        messages_count INTEGER NOT NULL DEFAULT 0,
        images_count INTEGER NOT NULL DEFAULT 0,
        tts_count INTEGER NOT NULL DEFAULT 0,
        media_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, date_key)
      );

      CREATE TABLE IF NOT EXISTS media_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  _scheduleSave() {
    if (!this.dbPath || this.dbPath === ':memory:') return;
    this._dirty = true;
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.flush();
    }, 300);
    this._saveTimer.unref?.();
  }

  flush() {
    if (!this.db || !this.dbPath || this.dbPath === ':memory:') return;
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
    this._dirty = false;
  }

  close() {
    if (this._dirty) this.flush();
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  _all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  _get(sql, params = []) {
    const rows = this._all(sql, params);
    return rows[0] || null;
  }

  _run(sql, params = []) {
    this.db.run(sql, params);
    this._scheduleSave();
  }

  // --- Settings ---

  getAllSettings() {
    const rows = this._all('SELECT key, value FROM settings');
    const result = {};
    for (const row of rows) {
      result[row.key] = row.value;
    }
    return result;
  }

  setSetting(key, value) {
    this._run(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [String(key), String(value), Date.now()]
    );
  }

  // --- Chat State & Messages ---

  upsertChatState(chatId, { isGroup = false, title = '' } = {}) {
    const now = Date.now();
    this._run(
      `INSERT INTO chat_state (chat_id, is_group, title, last_active_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         is_group = excluded.is_group,
         title = CASE WHEN excluded.title != '' THEN excluded.title ELSE chat_state.title END,
         last_active_at = excluded.last_active_at`,
      [chatId, isGroup ? 1 : 0, title || '', now]
    );
  }

  getChatState(chatId) {
    return this._get('SELECT * FROM chat_state WHERE chat_id = ?', [chatId]);
  }

  setChatSummary(chatId, summary) {
    this.upsertChatState(chatId);
    this._run('UPDATE chat_state SET summary = ? WHERE chat_id = ?', [summary || '', chatId]);
  }

  setChatVoiceReply(chatId, enabled) {
    this.upsertChatState(chatId);
    this._run('UPDATE chat_state SET voice_reply = ? WHERE chat_id = ?', [enabled ? 1 : 0, chatId]);
  }

  addMessage({
    chatId,
    senderId,
    senderName = '',
    role,
    content,
    mediaType = '',
    provider = '',
    model = '',
    isGroup = false,
    title = '',
  }) {
    const now = Date.now();
    this.upsertChatState(chatId, { isGroup, title });
    this._run(
      `INSERT INTO messages (chat_id, sender_id, sender_name, role, content, media_type, provider, model, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [chatId, senderId, senderName || '', role, content, mediaType || '', provider || '', model || '', now]
    );
    this._run(
      'UPDATE chat_state SET message_count = message_count + 1, last_active_at = ? WHERE chat_id = ?',
      [now, chatId]
    );
  }

  getRecentMessages(chatId, limit = 24) {
    const rows = this._all(
      `SELECT * FROM messages
       WHERE chat_id = ?
       ORDER BY id DESC
       LIMIT ?`,
      [chatId, limit]
    );
    return rows.reverse();
  }

  getMessageCount(chatId) {
    const row = this._get('SELECT COUNT(*) AS count FROM messages WHERE chat_id = ?', [chatId]);
    return Number(row?.count || 0);
  }

  trimOldMessages(chatId, keepCount) {
    this._run(
      `DELETE FROM messages
       WHERE chat_id = ?
         AND id NOT IN (
           SELECT id FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?
         )`,
      [chatId, chatId, keepCount]
    );
  }

  clearChatHistory(chatId) {
    this._run('DELETE FROM messages WHERE chat_id = ?', [chatId]);
    this._run('UPDATE chat_state SET summary = "", message_count = 0 WHERE chat_id = ?', [chatId]);
  }

  listChats(limit = 100) {
    return this._all(
      `SELECT cs.*,
              (SELECT content FROM messages m WHERE m.chat_id = cs.chat_id ORDER BY m.id DESC LIMIT 1) AS last_message
       FROM chat_state cs
       ORDER BY cs.last_active_at DESC
       LIMIT ?`,
      [limit]
    );
  }

  // --- Access Control (Blacklist / Whitelist) ---

  setAccessRule(targetId, listType, reason = '') {
    this._run(
      `INSERT INTO access_rules (target_id, list_type, reason, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(target_id) DO UPDATE SET
         list_type = excluded.list_type,
         reason = excluded.reason,
         created_at = excluded.created_at`,
      [targetId, listType, reason || '', Date.now()]
    );
  }

  removeAccessRule(targetId) {
    this._run('DELETE FROM access_rules WHERE target_id = ?', [targetId]);
  }

  getAccessRule(targetId) {
    return this._get('SELECT * FROM access_rules WHERE target_id = ?', [targetId]);
  }

  listAccessRules(listType = null) {
    if (listType) {
      return this._all(
        'SELECT * FROM access_rules WHERE list_type = ? ORDER BY created_at DESC',
        [listType]
      );
    }
    return this._all('SELECT * FROM access_rules ORDER BY created_at DESC');
  }

  // --- Usage & Quotas ---

  incrementUsage(userId, field, dateKey = getDateKey()) {
    const allowed = new Set(['messages_count', 'images_count', 'tts_count', 'media_count']);
    if (!allowed.has(field)) {
      throw new Error(`Invalid usage field: ${field}`);
    }
    this._run(
      `INSERT INTO usage_daily (user_id, date_key, ${field})
       VALUES (?, ?, 1)
       ON CONFLICT(user_id, date_key) DO UPDATE SET ${field} = ${field} + 1`,
      [userId, dateKey]
    );
  }

  getDailyUsage(userId, dateKey = getDateKey()) {
    const row = this._get(
      'SELECT * FROM usage_daily WHERE user_id = ? AND date_key = ?',
      [userId, dateKey]
    );
    return (
      row || {
        user_id: userId,
        date_key: dateKey,
        messages_count: 0,
        images_count: 0,
        tts_count: 0,
        media_count: 0,
      }
    );
  }

  // --- Media Files ---

  recordMediaFile({ chatId, senderId, fileName, filePath, mimeType, sizeBytes }) {
    this._run(
      `INSERT INTO media_files (chat_id, sender_id, file_name, file_path, mime_type, size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [chatId, senderId, fileName, filePath, mimeType, sizeBytes, Date.now()]
    );
  }

  getExpiredMediaFiles(olderThanMs) {
    const cutoff = Date.now() - olderThanMs;
    return this._all('SELECT * FROM media_files WHERE created_at < ?', [cutoff]);
  }

  deleteMediaFileRecord(id) {
    this._run('DELETE FROM media_files WHERE id = ?', [id]);
  }

  // --- Dashboard Stats ---

  getStats() {
    const today = getDateKey();
    const totalMessages = this._get('SELECT COUNT(*) AS count FROM messages')?.count || 0;
    const totalChats = this._get('SELECT COUNT(*) AS count FROM chat_state')?.count || 0;
    const totalGroups = this._get('SELECT COUNT(*) AS count FROM chat_state WHERE is_group = 1')?.count || 0;
    const totalDms = totalChats - totalGroups;
    const todayTotals = this._get(
      `SELECT
         COALESCE(SUM(messages_count), 0) AS messages,
         COALESCE(SUM(images_count), 0) AS images,
         COALESCE(SUM(tts_count), 0) AS tts,
         COALESCE(SUM(media_count), 0) AS media
       FROM usage_daily
       WHERE date_key = ?`,
      [today]
    );
    const allTimeTotals = this._get(
      `SELECT
         COALESCE(SUM(images_count), 0) AS images,
         COALESCE(SUM(tts_count), 0) AS tts,
         COALESCE(SUM(media_count), 0) AS media
       FROM usage_daily`
    );
    const dailySeries = this._all(
      `SELECT
         date_key,
         COALESCE(SUM(messages_count), 0) AS messages,
         COALESCE(SUM(images_count), 0) AS images,
         COALESCE(SUM(tts_count), 0) AS tts
       FROM usage_daily
       GROUP BY date_key
       ORDER BY date_key DESC
       LIMIT 14`
    ).reverse();

    const blacklistedCount =
      this._get("SELECT COUNT(*) AS count FROM access_rules WHERE list_type = 'blacklist'")?.count || 0;
    const whitelistedCount =
      this._get("SELECT COUNT(*) AS count FROM access_rules WHERE list_type = 'whitelist'")?.count || 0;

    return {
      totalMessages: Number(totalMessages),
      totalChats: Number(totalChats),
      totalDms: Number(totalDms),
      totalGroups: Number(totalGroups),
      blacklistedCount: Number(blacklistedCount),
      whitelistedCount: Number(whitelistedCount),
      today: {
        messages: Number(todayTotals?.messages || 0),
        images: Number(todayTotals?.images || 0),
        tts: Number(todayTotals?.tts || 0),
        media: Number(todayTotals?.media || 0),
      },
      allTime: {
        images: Number(allTimeTotals?.images || 0),
        tts: Number(allTimeTotals?.tts || 0),
        media: Number(allTimeTotals?.media || 0),
      },
      dailySeries,
    };
  }
}
