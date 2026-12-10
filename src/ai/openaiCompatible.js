/**
 * OpenAI & OpenRouter compatible provider using native Node.js fetch (zero extra dependencies).
 */
export class OpenAICompatibleProvider {
  constructor(config, { name = 'openai', baseUrl, getApiKey, getModel, extraHeaders = {} }) {
    this.name = name;
    this.config = config;
    this.baseUrl = baseUrl;
    this.getApiKey = getApiKey;
    this.getModel = getModel;
    this.extraHeaders = extraHeaders;
  }

  isConfigured() {
    const key = this.getApiKey();
    return Boolean(key && key.trim().length > 5);
  }

  async chat({ systemInstruction, history = [], message, model, senderName = '' }) {
    if (!this.isConfigured()) {
      throw new Error(`${this.name.toUpperCase()} API anahtarı tanımlı değil.`);
    }

    const targetModel = model || this.getModel();
    const messages = [{ role: 'system', content: systemInstruction }];

    for (const item of history) {
      if (!item?.content) continue;
      const role = item.role === 'assistant' || item.role === 'model' ? 'assistant' : 'user';
      const content =
        role === 'user' && item.senderName
          ? `[${item.senderName}]: ${item.content}`
          : item.content;
      messages.push({ role, content });
    }

    messages.push({
      role: 'user',
      content: senderName ? `[${senderName}]: ${message}` : message,
    });

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.getApiKey()}`,
        ...this.extraHeaders,
      },
      body: JSON.stringify({
        model: targetModel,
        messages,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`${this.name} HTTP ${response.status}: ${errBody.slice(0, 300)}`);
    }

    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content?.trim();

    return {
      text: text || 'Üzgünüm, bir yanıt üretilemedi.',
      sources: [],
      provider: this.name,
      model: targetModel,
    };
  }

  async generateImage({ prompt, model = 'gpt-image-1' }) {
    if (!this.isConfigured()) {
      throw new Error(`${this.name.toUpperCase()} API anahtarı tanımlı değil.`);
    }

    const response = await fetch(`${this.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.getApiKey()}`,
        ...this.extraHeaders,
      },
      body: JSON.stringify({
        model,
        prompt,
        n: 1,
        size: '1024x1024',
        response_format: 'b64_json',
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`${this.name} görsel üretimi HTTP ${response.status}: ${errBody.slice(0, 300)}`);
    }

    const data = await response.json();
    const b64 = data?.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error('Görsel verisi alınamadı.');
    }

    return {
      buffer: Buffer.from(b64, 'base64'),
      mimeType: 'image/png',
      caption: '',
      provider: this.name,
      model,
    };
  }

  async summarizeConversation({ previousSummary = '', messages = [], model }) {
    const transcript = messages
      .map((m) => `${m.role === 'assistant' ? 'FenoAI' : m.senderName || 'Kullanıcı'}: ${m.content}`)
      .join('\n');

    const prompt = [
      'Aşağıdaki sohbeti gelecekte hatırlanacak önemli bilgilerle birlikte maksimum 6-8 cümlede Türkçe özetle.',
      previousSummary ? `Önceki özet:\n${previousSummary}` : '',
      `Yeni mesajlar:\n${transcript}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await this.chat({
      systemInstruction: 'Sen kısa ve doğru sohbet özetleri çıkaran bir asistansın.',
      history: [],
      message: prompt,
      model,
    });
    return res.text;
  }
}
