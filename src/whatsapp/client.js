import fs from 'fs';
import { EventEmitter } from 'events';
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import { extractMessageDetails, formatForWhatsApp, splitWhatsAppMessage } from './format.js';

/**
 * Baileys-based WhatsApp client (zero Chromium/Puppeteer).
 * Supports QR + Pairing Code login, auto-reconnect with exponential backoff,
 * real-time status events for the Web Dashboard, and clean message/media helpers.
 */
export class WhatsAppClient extends EventEmitter {
  constructor(config, logger) {
    super();
    this.config = config;
    this.logger = logger;
    this.sock = null;
    this.status = 'disconnected'; // disconnected | connecting | qr | connected | logged_out
    this.lastQr = null;
    this.lastQrDataUrl = null;
    this.lastPairingCode = null;
    this.connectedUser = null;
    this.reconnectAttempts = 0;
    this._reconnectTimer = null;
    this._stopping = false;
    this._pairingRequested = false;
  }

  _setStatus(status, extra = {}) {
    this.status = status;
    this.emit('status', this.getState());
    if (extra.log !== false) {
      this.logger.info(`WhatsApp durumu: ${status}`, extra);
    }
  }

  getBotJids() {
    const jids = [];
    if (this.sock?.user?.id) jids.push(jidNormalizedUser(this.sock.user.id));
    if (this.sock?.user?.lid) jids.push(jidNormalizedUser(this.sock.user.lid));
    return jids;
  }

  getState() {
    return {
      status: this.status,
      qrDataUrl: this.lastQrDataUrl,
      pairingCode: this.lastPairingCode,
      user: this.connectedUser,
      reconnectAttempts: this.reconnectAttempts,
    };
  }

  async connect() {
    if (this._stopping) return;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }

    fs.mkdirSync(this.config.paths.auth, { recursive: true });
    this._setStatus('connecting');

    try {
      const { state, saveCreds } = await useMultiFileAuthState(this.config.paths.auth);
      let version;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch (err) {
        this.logger.warn('Baileys sürüm kontrolü başarısız oldu, varsayılan sürüm kullanılacak.', {
          error: err.message,
        });
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, this.logger.baileysLogger),
        },
        logger: this.logger.baileysLogger,
        browser: ['FenoAI', 'Chrome', '3.0.0'],
        markOnlineOnConnect: true,
        syncFullHistory: false,
      });

      this.sock = sock;
      this._pairingRequested = false;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this.lastQr = qr;
          this.lastPairingCode = null;
          try {
            this.lastQrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          } catch {
            this.lastQrDataUrl = null;
          }
          this._setStatus('qr', { log: false });
          this.logger.info('Yeni WhatsApp QR kodu üretildi. Terminalden veya Web Panelden tarayın.');
          qrcodeTerminal.generate(qr, { small: true });
          this.emit('qr', { qr, qrDataUrl: this.lastQrDataUrl });

          // Automatically request pairing code if PAIRING_PHONE is set and not registered
          if (this.config.pairingPhone && !state.creds.registered && !this._pairingRequested) {
            this._pairingRequested = true;
            this.requestPairingCode(this.config.pairingPhone).catch((err) => {
              this.logger.error('Pairing code alınamadı', { error: err.message });
            });
          }
        }

        if (connection === 'open') {
          this.reconnectAttempts = 0;
          this.lastQr = null;
          this.lastQrDataUrl = null;
          this.lastPairingCode = null;
          this.connectedUser = {
            id: sock.user?.id ? jidNormalizedUser(sock.user.id) : '',
            name: sock.user?.name || this.config.botName,
          };
          this._setStatus('connected', { user: this.connectedUser.id });
        }

        if (connection === 'close') {
          const statusCode =
            lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut;

          if (this._stopping) {
            this._setStatus('disconnected');
            return;
          }

          if (loggedOut) {
            this.connectedUser = null;
            this.lastQr = null;
            this.lastQrDataUrl = null;
            this._setStatus('logged_out');
            this.logger.warn(
              'WhatsApp oturumu kapatıldı (loggedOut). Yeni oturum için auth klasörü temizlenip yeniden QR üretilebilir.'
            );
            return;
          }

          this.reconnectAttempts += 1;
          const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.min(this.reconnectAttempts - 1, 4)));
          this._setStatus('disconnected', { statusCode, retryInMs: delayMs });
          this._reconnectTimer = setTimeout(() => {
            this.connect().catch((err) => this.logger.error('Yeniden bağlantı hatası', err));
          }, delayMs);
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        const botJids = this.getBotJids();
        for (const rawMsg of messages) {
          if (!rawMsg?.message || rawMsg.key?.fromMe) continue;
          const parsed = extractMessageDetails(rawMsg, botJids);
          if (!parsed) continue;
          this.emit('message', parsed);
        }
      });
    } catch (error) {
      this.logger.error('WhatsApp istemcisi başlatılamadı', error);
      this._setStatus('disconnected');
      this.reconnectAttempts += 1;
      const delayMs = Math.min(30000, 3000 * this.reconnectAttempts);
      this._reconnectTimer = setTimeout(() => this.connect(), delayMs);
    }
  }

  async requestPairingCode(phoneNumber) {
    if (!this.sock) throw new Error('WhatsApp soketi henüz başlatılmadı.');
    const cleaned = String(phoneNumber || '').replace(/[^0-9]/g, '');
    if (cleaned.length < 10) {
      throw new Error('Geçerli bir telefon numarası girin (ülke kodu dahil, örn: 905551234567).');
    }
    const code = await this.sock.requestPairingCode(cleaned);
    this.lastPairingCode = code;
    this.logger.info(`WhatsApp Eşleştirme Kodu (Pairing Code): ${code}`);
    this.emit('status', this.getState());
    return code;
  }

  async reconnect(resetSession = false) {
    try {
      if (this.sock) {
        this.sock.end(new Error('Manual reconnect'));
        this.sock = null;
      }
    } catch {
      // Ignore socket close error
    }
    if (resetSession) {
      fs.rmSync(this.config.paths.auth, { recursive: true, force: true });
      this.connectedUser = null;
    }
    this.reconnectAttempts = 0;
    await this.connect();
  }

  async logout() {
    try {
      if (this.sock) {
        await this.sock.logout();
      }
    } catch {
      // Ignore logout error if already closed
    }
    fs.rmSync(this.config.paths.auth, { recursive: true, force: true });
    this.connectedUser = null;
    this.lastQr = null;
    this.lastQrDataUrl = null;
    this.lastPairingCode = null;
    this._setStatus('logged_out');
  }

  async stop() {
    this._stopping = true;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    try {
      this.sock?.end(undefined);
    } catch {
      // Ignore
    }
  }

  async setPresence(chatId, state) {
    try {
      await this.sock?.sendPresenceUpdate(state, chatId);
    } catch {
      // Non-fatal presence error
    }
  }

  async getGroupTitle(chatId) {
    try {
      const meta = await this.sock?.groupMetadata(chatId);
      return meta?.subject || '';
    } catch {
      return '';
    }
  }

  async sendText(chatId, text, quotedRawMsg = null) {
    if (!this.sock) throw new Error('WhatsApp bağlı değil.');
    const formatted = formatForWhatsApp(text);
    const chunks = splitWhatsAppMessage(formatted);
    for (let i = 0; i < chunks.length; i += 1) {
      const options = i === 0 && quotedRawMsg ? { quoted: quotedRawMsg } : undefined;
      await this.sock.sendMessage(chatId, { text: chunks[i] }, options);
    }
  }

  async sendImage(chatId, buffer, caption = '', quotedRawMsg = null) {
    if (!this.sock) throw new Error('WhatsApp bağlı değil.');
    const options = quotedRawMsg ? { quoted: quotedRawMsg } : undefined;
    await this.sock.sendMessage(
      chatId,
      {
        image: buffer,
        caption: caption ? formatForWhatsApp(caption) : undefined,
      },
      options
    );
  }

  async sendAudio(chatId, buffer, mimeType = 'audio/ogg; codecs=opus', ptt = true, quotedRawMsg = null) {
    if (!this.sock) throw new Error('WhatsApp bağlı değil.');
    const options = quotedRawMsg ? { quoted: quotedRawMsg } : undefined;
    await this.sock.sendMessage(
      chatId,
      {
        audio: buffer,
        mimetype: mimeType,
        ptt,
      },
      options
    );
  }

  async downloadMedia(rawMsg) {
    if (!this.sock) throw new Error('WhatsApp bağlı değil.');
    return downloadMediaMessage(
      rawMsg,
      'buffer',
      {},
      {
        logger: this.logger.baileysLogger,
        reuploadRequest: this.sock.updateMediaMessage,
      }
    );
  }
}
