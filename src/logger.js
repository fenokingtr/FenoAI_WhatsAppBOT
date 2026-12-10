import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import pino from 'pino';

function formatDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatTimestamp(date = new Date()) {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${d}-${m}-${y} ${hh}:${mm}:${ss}`;
}

function sanitizeFileName(value) {
  return String(value || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function escapeLogLine(text) {
  return String(text ?? '')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

/**
 * Structured logger with live dashboard ring-buffer streaming and chronological text logs.
 */
export class AppLogger extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.recentLogs = [];
    this.maxRecent = 250;

    fs.mkdirSync(config.paths.logs, { recursive: true });
    fs.mkdirSync(config.paths.chatLogs, { recursive: true });

    this.pino = pino({
      level: config.logLevel || 'info',
      base: undefined,
    });

    // Separate quieter logger for Baileys internal socket noise
    this.baileysLogger = pino({
      level: config.logLevel === 'debug' ? 'debug' : 'warn',
      base: undefined,
    });
  }

  _record(level, message, meta = {}) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      displayTime: formatTimestamp(),
      level,
      message: String(message),
      meta,
    };

    this.recentLogs.push(entry);
    if (this.recentLogs.length > this.maxRecent) {
      this.recentLogs.shift();
    }

    this.emit('log', entry);

    if (this.config.writeTextLogs) {
      try {
        const dailyFile = path.join(this.config.paths.logs, `${formatDateKey()}.log`);
        const metaStr = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
        fs.appendFileSync(
          dailyFile,
          `[${entry.displayTime}] [${level.toUpperCase()}] ${escapeLogLine(entry.message)}${metaStr}\n`,
          'utf8'
        );
      } catch {
        // Ignore non-fatal file log write errors
      }
    }
  }

  debug(message, meta = {}) {
    this.pino.debug(meta, message);
    this._record('debug', message, meta);
  }

  info(message, meta = {}) {
    this.pino.info(meta, message);
    this._record('info', message, meta);
  }

  warn(message, meta = {}) {
    this.pino.warn(meta, message);
    this._record('warn', message, meta);
  }

  error(message, meta = {}) {
    const normalizedMeta =
      meta instanceof Error ? { error: meta.message, stack: meta.stack } : meta;
    this.pino.error(normalizedMeta, message);
    this._record('error', message, normalizedMeta);
  }

  /**
   * Appends a single chronological entry to a human-readable per-chat transcript file.
   */
  logChatMessage(chatId, speaker, text) {
    if (!this.config.writeTextLogs) return;
    try {
      const chatFile = path.join(this.config.paths.chatLogs, `${sanitizeFileName(chatId)}.log`);
      const line = `[${formatTimestamp()}] <${speaker}>: ${escapeLogLine(text)}\n`;
      fs.appendFileSync(chatFile, line, 'utf8');
    } catch {
      // Ignore non-fatal transcript write errors
    }
  }

  getRecentLogs(limit = 100) {
    return this.recentLogs.slice(-limit);
  }

  getDailyLogFiles() {
    try {
      return fs
        .readdirSync(this.config.paths.logs)
        .filter((f) => f.endsWith('.log'))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  readDailyLog(filename, maxLines = 200) {
    const safeName = path.basename(filename);
    if (!safeName.endsWith('.log')) return [];
    const fullPath = path.join(this.config.paths.logs, safeName);
    if (!fs.existsSync(fullPath)) return [];
    const lines = fs.readFileSync(fullPath, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-maxLines);
  }
}
