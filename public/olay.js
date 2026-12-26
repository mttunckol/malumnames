'use strict';

/* ================================================================
   HAFTANIN MALUM OLAYI — istemci
   Ziyaretçi görünümü + admin görsel yükleme/seçme
   ================================================================ */

const $ = (sel) => document.querySelector(sel);

const els = {
  weekList: $('#weekList'),
  weekPanel: $('#weekPanel'),
  adminBtn: $('#adminBtn'),
  loginModal: $('#loginModal'),
  loginClose: $('#loginClose'),
  adminPass: $('#adminPass'),
  loginBtn: $('#loginBtn'),
  loginErr: $('#loginErr'),
  toast: $('#toast'),
  lightbox: $('#lightbox'),
  lightboxImg: $('#lightboxImg'),
  lightboxTitle: $('#lightboxTitle'),
  lightboxClose: $('#lightboxClose')
};

const state = { weeks: {}, week: 1, admin: false };
const edit = { week: 1, candidates: [], winner: null };

let toastTimer = null;
function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3000);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function weekData(n) {
  return state.weeks[String(n)] || null;
}

function weekHasImages(d) {
  return Boolean(d && Array.isArray(d.candidates) && d.candidates.some((c) => c.image));
}

/* ---------------------------------------------------------------- */
/* Yükleme                                                           */
/* ---------------------------------------------------------------- */

async function load() {
  try {
    const res = await fetch('/api/olay');
    const data = await res.json();
    state.weeks = data.weeks || {};
  } catch {
    state.weeks = {};
  }

  let first = 0;
  for (let i = 52; i >= 1; i -= 1) {
    if (weekHasImages(state.weeks[String(i)])) { first = i; break; }
  }
  state.week = first;
  render();
  checkAdmin().then(() => render());
}

async function checkAdmin() {
  try {
    const res = await fetch('/api/olay/admin/check');
    const data = await res.json();
    state.admin = Boolean(data.ok);
    els.adminBtn.textContent = state.admin ? '✕ ÇIKIŞ' : '🔒 ADMIN';
  } catch {
    /* yoksay */
  }
}

function render() {
  renderWeekList();
  renderWeekPanel();
}

/* ---------------------------------------------------------------- */
/* Hafta listesi                                                     */
/* ---------------------------------------------------------------- */

function renderWeekList() {
  els.weekList.innerHTML = '';
  for (let i = 1; i <= 52; i += 1) {
    const has = weekHasImages(state.weeks[String(i)]);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'week-btn' +
      (i === state.week ? ' active' : '') +
      (has ? ' has' : '');
    btn.textContent = String(i);

    if (state.admin || has) {
      btn.addEventListener('click', () => {
        state.week = i;
        renderWeekList();
        renderWeekPanel();
      });
    } else {
      btn.classList.add('passive');
      btn.disabled = true;
    }
    els.weekList.appendChild(btn);
  }
}

/* ---------------------------------------------------------------- */
/* Ziyaretçi görünümü                                                */
/* ---------------------------------------------------------------- */

function renderWeekPanel() {
  if (state.admin) renderEditor();
  else renderViewer();
}

function renderViewer() {
  if (!state.week) {
    els.weekPanel.innerHTML = '<p class="empty-note">Henüz giriş yapılmış hafta yok.</p>';
    return;
  }
  const d = weekData(state.week);

  let head = `<div class="week-head"><h2><b>${state.week}.</b> HAFTANIN MALUM OLAYI</h2>`;
  if (d && d.winner !== null && d.winner !== undefined && d.candidates[d.winner] && d.candidates[d.winner].title) {
    head += `<div class="week-sub">Haftanın olayı: ${escapeHtml(d.candidates[d.winner].title)}</div>`;
  }
  head += `</div>`;

  if (!d || !Array.isArray(d.candidates) || d.candidates.length === 0) {
    els.weekPanel.innerHTML = head + `<p class="empty-note">Bu hafta için henüz görsel girilmemiş.</p>`;
    return;
  }

  const items = d.candidates
    .map((c, idx) => ({ c, idx }))
    .filter(({ c }) => c.image);

  if (items.length === 0) {
    els.weekPanel.innerHTML = head + `<p class="empty-note">Bu hafta için henüz görsel girilmemiş.</p>`;
    return;
  }

  let ordered = items;
  if (d.winner !== null && d.winner !== undefined) {
    const winIndex = items.findIndex(({ idx }) => idx === d.winner);
    if (winIndex >= 0) {
      const win = items[winIndex];
      ordered = [win, ...items.filter((_, i) => i !== winIndex)];
    }
  }

  const grid = ordered.map(({ c, idx }) => {
    const isWin = idx === d.winner;
    const src = `/api/olay/img/${encodeURIComponent(c.image)}`;
    const img = `<img src="${src}" alt="${escapeHtml(c.title || '')}">`;
    const ribbon = isWin ? `<span class="ribbon"><b class="star">★</b>HAFTANIN OLAYI</span>` : '';
    const title = c.title ? escapeHtml(c.title) : '&nbsp;';
    return `<div class="card${isWin ? ' winner' : ''}" data-img="${src}" data-title="${escapeHtml(c.title || '')}">${ribbon}<div class="card-img">${img}</div><div class="card-title">${title}</div></div>`;
  }).join('');

  els.weekPanel.innerHTML = head + `<div class="candidate-grid">${grid}</div>`;
}

/* ---------------------------------------------------------------- */
/* Admin editör                                                      */
/* ---------------------------------------------------------------- */

function renderEditor() {
  if (!state.week) state.week = 1;
  const d = weekData(state.week);
  edit.week = state.week;
  edit.candidates = Array.from({ length: 10 }, (_, i) => {
    const c = (d && d.candidates && d.candidates[i]) || {};
    return { title: c.title || '', image: c.image || null };
  });
  edit.winner = (d && typeof d.winner === 'number') ? d.winner : null;

  const slots = edit.candidates.map((c, i) => {
    const img = c.image
      ? `<img src="/api/olay/img/${encodeURIComponent(c.image)}" alt="">`
      : `<span class="ph">📷 FOTOĞRAF YÜKLE</span>`;
    const win = edit.winner === i;
    return `<div class="slot${win ? ' winner' : ''}" data-i="${i}">
      <label class="slot-img"><input type="file" accept="image/*" hidden>${img}</label>
      <input class="slot-title" type="text" maxlength="120" placeholder="Olay başlığı (opsiyonel)" value="${escapeHtml(c.title)}">
      <label class="slot-win"><input type="radio" name="mmWinner" value="${i}"${win ? ' checked' : ''}> ★ HAFTANIN OLAYI</label>
    </div>`;
  }).join('');

  els.weekPanel.innerHTML = `
    <div class="editor-bar">
      <div class="week-head"><h2><b>${state.week}.</b> HAFTANIN MALUM OLAYI</h2></div>
      <div class="edit-actions">
        <button class="btn btn-yellow btn-big" id="saveBtn" type="button">KAYDET</button>
        <button class="btn btn-ghost" id="logoutBtn" type="button">ÇIKIŞ</button>
      </div>
    </div>
    <div class="candidate-grid">${slots}</div>`;

  els.weekPanel.querySelector('#saveBtn').addEventListener('click', saveWeek);
  els.weekPanel.querySelector('#logoutBtn').addEventListener('click', logout);
  els.weekPanel.addEventListener('input', onEditorInput);
  els.weekPanel.addEventListener('change', onEditorChange);
}

function onEditorInput(event) {
  const input = event.target;
  if (!input.classList.contains('slot-title')) return;
  const slot = input.closest('.slot');
  if (!slot) return;
  edit.candidates[Number(slot.dataset.i)].title = input.value;
}

function onEditorChange(event) {
  const target = event.target;

  if (target.matches('input[name="mmWinner"]')) {
    edit.winner = Number(target.value);
    els.weekPanel.querySelectorAll('.slot').forEach((slot) => {
      slot.classList.toggle('winner', Number(slot.dataset.i) === edit.winner);
    });
    return;
  }

  if (target.matches('.slot-img input[type="file"]')) {
    const slot = target.closest('.slot');
    const index = Number(slot.dataset.i);
    const file = target.files && target.files[0];
    if (!file) return;
    fileToDataUrl(file).then((dataUrl) => {
      edit.candidates[index].image = dataUrl;
      const label = slot.querySelector('.slot-img');
      label.querySelectorAll('img, .ph').forEach((n) => n.remove());
      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = '';
      label.insertBefore(img, label.querySelector('input'));
      toast('Fotoğraf yüklendi.');
    }).catch(() => {
      toast('Fotoğraf yüklenemedi.');
    });
  }
}

async function saveWeek() {
  const candidates = edit.candidates.map((c) => ({ title: c.title.trim(), image: c.image }));
  try {
    const res = await fetch('/api/olay/admin/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week: state.week, winner: edit.winner, candidates })
    });
    const data = await res.json();
    if (data.ok) {
      toast('Kaydedildi.');
      try {
        const r2 = await fetch('/api/olay');
        const d2 = await r2.json();
        state.weeks = d2.weeks || {};
      } catch { /* yoksay */ }
      render();
    } else {
      toast(data.error || 'Kaydedilemedi.');
    }
  } catch {
    toast('Sunucuya ulaşılamadı.');
  }
}

/* ---------------------------------------------------------------- */
/* Görsel işleme                                                     */
/* ---------------------------------------------------------------- */

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('Görsel değil.'));
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const MAX = 1000;
        const scale = Math.min(1, MAX / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* ---------------------------------------------------------------- */
/* Resim büyütme (lightbox)                                          */
/* ---------------------------------------------------------------- */

function openLightbox(src, title) {
  els.lightboxImg.src = src;
  els.lightboxTitle.textContent = title || '';
  els.lightbox.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  els.lightbox.classList.add('hidden');
  els.lightboxImg.src = '';
  document.body.style.overflow = '';
}

/* ---------------------------------------------------------------- */
/* Giriş / çıkış                                                     */
/* ---------------------------------------------------------------- */

function openLogin() {
  els.loginModal.classList.remove('hidden');
  els.adminPass.value = '';
  els.loginErr.classList.add('hidden');
  setTimeout(() => els.adminPass.focus(), 50);
}
function closeLogin() {
  els.loginModal.classList.add('hidden');
}

async function doLogin() {
  try {
    const res = await fetch('/api/olay/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: els.adminPass.value })
    });
    const data = await res.json();
    if (data.ok) {
      state.admin = true;
      els.adminBtn.textContent = '✕ ÇIKIŞ';
      closeLogin();
      render();
      toast('Admin girişi başarılı.');
    } else {
      els.loginErr.classList.remove('hidden');
    }
  } catch {
    toast('Sunucuya ulaşılamadı.');
  }
}

async function logout() {
  try {
    await fetch('/api/olay/admin/logout', { method: 'POST' });
  } catch { /* yoksay */ }
  state.admin = false;
  els.adminBtn.textContent = '🔒 ADMIN';
  render();
}

/* ---------------------------------------------------------------- */
/* Başlat                                                            */
/* ---------------------------------------------------------------- */

function bind() {
  els.adminBtn.addEventListener('click', () => {
    if (state.admin) logout();
    else openLogin();
  });
  els.loginClose.addEventListener('click', closeLogin);
  els.loginBtn.addEventListener('click', doLogin);
  els.adminPass.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doLogin();
  });

  els.weekPanel.addEventListener('click', (e) => {
    if (state.admin) return;
    const card = e.target.closest('.card');
    if (!card) return;
    const src = card.getAttribute('data-img');
    if (!src) return;
    openLightbox(src, card.getAttribute('data-title'));
  });

  els.lightboxClose.addEventListener('click', closeLightbox);
  els.lightbox.addEventListener('click', (e) => {
    if (e.target === els.lightbox) closeLightbox();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLogin();
      closeLightbox();
    }
  });
}

bind();
load();
