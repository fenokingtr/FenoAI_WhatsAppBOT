import fs from 'fs';
import path from 'path';
import mime from 'mime-types';
import { getDateKey } from '../db/database.js';

export const SUPPORTED_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp',
  'pdf', 'txt', 'csv', 'json', 'md', 'docx',
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac',
  'mp4', 'webm', 'mov',
]);

function resolveExtension(mimeType, originalFileName = '') {
  if (originalFileName && originalFileName.includes('.')) {
    const ext = originalFileName.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ext) return ext;
  }
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'audio/ogg') return 'ogg';
  const ext = mime.extension(cleanMime);
  return ext ? ext.toLowerCase() : '';
}

function buildFileName(senderPhone, extension) {
  const now = new Date();
  const datePart = `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`;
  const timePart = `${String(now.getHours()).padStart(2, '0')}.${String(now.getMinutes()).padStart(2, '0')}.${String(now.getSeconds()).padStart(2, '0')}`;
  const rand = Math.random().toString(36).slice(2, 6);
  const safeSender = String(senderPhone || 'unknown').replace(/[^0-9a-zA-Z]/g, '');
  return `${datePart}_${timePart}_${safeSender}_${rand}.${extension}`;
}

/**
 * Single-download media service with size enforcement, organized storage, and automatic retention cleanup.
 */
export class MediaService {
  constructor(config, db, logger) {
    this.config = config;
    this.db = db;
    this.logger = logger;
    this._cleanupTimer = null;
    fs.mkdirSync(config.paths.uploads, { recursive: true });
  }

  startCleanupSchedule() {
    this.cleanupExpiredFiles();
    // Run cleanup every 6 hours
    this._cleanupTimer = setInterval(() => this.cleanupExpiredFiles(), 6 * 60 * 60 * 1000);
    this._cleanupTimer.unref?.();
  }

  stopCleanupSchedule() {
    if (this._cleanupTimer) {
      clearInterval(this._cleanupTimer);
      this._cleanupTimer = null;
    }
  }

  cleanupExpiredFiles() {
    const days = this.config.mediaRetentionDays;
    if (!days || days <= 0) return 0;

    const olderThanMs = days * 24 * 60 * 60 * 1000;
    const expired = this.db.getExpiredMediaFiles(olderThanMs);
    let removed = 0;

    for (const file of expired) {
      try {
        if (file.file_path && fs.existsSync(file.file_path)) {
          fs.unlinkSync(file.file_path);
        }
        this.db.deleteMediaFileRecord(file.id);
        removed += 1;
      } catch (err) {
        this.logger.warn('Eski medya dosyası silinemedi', { file: file.file_name, error: err.message });
      }
    }

    if (removed > 0) {
      this.logger.info(`Süresi dolmuş ${removed} medya dosyası otomatik temizlendi.`);
    }
    return removed;
  }

  /**
   * Downloads media once, validates extension & size limit, and optionally persists it under uploads/YYYY-MM-DD/.
   */
  async ingestMedia(msg, downloadFn) {
    const maxBytes = this.config.maxMediaSizeMb * 1024 * 1024;
    if (msg.fileLength && msg.fileLength > maxBytes) {
      return {
        ok: false,
        error: `⚠️ Dosya boyutu çok büyük (maksimum ${this.config.maxMediaSizeMb} MB destekleniyor).`,
      };
    }

    const extension = resolveExtension(msg.mimeType, msg.fileName);
    if (!extension || !SUPPORTED_EXTENSIONS.has(extension)) {
      return {
        ok: false,
        error:
          '❌ Bu dosya türü desteklenmiyor.\n\n*Desteklenen formatlar:*\n🖼️ Resim: PNG, JPG, GIF, WEBP\n📄 Belge: PDF, DOCX, TXT, CSV, JSON, MD\n🎵 Ses: MP3, WAV, OGG, M4A (ve WhatsApp sesli mesaj)\n🎬 Video: MP4, WEBM',
      };
    }

    const buffer = await downloadFn(msg.rawMsg);
    if (!buffer || buffer.length === 0) {
      return { ok: false, error: '❌ Medya dosyası indirilemedi. Lütfen tekrar gönderin.' };
    }

    if (buffer.length > maxBytes) {
      return {
        ok: false,
        error: `⚠️ İndirilen dosya ${this.config.maxMediaSizeMb} MB sınırını aşıyor.`,
      };
    }

    const fileName = msg.fileName || buildFileName(msg.senderPhone, extension);
    let savedPath = '';

    if (this.config.keepUploadedFiles) {
      const dayDir = path.join(this.config.paths.uploads, getDateKey());
      fs.mkdirSync(dayDir, { recursive: true });
      const diskName = buildFileName(msg.senderPhone, extension);
      savedPath = path.join(dayDir, diskName);
      fs.writeFileSync(savedPath, buffer);

      this.db.recordMediaFile({
        chatId: msg.chatId,
        senderId: msg.senderPhone,
        fileName: diskName,
        filePath: savedPath,
        mimeType: msg.mimeType,
        sizeBytes: buffer.length,
      });
    }

    return {
      ok: true,
      buffer,
      mimeType: msg.mimeType,
      extension,
      fileName,
      savedPath,
      sizeBytes: buffer.length,
    };
  }
}
