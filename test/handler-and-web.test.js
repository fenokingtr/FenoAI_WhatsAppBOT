import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { EventEmitter } from 'events';
import { loadConfig } from '../src/config.js';
import { AppLogger } from '../src/logger.js';
import { AppDatabase } from '../src/db/database.js';
import { MediaService } from '../src/services/media.js';
import { AccessControlService } from '../src/services/accessControl.js';
import { MemoryService } from '../src/services/memory.js';
import { CommandRouter } from '../src/bot/commands.js';
import { MessageHandler } from '../src/bot/handler.js';
import { WebDashboard } from '../src/web/server.js';

function createMockWhatsApp() {
  const emitter = new EventEmitter();
  const sent = [];

  const mock = Object.assign(emitter, {
    sent,
    downloadCount: 0,
    getState() {
      return { status: 'connected', qrDataUrl: null, pairingCode: null, user: { id: '905550000000@s.whatsapp.net' } };
    },
    async setPresence() {},
    async getGroupTitle() {
      return 'Test Grubu';
    },
    async sendText(chatId, text) {
      sent.push({ type: 'text', chatId, text });
    },
    async sendImage(chatId, buffer, caption) {
      sent.push({ type: 'image', chatId, size: buffer.length, caption });
    },
    async sendAudio(chatId, buffer, mimeType, ptt) {
      sent.push({ type: 'audio', chatId, size: buffer.length, mimeType, ptt });
    },
    async downloadMedia() {
      mock.downloadCount += 1;
      return Buffer.from('fake-png-bytes');
    },
    async reconnect() {},
    async logout() {},
    async requestPairingCode() {
      return 'ABCD-1234';
    },
  });
  return mock;
}

function createMockAI() {
  return {
    getActiveProviderName: () => 'gemini',
    getActiveModelName: () => 'gemini-2.5-flash',
    getProviderStatuses: () => [{ name: 'gemini', configured: true, active: true, model: 'gemini-2.5-flash' }],
    async chat({ message }) {
      return { text: `AI cevabı: ${message}`, sources: [], provider: 'gemini', model: 'gemini-2.5-flash' };
    },
    async analyzeMedia({ fileName, caption }) {
      return { text: `Analiz(${fileName}): ${caption || 'genel'}`, provider: 'gemini', model: 'gemini-2.5-flash' };
    },
    async generateImage({ prompt }) {
      return { buffer: Buffer.from('img-data'), mimeType: 'image/png', caption: prompt, provider: 'gemini', model: 'gemini-2.5-flash-image' };
    },
    async synthesizeSpeech() {
      return { buffer: Buffer.from('ogg-data'), mimeType: 'audio/ogg; codecs=opus', ptt: true, provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' };
    },
    async summarizeConversation() {
      return 'Özetlenen konuşma';
    },
  };
}

test('MessageHandler end-to-end flow: chat, single-download media, image quota, TTS toggle, and admin commands', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenoai-e2e-'));
  try {
    const config = loadConfig({
      DATA_DIR: path.join(tmpDir, 'data'),
      LOGS_DIR: path.join(tmpDir, 'logs'),
      UPLOADS_DIR: path.join(tmpDir, 'uploads'),
      ADMIN_NUMBERS: '905559990000',
      DAILY_IMAGE_LIMIT: '1',
      WRITE_TEXT_LOGS: 'true',
      LOG_LEVEL: 'error',
    });
    const logger = new AppLogger(config);
    const db = await new AppDatabase(':memory:').init();
    const aiManager = createMockAI();
    const waClient = createMockWhatsApp();
    const mediaService = new MediaService(config, db, logger);
    const accessControl = new AccessControlService(config, db);
    const memory = new MemoryService(config, db, aiManager, logger);
    const commandRouter = new CommandRouter({
      config, db, aiManager, memory, accessControl, mediaService, waClient, logger,
    });
    const handler = new MessageHandler({
      config, db, aiManager, memory, accessControl, mediaService, commandRouter, waClient, logger,
    });

    // 1. DM text chat
    await handler.onMessage({
      chatId: '905551110000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905551110000',
      senderName: 'Mehmet',
      text: 'Merhaba bot',
      mediaType: null,
    });
    assert.equal(waClient.sent.at(-1).text, 'AI cevabı: Merhaba bot');

    // 2. Single-download media analysis with caption & memory persistence
    await handler.onMessage({
      chatId: '905551110000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905551110000',
      senderName: 'Mehmet',
      text: 'Bu ne resmi?',
      mediaType: 'image',
      mimeType: 'image/png',
      fileName: 'ekran.png',
      fileLength: 100,
    });
    assert.equal(waClient.downloadCount, 1, 'Media must be downloaded exactly once');
    assert.match(waClient.sent.at(-1).text, /Analiz\(ekran\.png\): Bu ne resmi\?/);
    assert.equal(memory.getContext('905551110000@s.whatsapp.net').history.length, 4);

    // 3. Image generation command & daily quota enforcement
    await handler.onMessage({
      chatId: '905551110000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905551110000',
      senderName: 'Mehmet',
      text: '/ciz kırmızı araba',
      mediaType: null,
    });
    assert.equal(waClient.sent.at(-1).type, 'image');

    await handler.onMessage({
      chatId: '905551110000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905551110000',
      senderName: 'Mehmet',
      text: '/ciz mavi araba',
      mediaType: null,
    });
    assert.equal(waClient.sent.at(-1).type, 'text');
    assert.match(waClient.sent.at(-1).text, /kotana ulaştın/);

    // 4. Enable auto voice reply (/sesli ac) -> next text chat also sends audio!
    await handler.onMessage({
      chatId: '905551110000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905551110000',
      senderName: 'Mehmet',
      text: '/sesli ac',
      mediaType: null,
    });
    const beforeCount = waClient.sent.length;
    await handler.onMessage({
      chatId: '905551110000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905551110000',
      senderName: 'Mehmet',
      text: 'Sesli cevap ver',
      mediaType: null,
    });
    assert.equal(waClient.sent[beforeCount].type, 'text');
    assert.equal(waClient.sent[beforeCount + 1].type, 'audio');

    // 5. Admin live model switching & pause
    await handler.onMessage({
      chatId: '905559990000@s.whatsapp.net',
      isGroup: false,
      senderPhone: '905559990000',
      senderName: 'Admin',
      text: '/admin model openai/gpt-4o',
      mediaType: null,
    });
    assert.equal(config.aiProvider, 'openai');
    assert.equal(config.openaiModel, 'gpt-4o');
    assert.equal(db.getAllSettings().aiProvider, 'openai');

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WebDashboard authentication, overview, live settings update, and access rules API', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenoai-web-'));
  let dashboard;
  let db;
  try {
    const config = loadConfig({
      DATA_DIR: path.join(tmpDir, 'data'),
      LOGS_DIR: path.join(tmpDir, 'logs'),
      UPLOADS_DIR: path.join(tmpDir, 'uploads'),
      WEB_ENABLED: 'true',
      WEB_HOST: '127.0.0.1',
      WEB_PORT: '0', // Ephemeral OS port
      ADMIN_PASSWORD: 'super-secret-password',
      LOG_LEVEL: 'error',
    });
    const logger = new AppLogger(config);
    db = await new AppDatabase(':memory:').init();
    const aiManager = createMockAI();
    const waClient = createMockWhatsApp();
    const mediaService = new MediaService(config, db, logger);

    dashboard = new WebDashboard({ config, db, aiManager, waClient, mediaService, logger });
    const port = await dashboard.start();
    const base = `http://127.0.0.1:${port}`;

    // Unauthenticated overview must be blocked
    const unauth = await fetch(`${base}/api/overview`);
    assert.equal(unauth.status, 401);

    // Wrong password rejected
    const badLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // Correct password sets HttpOnly session cookie
    const goodLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'super-secret-password' }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('fenoai_session='));
    const cookieHeader = setCookie.split(';')[0];

    // Authenticated overview works
    const overviewRes = await fetch(`${base}/api/overview`, { headers: { Cookie: cookieHeader } });
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    assert.equal(overview.version, '3.0.0');
    assert.equal(overview.whatsapp.status, 'connected');

    // Update settings via PUT /api/settings (and ensure API keys are never returned)
    const putSettings = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rateLimitPerMinute: 15, botTag: '@YeniTag' }),
    });
    assert.equal(putSettings.status, 200);
    assert.equal(config.rateLimitPerMinute, 15);
    assert.equal(config.botTag, '@YeniTag');

    const getSettings = await fetch(`${base}/api/settings`, { headers: { Cookie: cookieHeader } });
    const settingsBody = await getSettings.json();
    assert.equal(settingsBody.settings.geminiApiKey, undefined);
    assert.equal(settingsBody.settings.botTag, '@YeniTag');

    // Add & delete access rule
    const addRule = await fetch(`${base}/api/access`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId: '+90 555 444 33 22', listType: 'blacklist', reason: 'test' }),
    });
    assert.equal(addRule.status, 200);
    assert.equal(db.getAccessRule('905554443322').list_type, 'blacklist');

    const delRule = await fetch(`${base}/api/access/905554443322`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(delRule.status, 200);
    assert.equal(db.getAccessRule('905554443322'), null);
  } finally {
    await dashboard?.stop();
    db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
