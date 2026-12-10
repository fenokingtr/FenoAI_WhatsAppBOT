import { GoogleGenAI } from '@google/genai';
import mammoth from 'mammoth';
import { prepareWhatsAppAudio } from './audio.js';

function isValidKey(key) {
  return Boolean(key && key !== 'Key Buraya' && key !== 'your_gemini_api_key_here');
}

const TEXT_MIME_PREFIXES = ['text/'];
const TEXT_MIMES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
]);

const DOCX_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

function buildContents(history = [], currentParts = []) {
  const contents = [];
  for (const item of history) {
    if (!item?.content) continue;
    const role = item.role === 'assistant' || item.role === 'model' ? 'model' : 'user';
    const text =
      role === 'user' && item.senderName
        ? `[${item.senderName}]: ${item.content}`
        : item.content;
    // Merge consecutive messages with the same role for strict Gemini turn alternation
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }

  const prev = contents[contents.length - 1];
  if (prev && prev.role === 'user') {
    prev.parts.push(...currentParts);
  } else {
    contents.push({ role: 'user', parts: currentParts });
  }
  return contents;
}

function extractGroundingSources(response) {
  try {
    const metadata = response?.candidates?.[0]?.groundingMetadata;
    const chunks = metadata?.groundingChunks || [];
    const seen = new Set();
    const sources = [];
    for (const chunk of chunks) {
      const uri = chunk?.web?.uri;
      const title = chunk?.web?.title;
      if (uri && !seen.has(uri)) {
        seen.add(uri);
        sources.push({ title: title || uri, uri });
      }
      if (sources.length >= 3) break;
    }
    return sources;
  } catch {
    return [];
  }
}

export class GeminiProvider {
  constructor(config) {
    this.name = 'gemini';
    this.config = config;
    this._client = null;
    this._clientKey = '';
  }

  isConfigured() {
    return isValidKey(this.config.geminiApiKey);
  }

  _getClient() {
    if (!this.isConfigured()) {
      throw new Error('GEMINI_API_KEY tanımlı değil.');
    }
    if (!this._client || this._clientKey !== this.config.geminiApiKey) {
      this._clientKey = this.config.geminiApiKey;
      this._client = new GoogleGenAI({ apiKey: this.config.geminiApiKey });
    }
    return this._client;
  }

  async chat({ systemInstruction, history = [], message, model, useSearch = false, senderName = '' }) {
    const ai = this._getClient();
    const targetModel = model || this.config.geminiModel;
    const formattedMessage = senderName ? `[${senderName}]: ${message}` : message;
    const contents = buildContents(history, [{ text: formattedMessage }]);

    const genConfig = {
      systemInstruction,
    };

    // Gemma models do not support googleSearch tool or systemInstruction on some endpoints;
    // enable search only for Gemini models.
    const isGeminiModel = targetModel.toLowerCase().startsWith('gemini');
    if (useSearch && isGeminiModel) {
      genConfig.tools = [{ googleSearch: {} }];
    }

    const response = await ai.models.generateContent({
      model: targetModel,
      contents,
      config: genConfig,
    });

    const text = (response.text || '').trim();
    const sources = useSearch ? extractGroundingSources(response) : [];

    return {
      text: text || 'Üzgünüm, şu anda bir yanıt oluşturamadım.',
      sources,
      provider: this.name,
      model: targetModel,
    };
  }

  async analyzeMedia({
    buffer,
    mimeType,
    fileName,
    caption = '',
    systemInstruction,
    history = [],
    model,
    isVoiceNote = false,
  }) {
    const ai = this._getClient();
    const targetModel = model || this.config.fileAnalysisModel || this.config.geminiModel;
    const normalizedMime = String(mimeType || '').split(';')[0].trim().toLowerCase();

    const parts = [];

    if (DOCX_MIMES.has(normalizedMime) || String(fileName).toLowerCase().endsWith('.docx')) {
      const extracted = await mammoth.extractRawText({ buffer });
      const docText = (extracted.value || '').trim().slice(0, 40000);
      if (!docText) {
        return {
          text: '📄 Gönderilen DOCX belgesinde okunabilir metin bulunamadı.',
          provider: this.name,
          model: targetModel,
        };
      }
      const prompt = caption
        ? `Kullanıcı "${fileName}" adlı DOCX belgesini şu notla gönderdi: "${caption}"\n\nBelge içeriği:\n${docText}`
        : `Kullanıcı "${fileName}" adlı bir DOCX belgesi gönderdi. İçeriğini Türkçe olarak anlaşılır ve öz biçimde özetle:\n\n${docText}`;
      parts.push({ text: prompt });
    } else if (
      TEXT_MIME_PREFIXES.some((p) => normalizedMime.startsWith(p)) ||
      TEXT_MIMES.has(normalizedMime)
    ) {
      const textContent = buffer.toString('utf8').slice(0, 40000);
      const prompt = caption
        ? `Kullanıcı "${fileName}" adlı metin dosyasını şu notla gönderdi: "${caption}"\n\nDosya içeriği:\n${textContent}`
        : `Kullanıcı "${fileName}" adlı bir metin dosyası gönderdi. İçeriğini Türkçe olarak özetle ve önemli noktaları belirt:\n\n${textContent}`;
      parts.push({ text: prompt });
    } else {
      // Native Gemini multimodal inlineData: Images, PDF, Audio/Voice Notes, Video
      let prompt;
      if (isVoiceNote) {
        prompt = caption
          ? `Kullanıcı sesli mesaj (PTT) gönderdi. Mesajı dinleyip doğrudan Türkçe yanıt ver. Ek not: ${caption}`
          : 'Kullanıcı sana bir sesli mesaj (WhatsApp ses kaydı) gönderdi. Söylediklerini dikkatlice dinle ve doğrudan doğal bir sohbet cevabı ver (gerekirse kısaca ne dediğini anladığını hissettir).';
      } else if (normalizedMime.startsWith('image/')) {
        prompt = caption
          ? `Kullanıcı bu görseli şu soru/not ile gönderdi: "${caption}". Görseli inceleyip Türkçe olarak doğrudan yanıt ver.`
          : 'Bu görseli incele ve Türkçe olarak açık, net ve faydalı bir şekilde açıkla. Oyun, uygulama veya hata ekranıysa özellikle belirt.';
      } else if (normalizedMime === 'application/pdf') {
        prompt = caption
          ? `Kullanıcı bu PDF belgesini şu soru/not ile gönderdi: "${caption}". Belgeye dayanarak Türkçe yanıt ver.`
          : 'Bu PDF belgesini incele ve ana başlıkları ile önemli bilgilerini Türkçe olarak özetle.';
      } else if (normalizedMime.startsWith('audio/')) {
        prompt = caption
          ? `Kullanıcı bu ses dosyasını şu notla gönderdi: "${caption}". Sesi analiz edip Türkçe yanıt ver.`
          : 'Bu ses dosyasını dinle, içeriğini Türkçe olarak özetle ve önemli konuşmaları aktar.';
      } else if (normalizedMime.startsWith('video/')) {
        prompt = caption
          ? `Kullanıcı bu videoyu şu notla gönderdi: "${caption}". Videoyu analiz edip Türkçe yanıt ver.`
          : 'Bu videoda neler olduğunu Türkçe olarak kısa ve anlaşılır şekilde açıkla.';
      } else {
        prompt = caption || 'Bu dosyayı inceleyip Türkçe olarak açıkla.';
      }

      parts.push({ text: prompt });
      parts.push({
        inlineData: {
          mimeType: normalizedMime || 'application/octet-stream',
          data: buffer.toString('base64'),
        },
      });
    }

    const contents = buildContents(history, parts);
    const response = await ai.models.generateContent({
      model: targetModel,
      contents,
      config: { systemInstruction },
    });

    return {
      text: (response.text || '').trim() || 'Dosya alındı ancak içerik analizi üretilemedi.',
      provider: this.name,
      model: targetModel,
    };
  }

  async generateImage({ prompt, model }) {
    const ai = this._getClient();
    const targetModel = model || this.config.imageGenerationModel || 'gemini-2.5-flash-image';

    if (targetModel.toLowerCase().startsWith('imagen')) {
      const response = await ai.models.generateImages({
        model: targetModel,
        prompt,
        config: {
          numberOfImages: 1,
          outputMimeType: 'image/png',
        },
      });
      const imageBytes = response?.generatedImages?.[0]?.image?.imageBytes;
      if (!imageBytes) {
        throw new Error('Imagen modeli görsel verisi döndürmedi.');
      }
      return {
        buffer: Buffer.from(imageBytes, 'base64'),
        mimeType: 'image/png',
        caption: '',
        provider: this.name,
        model: targetModel,
      };
    }

    // Gemini native multimodal image generation (e.g. gemini-2.5-flash-image / gemini-2.0-flash-preview-image-generation)
    const response = await ai.models.generateContent({
      model: targetModel,
      contents: `Generate a high-quality, detailed image for the following request: ${prompt}`,
      config: {
        responseModalities: ['IMAGE', 'TEXT'],
      },
    });

    const parts = response?.candidates?.[0]?.content?.parts || [];
    let imageData = null;
    let imageMime = 'image/png';
    const textParts = [];

    for (const part of parts) {
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('image/')) {
        imageData = part.inlineData.data;
        imageMime = part.inlineData.mimeType;
      } else if (part.text) {
        textParts.push(part.text.trim());
      }
    }

    if (!imageData) {
      throw new Error(textParts.join(' ') || 'Model görsel oluşturamadı. Farklı bir açıklama deneyin.');
    }

    return {
      buffer: Buffer.from(imageData, 'base64'),
      mimeType: imageMime,
      caption: textParts.join('\n').trim(),
      provider: this.name,
      model: targetModel,
    };
  }

  async synthesizeSpeech({ text, model, voice }) {
    const ai = this._getClient();
    const targetModel = model || this.config.ttsModel || 'gemini-2.5-flash-preview-tts';
    const targetVoice = voice || this.config.ttsVoice || 'Kore';

    // Keep TTS input reasonable for WhatsApp voice notes
    const cleanText = String(text || '')
      .replace(/[*_`~#]/g, '')
      .trim()
      .slice(0, 1500);

    const response = await ai.models.generateContent({
      model: targetModel,
      contents: [{ role: 'user', parts: [{ text: `Aşağıdaki metni doğal, akıcı ve anlaşılır bir tonla seslendir:\n\n${cleanText}` }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: targetVoice,
            },
          },
        },
      },
    });

    const parts = response?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p.inlineData?.data);
    if (!audioPart) {
      throw new Error('TTS modeli ses verisi döndürmedi.');
    }

    const rawBuffer = Buffer.from(audioPart.inlineData.data, 'base64');
    const prepared = await prepareWhatsAppAudio(rawBuffer, audioPart.inlineData.mimeType);
    return {
      ...prepared,
      provider: this.name,
      model: targetModel,
    };
  }

  async summarizeConversation({ previousSummary = '', messages = [], model }) {
    const ai = this._getClient();
    const targetModel = model || this.config.geminiModel;
    const transcript = messages
      .map((m) => `${m.role === 'assistant' ? 'FenoAI' : m.senderName || 'Kullanıcı'}: ${m.content}`)
      .join('\n');

    const prompt = [
      'Aşağıdaki sohbet geçmişini gelecekteki konuşmalarda hatırlanması gereken önemli bilgilerle (kullanıcının adı, tercihleri, konuşulan konular, açık kalan işler) birlikte kısa ve öz biçimde Türkçe özetle. Maksimum 6-8 cümle olsun.',
      previousSummary ? `Önceki özet:\n${previousSummary}` : '',
      `Yeni mesajlar:\n${transcript}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const response = await ai.models.generateContent({
      model: targetModel,
      contents: prompt,
    });
    return (response.text || '').trim();
  }
}
