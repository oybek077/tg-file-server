const tg = window.Telegram?.WebApp;

if (tg) {
  tg.ready();
  tg.expand();
}

const state = {
  files: [],
  category: 'all',
  q: '',
  activePreviewFile: null,
  storageMode: 'local-disk',
};

const els = {
  userName: document.getElementById('userName'),
  serverStatusText: document.getElementById('serverStatusText'),
  statFiles: document.getElementById('statFiles'),
  statSize: document.getElementById('statSize'),
  statDownloads: document.getElementById('statDownloads'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  uploadProgress: document.getElementById('uploadProgress'),
  uploadFileName: document.getElementById('uploadFileName'),
  uploadPercent: document.getElementById('uploadPercent'),
  progressFill: document.getElementById('progressFill'),
  searchInput: document.getElementById('searchInput'),
  filterChips: document.getElementById('filterChips'),
  fileList: document.getElementById('fileList'),
  emptyState: document.getElementById('emptyState'),
  previewModal: document.getElementById('previewModal'),
  previewTitle: document.getElementById('previewTitle'),
  previewBody: document.getElementById('previewBody'),
  closePreviewBtn: document.getElementById('closePreviewBtn'),
  modalCopyBtn: document.getElementById('modalCopyBtn'),
  modalDownloadBtn: document.getElementById('modalDownloadBtn'),
  toast: document.getElementById('toast'),
};

function getAuthHeaders() {
  const headers = {};
  if (tg?.initData) {
    headers['x-telegram-init-data'] = tg.initData;
  }
  return headers;
}

function haptic(type = 'light') {
  try {
    tg?.HapticFeedback?.impactOccurred(type);
  } catch {
    // ignore outside Telegram
  }
}

let toastTimer;
function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2600);
}

function formatBytes(bytes = 0) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString('uz-UZ', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getExtBadge(filename = '') {
  const parts = filename.split('.');
  if (parts.length < 2) return 'FILE';
  return parts.pop().slice(0, 4).toUpperCase();
}

function initUser() {
  const user = tg?.initDataUnsafe?.user;
  if (user) {
    els.userName.textContent = user.username ? `@${user.username}` : user.first_name;
  } else {
    els.userName.textContent = 'Web Rejim';
  }
}

async function fetchStats() {
  try {
    const res = await fetch('/api/stats', { headers: getAuthHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    els.statFiles.textContent = data.totalFiles;
    els.statSize.textContent = formatBytes(data.totalSize);
    els.statDownloads.textContent = data.totalDownloads;
    state.storageMode = data.storageMode || 'local-disk';
    if (data.storageMode === 'cloudflare-r2') {
      els.serverStatusText.textContent = 'Cloudflare R2 • Faol';
    } else if (data.storageMode === 'telegram-group') {
      els.serverStatusText.textContent = 'Telegram Guruh • Faol';
    } else {
      els.serverStatusText.textContent = data.botConnected ? 'Server + Bot faol' : 'Server faol';
    }
  } catch {
    els.serverStatusText.textContent = 'Aloqa uzildi';
  }
}

async function fetchFiles() {
  const params = new URLSearchParams();
  if (state.category !== 'all') params.set('category', state.category);
  if (state.q.trim()) params.set('q', state.q.trim());

  const res = await fetch(`/api/files?${params.toString()}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      const err = await res.json().catch(() => ({}));
      showToast(err.error || 'Faqat Telegram Mini App orqali kirish mumkin');
      els.serverStatusText.textContent = 'Ruxsat yo‘q';
      return;
    }
    showToast('Fayllarni yuklashda xatolik');
    return;
  }
  const data = await res.json();
  state.files = data.files || [];
  renderFiles();
}

function renderFiles() {
  els.fileList.innerHTML = '';

  if (state.files.length === 0) {
    els.emptyState.classList.remove('hidden');
    return;
  }
  els.emptyState.classList.add('hidden');

  for (const file of state.files) {
    const card = document.createElement('div');
    card.className = 'file-card';

    const thumb = document.createElement('div');
    thumb.className = 'file-thumb';
    if (file.category === 'images') {
      const img = document.createElement('img');
      img.src = `/api/files/${file.id}/preview`;
      img.alt = file.originalName;
      img.loading = 'lazy';
      thumb.appendChild(img);
    } else {
      thumb.textContent = getExtBadge(file.originalName);
    }

    const info = document.createElement('div');
    info.className = 'file-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'file-name';
    nameEl.textContent = file.originalName;
    nameEl.title = file.originalName;
    nameEl.addEventListener('click', () => openPreview(file));

    const meta = document.createElement('div');
    meta.className = 'file-meta';
    meta.innerHTML = `
      <span class="mono">${formatBytes(file.size)}</span>
      <span>•</span>
      <span>${formatDate(file.createdAt)}</span>
      <span>•</span>
      <span>${file.downloads || 0} yuklash</span>
    `;

    info.appendChild(nameEl);
    info.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    // Copy link button
    const copyBtn = document.createElement('button');
    copyBtn.className = 'icon-btn';
    copyBtn.title = 'Havolani nusxalash';
    copyBtn.setAttribute('aria-label', 'Havolani nusxalash');
    copyBtn.innerHTML = `
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
    `;
    copyBtn.addEventListener('click', () => copyShareLink(file.id));

    // Download link
    const dlLink = document.createElement('a');
    dlLink.className = 'icon-btn';
    dlLink.href = `/api/files/${file.id}/download`;
    dlLink.download = file.originalName;
    dlLink.title = 'Yuklab olish';
    dlLink.setAttribute('aria-label', 'Yuklab olish');
    dlLink.innerHTML = `
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <line x1="12" y1="15" x2="12" y2="3"></line>
      </svg>
    `;
    dlLink.addEventListener('click', () => {
      haptic('light');
      setTimeout(fetchStats, 800);
      setTimeout(fetchFiles, 800);
    });

    // Delete button
    const delBtn = document.createElement('button');
    delBtn.className = 'icon-btn danger';
    delBtn.title = "O'chirish";
    delBtn.setAttribute('aria-label', "O'chirish");
    delBtn.innerHTML = `
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
        <path d="M10 11v6"></path>
        <path d="M14 11v6"></path>
      </svg>
    `;
    delBtn.addEventListener('click', () => deleteFile(file));

    actions.appendChild(copyBtn);
    actions.appendChild(dlLink);
    actions.appendChild(delBtn);

    card.appendChild(thumb);
    card.appendChild(info);
    card.appendChild(actions);

    els.fileList.appendChild(card);
  }
}

async function copyShareLink(id) {
  haptic('light');
  const shareUrl = `${window.location.origin}/s/${id}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast('Ulashish havolasi nusxalandi');
  } catch {
    showToast(shareUrl);
  }
}

async function deleteFile(file) {
  const confirmed = window.confirm(`"${file.originalName}" faylini o‘chirishni tasdiqlaysizmi?`);
  if (!confirmed) return;

  haptic('medium');
  const res = await fetch(`/api/files/${file.id}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });

  if (res.ok) {
    showToast("Fayl o'chirildi");
    await Promise.all([fetchFiles(), fetchStats()]);
  } else {
    showToast("O'chirishda xatolik");
  }
}

async function uploadSingleToR2(file, index, total) {
  const presignRes = await fetch('/api/files/presign-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
    }),
  });

  if (!presignRes.ok) {
    const err = await presignRes.json().catch(() => ({}));
    throw new Error(err.error || 'Yuklash havolasini olib bo‘lmadi');
  }

  const { uploadToken, uploadUrl } = await presignRes.json();

  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        els.uploadFileName.textContent =
          total > 1 ? `(${index + 1}/${total}) ${file.name}` : file.name;
        els.uploadPercent.textContent = `${pct}%`;
        els.progressFill.style.width = `${pct}%`;
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`R2 yuklash xatosi (${xhr.status})`));
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Tarmoq xatoligi yuz berdi')));
    xhr.send(file);
  });

  const completeRes = await fetch('/api/files/complete-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ uploadToken }),
  });

  if (!completeRes.ok) {
    throw new Error('Faylni ro‘yxatga saqlashda xatolik');
  }
}

async function uploadFiles(fileList) {
  if (!fileList || fileList.length === 0) return;

  if (state.storageMode === 'cloudflare-r2') {
    els.uploadProgress.classList.remove('hidden');
    try {
      const files = Array.from(fileList);
      for (let i = 0; i < files.length; i++) {
        els.uploadFileName.textContent =
          files.length > 1 ? `(${i + 1}/${files.length}) ${files[i].name}` : files[i].name;
        els.uploadPercent.textContent = '0%';
        els.progressFill.style.width = '0%';
        await uploadSingleToR2(files[i], i, files.length);
      }
      haptic('light');
      showToast('Fayl muvaffaqiyatli yuklandi');
      await Promise.all([fetchFiles(), fetchStats()]);
    } catch (err) {
      showToast(err.message || 'Yuklashda xatolik');
    } finally {
      els.uploadProgress.classList.add('hidden');
      els.fileInput.value = '';
    }
    return;
  }

  const formData = new FormData();
  for (const f of fileList) {
    formData.append('files', f);
  }

  els.uploadProgress.classList.remove('hidden');
  els.uploadFileName.textContent =
    fileList.length === 1 ? fileList[0].name : `${fileList.length} ta fayl yuklanmoqda...`;
  els.uploadPercent.textContent = '0%';
  els.progressFill.style.width = '0%';

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/files/upload');
  if (tg?.initData) {
    xhr.setRequestHeader('x-telegram-init-data', tg.initData);
  }

  xhr.upload.addEventListener('progress', (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      els.uploadPercent.textContent = `${pct}%`;
      els.progressFill.style.width = `${pct}%`;
    }
  });

  xhr.addEventListener('load', async () => {
    els.uploadProgress.classList.add('hidden');
    els.fileInput.value = '';

    if (xhr.status >= 200 && xhr.status < 300) {
      haptic('light');
      showToast('Fayl muvaffaqiyatli yuklandi');
      await Promise.all([fetchFiles(), fetchStats()]);
    } else {
      let msg = 'Yuklashda xatolik';
      try {
        const err = JSON.parse(xhr.responseText);
        if (err.error) msg = err.error;
      } catch {
        // ignore
      }
      showToast(msg);
    }
  });

  xhr.addEventListener('error', () => {
    els.uploadProgress.classList.add('hidden');
    showToast('Tarmoq xatoligi yuz berdi');
  });

  xhr.send(formData);
}

function openPreview(file) {
  state.activePreviewFile = file;
  els.previewTitle.textContent = file.originalName;
  els.modalDownloadBtn.href = `/api/files/${file.id}/download`;
  els.modalDownloadBtn.download = file.originalName;
  els.previewBody.innerHTML = '';

  const previewUrl = `/api/files/${file.id}/preview`;
  if (file.category === 'images') {
    const img = document.createElement('img');
    img.src = previewUrl;
    img.alt = file.originalName;
    els.previewBody.appendChild(img);
  } else if (file.mimeType?.startsWith('video/')) {
    const video = document.createElement('video');
    video.src = previewUrl;
    video.controls = true;
    els.previewBody.appendChild(video);
  } else if (file.mimeType?.startsWith('audio/')) {
    const audio = document.createElement('audio');
    audio.src = previewUrl;
    audio.controls = true;
    els.previewBody.appendChild(audio);
  } else {
    const info = document.createElement('div');
    info.style.textAlign = 'center';
    info.style.color = 'var(--text-muted)';

    const p1 = document.createElement('p');
    p1.style.marginBottom = '6px';
    p1.style.fontWeight = '600';
    p1.style.color = 'var(--text)';
    p1.textContent = `${getExtBadge(file.originalName)} fayl`;

    const p2 = document.createElement('p');
    p2.style.fontSize = '0.85rem';
    p2.textContent = `Hajmi: ${formatBytes(file.size)}`;

    const p3 = document.createElement('p');
    p3.style.fontSize = '0.85rem';
    p3.style.marginTop = '4px';
    p3.textContent = 'Yuklab olish yoki havolani nusxalash tugmasidan foydalaning.';

    info.appendChild(p1);
    info.appendChild(p2);
    info.appendChild(p3);
    els.previewBody.appendChild(info);
  }

  els.previewModal.classList.remove('hidden');
}

function closePreview() {
  els.previewModal.classList.add('hidden');
  els.previewBody.innerHTML = '';
  state.activePreviewFile = null;
}

// Event Listeners
els.dropzone.addEventListener('click', () => els.fileInput.click());
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.fileInput.addEventListener('change', (e) => {
  uploadFiles(e.target.files);
});

els.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.dropzone.classList.add('dragover');
});

els.dropzone.addEventListener('dragleave', () => {
  els.dropzone.classList.remove('dragover');
});

els.dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  els.dropzone.classList.remove('dragover');
  uploadFiles(e.dataTransfer.files);
});

let searchTimer;
els.searchInput.addEventListener('input', (e) => {
  state.q = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(fetchFiles, 200);
});

els.filterChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  haptic('light');
  document.querySelectorAll('.chip').forEach((c) => {
    c.classList.remove('active');
    c.setAttribute('aria-selected', 'false');
  });
  chip.classList.add('active');
  chip.setAttribute('aria-selected', 'true');
  state.category = chip.dataset.category;
  fetchFiles();
});

els.closePreviewBtn.addEventListener('click', closePreview);
els.previewModal.addEventListener('click', (e) => {
  if (e.target === els.previewModal) closePreview();
});
els.modalCopyBtn.addEventListener('click', () => {
  if (state.activePreviewFile) copyShareLink(state.activePreviewFile.id);
});

// Init
initUser();
fetchStats();
fetchFiles();
