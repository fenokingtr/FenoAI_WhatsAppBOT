import { DEFAULT_BOT_PROMPT, normalizePhone } from '../config.js';
import { formatFriendlyAIError } from '../ai/index.js';

function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return [d ? `${d}g` : '', h ? `${h}s` : '', m ? `${m}d` : '', `${s}sn`].filter(Boolean).join(' ');
}

function buildHelpMessage(config, isAdmin) {
  const lines = [
    `🤖 *${config.botName} v3.0 — Komut Rehberi*`,
    '',
    '*Genel Komutlar:*',
    '• `/yardim` — Bu yardım menüsünü gösterir',
    '• `/ciz <açıklama>` — Yapay zeka ile görsel üretir',
    '• `/ses <metin>` — Metni sesli mesaja (TTS) çevirir',
    '• `/sesli ac` | `/sesli kapat` — Sohbet yanıtlarını sesli/yazılı yapar',
    '• `/ara <soru>` — Google Arama destekli güncel bilgi verir',
    '• `/ozet` — Sohbet hafızasındaki mevcut özeti gösterir',
    '• `/sifirla` — Bu sohbetin hafızasını temizler',
    '• `/profil` — Günlük kullanım kotanı ve tercihlerini gösterir',
    '',
    '*Medya Desteği:*',
    '🖼️ Fotoğraf, 📄 PDF/DOCX/TXT, 🎙️ Sesli mesaj veya 🎬 Video gönderip açıklama ekleyebilirsin.',
  ];

  if (isAdmin) {
    lines.push(
      '',
      '*Yönetici Komutları (`/admin`):*',
      '• `/admin durum` — Sistem durumu ve istatistikler',
      '• `/admin model <sağlayıcı/model>` — Aktif AI modelini değiştirir (örn: `gemini/gemini-2.5-flash`)',
      '• `/admin arama ac|kapat` — Google Arama desteğini açar/kapatır',
      '• `/admin prompt <metin|sifirla>` — Bot kişiliğini günceller',
      '• `/admin engelle <numara>` / `/admin kaldir <numara>`',
      '• `/admin izin <numara|bu>` — İzin listesine numara veya mevcut grubu ekler',
      '• `/admin mod acik|izinli` — Erişim modunu değiştirir',
      '• `/admin duraklat` / `/admin devam` — Botu bakım moduna alır/açar',
      '• `/admin temizle` — Eski medya dosyalarını temizler'
    );
  }

  return lines.join('\n');
}

export class CommandRouter {
  constructor({ config, db, aiManager, memory, accessControl, mediaService, waClient, logger }) {
    this.config = config;
    this.db = db;
    this.aiManager = aiManager;
    this.memory = memory;
    this.accessControl = accessControl;
    this.mediaService = mediaService;
    this.waClient = waClient;
    this.logger = logger;
  }

  _persistSetting(key, value) {
    this.config[key] = value;
    this.db.setSetting(key, String(value));
  }

  async handle(command, msg) {
    const { cmd, args } = command;
    const isAdmin = this.accessControl.isAdmin(msg.senderPhone);

    switch (cmd) {
      case '/yardim':
      case '/help':
      case '/komutlar': {
        await this.waClient.sendText(msg.chatId, buildHelpMessage(this.config, isAdmin), msg.rawMsg);
        return true;
      }

      case '/sifirla':
      case '/reset':
      case '/temizle': {
        this.memory.clear(msg.chatId);
        await this.waClient.sendText(
          msg.chatId,
          '🧹 Bu sohbetin hafızası ve özeti temizlendi. Tertemiz bir sayfadan devam edebiliriz!',
          msg.rawMsg
        );
        return true;
      }

      case '/ozet': {
        const ctx = this.memory.getContext(msg.chatId);
        if (ctx.summary) {
          await this.waClient.sendText(msg.chatId, `📝 *Sohbet Özeti*\n\n${ctx.summary}`, msg.rawMsg);
        } else {
          await this.waClient.sendText(
            msg.chatId,
            'ℹ️ Bu sohbet için henüz oluşturulmuş bir uzun dönem özet bulunmuyor (son mesajlar doğrudan aktif hafızada tutuluyor).',
            msg.rawMsg
          );
        }
        return true;
      }

      case '/profil':
      case '/kota': {
        const usage = this.db.getDailyUsage(msg.senderPhone);
        const voiceOn = this.memory.isVoiceReplyEnabled(msg.chatId);
        const imgLimit = this.config.dailyImageLimit > 0 ? this.config.dailyImageLimit : 'Sınırsız';
        const ttsLimit = this.config.dailyTtsLimit > 0 ? this.config.dailyTtsLimit : 'Sınırsız';
        const text = [
          `👤 *Profil & Günlük Kullanım*`,
          `• Rol: ${isAdmin ? 'Yönetici (Sınırsız)' : 'Kullanıcı'}`,
          `• Bugünkü Mesaj: ${usage.messages_count}`,
          `• Görsel Üretimi: ${usage.images_count} / ${isAdmin ? '∞' : imgLimit}`,
          `• Sesli Yanıt (TTS): ${usage.tts_count} / ${isAdmin ? '∞' : ttsLimit}`,
          `• Medya Analizi: ${usage.media_count}`,
          `• Otomatik Sesli Yanıt: ${voiceOn ? 'Açık 🔊' : 'Kapalı 🔇'}`,
        ].join('\n');
        await this.waClient.sendText(msg.chatId, text, msg.rawMsg);
        return true;
      }

      case '/sesli': {
        const arg = args.toLowerCase();
        if (['ac', 'aç', 'on', '1', 'aktif'].includes(arg)) {
          this.memory.setVoiceReply(msg.chatId, true);
          await this.waClient.sendText(
            msg.chatId,
            '🔊 Otomatik sesli yanıt *açıldı*. Bundan sonra yanıtlarımı sesli mesaj olarak da göndereceğim.',
            msg.rawMsg
          );
        } else if (['kapat', 'off', '0', 'pasif'].includes(arg)) {
          this.memory.setVoiceReply(msg.chatId, false);
          await this.waClient.sendText(
            msg.chatId,
            '🔇 Otomatik sesli yanıt *kapatıldı*. Yanıtlarım sadece metin olarak gönderilecek.',
            msg.rawMsg
          );
        } else {
          const current = this.memory.isVoiceReplyEnabled(msg.chatId);
          await this.waClient.sendText(
            msg.chatId,
            `🎙️ Otomatik sesli yanıt şu an *${current ? 'Açık' : 'Kapalı'}*.\nDeğiştirmek için: \`/sesli ac\` veya \`/sesli kapat\``,
            msg.rawMsg
          );
        }
        return true;
      }

      case '/ciz':
      case '/resim':
      case '/draw': {
        if (!args) {
          await this.waClient.sendText(
            msg.chatId,
            '🎨 Görsel üretmek için bir açıklama yazmalısın.\nÖrnek: `/ciz gün batımında İstanbul Boğazı, sinematik`',
            msg.rawMsg
          );
          return true;
        }
        await this.generateAndSendImage(args, msg);
        return true;
      }

      case '/ses':
      case '/tts': {
        if (!args) {
          await this.waClient.sendText(
            msg.chatId,
            '🎙️ Seslendirmemi istediğin metni yaz.\nÖrnek: `/ses Merhaba, ben FenoAI!`',
            msg.rawMsg
          );
          return true;
        }
        await this.generateAndSendSpeech(args, msg);
        return true;
      }

      case '/ara':
      case '/search': {
        if (!args) {
          await this.waClient.sendText(
            msg.chatId,
            '🔍 Ne aramak istersin?\nÖrnek: `/ara Bugün dolar kuru ne kadar?`',
            msg.rawMsg
          );
          return true;
        }
        await this.handleSearchCommand(args, msg);
        return true;
      }

      case '/admin': {
        if (!isAdmin) {
          await this.waClient.sendText(msg.chatId, '🔒 Bu komut sadece bot yöneticilerine açıktır.', msg.rawMsg);
          return true;
        }
        await this._handleAdmin(args, msg);
        return true;
      }

      default:
        return false;
    }
  }

  async generateAndSendImage(prompt, msg) {
    const quota = this.accessControl.checkDailyQuota(msg.senderPhone, 'image');
    if (!quota.allowed) {
      await this.waClient.sendText(
        msg.chatId,
        `⚠️ Günlük görsel üretme kotana ulaştın (${quota.used}/${quota.limit}). Yarın tekrar deneyebilirsin.`,
        msg.rawMsg
      );
      return;
    }

    await this.waClient.setPresence(msg.chatId, 'composing');
    try {
      const result = await this.aiManager.generateImage({ prompt });
      const caption = result.caption
        ? `🎨 ${result.caption}`
        : `🎨 *Görsel Hazır*\n_${prompt}_`;
      await this.waClient.sendImage(msg.chatId, result.buffer, caption, msg.rawMsg);
      this.db.incrementUsage(msg.senderPhone, 'images_count');
      this.memory.recordTurn({
        chatId: msg.chatId,
        senderId: msg.senderPhone,
        senderName: msg.senderName,
        userText: `[GÖRSEL İSTEĞİ] ${prompt}`,
        assistantText: `[GÖRSEL OLUŞTURULDU] ${result.caption || prompt}`,
        mediaType: 'generated_image',
        provider: result.provider,
        model: result.model,
        isGroup: msg.isGroup,
      });
    } catch (error) {
      this.logger.error('Görsel üretimi başarısız', { error: error.message, prompt });
      await this.waClient.sendText(
        msg.chatId,
        `🎨 Görsel oluşturulamadı.\n${formatFriendlyAIError(error)}`,
        msg.rawMsg
      );
    } finally {
      await this.waClient.setPresence(msg.chatId, 'paused');
    }
  }

  async generateAndSendSpeech(text, msg) {
    const quota = this.accessControl.checkDailyQuota(msg.senderPhone, 'tts');
    if (!quota.allowed) {
      await this.waClient.sendText(
        msg.chatId,
        `⚠️ Günlük sesli yanıt (TTS) kotana ulaştın (${quota.used}/${quota.limit}).`,
        msg.rawMsg
      );
      return;
    }

    await this.waClient.setPresence(msg.chatId, 'recording');
    try {
      const audio = await this.aiManager.synthesizeSpeech({ text });
      await this.waClient.sendAudio(msg.chatId, audio.buffer, audio.mimeType, audio.ptt, msg.rawMsg);
      this.db.incrementUsage(msg.senderPhone, 'tts_count');
    } catch (error) {
      this.logger.error('TTS üretimi başarısız', { error: error.message });
      await this.waClient.sendText(
        msg.chatId,
        `🎙️ Sesli yanıt oluşturulamadı.\n${formatFriendlyAIError(error)}`,
        msg.rawMsg
      );
    } finally {
      await this.waClient.setPresence(msg.chatId, 'paused');
    }
  }

  async handleSearchCommand(query, msg) {
    await this.waClient.setPresence(msg.chatId, 'composing');
    try {
      const ctx = this.memory.getContext(msg.chatId);
      const res = await this.aiManager.chat({
        history: ctx.history,
        summary: ctx.summary,
        message: query,
        isGroup: msg.isGroup,
        senderName: msg.senderName,
        forceSearch: true,
      });
      let reply = res.text;
      if (res.sources?.length) {
        const sourceLines = res.sources.map((s) => `• ${s.title}: ${s.uri}`).join('\n');
        reply += `\n\n🌐 *Kaynaklar:*\n${sourceLines}`;
      }
      await this.waClient.sendText(msg.chatId, reply, msg.rawMsg);
      this.db.incrementUsage(msg.senderPhone, 'messages_count');
      this.memory.recordTurn({
        chatId: msg.chatId,
        senderId: msg.senderPhone,
        senderName: msg.senderName,
        userText: `/ara ${query}`,
        assistantText: res.text,
        provider: res.provider,
        model: res.model,
        isGroup: msg.isGroup,
      });
    } catch (error) {
      this.logger.error('Arama komutu hatası', { error: error.message });
      await this.waClient.sendText(msg.chatId, formatFriendlyAIError(error), msg.rawMsg);
    } finally {
      await this.waClient.setPresence(msg.chatId, 'paused');
    }
  }

  async _handleAdmin(args, msg) {
    const parts = args.trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || 'durum').toLowerCase();
    const rest = parts.slice(1).join(' ').trim();

    switch (sub) {
      case 'durum':
      case 'status': {
        const stats = this.db.getStats();
        const memMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
        const activeProvider = this.aiManager.getActiveProviderName();
        const activeModel = this.aiManager.getActiveModelName(activeProvider);
        const text = [
          `📊 *${this.config.botName} Sistem Durumu*`,
          `• Çalışma Süresi: ${formatUptime(process.uptime())}`,
          `• Bellek (RSS): ${memMb} MB`,
          `• Durum: ${this.config.paused ? '⏸️ Duraklatıldı' : '✅ Aktif'}`,
          `• Erişim Modu: ${this.config.accessMode === 'whitelist' ? '🔒 İzin Listesi' : '🌍 Herkese Açık'}`,
          `• AI Sağlayıcı: ${activeProvider} / \`${activeModel}\``,
          `• Google Arama: ${this.config.enableGoogleSearch ? 'Açık' : 'Kapalı'}`,
          `• Bugün: ${stats.today.messages} mesaj, ${stats.today.images} görsel, ${stats.today.tts} ses, ${stats.today.media} medya`,
          `• Toplam: ${stats.totalChats} sohbet (${stats.totalDms} DM, ${stats.totalGroups} Grup), ${stats.totalMessages} mesaj`,
        ].join('\n');
        await this.waClient.sendText(msg.chatId, text, msg.rawMsg);
        return;
      }

      case 'model': {
        if (!rest) {
          const list = this.aiManager
            .getProviderStatuses()
            .map((p) => `• ${p.active ? '✅' : p.configured ? '⚪' : '❌'} *${p.name}*: \`${p.model}\``)
            .join('\n');
          await this.waClient.sendText(
            msg.chatId,
            `⚙️ *AI Sağlayıcıları:*\n${list}\n\nDeğiştirmek için: \`/admin model gemini/gemini-2.5-pro\``,
            msg.rawMsg
          );
          return;
        }
        if (rest.includes('/')) {
          const [prov, ...modelParts] = rest.split('/');
          const providerName = prov.trim().toLowerCase();
          const modelName = modelParts.join('/').trim();
          const keyMap = {
            gemini: 'geminiModel',
            openai: 'openaiModel',
            openrouter: 'openrouterModel',
            anthropic: 'anthropicModel',
          };
          if (!keyMap[providerName] || !modelName) {
            await this.waClient.sendText(
              msg.chatId,
              '❌ Geçersiz format. Örnek: `/admin model gemini/gemini-2.5-flash` veya `openai/gpt-4o-mini`',
              msg.rawMsg
            );
            return;
          }
          this._persistSetting('aiProvider', providerName);
          this._persistSetting(keyMap[providerName], modelName);
          await this.waClient.sendText(
            msg.chatId,
            `✅ Aktif AI güncellendi: *${providerName}* / \`${modelName}\``,
            msg.rawMsg
          );
        } else {
          const active = this.aiManager.getActiveProviderName();
          const keyMap = {
            gemini: 'geminiModel',
            openai: 'openaiModel',
            openrouter: 'openrouterModel',
            anthropic: 'anthropicModel',
          };
          this._persistSetting(keyMap[active] || 'geminiModel', rest);
          await this.waClient.sendText(
            msg.chatId,
            `✅ *${active}* modeli güncellendi: \`${rest}\``,
            msg.rawMsg
          );
        }
        return;
      }

      case 'arama': {
        const on = ['ac', 'aç', 'on', 'true', '1'].includes(rest.toLowerCase());
        this._persistSetting('enableGoogleSearch', on);
        await this.waClient.sendText(
          msg.chatId,
          `🌐 Google Arama desteği *${on ? 'açıldı' : 'kapatıldı'}*.`,
          msg.rawMsg
        );
        return;
      }

      case 'prompt': {
        if (!rest) {
          await this.waClient.sendText(
            msg.chatId,
            `🧠 *Mevcut Sistem Promptu:*\n${this.config.botPrompt.slice(0, 1200)}`,
            msg.rawMsg
          );
          return;
        }
        const nextPrompt = rest.toLowerCase() === 'sifirla' ? DEFAULT_BOT_PROMPT : rest;
        this._persistSetting('botPrompt', nextPrompt);
        await this.waClient.sendText(msg.chatId, '✅ Bot kişilik promptu güncellendi.', msg.rawMsg);
        return;
      }

      case 'engelle':
      case 'ban': {
        const target = rest.toLowerCase() === 'bu' ? msg.chatId : normalizePhone(rest);
        if (!target) {
          await this.waClient.sendText(msg.chatId, 'Kullanım: `/admin engelle 905551234567`', msg.rawMsg);
          return;
        }
        this.db.setAccessRule(target, 'blacklist', 'Admin tarafından engellendi');
        await this.waClient.sendText(msg.chatId, `🚫 \`${target}\` kara listeye eklendi.`, msg.rawMsg);
        return;
      }

      case 'kaldir':
      case 'unban': {
        const target = rest.toLowerCase() === 'bu' ? msg.chatId : normalizePhone(rest) || rest;
        if (!target) {
          await this.waClient.sendText(msg.chatId, 'Kullanım: `/admin kaldir 905551234567`', msg.rawMsg);
          return;
        }
        this.db.removeAccessRule(target);
        await this.waClient.sendText(msg.chatId, `✅ \`${target}\` için erişim kuralı kaldırıldı.`, msg.rawMsg);
        return;
      }

      case 'izin':
      case 'whitelist': {
        const target = rest.toLowerCase() === 'bu' ? msg.chatId : normalizePhone(rest) || rest;
        if (!target) {
          await this.waClient.sendText(msg.chatId, 'Kullanım: `/admin izin 905551234567` veya grup içinde `/admin izin bu`', msg.rawMsg);
          return;
        }
        this.db.setAccessRule(target, 'whitelist', 'Admin tarafından onaylandı');
        await this.waClient.sendText(msg.chatId, `✅ \`${target}\` izin listesine eklendi.`, msg.rawMsg);
        return;
      }

      case 'mod': {
        const mode = ['izinli', 'whitelist'].includes(rest.toLowerCase()) ? 'whitelist' : 'open';
        this._persistSetting('accessMode', mode);
        await this.waClient.sendText(
          msg.chatId,
          `🔐 Erişim modu *${mode === 'whitelist' ? 'İzin Listesi (Whitelist)' : 'Herkese Açık'}* olarak ayarlandı.`,
          msg.rawMsg
        );
        return;
      }

      case 'duraklat':
      case 'pause': {
        this._persistSetting('paused', true);
        await this.waClient.sendText(msg.chatId, '⏸️ Bot bakım moduna alındı (sadece adminlere yanıt verir).', msg.rawMsg);
        return;
      }

      case 'devam':
      case 'resume': {
        this._persistSetting('paused', false);
        await this.waClient.sendText(msg.chatId, '▶️ Bot tekrar aktif edildi.', msg.rawMsg);
        return;
      }

      case 'temizle': {
        const removed = this.mediaService.cleanupExpiredFiles();
        await this.waClient.sendText(msg.chatId, `🧹 Süresi dolmuş ${removed} medya dosyası temizlendi.`, msg.rawMsg);
        return;
      }

      default:
        await this.waClient.sendText(
          msg.chatId,
          '❓ Bilinmeyen admin alt komutu. Yardım için `/yardim` yazın.',
          msg.rawMsg
        );
    }
  }
}
