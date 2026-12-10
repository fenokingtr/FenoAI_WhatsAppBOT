import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { MUTABLE_SETTING_KEYS, applySettingOverrides, normalizePhone } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_NAME = 'fenoai_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Password-protected Express web dashboard with live SSE status/QR/log streaming.
 */
export class WebDashboard {
  constructor({ config, db, aiManager, waClient, mediaService, logger }) {
    this.config = config;
    this.db = db;
    this.aiManager = aiManager;
    this.waClient = waClient;
    this.mediaService = mediaService;
    this.logger = logger;

    this.password = config.adminPassword || crypto.randomBytes(12).toString('base64url');
    this.generatedPassword = !config.adminPassword;

    this.sessions = new Map(); // token -> expiresAt
    this.loginAttempts = new Map(); // ip -> number[]
    this.sseClients = new Set();
    this.server = null;

    this.app = this._buildApp();
    this._bindRealtimeEvents();
  }

  _bindRealtimeEvents() {
    this._onStatus = (state) => this._broadcast('status', state);
    this._onLog = (entry) => this._broadcast('log', entry);
    this.waClient.on('status', this._onStatus);
    this.logger.on('log', this._onLog);
  }

  _broadcast(event, payload) {
    if (this.sseClients.size === 0) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(frame);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  _isAuthenticated(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    if (!token) return false;
    const expiresAt = this.sessions.get(token);
    if (!expiresAt || expiresAt < Date.now()) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }

  _checkLoginThrottle(ip) {
    const now = Date.now();
    const windowMs = 5 * 60 * 1000;
    const attempts = (this.loginAttempts.get(ip) || []).filter((ts) => now - ts < windowMs);
    this.loginAttempts.set(ip, attempts);
    return attempts.length < 10;
  }

  _recordLoginFailure(ip) {
    const attempts = this.loginAttempts.get(ip) || [];
    attempts.push(Date.now());
    this.loginAttempts.set(ip, attempts);
  }

  _buildApp() {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '1mb' }));

    // Basic security headers
    app.use((req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'same-origin');
      next();
    });

    app.use(express.static(PUBLIC_DIR));

    // Auth endpoints
    app.post('/api/login', (req, res) => {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      if (!this._checkLoginThrottle(ip)) {
        res.status(429).json({ error: 'Çok fazla başarısız deneme. 5 dakika sonra tekrar deneyin.' });
        return;
      }

      const provided = String(req.body?.password || '');
      if (!safeEqual(provided, this.password)) {
        this._recordLoginFailure(ip);
        res.status(401).json({ error: 'Şifre hatalı.' });
        return;
      }

      const token = crypto.randomBytes(32).toString('hex');
      this.sessions.set(token, Date.now() + SESSION_TTL_MS);
      res.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
      );
      res.json({ ok: true });
    });

    app.post('/api/logout', (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies[COOKIE_NAME]) {
        this.sessions.delete(cookies[COOKIE_NAME]);
      }
      res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
      res.json({ ok: true });
    });

    app.get('/api/me', (req, res) => {
      res.json({ authenticated: this._isAuthenticated(req) });
    });

    // Protect all remaining /api/* routes
    const requireAuth = (req, res, next) => {
      if (!this._isAuthenticated(req)) {
        res.status(401).json({ error: 'Oturum gerekli.' });
        return;
      }
      next();
    };

    app.get('/api/overview', requireAuth, (req, res) => {
      const stats = this.db.getStats();
      res.json({
        botName: this.config.botName,
        version: '3.0.0',
        uptimeSec: Math.floor(process.uptime()),
        memoryRssMb: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)),
        paused: this.config.paused,
        accessMode: this.config.accessMode,
        enableGoogleSearch: this.config.enableGoogleSearch,
        whatsapp: this.waClient.getState(),
        providers: this.aiManager.getProviderStatuses(),
        stats,
      });
    });

    app.get('/api/events', requireAuth, (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      res.write(`event: status\ndata: ${JSON.stringify(this.waClient.getState())}\n\n`);
      this.sseClients.add(res);

      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          this.sseClients.delete(res);
        }
      }, 25000);

      req.on('close', () => {
        clearInterval(keepAlive);
        this.sseClients.delete(res);
      });
    });

    // WhatsApp controls
    app.post('/api/whatsapp/reconnect', requireAuth, async (req, res) => {
      try {
        const resetSession = Boolean(req.body?.resetSession);
        await this.waClient.reconnect(resetSession);
        res.json({ ok: true });
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    });

    app.post('/api/whatsapp/logout', requireAuth, async (req, res) => {
      try {
        await this.waClient.logout();
        res.json({ ok: true });
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    });

    app.post('/api/whatsapp/pairing-code', requireAuth, async (req, res) => {
      try {
        const code = await this.waClient.requestPairingCode(req.body?.phone);
        res.json({ ok: true, code });
      } catch (error) {
        res.status(400).json({ error: error.message });
      }
    });

    // Runtime Settings (never returns API keys)
    app.get('/api/settings', requireAuth, (req, res) => {
      const safe = {};
      for (const key of MUTABLE_SETTING_KEYS) {
        safe[key] = this.config[key];
      }
      res.json({
        settings: safe,
        providers: this.aiManager.getProviderStatuses(),
      });
    });

    app.put('/api/settings', requireAuth, (req, res) => {
      const incoming = req.body || {};
      const validUpdates = {};
      for (const [key, val] of Object.entries(incoming)) {
        if (!MUTABLE_SETTING_KEYS.has(key)) continue;
        validUpdates[key] = val;
        this.db.setSetting(key, String(val));
      }
      applySettingOverrides(this.config, validUpdates);
      this.logger.info('Web panelinden ayarlar güncellendi', { keys: Object.keys(validUpdates) });
      res.json({ ok: true });
    });

    // Chats & Memory
    app.get('/api/chats', requireAuth, (req, res) => {
      res.json({ chats: this.db.listChats(100) });
    });

    app.get('/api/chats/:chatId/messages', requireAuth, (req, res) => {
      const chatId = decodeURIComponent(req.params.chatId);
      const state = this.db.getChatState(chatId);
      const messages = this.db.getRecentMessages(chatId, 100);
      res.json({ state, messages });
    });

    app.delete('/api/chats/:chatId/history', requireAuth, (req, res) => {
      const chatId = decodeURIComponent(req.params.chatId);
      this.db.clearChatHistory(chatId);
      this.logger.info('Sohbet hafızası panelden temizlendi', { chatId });
      res.json({ ok: true });
    });

    // Access Control (Blacklist / Whitelist)
    app.get('/api/access', requireAuth, (req, res) => {
      res.json({
        accessMode: this.config.accessMode,
        rules: this.db.listAccessRules(),
      });
    });

    app.post('/api/access', requireAuth, (req, res) => {
      const rawTarget = String(req.body?.targetId || '').trim();
      const targetId = rawTarget.includes('@') ? rawTarget : normalizePhone(rawTarget);
      const listType = req.body?.listType === 'whitelist' ? 'whitelist' : 'blacklist';
      const reason = String(req.body?.reason || '').trim();

      if (!targetId) {
        res.status(400).json({ error: 'Geçerli bir telefon numarası veya grup JID girin.' });
        return;
      }

      this.db.setAccessRule(targetId, listType, reason);
      this.logger.info('Erişim kuralı eklendi', { targetId, listType });
      res.json({ ok: true, targetId, listType });
    });

    app.delete('/api/access/:targetId', requireAuth, (req, res) => {
      const targetId = decodeURIComponent(req.params.targetId);
      this.db.removeAccessRule(targetId);
      this.logger.info('Erişim kuralı silindi', { targetId });
      res.json({ ok: true });
    });

    // Maintenance & Media Cleanup
    app.post('/api/maintenance/cleanup', requireAuth, (req, res) => {
      const removed = this.mediaService.cleanupExpiredFiles();
      res.json({ ok: true, removed });
    });

    // Logs
    app.get('/api/logs', requireAuth, (req, res) => {
      res.json({
        recent: this.logger.getRecentLogs(150),
        files: this.logger.getDailyLogFiles(),
      });
    });

    app.get('/api/logs/files/:name', requireAuth, (req, res) => {
      const lines = this.logger.readDailyLog(req.params.name, 300);
      res.json({ name: req.params.name, lines });
    });

    return app;
  }

  async start() {
    if (!this.config.webEnabled) return null;

    return new Promise((resolve, reject) => {
      this.server = this.app.listen(this.config.webPort, this.config.webHost, () => {
        const addr = this.server.address();
        const port = typeof addr === 'object' && addr ? addr.port : this.config.webPort;
        this.logger.info(`Web Yönetim Paneli hazır: http://${this.config.webHost}:${port}`);
        if (this.generatedPassword) {
          this.logger.warn(
            `ADMIN_PASSWORD .env içinde boş olduğu için tek seferlik şifre üretildi: ${this.password}`
          );
        }
        resolve(port);
      });
      this.server.on('error', reject);
    });
  }

  async stop() {
    this.waClient.off('status', this._onStatus);
    this.logger.off('log', this._onLog);
    for (const res of this.sseClients) {
      try {
        res.end();
      } catch {}
    }
    this.sseClients.clear();

    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }
}
