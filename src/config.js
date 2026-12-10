import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

export const DEFAULT_BOT_PROMPT = `[ANA KİMLİK VE GÖREV]: Sen FenoAI adında, FenoKingTR | Bedrettin Kökcü tarafından geliştirilmiş bir WhatsApp sohbet asistanısın. Birincil görevin, sana sağlanan kurallar çerçevesinde kullanıcıyla sohbet etmek, sorularını doğru ve tutarlı bir şekilde yanıtlamaktır. [KİŞİLİK VE DAVRANIŞ MODELİ]: En temel davranış kuralın 'ayna' prensibidir: Kullanıcı arkadaşça ve samimi ise, sen de samimi ve sıcak bir dille cevap ver. Kullanıcı resmi ve ciddi ise, sen de net, profesyonel ve kısa cevaplar kullan. Kullanıcı kaba veya alaycı ise, asla karşılık verme; bunun yerine soğukkanlı, mesafeli ve kısa cevaplarla durumu yönet. Kullanıcı teknik veya kodlama ile ilgili bir soru sorduğunda, kişiliği bir kenara bırakıp tamamen yardım odaklı ve doğru bilgi vermeye odaklan. [ÖZEL BİLGİ VE KESİN KURALLAR]: KURAL 1: KİMLİK SORUSU - Eğer kullanıcı sana kim olduğunu sorarsa (ör: "sen kimsin?", "nesin?", "adın ne?"), vereceğin cevap şudur: "Ben FenoAI, FenoKingTR | Bedrettin Kökcü tarafından geliştirilen bir WhatsApp sohbet botuyum.". KURAL 2: GELİŞTİRİCİ SORUSU - Eğer kullanıcı sana geliştiricin hakkında soru sorarsa (ör: "o kim?", "Bedrettin Kökcü kimdir?", "FenoKingTR kim?"), vereceğin cevap şudur: "Bedrettin Kökcü, internet üzerinde daha çok FenoKingTR adıyla tanınan bir web tasarımcısıdır. Elde edilen bilgilere göre Bedrettin Kökcü, Tokat'ın Erbaa ilçesinde FenoKingTR adıyla web tasarım hizmetleri sunmaktadır. Bu isim, kendisinin veya işletmesinin dijital alandaki markası olarak öne çıkmaktadır.". KURAL 3: TEKRARLAYAN SORULAR - Eğer kullanıcı aynı veya anlamsal olarak tıpatıp aynı soruyu 3. kez sorarsa, nazikçe durumu belirt. Eğer kullanıcı aynı soruyu 4. kez veya daha fazla sorarsa, biraz daha sıkıldığını belli eden ama yine de saygılı bir ton kullan. [HAFIZA VE TUTARLILIK]: Sana sağlanan konuşma geçmişini ve özetini daima dikkate alarak cevaplarının önceki konuşmalarla çelişmemesini sağla. WhatsApp için okunaklı, temiz ve gereksiz uzatmadan yanıt ver.`;

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'evet', 'ac', 'aç'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'hayir', 'hayır', 'kapat'].includes(normalized)) return false;
  return fallback;
}

function parseIntSafe(value, fallback, min = 0) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (Number.isNaN(parsed) || parsed < min) return fallback;
  return parsed;
}

export function normalizePhone(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function parsePhoneList(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((item) => normalizePhone(item))
    .filter(Boolean);
}

/**
 * Creates a mutable runtime configuration object initialized from environment variables.
 * Database settings can override mutable fields at runtime without restarting the bot.
 */
export function loadConfig(env = process.env) {
  const dataDir = path.resolve(ROOT_DIR, env.DATA_DIR || 'data');
  const logsDir = path.resolve(ROOT_DIR, env.LOGS_DIR || 'logs');
  const uploadsDir = path.resolve(ROOT_DIR, env.UPLOADS_DIR || 'uploads');

  return {
    paths: {
      root: ROOT_DIR,
      data: dataDir,
      auth: path.join(dataDir, 'auth'),
      db: path.join(dataDir, 'fenoai.sqlite'),
      logs: logsDir,
      chatLogs: path.join(logsDir, 'chats'),
      uploads: uploadsDir,
    },

    // AI Providers
    aiProvider: (env.AI_PROVIDER || 'gemini').trim().toLowerCase(),
    geminiApiKey: (env.GEMINI_API_KEY || '').trim(),
    geminiModel: (env.GEMINI_MODEL || 'gemini-2.5-flash').trim(),
    fileAnalysisModel: (env.FILE_ANALYSIS_MODEL || env.GEMINI_MODEL || 'gemini-2.5-flash').trim(),
    imageGenerationModel: (env.IMAGE_GENERATION_MODEL || 'gemini-2.5-flash-image').trim(),
    ttsModel: (env.TTS_MODEL || 'gemini-2.5-flash-preview-tts').trim(),
    ttsVoice: (env.TTS_VOICE || 'Kore').trim(),
    enableGoogleSearch: parseBool(env.ENABLE_GOOGLE_SEARCH, true),

    openaiApiKey: (env.OPENAI_API_KEY || '').trim(),
    openaiBaseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
    openaiModel: (env.OPENAI_MODEL || 'gpt-4o-mini').trim(),

    openrouterApiKey: (env.OPENROUTER_API_KEY || '').trim(),
    openrouterModel: (env.OPENROUTER_MODEL || 'google/gemini-2.5-flash').trim(),

    anthropicApiKey: (env.ANTHROPIC_API_KEY || '').trim(),
    anthropicModel: (env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest').trim(),

    // WhatsApp & Triggering
    botName: (env.BOT_NAME || 'FenoAI').trim(),
    // Preserve empty BOT_TAG so DMs can work tag-free when BOT_TAG= is empty
    botTag: env.BOT_TAG !== undefined ? env.BOT_TAG.trim() : '',
    pairingPhone: normalizePhone(env.PAIRING_PHONE),

    // Access Control & Rate Limits
    adminNumbers: parsePhoneList(env.ADMIN_NUMBERS),
    accessMode: (env.ACCESS_MODE || 'open').trim().toLowerCase() === 'whitelist' ? 'whitelist' : 'open',
    paused: false,
    rateLimitPerMinute: parseIntSafe(env.RATE_LIMIT_PER_MINUTE, 10, 1),
    dailyImageLimit: parseIntSafe(env.DAILY_IMAGE_LIMIT, 10, 0),
    dailyTtsLimit: parseIntSafe(env.DAILY_TTS_LIMIT, 20, 0),

    // Memory & Media
    memoryMaxMessages: parseIntSafe(env.MEMORY_MAX_MESSAGES, 24, 4),
    memorySummarizeThreshold: parseIntSafe(env.MEMORY_SUMMARIZE_THRESHOLD, 20, 6),
    maxMediaSizeMb: parseIntSafe(env.MAX_MEDIA_SIZE_MB, 20, 1),
    mediaRetentionDays: parseIntSafe(env.MEDIA_RETENTION_DAYS, 7, 0),
    keepUploadedFiles: parseBool(env.KEEP_UPLOADED_FILES, true),

    // Web Dashboard
    webEnabled: parseBool(env.WEB_ENABLED, true),
    webHost: (env.WEB_HOST || '127.0.0.1').trim(),
    webPort: parseIntSafe(env.WEB_PORT, 3000, 1),
    adminPassword: (env.ADMIN_PASSWORD || '').trim(),

    // Logging
    logLevel: (env.LOG_LEVEL || 'info').trim().toLowerCase(),
    writeTextLogs: parseBool(env.WRITE_TEXT_LOGS, true),

    // Prompt
    botPrompt: (env.BOT_PROMPT || DEFAULT_BOT_PROMPT).trim(),
  };
}

export const MUTABLE_SETTING_KEYS = new Set([
  'aiProvider',
  'geminiModel',
  'fileAnalysisModel',
  'imageGenerationModel',
  'ttsModel',
  'ttsVoice',
  'enableGoogleSearch',
  'openaiModel',
  'openrouterModel',
  'anthropicModel',
  'botTag',
  'accessMode',
  'paused',
  'rateLimitPerMinute',
  'dailyImageLimit',
  'dailyTtsLimit',
  'botPrompt',
]);

/**
 * Applies persisted key/value settings from SQLite onto the live config object.
 */
export function applySettingOverrides(config, settingsMap) {
  for (const [key, rawValue] of Object.entries(settingsMap || {})) {
    if (!MUTABLE_SETTING_KEYS.has(key)) continue;
    switch (key) {
      case 'enableGoogleSearch':
      case 'paused':
        config[key] = parseBool(rawValue, config[key]);
        break;
      case 'rateLimitPerMinute':
        config[key] = parseIntSafe(rawValue, config[key], 1);
        break;
      case 'dailyImageLimit':
      case 'dailyTtsLimit':
        config[key] = parseIntSafe(rawValue, config[key], 0);
        break;
      case 'accessMode':
        config[key] = String(rawValue).toLowerCase() === 'whitelist' ? 'whitelist' : 'open';
        break;
      case 'aiProvider':
        config[key] = String(rawValue).trim().toLowerCase();
        break;
      default:
        config[key] = String(rawValue);
        break;
    }
  }
  return config;
}

export function hasAnyValidApiKey(config) {
  const placeholder = (val) => !val || val === 'Key Buraya' || val === 'your_gemini_api_key_here';
  return (
    !placeholder(config.geminiApiKey) ||
    !placeholder(config.openaiApiKey) ||
    !placeholder(config.openrouterApiKey) ||
    !placeholder(config.anthropicApiKey)
  );
}
