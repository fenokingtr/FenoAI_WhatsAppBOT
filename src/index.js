import { loadConfig, applySettingOverrides, hasAnyValidApiKey } from './config.js';
import { AppLogger } from './logger.js';
import { AppDatabase } from './db/database.js';
import { AIManager } from './ai/index.js';
import { WhatsAppClient } from './whatsapp/client.js';
import { MediaService } from './services/media.js';
import { AccessControlService } from './services/accessControl.js';
import { MemoryService } from './services/memory.js';
import { CommandRouter } from './bot/commands.js';
import { MessageHandler } from './bot/handler.js';
import { WebDashboard } from './web/server.js';

async function main() {
  const config = loadConfig();
  const logger = new AppLogger(config);

  logger.info(`=== ${config.botName} WhatsApp AI Bot v3.0 başlatılıyor ===`);

  // 1. Initialize SQLite database & apply persisted runtime setting overrides
  const db = await new AppDatabase(config.paths.db).init();
  applySettingOverrides(config, db.getAllSettings());

  if (!hasAnyValidApiKey(config)) {
    logger.warn(
      'Hiçbir AI sağlayıcısı için geçerli API anahtarı bulunamadı! Lütfen .env dosyasına GEMINI_API_KEY (veya OPENAI/OPENROUTER/ANTHROPIC) ekleyin.'
    );
  }

  // 2. Initialize services
  const aiManager = new AIManager(config, logger);
  const mediaService = new MediaService(config, db, logger);
  mediaService.startCleanupSchedule();

  const accessControl = new AccessControlService(config, db);
  const memory = new MemoryService(config, db, aiManager, logger);
  const waClient = new WhatsAppClient(config, logger);

  const commandRouter = new CommandRouter({
    config,
    db,
    aiManager,
    memory,
    accessControl,
    mediaService,
    waClient,
    logger,
  });

  const messageHandler = new MessageHandler({
    config,
    db,
    aiManager,
    memory,
    accessControl,
    mediaService,
    commandRouter,
    waClient,
    logger,
  });

  waClient.on('message', (msg) => {
    messageHandler.onMessage(msg).catch((err) => {
      logger.error('Mesaj işleyici kritik hatası', err);
    });
  });

  // 3. Start Web Dashboard (if enabled)
  const dashboard = new WebDashboard({
    config,
    db,
    aiManager,
    waClient,
    mediaService,
    logger,
  });
  await dashboard.start();

  // 4. Connect to WhatsApp via Baileys
  logger.info('Aktif AI yapılandırması', {
    provider: aiManager.getActiveProviderName(),
    model: aiManager.getActiveModelName(),
    googleSearch: config.enableGoogleSearch,
    accessMode: config.accessMode,
    dmBotTag: config.botTag || '(etiketsiz direkt)',
  });
  await waClient.connect();

  // 5. Graceful shutdown
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} alındı, bot güvenli şekilde kapatılıyor...`);
    mediaService.stopCleanupSchedule();
    await dashboard.stop().catch(() => {});
    await waClient.stop().catch(() => {});
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error('İşlenmemiş promise reddi', reason instanceof Error ? reason : { reason: String(reason) });
  });
  process.on('uncaughtException', (err) => {
    logger.error('Yakalanmamış kritik hata', err);
  });
}

main().catch((err) => {
  console.error('Bot başlatma hatası:', err);
  process.exit(1);
});
