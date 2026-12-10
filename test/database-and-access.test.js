import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AppDatabase } from '../src/db/database.js';
import { AccessControlService } from '../src/services/accessControl.js';
import { loadConfig } from '../src/config.js';

test('AppDatabase persists settings, messages, access rules, usage quotas, and reloads from disk', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenoai-db-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');

  try {
    const db1 = await new AppDatabase(dbPath).init();
    db1.setSetting('geminiModel', 'gemini-2.5-pro');
    db1.addMessage({
      chatId: '905551112233@s.whatsapp.net',
      senderId: '905551112233',
      senderName: 'Ali',
      role: 'user',
      content: 'Çok satırlı\nmesaj testi',
    });
    db1.addMessage({
      chatId: '905551112233@s.whatsapp.net',
      senderId: 'assistant',
      senderName: 'FenoAI',
      role: 'assistant',
      content: 'Merhaba Ali!',
      provider: 'gemini',
      model: 'gemini-2.5-pro',
    });
    db1.setChatSummary('905551112233@s.whatsapp.net', 'Kullanıcının adı Ali.');
    db1.setAccessRule('905559998877', 'blacklist', 'spam');
    db1.incrementUsage('905551112233', 'images_count');
    db1.close();

    // Reload from disk and verify full durability
    const db2 = await new AppDatabase(dbPath).init();
    assert.equal(db2.getAllSettings().geminiModel, 'gemini-2.5-pro');
    const msgs = db2.getRecentMessages('905551112233@s.whatsapp.net', 10);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].content, 'Çok satırlı\nmesaj testi');
    assert.equal(msgs[1].content, 'Merhaba Ali!');
    assert.equal(db2.getChatState('905551112233@s.whatsapp.net').summary, 'Kullanıcının adı Ali.');
    assert.equal(db2.getAccessRule('905559998877').list_type, 'blacklist');
    assert.equal(db2.getDailyUsage('905551112233').images_count, 1);

    const stats = db2.getStats();
    assert.equal(stats.totalMessages, 2);
    assert.equal(stats.totalDms, 1);
    assert.equal(stats.blacklistedCount, 1);
    db2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AccessControlService enforces blacklist, whitelist, pause, rate limits, quotas, and sequential queue', async () => {
  const db = await new AppDatabase(':memory:').init();
  const config = loadConfig({
    ADMIN_NUMBERS: '905550000001',
    ACCESS_MODE: 'open',
    RATE_LIMIT_PER_MINUTE: '2',
    DAILY_IMAGE_LIMIT: '1',
  });
  const ac = new AccessControlService(config, db);

  // Admin bypasses pause & blacklist & rate limit
  config.paused = true;
  assert.equal(ac.checkAccess({ chatId: 'a', senderPhone: '905550000001', isGroup: false }).allowed, true);
  assert.equal(ac.checkAccess({ chatId: 'b', senderPhone: '905550000002', isGroup: false }).allowed, false);

  config.paused = false;
  db.setAccessRule('905550000002', 'blacklist', 'test');
  assert.equal(ac.checkAccess({ chatId: 'b', senderPhone: '905550000002', isGroup: false }).reason, 'blacklisted');

  // Whitelist mode
  config.accessMode = 'whitelist';
  assert.equal(ac.checkAccess({ chatId: 'c', senderPhone: '905550000003', isGroup: false }).reason, 'not_whitelisted');
  db.setAccessRule('905550000003', 'whitelist');
  assert.equal(ac.checkAccess({ chatId: 'c', senderPhone: '905550000003', isGroup: false }).allowed, true);

  // Sliding-window rate limit (2/min)
  const t0 = 1_000_000;
  assert.equal(ac.checkRateLimit('905550000003', t0).allowed, true);
  assert.equal(ac.checkRateLimit('905550000003', t0 + 1000).allowed, true);
  const blocked = ac.checkRateLimit('905550000003', t0 + 2000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
  // After 60s window expires, allowed again
  assert.equal(ac.checkRateLimit('905550000003', t0 + 61_000).allowed, true);

  // Daily image quota (1/day)
  assert.equal(ac.checkDailyQuota('905550000003', 'image').allowed, true);
  db.incrementUsage('905550000003', 'images_count');
  assert.equal(ac.checkDailyQuota('905550000003', 'image').allowed, false);

  // Per-chat sequential queue prevents race conditions
  const order = [];
  await Promise.all([
    ac.enqueue('chat-1', async () => {
      await new Promise((r) => setTimeout(r, 30));
      order.push(1);
    }),
    ac.enqueue('chat-1', async () => {
      order.push(2);
    }),
  ]);
  assert.deepEqual(order, [1, 2]);

  db.close();
});
