import { GeminiProvider } from './gemini.js';
import { OpenAICompatibleProvider } from './openaiCompatible.js';
import { AnthropicProvider } from './anthropic.js';

export function formatFriendlyAIError(error) {
  const msg = String(error?.message || error || '');
  const lower = msg.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('401') || lower.includes('unauthorized')) {
    return '🔑 AI servisi API anahtarı geçersiz veya eksik görünüyor. Lütfen yönetici panelinden veya `.env` dosyasından kontrol edin.';
  }
  if (lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('429')) {
    return '⚠️ AI servisi anlık kullanım kotasına ulaştı. Lütfen kısa bir süre bekleyip tekrar deneyin.';
  }
  if (lower.includes('503') || lower.includes('overloaded') || lower.includes('unavailable')) {
    return '⏳ AI servisi şu anda yoğun. Birkaç saniye sonra tekrar deneyebilirsin.';
  }
  if (lower.includes('safety') || lower.includes('blocked')) {
    return '🛡️ Bu istek güvenlik politikaları nedeniyle işlenemedi. Lütfen farklı bir şekilde ifade et.';
  }
  if (lower.includes('not found') || lower.includes('404')) {
    return '⚙️ Seçili AI modeli bulunamadı. Yönetici `/admin model` komutuyla güncel bir model seçebilir.';
  }
  return '❌ Yanıt üretilirken beklenmeyen bir sorun oluştu. Lütfen biraz sonra tekrar dene.';
}

/**
 * Multi-provider AI orchestrator.
 * Supports switching chat providers at runtime (gemini, openai, openrouter, anthropic)
 * while routing rich multimodal capabilities (vision/PDF/audio/video, image gen, TTS, web search)
 * to the best configured provider.
 */
export class AIManager {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;

    this.providers = {
      gemini: new GeminiProvider(config),
      openai: new OpenAICompatibleProvider(config, {
        name: 'openai',
        baseUrl: config.openaiBaseUrl,
        getApiKey: () => config.openaiApiKey,
        getModel: () => config.openaiModel,
      }),
      openrouter: new OpenAICompatibleProvider(config, {
        name: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        getApiKey: () => config.openrouterApiKey,
        getModel: () => config.openrouterModel,
        extraHeaders: {
          'HTTP-Referer': 'https://github.com/fenokingtr/FenoAI_WhatsAppBOT',
          'X-Title': 'FenoAI WhatsApp Bot',
        },
      }),
      anthropic: new AnthropicProvider(config),
    };
  }

  getActiveProviderName() {
    const requested = this.config.aiProvider || 'gemini';
    if (this.providers[requested]?.isConfigured()) return requested;
    // Fallback to any configured provider
    for (const [name, provider] of Object.entries(this.providers)) {
      if (provider.isConfigured()) return name;
    }
    return requested;
  }

  getActiveModelName(providerName = this.getActiveProviderName()) {
    switch (providerName) {
      case 'openai':
        return this.config.openaiModel;
      case 'openrouter':
        return this.config.openrouterModel;
      case 'anthropic':
        return this.config.anthropicModel;
      case 'gemini':
      default:
        return this.config.geminiModel;
    }
  }

  getProviderStatuses() {
    return Object.entries(this.providers).map(([name, provider]) => ({
      name,
      configured: provider.isConfigured(),
      active: name === this.getActiveProviderName(),
      model: this.getActiveModelName(name),
    }));
  }

  _buildSystemPrompt(summary = '', isGroup = false) {
    const parts = [this.config.botPrompt];
    parts.push(
      '[WHATSAPP FORMATLAMA]: Yanıtlarında kalın yazı için tek yıldız (*kalın*), italik için alt çizgi (_italik_) kullan. Gereksiz markdown başlık (#) kullanma.'
    );
    if (isGroup) {
      parts.push(
        '[GRUP SOHBETİ]: Şu an bir WhatsApp grubundasın. Mesajların başında [İsim]: etiketi olabilir; kime hitap ettiğine dikkat et ve gruba uygun, öz yanıtlar ver.'
      );
    }
    if (summary) {
      parts.push(`[ÖNCEKİ SOHBET ÖZETİ]: ${summary}`);
    }
    return parts.join('\n\n');
  }

  async chat({ history = [], summary = '', message, isGroup = false, senderName = '', forceSearch = false }) {
    const providerName = forceSearch && this.providers.gemini.isConfigured()
      ? 'gemini'
      : this.getActiveProviderName();
    const provider = this.providers[providerName];

    if (!provider || !provider.isConfigured()) {
      throw new Error('Hiçbir AI sağlayıcısı için geçerli API anahtarı yapılandırılmamış.');
    }

    const systemInstruction = this._buildSystemPrompt(summary, isGroup);
    const useSearch = providerName === 'gemini' && (forceSearch || this.config.enableGoogleSearch);

    return provider.chat({
      systemInstruction,
      history,
      message,
      model: this.getActiveModelName(providerName),
      useSearch,
      senderName: isGroup ? senderName : '',
    });
  }

  async analyzeMedia({ buffer, mimeType, fileName, caption = '', history = [], summary = '', isGroup = false, isVoiceNote = false }) {
    if (!this.providers.gemini.isConfigured()) {
      throw new Error('Multimodal medya analizi için GEMINI_API_KEY gereklidir.');
    }
    const systemInstruction = this._buildSystemPrompt(summary, isGroup);
    return this.providers.gemini.analyzeMedia({
      buffer,
      mimeType,
      fileName,
      caption,
      systemInstruction,
      history,
      model: this.config.fileAnalysisModel,
      isVoiceNote,
    });
  }

  async generateImage({ prompt }) {
    if (this.providers.gemini.isConfigured()) {
      return this.providers.gemini.generateImage({
        prompt,
        model: this.config.imageGenerationModel,
      });
    }
    if (this.providers.openai.isConfigured()) {
      return this.providers.openai.generateImage({ prompt });
    }
    throw new Error('Görsel üretimi için GEMINI_API_KEY veya OPENAI_API_KEY gereklidir.');
  }

  async synthesizeSpeech({ text }) {
    if (!this.providers.gemini.isConfigured()) {
      throw new Error('Sesli yanıt (TTS) için GEMINI_API_KEY gereklidir.');
    }
    return this.providers.gemini.synthesizeSpeech({
      text,
      model: this.config.ttsModel,
      voice: this.config.ttsVoice,
    });
  }

  async summarizeConversation({ previousSummary = '', messages = [] }) {
    const providerName = this.getActiveProviderName();
    const provider = this.providers[providerName];
    if (!provider || !provider.isConfigured()) return previousSummary;
    return provider.summarizeConversation({
      previousSummary,
      messages,
      model: this.getActiveModelName(providerName),
    });
  }
}
