const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let eventSource = null;
let selectedChatId = null;
let isPaused = false;

function showToast(msg) {
  const toast = $('#toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add('hidden'), 3200);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 401 && url !== '/api/login') {
    showLogin();
    throw new Error('Oturum süresi doldu');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function formatUptime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return `${h}s ${m}d ${s}sn`;
}

function showLogin() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
}

function showApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  connectSSE();
  refreshAll();
}

function updateWhatsAppUI(wa) {
  const status = wa?.status || 'disconnected';
  const pill = $('#sidebar-status');
  pill.textContent = `WhatsApp: ${status}`;
  pill.className = `status-pill ${status}`;

  const badge = $('#wa-badge');
  badge.textContent = status;

  const qrBox = $('#wa-qr-box');
  const connBox = $('#wa-connected-box');
  const pairBanner = $('#wa-pairing-result');

  if (wa?.qrDataUrl && status === 'qr') {
    $('#wa-qr-img').src = wa.qrDataUrl;
    qrBox.classList.remove('hidden');
  } else {
    qrBox.classList.add('hidden');
  }

  if (wa?.pairingCode) {
    pairBanner.textContent = `Eşleştirme Kodu: ${wa.pairingCode}`;
    pairBanner.classList.remove('hidden');
  } else {
    pairBanner.classList.add('hidden');
  }

  if (status === 'connected') {
    connBox.classList.remove('hidden');
    $('#wa-user').textContent = wa.user?.id || '-';
  } else {
    connBox.classList.add('hidden');
  }
}

function renderChart(series = []) {
  const el = $('#activity-chart');
  el.innerHTML = '';
  if (!series.length) {
    el.innerHTML = '<p class="muted">Henüz aktivite verisi yok.</p>';
    return;
  }
  const maxVal = Math.max(1, ...series.map((d) => d.messages || 0));
  for (const day of series) {
    const col = document.createElement('div');
    col.className = 'chart-col';
    const pct = Math.max(4, Math.round(((day.messages || 0) / maxVal) * 100));
    const bar = document.createElement('div');
    bar.className = 'chart-bar';
    bar.style.height = `${pct}%`;
    bar.title = `${day.date_key}: ${day.messages} mesaj, ${day.images} görsel, ${day.tts} ses`;
    const lbl = document.createElement('span');
    lbl.className = 'chart-lbl';
    lbl.textContent = day.date_key.slice(5);
    col.append(bar, lbl);
    el.appendChild(col);
  }
}

async function loadOverview() {
  const data = await api('/api/overview');
  isPaused = Boolean(data.paused);
  $('#toggle-pause-btn').textContent = isPaused ? '▶️ Devam Et' : '⏸️ Duraklat';

  $('#kpi-today-msg').textContent = data.stats.today.messages;
  $('#kpi-total-msg').textContent = `Toplam: ${data.stats.totalMessages}`;
  $('#kpi-chats').textContent = data.stats.totalChats;
  $('#kpi-chats-sub').textContent = `${data.stats.totalDms} DM • ${data.stats.totalGroups} Grup`;
  $('#kpi-images').textContent = data.stats.today.images;
  $('#kpi-images-sub').textContent = `Toplam: ${data.stats.allTime.images}`;
  $('#kpi-tts').textContent = data.stats.today.tts;
  $('#kpi-system').textContent = `RAM: ${data.memoryRssMb} MB`;
  $('#sys-uptime').textContent = formatUptime(data.uptimeSec);

  const activeProv = data.providers.find((p) => p.active);
  $('#sys-provider').textContent = activeProv ? `${activeProv.name} (${activeProv.model})` : '-';

  const chips = $('#provider-chips');
  chips.innerHTML = '';
  for (const p of data.providers) {
    const chip = document.createElement('span');
    chip.className = `chip ${p.active ? 'active' : ''}`;
    chip.textContent = `${p.configured ? '●' : '○'} ${p.name}: ${p.model}`;
    chips.appendChild(chip);
  }

  updateWhatsAppUI(data.whatsapp);
  renderChart(data.stats.dailySeries);
}

async function loadSettings() {
  const { settings } = await api('/api/settings');
  const form = $('#settings-form');
  for (const [key, val] of Object.entries(settings)) {
    const input = form.elements.namedItem(key);
    if (!input) continue;
    if (input.type === 'checkbox') {
      input.checked = Boolean(val);
    } else {
      input.value = val ?? '';
    }
  }
}

async function loadChats() {
  const { chats } = await api('/api/chats');
  const list = $('#chat-list');
  list.innerHTML = '';
  if (!chats.length) {
    list.innerHTML = '<p class="muted">Henüz kaydedilmiş sohbet yok.</p>';
    return;
  }
  for (const chat of chats) {
    const item = document.createElement('div');
    item.className = `chat-item ${chat.chat_id === selectedChatId ? 'active' : ''}`;
    const title = document.createElement('div');
    title.className = 'chat-item-title';
    title.textContent = `${chat.is_group ? '👥 ' : '👤 '}${chat.title || chat.chat_id}`;
    const preview = document.createElement('div');
    preview.className = 'chat-item-preview';
    preview.textContent = chat.last_message || `${chat.message_count} mesaj`;
    item.append(title, preview);
    item.addEventListener('click', () => openChat(chat.chat_id, chat.title || chat.chat_id));
    list.appendChild(item);
  }
}

async function openChat(chatId, label) {
  selectedChatId = chatId;
  $('#chat-detail-title').textContent = label;
  $('#clear-chat-btn').classList.remove('hidden');

  const { state, messages } = await api(`/api/chats/${encodeURIComponent(chatId)}/messages`);
  const summaryBox = $('#chat-summary-box');
  if (state?.summary) {
    summaryBox.textContent = `📝 Hafıza Özeti: ${state.summary}`;
    summaryBox.classList.remove('hidden');
  } else {
    summaryBox.classList.add('hidden');
  }

  const container = $('#chat-messages');
  container.innerHTML = '';
  if (!messages.length) {
    container.innerHTML = '<p class="muted">Bu sohbette mesaj yok.</p>';
    return;
  }
  for (const m of messages) {
    const b = document.createElement('div');
    b.className = `bubble ${m.role === 'assistant' ? 'assistant' : 'user'}`;
    const meta = document.createElement('div');
    meta.className = 'bubble-meta';
    const time = new Date(m.created_at).toLocaleString('tr-TR');
    meta.textContent = `${m.sender_name || m.role} • ${time}${m.model ? ` • ${m.model}` : ''}`;
    const body = document.createElement('div');
    body.textContent = m.content;
    b.append(meta, body);
    container.appendChild(b);
  }
  container.scrollTop = container.scrollHeight;
  loadChats();
}

async function loadAccess() {
  const data = await api('/api/access');
  $('#access-mode-select').value = data.accessMode;
  const list = $('#access-rules-list');
  list.innerHTML = '';
  if (!data.rules.length) {
    list.innerHTML = '<p class="muted">Henüz kara liste veya izin listesi kuralı yok.</p>';
    return;
  }
  for (const rule of data.rules) {
    const row = document.createElement('div');
    row.className = 'rule-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${rule.list_type === 'whitelist' ? '✅' : '🚫'} ${rule.target_id}`;
    const sub = document.createElement('div');
    sub.className = 'muted';
    sub.textContent = rule.reason || rule.list_type;
    info.append(title, sub);

    const del = document.createElement('button');
    del.className = 'btn btn-danger btn-sm';
    del.textContent = 'Sil';
    del.addEventListener('click', async () => {
      await api(`/api/access/${encodeURIComponent(rule.target_id)}`, { method: 'DELETE' });
      showToast('Kural kaldırıldı.');
      loadAccess();
    });
    row.append(info, del);
    list.appendChild(row);
  }
}

function appendLogEntry(entry) {
  if ($('#log-file-select').value) return; // Viewing historical file
  const consoleEl = $('#log-console');
  const line = document.createElement('div');
  line.className = `log-line ${entry.level || 'info'}`;
  const metaStr = entry.meta && Object.keys(entry.meta).length ? ` ${JSON.stringify(entry.meta)}` : '';
  line.textContent = `[${entry.displayTime || ''}] [${(entry.level || 'info').toUpperCase()}] ${entry.message}${metaStr}`;
  consoleEl.appendChild(line);
  while (consoleEl.children.length > 300) {
    consoleEl.removeChild(consoleEl.firstChild);
  }
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

async function loadLogs() {
  const data = await api('/api/logs');
  const select = $('#log-file-select');
  const prev = select.value;
  select.innerHTML = '<option value="">Canlı Akış (SSE)</option>';
  for (const f of data.files) {
    const opt = document.createElement('option');
    opt.value = f;
    opt.textContent = f;
    select.appendChild(opt);
  }
  select.value = prev;

  if (!select.value) {
    const consoleEl = $('#log-console');
    consoleEl.innerHTML = '';
    for (const entry of data.recent) {
      appendLogEntry(entry);
    }
  }
}

function connectSSE() {
  if (eventSource) eventSource.close();
  eventSource = new EventSource('/api/events');
  eventSource.addEventListener('status', (e) => {
    try {
      updateWhatsAppUI(JSON.parse(e.data));
    } catch {}
  });
  eventSource.addEventListener('log', (e) => {
    try {
      appendLogEntry(JSON.parse(e.data));
    } catch {}
  });
}

async function refreshAll() {
  await Promise.all([loadOverview(), loadSettings(), loadChats(), loadAccess(), loadLogs()]);
}

// Event Listeners
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').classList.add('hidden');
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ password: $('#login-password').value }),
    });
    $('#login-password').value = '';
    showApp();
  } catch (err) {
    $('#login-error').textContent = err.message;
    $('#login-error').classList.remove('hidden');
  }
});

$('#logout-btn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

$$('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.nav-item').forEach((b) => b.classList.remove('active'));
    $$('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.tab;
    $(`#tab-${tab}`).classList.add('active');
    $('#page-title').textContent = btn.textContent.replace(/^[^\s]+\s+/, '');
  });
});

$('#refresh-btn').addEventListener('click', () => {
  refreshAll().then(() => showToast('Veriler güncellendi.'));
});

$('#toggle-pause-btn').addEventListener('click', async () => {
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ paused: !isPaused }),
  });
  await loadOverview();
  showToast(isPaused ? 'Bot duraklatıldı.' : 'Bot tekrar aktif.');
});

$('#wa-reconnect-btn').addEventListener('click', async () => {
  await api('/api/whatsapp/reconnect', { method: 'POST', body: JSON.stringify({ resetSession: false }) });
  showToast('Yeniden bağlanılıyor...');
});

$('#wa-reset-btn').addEventListener('click', async () => {
  await api('/api/whatsapp/reconnect', { method: 'POST', body: JSON.stringify({ resetSession: true }) });
  showToast('Oturum sıfırlandı, yeni QR bekleniyor...');
});

$('#wa-logout-btn').addEventListener('click', async () => {
  if (!confirm('WhatsApp oturumunu kapatmak istediğine emin misin?')) return;
  await api('/api/whatsapp/logout', { method: 'POST' });
  showToast('WhatsApp oturumu kapatıldı.');
});

$('#pairing-btn').addEventListener('click', async () => {
  const phone = $('#pairing-phone').value.trim();
  if (!phone) return showToast('Önce telefon numarası girin.');
  try {
    const res = await api('/api/whatsapp/pairing-code', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    });
    showToast(`Eşleştirme Kodu: ${res.code}`);
  } catch (err) {
    showToast(err.message);
  }
});

$('#cleanup-btn').addEventListener('click', async () => {
  const res = await api('/api/maintenance/cleanup', { method: 'POST' });
  showToast(`${res.removed} eski medya dosyası temizlendi.`);
});

$('#clear-chat-btn').addEventListener('click', async () => {
  if (!selectedChatId) return;
  await api(`/api/chats/${encodeURIComponent(selectedChatId)}/history`, { method: 'DELETE' });
  showToast('Sohbet hafızası temizlendi.');
  openChat(selectedChatId, $('#chat-detail-title').textContent);
});

$('#settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const payload = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    payload[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
  await loadOverview();
  showToast('Ayarlar kaydedildi ve anında uygulandı.');
});

$('#access-mode-select').addEventListener('change', async (e) => {
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ accessMode: e.target.value }) });
  showToast('Erişim modu güncellendi.');
});

$('#access-add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/access', {
      method: 'POST',
      body: JSON.stringify({
        targetId: $('#access-target').value,
        listType: $('#access-type').value,
        reason: $('#access-reason').value,
      }),
    });
    $('#access-target').value = '';
    $('#access-reason').value = '';
    showToast('Erişim kuralı eklendi.');
    loadAccess();
  } catch (err) {
    showToast(err.message);
  }
});

$('#log-file-select').addEventListener('change', async (e) => {
  const name = e.target.value;
  if (!name) {
    await loadLogs();
    return;
  }
  const data = await api(`/api/logs/files/${encodeURIComponent(name)}`);
  const consoleEl = $('#log-console');
  consoleEl.innerHTML = '';
  for (const l of data.lines) {
    const div = document.createElement('div');
    div.className = 'log-line info';
    div.textContent = l;
    consoleEl.appendChild(div);
  }
});

// Boot
api('/api/me')
  .then((res) => (res.authenticated ? showApp() : showLogin()))
  .catch(() => showLogin());
