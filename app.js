/* VDV - offline local document vault */
(() => {
  'use strict';

  // -------------------- Constants --------------------
  const DB_NAME = 'vdv-db';
  const LEGACY_DB_NAME = 'doc-vault-db'; // migrated into VDV on first launch; kept for compatibility
  const DB_VERSION = 3;
  const STORE_ITEMS = 'items';
  const STORE_FILES = 'files';
  const STORE_HIDDEN_ITEMS = 'hidden_items';
  const STORE_HIDDEN_FILES = 'hidden_files';
  const STORE_HIDDEN_META = 'hidden_meta';
  const STORE_VERSIONS = 'versions';
  const STORE_ACTIVITY = 'activity';
  const ROOT_FOLDER_ID = 'root';
  const HIDDEN_ROOT_ID = 'hidden-root';
  const HIDDEN_CONFIG_ID = 'config';
  const HIDDEN_VERIFIER_TEXT = 'vdv-hidden-folder-v1';
  const LEGACY_HIDDEN_VERIFIER_TEXT = 'doc-vault-hidden-folder-v1'; // accepted so existing hidden passwords still unlock
  const HIDDEN_KDF_ITERATIONS = 250000;
  const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
  const LAYOUT_BREAKPOINT = 768; // px: < 768 => phone, >= 768 => tablet/desktop

  const TEXT_EXTS = new Set(['txt','md','markdown','csv','json','xml','html','htm','css','js','ts','tsx','jsx','py','java','c','cpp','h','hpp','log','yml','yaml','ini','conf','rtf']);
  const IMAGE_EXTS = new Set(['png','jpg','jpeg','gif','webp','bmp','svg','avif','heic']);
  const PDF_EXTS = new Set(['pdf']);

  // -------------------- State --------------------
  const state = {
    layout: 'compact', // compact (phone) | regular (tablet/desktop)
    location: 'vault', // vault | files | folders | recents | favorites | hidden | trash | device
    currentFolderId: ROOT_FOLDER_ID,
    viewMode: localStorage.getItem('dv_viewMode') || 'list', // list | grid
    sortBy: localStorage.getItem('dv_sortBy') || 'name', // name | date | size | type
    sortDir: localStorage.getItem('dv_sortDir') || 'asc',
    filters: { type: 'all', favoritesOnly: false, tag: '', date: 'all', owner: 'all', location: 'all' },
    search: '',
    selecting: false,
    selectedIds: new Set(),
    itemsById: new Map(),
    hidden: {
      unlocked: false,
      hasPassword: false,
      config: null,
      key: null,
      currentFolderId: HIDDEN_ROOT_ID,
    },
    device: {
      entries: [],
      folderName: '',
      scanning: false,
      supportedOnly: true,
      lastScanAt: 0,
    },
    currentItems: [],
    viewer: { itemId: null, mode: 'view', dirty: false, originalText: '', objectUrl: null, saveTimer: null, findOpen: false, mdView: 'preview' },
    sidebarOpen: false,
    mobileTab: 'device',
  };

  // -------------------- OCR state --------------------
  const OCR_STATE = {
    worker: null,
    workerLang: null,
    initPromise: null,
    busy: false,
    cancelRequested: false,
    panelOpen: false,
    pdfDoc: null,
    pdfLoadingTask: null,
    pdfSourceId: null,
    lastPages: [],
  };

  function ocrVendorUrl(path) {
    return new URL(path, window.location.href).href;
  }

  function setVdvStage(stage) {
    try {
      if (stage) sessionStorage.setItem('vdv_pdf_stage', stage);
      else sessionStorage.removeItem('vdv_pdf_stage');
    } catch {}
  }

  function ocrVendorsAvailable() {
    return typeof window.Tesseract?.createWorker === 'function' && typeof window.pdfjsLib?.getDocument === 'function';
  }

  function ocrRequiresLocalServer() {
    return window.location.protocol === 'file:';
  }

  // -------------------- Elements --------------------
  const $ = (id) => document.getElementById(id);
  const appEl = $('app');
  const sidebar = $('sidebar');
  const sidebarToggleBtn = $('sidebarToggleBtn');
  const sidebarCloseBtn = $('sidebarCloseBtn');
  const backBtn = $('backBtn');
  const topbarTitle = $('topbarTitle');
  const topbarSubtitle = $('topbarSubtitle');
  const searchWrap = $('searchWrap');
  const searchInput = $('searchInput');
  const viewToggleBtn = $('viewToggleBtn');
  const sortBtn = $('sortBtn');
  const selectBtn = $('selectBtn');
  const newFolderBtn = $('newFolderBtn');
  const newTextBtn = $('newTextBtn');
  const hiddenChangeBtn = $('hiddenChangeBtn');
  const hiddenLockBtn = $('hiddenLockBtn');
  const hiddenLockedPane = $('hiddenLockedPane');
  const hiddenLockedTitle = $('hiddenLockedTitle');
  const hiddenLockedMsg = $('hiddenLockedMsg');
  const hiddenPrimaryBtn = $('hiddenPrimaryBtn');
  const hiddenError = $('hiddenError');
  const importBtn = $('importBtn');
  const fileInput = $('fileInput');
  const backupBtn = $('backupBtn');
  const restoreBtn = $('restoreBtn');
  const restoreInput = $('restoreInput');
  const selectionBar = $('selectionBar');
  const selectionCount = $('selectionCount');
  const selectAllBtn = $('selectAllBtn');
  const bulkExportBtn = $('bulkExportBtn');
  const bulkDeleteBtn = $('bulkDeleteBtn');
  const cancelSelectBtn = $('cancelSelectBtn');
  const contentArea = $('contentArea');
  const dropOverlay = $('dropOverlay');
  const itemsContainer = $('itemsContainer');
  const emptyState = $('emptyState');
  const emptyTitle = $('emptyTitle');
  const emptySub = $('emptySub');
  const emptyImportBtn = $('emptyImportBtn');
  const emptyNewFolderBtn = $('emptyNewFolderBtn');
  const deviceScanBtn = $('deviceScanBtn');
  const devicePickFilesBtn = $('devicePickFilesBtn');
  const settingsPane = $('settingsPane');
  const sidebarNewFolderBtn = $('sidebarNewFolderBtn');
  const sidebarNewFileBtn = $('sidebarNewFileBtn');
  const sidebarMoveBtn = $('sidebarMoveBtn');
  const sidebarFavoriteBtn = $('sidebarFavoriteBtn');
  const sidebarTagBtn = $('sidebarTagBtn');
  const sidebarUndoBtn = $('sidebarUndoBtn');
  const sidebarRedoBtn = $('sidebarRedoBtn');
  const sidebarActivityBtn = $('sidebarActivityBtn');
  const sidebarSortDirBtn = $('sidebarSortDirBtn');
  const sidebarSortDirLabel = $('sidebarSortDirLabel');
  const sidebarStorageText = $('sidebarStorageText');
  const filterType = $('filterType');
  const filterDate = $('filterDate');
  const filterTag = $('filterTag');
  const filterOwner = $('filterOwner');
  const filterLocation = $('filterLocation');
  const filterFav = $('filterFav');
  const clearFiltersBtn = $('clearFiltersBtn');
  const mobileNav = $('mobileNav');
  const contextMenu = $('contextMenu');
  const modalOverlay = $('modalOverlay');
  const modalTitle = $('modalTitle');
  const modalBody = $('modalBody');
  const modalActions = $('modalActions');
  const modalCloseBtn = $('modalCloseBtn');
  const viewerOverlay = $('viewerOverlay');
  const viewerRoot = $('viewerRoot');
  const viewerTopbar = $('viewerTopbar');
  const viewerBackBtn = $('viewerBackBtn');
  const viewerTitle = $('viewerTitle');
  const viewerSub = $('viewerSub');
  const viewerDownloadBtn = $('viewerDownloadBtn');
  const viewerEditToggleBtn = $('viewerEditToggleBtn');
  const viewerSaveBtn = $('viewerSaveBtn');
  const viewerOcrBtn = $('viewerOcrBtn');
  const viewerTextToolbar = $('viewerTextToolbar');
  const ocrPanel = $('ocrPanel');
  const ocrCloseBtn = $('ocrCloseBtn');
  const ocrLangSelect = $('ocrLangSelect');
  const ocrPageRangeField = $('ocrPageRangeField');
  const ocrPageStart = $('ocrPageStart');
  const ocrPageEnd = $('ocrPageEnd');
  const ocrRunBtn = $('ocrRunBtn');
  const ocrCancelBtn = $('ocrCancelBtn');
  const ocrProgressWrap = $('ocrProgressWrap');
  const ocrProgressFill = $('ocrProgressFill');
  const ocrProgressText = $('ocrProgressText');
  const ocrStatus = $('ocrStatus');
  const ocrPageSelect = $('ocrPageSelect');
  const ocrCopyBtn = $('ocrCopyBtn');
  const ocrCopyAllBtn = $('ocrCopyAllBtn');
  const ocrSaveTxtBtn = $('ocrSaveTxtBtn');
  const ocrClearBtn = $('ocrClearBtn');
  const ocrResult = $('ocrResult');
  const viewerFindBtn = $('viewerFindBtn');
  const viewerFindBar = $('viewerFindBar');
  const findInput = $('findInput');
  const replaceInput = $('replaceInput');
  const findPrevBtn = $('findPrevBtn');
  const findNextBtn = $('findNextBtn');
  const replaceBtn = $('replaceBtn');
  const replaceAllBtn = $('replaceAllBtn');
  const closeFindBtn = $('closeFindBtn');
  const findMeta = $('findMeta');
  const viewerToolbarLeft = $('viewerToolbarLeft');
  const viewerStatus = $('viewerStatus');
  const viewerBody = $('viewerBody');
  const toastContainer = $('toastContainer');

  // Sidebar overlay backdrop (mobile)
  const sidebarBackdrop = document.createElement('div');
  sidebarBackdrop.className = 'sidebar-overlay-backdrop';
  document.body.appendChild(sidebarBackdrop);

  // -------------------- Utilities --------------------
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }
  function now() { return Date.now(); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function normalizeName(name) { return String(name || '').trim().replace(/\s+/g, ' '); }
  function getExt(name) {
    const idx = String(name || '').lastIndexOf('.');
    if (idx <= 0 || idx === name.length - 1) return '';
    return name.slice(idx + 1).toLowerCase();
  }
  function getBaseName(name) {
    const n = String(name || '');
    const idx = n.lastIndexOf('.');
    return idx > 0 ? n.slice(0, idx) : n;
  }
  function isTextLike(item) {
    if (!item || item.kind !== 'file') return false;
    const ext = getExt(item.name);
    const mime = (item.mime || '').toLowerCase();
    return mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'application/javascript' || mime === 'application/x-yaml' || TEXT_EXTS.has(ext);
  }
  function isImageLike(item) {
    if (!item || item.kind !== 'file') return false;
    const ext = getExt(item.name);
    const mime = (item.mime || '').toLowerCase();
    return mime.startsWith('image/') || IMAGE_EXTS.has(ext);
  }
  function isPdfLike(item) {
    if (!item || item.kind !== 'file') return false;
    const ext = getExt(item.name);
    const mime = (item.mime || '').toLowerCase();
    return mime === 'application/pdf' || PDF_EXTS.has(ext);
  }
  function isOfficeLike(item) {
    if (!item || item.kind !== 'file') return false;
    const ext = getExt(item.name);
    return ['docx','odt','rtf','xlsx','ods','pptx','odp'].includes(ext);
  }
  function isMarkdownFile(item) {
    if (!item || item.kind !== 'file') return false;
    const ext = getExt(item.name);
    const mime = (item.mime || '').toLowerCase();
    return ext === 'md' || ext === 'markdown' || mime === 'text/markdown';
  }

  function renderMarkdownToHtml(markdown) {
    const src = String(markdown || '').replace(/\r\n?/g, '\n');
    const codeBlocks = [];
    const s = src.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const i = codeBlocks.push({ lang: String(lang || ''), code: String(code || '') }) - 1;
      return `\n%%CODEBLOCK_${i}%%\n`;
    });

    const inline = (text) => {
      let t = escapeHtml(String(text));
      const codes = [];
      t = t.replace(/`([^`]+)`/g, (_, c) => {
        const i = codes.push(c) - 1;
        return `%%INLINECODE_${i}%%`;
      });
      t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
        const safeUrl = escapeHtml(url);
        return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      });
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');
      t = t.replace(/(^|[^\*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
      t = t.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>');
      t = t.replace(/%%INLINECODE_(\d+)%%/g, (_, i) => `<code>${codes[Number(i)] ?? ''}</code>`);
      return t;
    };

    const lines = s.split('\n');
    const out = [];
    let para = [];
    let listType = null;
    const flushPara = () => {
      if (!para.length) return;
      out.push(`<p>${inline(para.join(' ').trim())}</p>`);
      para = [];
    };
    const closeList = () => {
      if (listType) { out.push(`</${listType}>`); listType = null; }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const codeMatch = trimmed.match(/^%%CODEBLOCK_(\d+)%%$/);
      if (codeMatch) {
        flushPara(); closeList();
        const block = codeBlocks[Number(codeMatch[1])];
        const langClass = block && block.lang ? ` class="language-${escapeHtml(block.lang)}"` : '';
        out.push(`<pre><code${langClass}>${escapeHtml(block ? block.code.replace(/\n$/, '') : '')}</code></pre>`);
        continue;
      }
      if (!trimmed) { flushPara(); closeList(); continue; }

      const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushPara(); closeList();
        const level = heading[1].length;
        out.push(`<h${level}>${inline(heading[2].trim())}</h${level}>`);
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushPara(); closeList(); out.push('<hr />'); continue;
      }
      const quote = line.match(/^\s*>\s?(.*)$/);
      if (quote) {
        flushPara(); closeList();
        out.push(`<blockquote><p>${inline(quote[1])}</p></blockquote>`);
        continue;
      }
      const ul = trimmed.match(/^[-*+]\s+(.*)$/);
      const ol = trimmed.match(/^\d+\.\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        const nextType = ul ? 'ul' : 'ol';
        if (listType && listType !== nextType) closeList();
        if (!listType) { listType = nextType; out.push(`<${listType}>`); }
        out.push(`<li>${inline((ul ? ul[1] : ol[1]).trim())}</li>`);
        continue;
      }
      closeList();
      para.push(trimmed);
    }
    flushPara(); closeList();
    return out.join('\n') || '<p class="modal-message">This document is empty.</p>';
  }
  function formatBytes(bytes) {
    const b = Number(bytes || 0);
    if (b === 0) return '0 B';
    const k = 1024;
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(k)));
    const val = b / Math.pow(k, i);
    return (val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(val >= 10 ? 1 : 1)) + ' ' + units[i];
  }
  function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
  }
  function formatDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function iconSvg(kind) {
    // Simple icons (inline)
    if (kind === 'folder') return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h2.1c.5 0 .98.2 1.33.55l.72.72c.35.35.83.55 1.33.55H17.5A2.5 2.5 0 0 1 20 9.32V16.5A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-9Z"/></svg>';
    if (kind === 'image') return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="9" cy="9" r="1.2"/><path d="m20 16-4.5-4.5L6 21"/></svg>';
    if (kind === 'pdf') return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5M8 14h2.5M8 17h4"/></svg>';
    if (kind === 'text') return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>';
    return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5"/></svg>';
  }
  function fileKind(item) {
    if (!item) return 'doc';
    if (item.kind === 'folder') return 'folder';
    if (isImageLike(item)) return 'image';
    if (isPdfLike(item)) return 'pdf';
    if (isTextLike(item)) return 'text';
    return 'doc';
  }
  function displayTypeLabel(item) {
    if (item.kind === 'folder') return 'Folder';
    const ext = getExt(item.name);
    if (ext) return ext.toUpperCase();
    if (item.mime) return item.mime.split('/').pop().toUpperCase();
    return 'File';
  }
  function isEditableTextFile(item) {
    return isTextLike(item) && !isPdfLike(item);
  }

  function toast(message, opts = {}) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = message;
    toastContainer.appendChild(t);
    const ms = opts.duration || 2400;
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transform = 'translateY(6px)';
      t.style.transition = 'opacity 180ms ease, transform 180ms ease';
      setTimeout(() => t.remove(), 200);
    }, ms);
  }
  function debounce(fn, ms) {
    let t = null;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  // -------------------- Hidden folder crypto (Phase 4) --------------------
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  function cryptoAvailable() {
    return !!(window.crypto && crypto.subtle && crypto.getRandomValues);
  }
  function requireCrypto() {
    if (!cryptoAvailable()) {
      throw new Error('This browser cannot encrypt the hidden folder. Use a recent browser on localhost or HTTPS.');
    }
  }
  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < arr.length; i += chunk) {
      binary += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  function base64ToBytes(value) {
    const binary = atob(String(value || ''));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  async function blobToBase64(blob) {
    const buffer = await blob.arrayBuffer();
    return bytesToBase64(new Uint8Array(buffer));
  }
  function base64ToBlob(b64, mime) {
    return new Blob([base64ToBytes(b64)], { type: mime || 'application/octet-stream' });
  }
  async function deriveHiddenKey(password, saltBytes, iterations) {
    requireCrypto();
    const material = await crypto.subtle.importKey(
      'raw',
      textEncoder.encode(String(password || '')),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: iterations || HIDDEN_KDF_ITERATIONS, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }
  async function hiddenEncryptBytes(key, bytes) {
    requireCrypto();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
    return { iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(encrypted)) };
  }
  async function hiddenDecryptBytes(key, envelope) {
    requireCrypto();
    const iv = base64ToBytes(envelope.iv);
    const data = base64ToBytes(envelope.data);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new Uint8Array(decrypted);
  }
  async function hiddenEncryptJson(key, value) {
    const enc = await hiddenEncryptBytes(key, textEncoder.encode(JSON.stringify(value)));
    return { v: 1, iv: enc.iv, data: enc.data };
  }
  async function hiddenDecryptJson(key, envelope) {
    const bytes = await hiddenDecryptBytes(key, envelope);
    return JSON.parse(textDecoder.decode(bytes));
  }
  async function hiddenEncryptBlob(key, blob, meta = {}) {
    const buffer = await blob.arrayBuffer();
    const enc = await hiddenEncryptBytes(key, new Uint8Array(buffer));
    return {
      v: 1,
      iv: enc.iv,
      data: enc.data,
      mime: meta.mime || blob.type || 'application/octet-stream',
      size: meta.size ?? blob.size ?? 0,
    };
  }
  async function hiddenDecryptBlob(key, envelope) {
    const bytes = await hiddenDecryptBytes(key, envelope);
    return new Blob([bytes], { type: envelope.mime || 'application/octet-stream' });
  }
  function isHiddenItem(item) {
    return !!item && item.hidden === true;
  }
  function isHiddenId(id) {
    if (id === HIDDEN_ROOT_ID) return true;
    const it = state.itemsById.get(id);
    return !!it && it.hidden === true;
  }
  function removeHiddenItemsFromIndex() {
    for (const [id, it] of Array.from(state.itemsById.entries())) {
      if (it.hidden) state.itemsById.delete(id);
    }
  }
  async function indexHiddenItems(items) {
    for (const it of items || []) {
      it.hidden = true;
      state.itemsById.set(it.id, it);
    }
    const fixes = [];
    for (const it of items || []) {
      if (it.parentId !== HIDDEN_ROOT_ID && !getItem(it.parentId)) {
        it.parentId = HIDDEN_ROOT_ID;
        it.updatedAt = now();
        fixes.push(it);
      }
    }
    if (fixes.length) await dbPutItems(fixes);
  }
  function hiddenItemsInIndex() {
    return allItems().filter(it => it.hidden);
  }
  function isHiddenBlobId(blobId) {
    if (!blobId) return false;
    for (const it of state.itemsById.values()) {
      if (it.hidden && it.blobId === blobId) return true;
    }
    return false;
  }
  function requireHiddenKey() {
    if (!state.hidden.unlocked || !state.hidden.key) {
      throw new Error('Hidden folder is locked');
    }
    return state.hidden.key;
  }

  async function loadHiddenConfigState() {
    const cfg = await dbGetHiddenConfig();
    state.hidden.config = cfg || null;
    state.hidden.hasPassword = !!cfg;
    state.hidden.unlocked = false;
    state.hidden.key = null;
    removeHiddenItemsFromIndex();
  }

  async function setupHiddenPassword(password) {
    requireCrypto();
    const pw = String(password || '');
    if (!pw) throw new Error('Password cannot be empty');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveHiddenKey(pw, salt, HIDDEN_KDF_ITERATIONS);
    const verifier = await hiddenEncryptBytes(key, textEncoder.encode(HIDDEN_VERIFIER_TEXT));
    const cfg = {
      id: HIDDEN_CONFIG_ID,
      version: 1,
      kdf: 'PBKDF2',
      hash: 'SHA-256',
      iterations: HIDDEN_KDF_ITERATIONS,
      salt: bytesToBase64(salt),
      verifierIv: verifier.iv,
      verifierData: verifier.data,
      createdAt: now(),
      updatedAt: now(),
    };
    await dbPutHiddenConfig(cfg);
    state.hidden.config = cfg;
    state.hidden.hasPassword = true;
    state.hidden.key = key;
    state.hidden.unlocked = true;
    removeHiddenItemsFromIndex();
    return true;
  }

  async function verifyHiddenPassword(password, cfg = state.hidden.config) {
    requireCrypto();
    if (!cfg) throw new Error('No hidden folder password has been set');
    const key = await deriveHiddenKey(password, base64ToBytes(cfg.salt), cfg.iterations || HIDDEN_KDF_ITERATIONS);
    try {
      const plain = await hiddenDecryptBytes(key, { iv: cfg.verifierIv, data: cfg.verifierData });
      const verified = textDecoder.decode(plain);
      if (verified !== HIDDEN_VERIFIER_TEXT && verified !== LEGACY_HIDDEN_VERIFIER_TEXT) throw new Error('mismatch');
    } catch {
      throw new Error('Incorrect password');
    }
    return key;
  }

  async function unlockHiddenPassword(password) {
    const key = await verifyHiddenPassword(password);
    const items = await dbGetAllHiddenItems(key);
    removeHiddenItemsFromIndex();
    await indexHiddenItems(items);
    state.hidden.key = key;
    state.hidden.unlocked = true;
    state.hidden.currentFolderId = HIDDEN_ROOT_ID;
    return true;
  }

  async function changeHiddenPassword(currentPassword, newPassword) {
    requireCrypto();
    const next = String(newPassword || '');
    if (!next) throw new Error('New password cannot be empty');
    if (!state.hidden.config) return setupHiddenPassword(next);

    // Authenticate the current password before any change is made.
    const oldKey = await verifyHiddenPassword(currentPassword);

    const raw = await readHiddenRawRecords();
    const plainItems = [];
    for (const env of raw.items) plainItems.push(await hiddenDecryptJson(oldKey, env));
    const plainFiles = [];
    for (const rec of raw.files) {
      const blob = await hiddenDecryptBlob(oldKey, rec.env);
      plainFiles.push({ id: rec.id, blob, mime: rec.env.mime || blob.type || 'application/octet-stream' });
    }

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const newKey = await deriveHiddenKey(next, salt, HIDDEN_KDF_ITERATIONS);
    const verifier = await hiddenEncryptBytes(newKey, textEncoder.encode(HIDDEN_VERIFIER_TEXT));
    const cfg = {
      ...state.hidden.config,
      version: 1,
      iterations: HIDDEN_KDF_ITERATIONS,
      salt: bytesToBase64(salt),
      verifierIv: verifier.iv,
      verifierData: verifier.data,
      updatedAt: now(),
    };

    const itemEnvs = [];
    for (const item of plainItems) itemEnvs.push({ id: item.id, env: await hiddenEncryptJson(newKey, item) });
    const fileEnvs = [];
    for (const file of plainFiles) {
      fileEnvs.push({ id: file.id, env: await hiddenEncryptBlob(newKey, file.blob, { mime: file.mime, size: file.blob.size }) });
    }

    await replaceHiddenEncryptedRecords(itemEnvs, fileEnvs, cfg);
    state.hidden.config = cfg;
    state.hidden.hasPassword = true;
    state.hidden.key = newKey;
    state.hidden.unlocked = true;
    removeHiddenItemsFromIndex();
    await indexHiddenItems(plainItems);
    return true;
  }

  function lockHidden() {
    if (state.viewer.itemId && state.itemsById.get(state.viewer.itemId)?.hidden) closeViewer(true);
    state.hidden.key = null;
    state.hidden.unlocked = false;
    removeHiddenItemsFromIndex();
    state.hidden.currentFolderId = HIDDEN_ROOT_ID;
    if (state.location === 'hidden') {
      state.search = '';
      if (searchInput) searchInput.value = '';
    }
  }

  // -------------------- IndexedDB --------------------
  let dbPromise = null;

  function ensureStores(db) {
    if (!db.objectStoreNames.contains(STORE_ITEMS)) {
      const items = db.createObjectStore(STORE_ITEMS, { keyPath: 'id' });
      items.createIndex('parentId', 'parentId', { unique: false });
      items.createIndex('trashed', 'trashed', { unique: false });
      items.createIndex('updatedAt', 'updatedAt', { unique: false });
      items.createIndex('openedAt', 'openedAt', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORE_FILES)) {
      db.createObjectStore(STORE_FILES, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(STORE_HIDDEN_ITEMS)) {
      const hiddenItems = db.createObjectStore(STORE_HIDDEN_ITEMS, { keyPath: 'id' });
      hiddenItems.createIndex('parentId', 'parentId', { unique: false });
      hiddenItems.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORE_HIDDEN_FILES)) {
      db.createObjectStore(STORE_HIDDEN_FILES, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(STORE_HIDDEN_META)) {
      db.createObjectStore(STORE_HIDDEN_META, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(STORE_VERSIONS)) {
      const versions = db.createObjectStore(STORE_VERSIONS, { keyPath: 'id' });
      versions.createIndex('fileId', 'fileId', { unique: false });
      versions.createIndex('createdAt', 'createdAt', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORE_ACTIVITY)) {
      const activity = db.createObjectStore(STORE_ACTIVITY, { keyPath: 'id' });
      activity.createIndex('createdAt', 'createdAt', { unique: false });
      activity.createIndex('fileId', 'fileId', { unique: false });
    }
  }

  function openNamedDB(name) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, DB_VERSION);
      req.onupgradeneeded = () => ensureStores(req.result);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open database'));
    });
  }

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => ensureStores(req.result);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('Failed to open database'));
    });
    return dbPromise;
  }

  // One-time move of a pre-rename local vault into the VDV database.
  // Runs before the app reads anything, and never blocks startup on failure.
  async function migrateLegacyVault() {
    if (DB_NAME === LEGACY_DB_NAME) return;
    let src = null;
    let dst = null;
    try {
      const countRows = async (name) => {
        const db = await openNamedDB(name);
        try {
          const names = Array.from(db.objectStoreNames);
          if (!names.length) return 0;
          const tx = db.transaction(names, 'readonly');
          let total = 0;
          for (const storeName of names) {
            total += (await reqToPromise(tx.objectStore(storeName).count())) || 0;
          }
          await txDone(tx);
          return total;
        } finally { db.close(); }
      };

      const legacyCount = await countRows(LEGACY_DB_NAME);
      if (!legacyCount) return;
      if (await countRows(DB_NAME)) return; // VDV vault already has data

      src = await openNamedDB(LEGACY_DB_NAME);
      dst = await openNamedDB(DB_NAME);
      const names = Array.from(src.objectStoreNames).filter((n) => dst.objectStoreNames.contains(n));
      const payload = {};
      for (const storeName of names) {
        payload[storeName] = await reqToPromise(src.transaction(storeName, 'readonly').objectStore(storeName).getAll());
      }
      const tx = dst.transaction(names, 'readwrite');
      for (const storeName of names) {
        const store = tx.objectStore(storeName);
        for (const row of payload[storeName]) store.put(row);
      }
      await txDone(tx);
      console.info(`VDV: moved ${legacyCount} existing local record(s) into the VDV vault.`);
    } catch (err) {
      console.warn('VDV: could not move the previous local vault (starting fresh).', err);
    } finally {
      try { src?.close(); } catch {}
      try { dst?.close(); } catch {}
    }
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      tx.onerror = () => reject(tx.error || new Error('Transaction error'));
    });
  }
  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Request failed'));
    });
  }

  async function dbGetAllItems() {
    const db = await openDB();
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const store = tx.objectStore(STORE_ITEMS);
    const items = await reqToPromise(store.getAll());
    await txDone(tx);
    return items || [];
  }
  async function dbGetItem(id) {
    if (isHiddenId(id)) return dbGetHiddenItem(id);
    const db = await openDB();
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const item = await reqToPromise(tx.objectStore(STORE_ITEMS).get(id));
    await txDone(tx);
    return item || null;
  }
  async function dbPutItem(item, hidden = isHiddenItem(item)) {
    if (hidden) return dbPutHiddenItem(item);
    const db = await openDB();
    const tx = db.transaction(STORE_ITEMS, 'readwrite');
    tx.objectStore(STORE_ITEMS).put(item);
    await txDone(tx);
    return item;
  }
  async function dbPutItems(items) {
    if (!items.length) return;
    const main = items.filter(it => !isHiddenItem(it));
    const hidden = items.filter(it => isHiddenItem(it));
    if (main.length) {
      const db = await openDB();
      const tx = db.transaction(STORE_ITEMS, 'readwrite');
      const store = tx.objectStore(STORE_ITEMS);
      for (const item of main) store.put(item);
      await txDone(tx);
    }
    for (const item of hidden) await dbPutHiddenItem(item);
  }
  async function dbDeleteItem(id) {
    if (isHiddenId(id)) {
      await dbDeleteHiddenItems([id]);
      state.itemsById.delete(id);
      return;
    }
    const db = await openDB();
    const tx = db.transaction(STORE_ITEMS, 'readwrite');
    tx.objectStore(STORE_ITEMS).delete(id);
    await txDone(tx);
    state.itemsById.delete(id);
  }
  async function dbDeleteItems(ids) {
    if (!ids.length) return;
    const mainIds = ids.filter(id => !isHiddenId(id));
    const hiddenIds = ids.filter(id => isHiddenId(id));
    if (mainIds.length) {
      const db = await openDB();
      const tx = db.transaction(STORE_ITEMS, 'readwrite');
      const store = tx.objectStore(STORE_ITEMS);
      for (const id of mainIds) store.delete(id);
      await txDone(tx);
      for (const id of mainIds) state.itemsById.delete(id);
    }
    if (hiddenIds.length) {
      await dbDeleteHiddenItems(hiddenIds);
      for (const id of hiddenIds) state.itemsById.delete(id);
    }
  }

  async function dbPutBlob(blobId, blob, meta = {}, hidden = isHiddenBlobId(blobId)) {
    if (hidden) return dbPutHiddenBlob(blobId, blob, meta);
    const db = await openDB();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put({ id: blobId, blob, mime: meta.mime || blob?.type || '', size: meta.size ?? blob?.size ?? 0, createdAt: now() });
    await txDone(tx);
  }
  async function dbGetBlob(blobId) {
    if (!blobId) return null;
    if (isHiddenBlobId(blobId)) return dbGetHiddenBlob(blobId);
    const db = await openDB();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const rec = await reqToPromise(tx.objectStore(STORE_FILES).get(blobId));
    await txDone(tx);
    return rec ? rec.blob : null;
  }
  async function dbDeleteBlobs(blobIds) {
    const ids = (blobIds || []).filter(Boolean);
    if (!ids.length) return;
    const mainIds = ids.filter(id => !isHiddenBlobId(id));
    const hiddenIds = ids.filter(id => isHiddenBlobId(id));
    if (mainIds.length) {
      const db = await openDB();
      const tx = db.transaction(STORE_FILES, 'readwrite');
      const store = tx.objectStore(STORE_FILES);
      for (const id of mainIds) store.delete(id);
      await txDone(tx);
    }
    if (hiddenIds.length) await dbDeleteHiddenBlobs(hiddenIds);
  }

  // -------------------- Encrypted hidden stores --------------------
  async function dbGetHiddenConfig() {
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_META, 'readonly');
    const cfg = await reqToPromise(tx.objectStore(STORE_HIDDEN_META).get(HIDDEN_CONFIG_ID));
    await txDone(tx);
    return cfg || null;
  }
  async function dbPutHiddenConfig(cfg) {
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_META, 'readwrite');
    tx.objectStore(STORE_HIDDEN_META).put(cfg);
    await txDone(tx);
    return cfg;
  }
  async function dbGetHiddenItem(id, key = requireHiddenKey()) {
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_ITEMS, 'readonly');
    const env = await reqToPromise(tx.objectStore(STORE_HIDDEN_ITEMS).get(id));
    await txDone(tx);
    return env ? hiddenDecryptJson(key, env) : null;
  }
  async function dbGetAllHiddenItems(key = requireHiddenKey()) {
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_ITEMS, 'readonly');
    const envs = await reqToPromise(tx.objectStore(STORE_HIDDEN_ITEMS).getAll());
    await txDone(tx);
    const items = [];
    for (const env of envs || []) items.push(await hiddenDecryptJson(key, env));
    return items;
  }
  async function dbPutHiddenItem(item, key = requireHiddenKey()) {
    const env = await hiddenEncryptJson(key, item);
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_ITEMS, 'readwrite');
    tx.objectStore(STORE_HIDDEN_ITEMS).put({ ...env, id: item.id });
    await txDone(tx);
    return item;
  }
  async function dbDeleteHiddenItems(ids) {
    if (!ids.length) return;
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_ITEMS, 'readwrite');
    const store = tx.objectStore(STORE_HIDDEN_ITEMS);
    for (const id of ids) store.delete(id);
    await txDone(tx);
  }
  async function dbPutHiddenBlob(blobId, blob, meta = {}, key = requireHiddenKey()) {
    const env = await hiddenEncryptBlob(key, blob, meta);
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_FILES, 'readwrite');
    tx.objectStore(STORE_HIDDEN_FILES).put({ ...env, id: blobId });
    await txDone(tx);
  }
  async function dbGetHiddenBlob(blobId, key = requireHiddenKey()) {
    if (!blobId) return null;
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_FILES, 'readonly');
    const env = await reqToPromise(tx.objectStore(STORE_HIDDEN_FILES).get(blobId));
    await txDone(tx);
    return env ? hiddenDecryptBlob(key, env) : null;
  }
  async function dbDeleteHiddenBlobs(ids) {
    if (!ids.length) return;
    const db = await openDB();
    const tx = db.transaction(STORE_HIDDEN_FILES, 'readwrite');
    const store = tx.objectStore(STORE_HIDDEN_FILES);
    for (const id of ids) store.delete(id);
    await txDone(tx);
  }
  async function readHiddenRawRecords() {
    const db = await openDB();
    const tx = db.transaction([STORE_HIDDEN_ITEMS, STORE_HIDDEN_FILES], 'readonly');
    const items = await reqToPromise(tx.objectStore(STORE_HIDDEN_ITEMS).getAll());
    const files = await reqToPromise(tx.objectStore(STORE_HIDDEN_FILES).getAll());
    await txDone(tx);
    return {
      items: items || [],
      files: (files || []).map(rec => ({ id: rec.id, env: rec })),
    };
  }

  const ALL_BACKUP_STORES = [STORE_ITEMS, STORE_FILES, STORE_HIDDEN_ITEMS, STORE_HIDDEN_FILES, STORE_HIDDEN_META, STORE_VERSIONS, STORE_ACTIVITY];

  async function readAllRawRecords() {
    const db = await openDB();
    const tx = db.transaction(ALL_BACKUP_STORES, 'readonly');
    const [items, files, hiddenItems, hiddenFiles, hiddenMeta, versions, activity] = await Promise.all([
      reqToPromise(tx.objectStore(STORE_ITEMS).getAll()),
      reqToPromise(tx.objectStore(STORE_FILES).getAll()),
      reqToPromise(tx.objectStore(STORE_HIDDEN_ITEMS).getAll()),
      reqToPromise(tx.objectStore(STORE_HIDDEN_FILES).getAll()),
      reqToPromise(tx.objectStore(STORE_HIDDEN_META).getAll()),
      reqToPromise(tx.objectStore(STORE_VERSIONS).getAll()),
      reqToPromise(tx.objectStore(STORE_ACTIVITY).getAll()),
    ]);
    await txDone(tx);
    return {
      items: items || [], files: files || [], hiddenItems: hiddenItems || [],
      hiddenFiles: hiddenFiles || [], hiddenMeta: hiddenMeta || [],
      versions: versions || [], activity: activity || [],
    };
  }

  async function clearAllStores() {
    const db = await openDB();
    const tx = db.transaction(ALL_BACKUP_STORES, 'readwrite');
    for (const name of ALL_BACKUP_STORES) tx.objectStore(name).clear();
    await txDone(tx);
  }

  async function restoreAllRawRecords(data) {
    const db = await openDB();
    const tx = db.transaction(ALL_BACKUP_STORES, 'readwrite');
    const stores = Object.fromEntries(ALL_BACKUP_STORES.map(name => [name, tx.objectStore(name)]));
    for (const s of Object.values(stores)) s.clear();
    for (const it of data.items || []) stores[STORE_ITEMS].put(it);
    for (const rec of data.files || []) stores[STORE_FILES].put(rec);
    for (const it of data.hiddenItems || []) stores[STORE_HIDDEN_ITEMS].put(it);
    for (const rec of data.hiddenFiles || []) stores[STORE_HIDDEN_FILES].put(rec);
    for (const rec of data.hiddenMeta || []) stores[STORE_HIDDEN_META].put(rec);
    for (const rec of data.versions || []) stores[STORE_VERSIONS].put(rec);
    for (const rec of data.activity || []) stores[STORE_ACTIVITY].put(rec);
    await txDone(tx);
  }

  // -------------------- Backup / Restore (Phase 5) --------------------
  async function exportVaultBackup() {
    const raw = await readAllRawRecords();
    const files = [];
    for (const rec of raw.files) {
      files.push({ id: rec.id, mime: rec.mime || rec.blob?.type || '', size: rec.size ?? rec.blob?.size ?? 0, createdAt: rec.createdAt || null, blobBase64: await blobToBase64(rec.blob) });
    }
    const hiddenFiles = [];
    for (const rec of raw.hiddenFiles) {
      // hidden files are encrypted envelopes {id, v, iv, data, mime, size}
      hiddenFiles.push({ ...rec });
    }
    const versions = [];
    for (const rec of raw.versions) {
      versions.push({ ...rec, blob: undefined, blobBase64: rec.blob ? await blobToBase64(rec.blob) : '' });
    }
    const payload = {
      format: 'vdv-backup',
      version: 1,
      createdAt: new Date().toISOString(),
      appDbVersion: DB_VERSION,
      data: {
        items: raw.items,
        files,
        hiddenItems: raw.hiddenItems,
        hiddenFiles,
        hiddenMeta: raw.hiddenMeta,
        versions,
        activity: raw.activity,
      }
    };
    const json = JSON.stringify(payload);
    const blob = new Blob([json], { type: 'application/json' });
    const stamp = new Date().toISOString().slice(0,10);
    downloadBlob(blob, `vdv-backup-${stamp}.vault.json`);
    return { bytes: blob.size, fileCount: raw.files.length, hiddenFileCount: raw.hiddenFiles.length, itemCount: raw.items.length, hiddenItemCount: raw.hiddenItems.length };
  }

  function validateBackupPayload(payload) {
    if (!payload || (payload.format !== 'vdv-backup' && payload.format !== 'doc-vault-backup')) throw new Error('This file is not a VDV backup.');
    if (!payload.data || typeof payload.data !== 'object') throw new Error('Backup is missing data.');
    const d = payload.data;
    for (const k of ['items','files','hiddenItems','hiddenFiles','hiddenMeta']) {
      if (!Array.isArray(d[k])) throw new Error(`Backup is missing ${k}.`);
    }
    // Versions/activity were added later; older backups remain valid.
    if (d.versions !== undefined && !Array.isArray(d.versions)) throw new Error('Backup has invalid versions.');
    if (d.activity !== undefined && !Array.isArray(d.activity)) throw new Error('Backup has invalid activity.');
    return d;
  }

  async function importVaultBackupFromFile(file) {
    const text = await file.text();
    let payload;
    try { payload = JSON.parse(text); } catch { throw new Error('Backup file is not valid JSON.'); }
    const d = validateBackupPayload(payload);

    const files = [];
    for (const rec of d.files) {
      if (!rec || !rec.id) continue;
      const blob = base64ToBlob(rec.blobBase64 || '', rec.mime || 'application/octet-stream');
      files.push({ id: rec.id, blob, mime: rec.mime || blob.type || '', size: rec.size ?? blob.size ?? 0, createdAt: rec.createdAt || null });
    }
    // Hidden files/items are stored as encrypted envelopes; keep as-is.
    const hiddenFiles = d.hiddenFiles.filter(r => r && r.id && r.data && r.iv).map(r => ({ ...r }));
    const hiddenItems = d.hiddenItems.filter(r => r && r.id && r.data && r.iv).map(r => ({ ...r }));
    const hiddenMeta = d.hiddenMeta.filter(r => r && r.id);
    const items = d.items.filter(r => r && r.id && (r.kind === 'file' || r.kind === 'folder'));
    const versions = (d.versions || []).filter(r => r && r.id && r.fileId).map(r => ({
      ...r,
      blob: base64ToBlob(r.blobBase64 || '', r.mime || 'application/octet-stream'),
      blobBase64: undefined,
    }));
    const activity = (d.activity || []).filter(r => r && r.id);

    await restoreAllRawRecords({ items, files, hiddenItems, hiddenFiles, hiddenMeta, versions, activity });

    // Reset in-memory/UI state
    try { actuallyCloseViewer(); } catch {}
    closeContextMenu();
    hideModal();
    state.search = '';
    searchInput.value = '';
    state.selecting = false;
    state.selectedIds.clear();
    state.location = 'vault';
    state.mobileTab = 'files';
    state.currentFolderId = ROOT_FOLDER_ID;
    state.hidden.currentFolderId = HIDDEN_ROOT_ID;

    lockHidden();
    state.hidden.hasPassword = hiddenMeta.some(m => m.id === HIDDEN_CONFIG_ID);
    state.hidden.config = hiddenMeta.find(m => m.id === HIDDEN_CONFIG_ID) || null;
    const fresh = await dbGetAllItems();
    rebuildIndex(fresh);
    await ensureRootExists();
    render();
    return { items: items.length, files: files.length, hiddenItems: hiddenItems.length, hiddenFiles: hiddenFiles.length };
  }
  async function replaceHiddenEncryptedRecords(itemEnvs, fileEnvs, cfg) {
    const db = await openDB();
    const tx = db.transaction([STORE_HIDDEN_ITEMS, STORE_HIDDEN_FILES, STORE_HIDDEN_META], 'readwrite');
    const items = tx.objectStore(STORE_HIDDEN_ITEMS);
    const files = tx.objectStore(STORE_HIDDEN_FILES);
    items.clear();
    files.clear();
    for (const rec of itemEnvs) items.put({ ...rec.env, id: rec.id });
    for (const rec of fileEnvs) files.put({ ...rec.env, id: rec.id });
    tx.objectStore(STORE_HIDDEN_META).put(cfg);
    await txDone(tx);
  }

  // -------------------- In-memory index --------------------
  function rebuildIndex(items) {
    state.itemsById.clear();
    for (const it of items) state.itemsById.set(it.id, it);
  }
  function getItem(id) { return state.itemsById.get(id) || null; }
  function allItems() { return Array.from(state.itemsById.values()); }
  function itemsForParent(parentId) { return allItems(); }
  function childrenOf(parentId, opts = {}) {
    const includeTrashed = !!opts.includeTrashed;
    return allItems().filter(it => it.parentId === parentId && (includeTrashed || !it.trashed));
  }
  function descendantsOf(id) {
    const out = [];
    const stack = [id];
    const all = allItems();
    while (stack.length) {
      const cur = stack.pop();
      for (const it of all) {
        if (it.parentId === cur) { out.push(it); stack.push(it.id); }
      }
    }
    return out;
  }
  function getPathItems(folderId) {
    const path = [];
    let cur = getItem(folderId);
    const guard = new Set();
    while (cur && cur.kind === 'folder') {
      if (guard.has(cur.id)) break;
      guard.add(cur.id);
      path.unshift(cur);
      if (cur.parentId === ROOT_FOLDER_ID || cur.parentId === HIDDEN_ROOT_ID) break;
      cur = getItem(cur.parentId);
      if (!cur) break;
    }
    return path;
  }
  function isDescendantOf(itemId, ancestorId) {
    let cur = getItem(itemId);
    const guard = new Set();
    while (cur) {
      if (guard.has(cur.id)) return false;
      guard.add(cur.id);
      if (cur.parentId === ancestorId) return true;
      if (cur.parentId === ROOT_FOLDER_ID || cur.parentId === HIDDEN_ROOT_ID) return false;
      cur = getItem(cur.parentId);
    }
    return false;
  }

  function uniqueName(parentId, desiredName, kind, excludeId = null) {
    const base = normalizeName(desiredName) || (kind === 'folder' ? 'Untitled Folder' : 'Untitled');
    const siblings = allItems().filter(it => it.parentId === parentId && !it.trashed && it.id !== excludeId);
    const exists = (n) => siblings.some(s => s.name.toLowerCase() === n.toLowerCase());
    if (!exists(base)) return base;
    if (kind === 'folder') {
      let i = 2;
      while (exists(`${base} ${i}`)) i++;
      return `${base} ${i}`;
    } else {
      const ext = getExt(base);
      const stem = ext ? base.slice(0, -(ext.length + 1)) : base;
      let i = 2;
      let candidate = ext ? `${stem} ${i}.${ext}` : `${stem} ${i}`;
      while (exists(candidate)) { i++; candidate = ext ? `${stem} ${i}.${ext}` : `${stem} ${i}`; }
      return candidate;
    }
  }
  // -------------------- Data operations --------------------
  function ensureItemDefaults(item) {
    let changed = false;
    if (typeof item.hidden !== 'boolean') { item.hidden = false; changed = true; }
    if (typeof item.favorite !== 'boolean') { item.favorite = false; changed = true; }
    if (!Array.isArray(item.tags)) { item.tags = []; changed = true; }
    if (typeof item.ocrText !== 'string') { item.ocrText = ''; changed = true; }
    if (!Array.isArray(item.ocrPages)) { item.ocrPages = []; changed = true; }
    if (typeof item.ocrLang !== 'string') { item.ocrLang = ''; changed = true; }
    if (typeof item.ocrUpdatedAt !== 'number') { item.ocrUpdatedAt = null; changed = true; }
    if (item.kind === 'file' && typeof item.size !== 'number') { item.size = 0; changed = true; }
    return changed;
  }

  function normalizeTags(input) {
    const raw = Array.isArray(input) ? input : String(input || '').split(',');
    const out = [];
    const seen = new Set();
    for (const t of raw) {
      const tag = String(t || '').trim().replace(/\s+/g, ' ');
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
    }
    return out.slice(0, 20);
  }

  function tagsToString(tags) {
    return (tags || []).join(', ');
  }

  function matchesSearch(item, q) {
    const hay = [
      item.name || '',
      displayTypeLabel(item) || '',
      item.mime || '',
      item.ocrText || '',
      ...(Array.isArray(item.tags) ? item.tags : [])
    ].join(' ').toLowerCase();
    return hay.includes(q);
  }

  function matchesFilters(item) {
    const f = state.filters || {};
    if (f.favoritesOnly && !item.favorite) return false;
    if (f.tag) {
      const want = String(f.tag).toLowerCase();
      const tags = Array.isArray(item.tags) ? item.tags.map(t => String(t).toLowerCase()) : [];
      if (!tags.includes(want)) return false;
    }
    if (f.type && f.type !== 'all') {
      const k = item.kind === 'folder' ? 'folder' : fileKind(item);
      if (f.type === 'file') { if (item.kind !== 'file') return false; }
      else if (f.type === 'other') { if (item.kind !== 'file' || ['pdf','image','text'].includes(k)) return false; }
      else if (f.type === 'folder') { if (item.kind !== 'folder') return false; }
      else { if (k !== f.type) return false; }
    }
    if (f.date && f.date !== 'all') {
      const ts = item.updatedAt || item.createdAt || 0;
      const age = Date.now() - ts;
      const day = 24 * 60 * 60 * 1000;
      const maxAge = f.date === 'today' ? day : f.date === '7d' ? 7 * day : f.date === '30d' ? 30 * day : f.date === '365d' ? 365 * day : Infinity;
      if (age > maxAge) return false;
    }
    if (f.owner && f.owner === 'local') {
      if (item.hidden && !state.hidden.unlocked) return false;
    }
    if (f.location && f.location !== 'all') {
      const base = (state.location === 'hidden' && state.hidden.unlocked) ? state.hidden.currentFolderId : activeFolderId();
      if (f.location === 'current' && item.parentId !== base) return false;
      if (f.location === 'subfolders' && item.parentId !== base && !isDescendantOf(item.parentId, base)) return false;
    }
    return true;
  }

  function hasActiveFilters() {
    const f = state.filters || {};
    return !!((f.type && f.type !== 'all') || f.favoritesOnly || f.tag || (f.date && f.date !== 'all') || (f.owner && f.owner !== 'all') || (f.location && f.location !== 'all'));
  }

  function resetFilters() {
    state.filters = { type: 'all', favoritesOnly: false, tag: '', date: 'all', owner: 'all', location: 'all' };
  }

  function syncFilterControls() {
    if (filterType) filterType.value = state.filters?.type || 'all';
    if (filterDate) filterDate.value = state.filters?.date || 'all';
    if (filterTag && document.activeElement !== filterTag) filterTag.value = state.filters?.tag || '';
    if (filterOwner) filterOwner.value = state.filters?.owner || 'all';
    if (filterLocation) filterLocation.value = state.filters?.location || 'all';
    if (filterFav) filterFav.checked = !!state.filters?.favoritesOnly;
  }

  async function refreshStorageInfo() {
    if (!sidebarStorageText) return;
    try {
      const items = allItems().filter(i => !i.trashed);
      const hiddenCount = allItems().filter(i => i.hidden && !i.trashed).length;
      const fileCount = items.filter(i => i.kind === 'file' && !i.hidden).length;
      const folderCount = items.filter(i => i.kind === 'folder' && !i.hidden).length;
      const totalBytes = items.filter(i => i.kind === 'file').reduce((s, i) => s + (Number(i.size) || 0), 0);
      let quotaLine = '';
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && est.quota) quotaLine = `\nBrowser: ${formatBytes(est.usage || 0)} / ${formatBytes(est.quota)}`;
      }
      sidebarStorageText.textContent = `Files: ${fileCount} • Folders: ${folderCount}\nHidden: ${hiddenCount}\nVault size: ${formatBytes(totalBytes)}${quotaLine}`;
    } catch (err) {
      sidebarStorageText.textContent = 'Storage info unavailable';
    }
  }

  async function ensureRootExists() {
    // Root is virtual; nothing to store. Ensure no orphaned parent references break UI.
    // If an item's parent is missing (and not root), lift it to root.
    const items = allItems();
    const fixes = [];
    for (const it of items) {
      let changed = ensureItemDefaults(it);
      const root = it.hidden ? HIDDEN_ROOT_ID : ROOT_FOLDER_ID;
      if (it.parentId !== root && !getItem(it.parentId)) {
        it.parentId = root;
        it.updatedAt = now();
        changed = true;
      }
      if (changed) fixes.push(it);
    }
    if (fixes.length) await dbPutItems(fixes);
  }

  async function createFolder(parentId, name) {
    const folder = {
      id: uid(),
      kind: 'folder',
      name: uniqueName(parentId, name || 'New Folder', 'folder'),
      parentId,
      hidden: isHiddenId(parentId),
      size: 0,
      mime: '',
      blobId: null,
      createdAt: now(),
      updatedAt: now(),
      openedAt: null,
      trashed: false,
      deletedAt: null,
      originalParentId: null,
      favorite: false,
      tags: [],
    };
    await dbPutItem(folder);
    state.itemsById.set(folder.id, folder);
    return folder;
  }

  async function importFiles(fileList, targetFolderId) {
    const files = Array.from(fileList || []);
    if (!files.length) return { added: 0, failed: 0 };
    const hidden = isHiddenId(targetFolderId);

    let added = 0;
    let failed = 0;
    for (const file of files) {
      try {
        setVdvStage('import-start');
        const id = uid();
        const blobId = 'blob_' + id;
        await dbPutBlob(blobId, file, { mime: file.type || '', size: file.size || 0 }, hidden);
        setVdvStage('idb-write');
        const item = {
          id,
          kind: 'file',
          name: uniqueName(targetFolderId, file.name || 'Untitled', 'file'),
          parentId: targetFolderId,
          hidden,
          size: file.size || 0,
          mime: file.type || guessMimeFromName(file.name),
          blobId,
          createdAt: now(),
          updatedAt: now(),
          openedAt: null,
          trashed: false,
          deletedAt: null,
          originalParentId: null,
          favorite: false,
          tags: [],
        };
        await dbPutItem(item);
        state.itemsById.set(item.id, item);
        try { logActivity('import', item.id, item.name || ''); } catch {}
        added++;
      } catch (err) {
        console.error('Import failed for file', file?.name, err);
        failed++;
      }
    }
    if (added) setVdvStage(null);
    return { added, failed };
  }

  async function createTextFile(parentId, suggestedName = 'New Text File.txt', mime = 'text/plain', initial = '') {
    const name = uniqueName(parentId, suggestedName, 'file');
    const blob = new Blob([initial], { type: mime });
    const id = uid();
    const blobId = 'blob_' + id;
    const hidden = isHiddenId(parentId);
    await dbPutBlob(blobId, blob, { mime: 'text/plain', size: 0 }, hidden);
    const item = {
      id,
      kind: 'file',
      name,
      parentId,
      hidden,
      size: 0,
      mime,
      blobId,
      createdAt: now(),
      updatedAt: now(),
      openedAt: null,
      trashed: false,
      deletedAt: null,
      originalParentId: null,
      favorite: false,
      tags: [],
    };
    await dbPutItem(item);
    state.itemsById.set(item.id, item);
    logActivity('create', item.id, item.name);
    return item;
  }

  function promptNewDocument() {
    const templates = [
      { ext: 'txt', label: 'Plain Text (.txt)', mime: 'text/plain', initial: '' },
      { ext: 'md', label: 'Markdown (.md)', mime: 'text/markdown', initial: '# New Document\n\nStart writing here.\n' },
      { ext: 'html', label: 'Rich HTML (.html)', mime: 'text/html', initial: '<!doctype html><meta charset="utf-8"><body><h1>New Document</h1><p>Start writing here.</p></body>' },
      { ext: 'json', label: 'JSON (.json)', mime: 'application/json', initial: '{\n  "key": "value"\n}\n' },
      { ext: 'csv', label: 'Spreadsheet CSV (.csv)', mime: 'text/csv', initial: 'Column A,Column B\n,\n' },
      { ext: 'xml', label: 'XML (.xml)', mime: 'application/xml', initial: '<?xml version="1.0" encoding="UTF-8"?>\n<root>\n</root>\n' },
      { ext: 'rtf', label: 'Rich Text (.rtf)', mime: 'application/rtf', initial: '{\\rtf1\\ansi\\deff0 New Document}' },
      { ext: 'docx', label: 'Word Document (.docx)', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', initial: 'New Document' },
      { ext: 'odt', label: 'OpenDocument Text (.odt)', mime: 'application/vnd.oasis.opendocument.text', initial: 'New Document' },
    ];
    showModal({
      title: 'New Document',
      bodyHtml: `<p class="modal-message">Create a blank document in this folder. All files stay local on this device.</p><label class="field-label" for="newDocType">Template</label><select id="newDocType" class="text-input">${templates.map((t, i) => `<option value="${i}">${escapeHtml(t.label)}</option>`).join('')}</select><label class="field-label" for="newDocName" style="margin-top:10px;">Name</label><input id="newDocName" class="text-input" type="text" value="Untitled" />`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Create', primary: true, onClick: async () => {
          const t = templates[Number(document.getElementById('newDocType').value)];
          const rawName = document.getElementById('newDocName').value.trim() || 'Untitled';
          const name = rawName.toLowerCase().endsWith('.' + t.ext) ? rawName : rawName + '.' + t.ext;
          let blob;
          if (t.ext === 'docx') blob = buildDocx(t.initial);
          else if (t.ext === 'odt') blob = buildOdt(t.initial);
          else blob = new Blob([t.initial], { type: t.mime });
          const parent = activeFolderId();
          const id = uid(); const blobId = 'blob_' + id;
          await dbPutBlob(blobId, blob, { mime: t.mime, size: blob.size }, isHiddenId(parent));
          const item = {
            id, kind: 'file', name: uniqueName(parent, name, 'file'), parentId: parent,
            hidden: isHiddenId(parent), size: blob.size, mime: t.mime, blobId,
            createdAt: now(), updatedAt: now(), openedAt: null, trashed: false,
            deletedAt: null, originalParentId: null, favorite: false, tags: []
          };
          await dbPutItem(item);
          state.itemsById.set(id, item);
          logActivity('create', id, item.name);
          render();
          openViewer(id, { autoEdit: isEditableTextFile(item) });
          return true;
        }}
      ]
    });
  }

  function guessMimeFromName(name) {
    const ext = getExt(name);
    if (PDF_EXTS.has(ext)) return 'application/pdf';
    if (['png'].includes(ext)) return 'image/png';
    if (['jpg','jpeg'].includes(ext)) return 'image/jpeg';
    if (['gif'].includes(ext)) return 'image/gif';
    if (['webp'].includes(ext)) return 'image/webp';
    if (['svg'].includes(ext)) return 'image/svg+xml';
    if (['txt','log','ini','conf'].includes(ext)) return 'text/plain';
    if (['md','markdown'].includes(ext)) return 'text/markdown';
    if (['json'].includes(ext)) return 'application/json';
    if (['csv'].includes(ext)) return 'text/csv';
    if (['xml'].includes(ext)) return 'application/xml';
    if (['html','htm'].includes(ext)) return 'text/html';
    if (['js'].includes(ext)) return 'text/javascript';
    if (['css'].includes(ext)) return 'text/css';
    if (['py'].includes(ext)) return 'text/x-python';
    return '';
  }

  async function renameItem(id, newName) {
    const item = getItem(id);
    if (!item) return;
    const name = normalizeName(newName);
    if (!name) throw new Error('Name cannot be empty');
    item.name = uniqueName(item.parentId, name, item.kind, item.id);
    item.updatedAt = now();
    await dbPutItem(item);
  }

  async function moveItemsToTrash(ids) {
    const t = now();
    const toUpdate = [];
    for (const id of ids) {
      const item = getItem(id);
      if (!item || item.trashed) continue;
      // If a folder is selected, its descendants are implicitly trashed by folder state; but we also mark descendants so restore is predictable.
      const items = [item, ...(item.kind === 'folder' ? descendantsOf(item.id) : [])];
      for (const it of items) {
        if (it.trashed) continue;
        it.trashed = true;
        it.deletedAt = t;
        it.originalParentId = it.parentId;
        // Keep parentId so folder structure is preserved in trash (hidden from normal view)
        it.updatedAt = t;
        toUpdate.push(it);
      }
    }
    // dedupe by id
    const seen = new Set();
    const deduped = [];
    for (const it of toUpdate) { if (!seen.has(it.id)) { seen.add(it.id); deduped.push(it); } }
    await dbPutItems(deduped);
    if (deduped.length) {
      const before = deduped.map(it => ({ id: it.id, trashed: false, deletedAt: null, originalParentId: null, updatedAt: it.updatedAt }));
      pushHistory('Move to Trash',
        async () => { for (const b of before) { const it = getItem(b.id); if (it) { it.trashed = false; it.deletedAt = null; it.originalParentId = null; } } await dbPutItems(before.map(b => getItem(b.id)).filter(Boolean)); render(); },
        async () => { const t2 = now(); for (const b of before) { const it = getItem(b.id); if (it) { it.trashed = true; it.deletedAt = t2; it.originalParentId = it.parentId; } } await dbPutItems(before.map(b => getItem(b.id)).filter(Boolean)); render(); });
    }
    return deduped.length;
  }

  async function restoreItems(ids) {
    const t = now();
    const toUpdate = [];
    for (const id of ids) {
      const item = getItem(id);
      if (!item || !item.trashed) continue;
      const items = [item, ...(item.kind === 'folder' ? descendantsOf(item.id) : [])];
      for (const it of items) {
        if (!it.trashed) continue;
        // Restore to original parent if it exists and is not trashed; otherwise root.
        const root = it.hidden ? HIDDEN_ROOT_ID : ROOT_FOLDER_ID;
        let targetParent = it.originalParentId || root;
        const parent = getItem(targetParent);
        if (targetParent !== root && (!parent || parent.trashed)) targetParent = root;
        // If this is the main item being restored and name conflicts, uniquify. For descendants keep name; collisions less likely.
        if (it.id === item.id) {
          it.name = uniqueName(targetParent, it.name, it.kind, it.id);
        }
        it.parentId = targetParent;
        it.trashed = false;
        it.deletedAt = null;
        it.originalParentId = null;
        it.updatedAt = t;
        toUpdate.push(it);
      }
    }
    const seen = new Set();
    const deduped = [];
    for (const it of toUpdate) { if (!seen.has(it.id)) { seen.add(it.id); deduped.push(it); } }
    await dbPutItems(deduped);
    return deduped.length;
  }

  async function deleteItemsPermanently(ids) {
    const allToDelete = new Map(); // id -> item
    for (const id of ids) {
      const item = getItem(id);
      if (!item) continue;
      allToDelete.set(item.id, item);
      if (item.kind === 'folder') {
        for (const d of descendantsOf(item.id)) allToDelete.set(d.id, d);
      }
    }
    const delItems = Array.from(allToDelete.values());
    const blobIds = delItems.filter(i => i.kind === 'file' && i.blobId).map(i => i.blobId);
    await dbDeleteBlobs(blobIds);
    await dbDeleteItems(delItems.map(i => i.id));
    for (const it of delItems) state.itemsById.delete(it.id);
    return delItems.length;
  }

  async function emptyTrash() {
    const trashed = allItems().filter(i => !i.hidden && i.trashed);
    if (!trashed.length) return 0;
    // Only top-level trashed entries are enough, but deleting descendants is safe too
    const blobIds = trashed.filter(i => i.kind === 'file' && i.blobId).map(i => i.blobId);
    await dbDeleteBlobs(blobIds);
    await dbDeleteItems(trashed.map(i => i.id));
    for (const it of trashed) state.itemsById.delete(it.id);
    return trashed.length;
  }

  async function purgeExpiredTrash() {
    const threshold = now() - TRASH_RETENTION_MS;
    const expired = allItems().filter(i => !i.hidden && i.trashed && i.deletedAt && i.deletedAt < threshold);
    if (!expired.length) return 0;
    const blobIds = expired.filter(i => i.kind === 'file' && i.blobId).map(i => i.blobId);
    await dbDeleteBlobs(blobIds);
    await dbDeleteItems(expired.map(i => i.id));
    for (const it of expired) state.itemsById.delete(it.id);
    return expired.length;
  }

  async function duplicateFile(id) {
    const item = getItem(id);
    if (!item || item.kind !== 'file') return null;
    const blob = await dbGetBlob(item.blobId);
    if (!blob) throw new Error('Original file data is missing');
    const newId = uid();
    const newBlobId = 'blob_' + newId;
    await dbPutBlob(newBlobId, blob, { mime: item.mime, size: item.size }, isHiddenItem(item));
    const copy = {
      ...item,
      id: newId,
      blobId: newBlobId,
      name: uniqueName(item.parentId, getBaseName(item.name) + ' copy' + (getExt(item.name) ? '.' + getExt(item.name) : ''), 'file'),
      createdAt: now(),
      updatedAt: now(),
      openedAt: null,
      trashed: false,
      deletedAt: null,
      originalParentId: null,
    };
    await dbPutItem(copy);
    state.itemsById.set(copy.id, copy);
    return copy;
  }

  async function touchOpened(id) {
    const item = getItem(id);
    if (!item) return;
    item.openedAt = now();
    await dbPutItem(item);
  }

  async function updateFileBlob(itemId, newBlob, newName = null) {
    const item = getItem(itemId);
    if (!item || item.kind !== 'file') throw new Error('File not found');
    const blobId = item.blobId || ('blob_' + item.id);
    try { await createVersionSnapshot(item, 'Before edit'); } catch {}
    await dbPutBlob(blobId, newBlob, { mime: newBlob.type || item.mime || '', size: newBlob.size || 0 }, isHiddenItem(item));
    item.blobId = blobId;
    item.size = newBlob.size || 0;
    item.mime = newBlob.type || item.mime || guessMimeFromName(newName || item.name);
    if (newName) item.name = uniqueName(item.parentId, newName, 'file', item.id);
    item.updatedAt = now();
    await dbPutItem(item);
    return item;
  }

  async function moveItemsToFolder(ids, targetFolderId) {
    const target = getItem(targetFolderId);
    if (!target || target.kind !== 'folder') throw new Error('Target folder not found');
    if (target.trashed) throw new Error('Cannot move into Trash');
    const t = now();
    const toUpdate = [];
    for (const rawId of ids || []) {
      const item = getItem(rawId);
      if (!item || item.trashed) continue;
      if (item.id === targetFolderId) continue;
      if (item.kind === 'folder' && (targetFolderId === item.id || isDescendantOf(targetFolderId, item.id))) continue;
      if (!!item.hidden !== !!target.hidden) continue; // keep hidden/vault separate
      if (item.parentId === targetFolderId) continue;
      item.parentId = targetFolderId;
      item.name = uniqueName(targetFolderId, item.name, item.kind, item.id);
      item.updatedAt = t;
      item.originalParentId = null;
      toUpdate.push(item);
    }
    await dbPutItems(toUpdate);
    return toUpdate.length;
  }

  function getMovableFolderOptions(excludeIds = []) {
    const exclude = new Set(excludeIds);
    const items = allItems().filter(it => it.kind === 'folder' && !it.trashed);
    // exclude descendants of moved folders
    for (const id of Array.from(exclude)) {
      const it = getItem(id);
      if (it && it.kind === 'folder') {
        for (const d of descendantsOf(id)) exclude.add(d.id);
      }
    }
    return items.filter(it => !exclude.has(it.id));
  }

  function folderPathLabel(folderId) {
    if (folderId === ROOT_FOLDER_ID) return 'On My Device';
    if (folderId === HIDDEN_ROOT_ID) return 'Hidden';
    const parts = [];
    let cur = getItem(folderId);
    const guard = new Set();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      parts.unshift(cur.name);
      if (cur.parentId === ROOT_FOLDER_ID || cur.parentId === HIDDEN_ROOT_ID) break;
      cur = getItem(cur.parentId);
    }
    return parts.join(' / ') || 'Folder';
  }

  function promptMoveItems(ids) {
    const movable = (ids || []).map(id => getItem(id)).filter(Boolean).filter(it => !it.trashed);
    if (!movable.length) { toast('No items to move'); return; }
    const hidden = !!movable[0].hidden;
    if (movable.some(it => !!it.hidden !== hidden)) { toast('Move hidden and regular items separately'); return; }
    const rootId = hidden ? HIDDEN_ROOT_ID : ROOT_FOLDER_ID;
    const options = getMovableFolderOptions(movable.map(i => i.id)).filter(f => !!f.hidden === hidden);
    const optsHtml = [`<option value="${escapeHtml(rootId)}">${hidden ? 'Hidden (root)' : 'On My Device (root)'}</option>`]
      .concat(options.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(folderPathLabel(f.id))}</option>`))
      .join('');
    showModal({
      title: 'Move to Folder',
      bodyHtml: `
        <p class="modal-message">Choose a destination folder for ${movable.length} item${movable.length === 1 ? '' : 's'}.</p>
        <label class="field-label" for="moveTargetSelect">Destination</label>
        <select id="moveTargetSelect" class="text-input" style="padding:0 10px;">${optsHtml}</select>
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Move', primary: true, onClick: async () => {
          const targetId = document.getElementById('moveTargetSelect').value;
          const ids = movable.map(i => i.id);
          const before = ids.map(id => ({ id, parentId: getItem(id).parentId, name: getItem(id).name, updatedAt: getItem(id).updatedAt }));
          const moved = await moveItemsToFolder(ids, targetId);
          if (moved) {
            pushHistory('Move items',
              async () => { for (const b of before) { const it = getItem(b.id); if (it) { it.parentId = b.parentId; it.name = b.name; it.updatedAt = now(); } } await dbPutItems(before.map(b => getItem(b.id)).filter(Boolean)); state.selectedIds.clear(); render(); },
              async () => { await moveItemsToFolder(ids, targetId); state.selectedIds.clear(); render(); });
          }
          state.selectedIds.clear();
          state.selecting = false;
          render();
          toast(moved ? `Moved ${moved} item${moved === 1 ? '' : 's'}` : 'Nothing moved');
          refreshStorageInfo();
          return true;
        }}
      ]
    });
  }

  function selectedItemIds() {
    return state.selectedIds.size ? Array.from(state.selectedIds)
      : (state.currentItems.length === 1 ? [state.currentItems[0].id] : []);
  }
  async function bulkFavoriteItems(ids) {
    if (!ids.length) { toast('Select items first'); return; }
    const before = ids.map(id => ({ id, favorite: !!getItem(id)?.favorite }));
    const allFav = before.length > 0 && before.every(b => b.favorite);
    const nextFav = !allFav;
    await dbPutItems(before.map(b => {
      const it = getItem(b.id);
      if (!it) return null;
      it.favorite = nextFav;
      it.updatedAt = now();
      return it;
    }).filter(Boolean));
    pushHistory(allFav ? 'Unfavorite items' : 'Favorite items',
      async () => { await dbPutItems(before.map(b => { const it = getItem(b.id); if (it) { it.favorite = b.favorite; it.updatedAt = now(); } return it; }).filter(Boolean)); render(); },
      async () => { await dbPutItems(before.map(b => { const it = getItem(b.id); if (it) { it.favorite = nextFav; it.updatedAt = now(); } return it; }).filter(Boolean)); render(); });
    render();
    toast(allFav ? 'Removed from Favorites' : 'Added to Favorites');
  }
  function bulkTagItems(ids) {
    if (!ids.length) { toast('Select items first'); return; }
    const currentTags = ids.map(id => getItem(id)).filter(Boolean).flatMap(it => Array.isArray(it.tags) ? it.tags : []);
    showModal({
      title: 'Add Tags',
      bodyHtml: `
        <p class="modal-message">Add or replace tags for ${ids.length} selected item${ids.length === 1 ? '' : 's'}.</p>
        <label class="field-label" for="bulkTagsInput">Tags (comma separated)</label>
        <input id="bulkTagsInput" class="text-input" type="text" value="${escapeHtml(tagsToString(currentTags))}" placeholder="work, important" />
        <div class="settings-actions" style="margin-top:12px;">
          <button class="pill-btn" id="bulkTagsAddMode" type="button">Add to existing</button>
          <button class="pill-btn" id="bulkTagsReplaceMode" type="button">Replace all</button>
        </div>
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Apply', primary: true, onClick: async () => {
          const raw = document.getElementById('bulkTagsInput').value || '';
          const tags = normalizeTags(raw);
          const replace = document.getElementById('bulkTagsReplaceMode').classList.contains('active');
          const before = ids.map(id => ({ id, tags: (getItem(id)?.tags || []).slice() }));
          const after = [];
          for (const b of before) {
            const it = getItem(b.id);
            if (!it) continue;
            it.tags = replace ? tags.slice() : normalizeTags([...(Array.isArray(it.tags) ? it.tags : []), ...tags]);
            it.updatedAt = now();
            after.push({ id: b.id, tags: it.tags.slice() });
          }
          await dbPutItems(after.map(a => getItem(a.id)).filter(Boolean));
          pushHistory('Edit tags',
            async () => { await dbPutItems(before.map(b => { const it = getItem(b.id); if (it) { it.tags = b.tags.slice(); it.updatedAt = now(); } return it; }).filter(Boolean)); render(); },
            async () => { await dbPutItems(after.map(a => { const it = getItem(a.id); if (it) { it.tags = a.tags.slice(); it.updatedAt = now(); } return it; }).filter(Boolean)); render(); });
          render();
          toast(`Tags updated for ${after.length} item${after.length === 1 ? '' : 's'}`);
          return true;
        }}
      ]
    });
    const addMode = document.getElementById('bulkTagsAddMode');
    const replaceMode = document.getElementById('bulkTagsReplaceMode');
    let mode = 'add';
    const syncMode = () => {
      addMode.classList.toggle('active', mode === 'add');
      replaceMode.classList.toggle('active', mode === 'replace');
    };
    addMode.addEventListener('click', () => { mode = 'add'; syncMode(); });
    replaceMode.addEventListener('click', () => { mode = 'replace'; syncMode(); });
    syncMode();
  }
  async function shareItem(item) {
    if (!item || item.kind !== 'file') { toast('Only files can be shared'); return; }
    const blob = await dbGetBlob(item.blobId);
    if (!blob) throw new Error('File data is missing');
    const file = new File([blob], item.name || 'file', { type: item.mime || blob.type || 'application/octet-stream' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
      await navigator.share({ files: [file], title: item.name });
      toast('Share sheet opened');
      return;
    }
    await exportItem(item.id);
    toast('Sharing not available here; file exported instead');
  }
  // -------------------- Navigation / layout --------------------
  function detectLayout() {
    // Phone (< 768px) vs tablet/desktop (>= 768px)
    return window.innerWidth < LAYOUT_BREAKPOINT ? 'compact' : 'regular';
  }

  function defaultSidebarOpenForLayout(layout) {
    // Phones start with the drawer closed; tablets/desktops start with it open (but collapsible).
    return layout === 'regular';
  }

  function applyLayout() {
    state.layout = detectLayout();
    appEl.dataset.layout = state.layout;
    state.sidebarOpen = defaultSidebarOpenForLayout(state.layout);
    setSidebarOpen(state.sidebarOpen);
    render();
  }

  function isCompactLayout() {
    return state.layout === 'compact';
  }

  function openSidebar() { setSidebarOpen(true); }
  function closeSidebar() { setSidebarOpen(false); }
  function toggleSidebar() { setSidebarOpen(!state.sidebarOpen); }

  function setSidebarOpen(open) {
    state.sidebarOpen = !!open;
    appEl.classList.toggle('sidebar-open', state.sidebarOpen);
    appEl.classList.toggle('sidebar-collapsed', state.layout === 'regular' && !state.sidebarOpen);
    appEl.classList.toggle('mobile-search-active', isCompactLayout() && state.mobileTab === 'search');
    const showBackdrop = isCompactLayout() && state.sidebarOpen;
    sidebarBackdrop.classList.toggle('show', showBackdrop);
    sidebarBackdrop.setAttribute('aria-hidden', String(!showBackdrop));
    sidebarToggleBtn.setAttribute('aria-expanded', String(state.sidebarOpen));
    syncTopbarForLayout();
  }

  function syncTopbarForLayout() {
    const compact = isCompactLayout();
    // Hamburger is the reopen affordance whenever the sidebar is closed (phone or desktop).
    sidebarToggleBtn.style.display = state.sidebarOpen ? 'none' : 'inline-flex';
    // Back button shown in compact when inside a folder (vault or hidden)
    const inFolder = state.location === 'vault' || state.location === 'hidden';
    const showBack = compact && inFolder && activeFolderId() !== activeRootId();
    backBtn.style.display = showBack ? 'inline-flex' : 'none';
    appEl.classList.toggle('mobile-search-active', compact && state.mobileTab === 'search');
  }

  function activeFolderId() {
    if (state.location === 'hidden') return state.hidden.currentFolderId;
    if (state.location === 'folders') return ROOT_FOLDER_ID;
    return state.currentFolderId;
  }
  function activeRootId() {
    return state.location === 'hidden' ? HIDDEN_ROOT_ID : ROOT_FOLDER_ID;
  }

  function goLocation(location) {
    state.location = location;
    state.search = '';
    searchInput.value = '';
    state.selecting = false;
    state.selectedIds.clear();
    if (location === 'device') state.mobileTab = 'device';
    else if (location === 'files') state.mobileTab = 'files';
    else if (location === 'folders') state.mobileTab = 'folders';
    else if (location === 'favorites') state.mobileTab = 'favorites';
    else if (location === 'hidden') state.mobileTab = 'hidden';
    else state.mobileTab = 'files';
    closeContextMenu();
    syncNavActive();
    syncTopbarForLayout();
    render();
  }

  function goToFolder(folderId) {
    state.location = 'vault';
    state.currentFolderId = folderId || ROOT_FOLDER_ID;
    state.search = '';
    searchInput.value = '';
    state.selecting = false;
    state.selectedIds.clear();
    state.mobileTab = 'files';
    closeContextMenu();
    syncNavActive();
    syncTopbarForLayout();
    render();
  }

  function goToHiddenFolder(folderId) {
    state.location = 'hidden';
    state.hidden.currentFolderId = folderId || HIDDEN_ROOT_ID;
    state.search = '';
    searchInput.value = '';
    state.selecting = false;
    state.mobileTab = 'hidden';
    state.selectedIds.clear();
    closeContextMenu();
    syncNavActive();
    syncTopbarForLayout();
    render();
  }

  function navigateUp() {
    const root = activeRootId();
    if (state.location !== 'vault' && state.location !== 'hidden') { goLocation('vault'); return; }
    if (activeFolderId() === root) return;
    const cur = getItem(activeFolderId());
    const parentId = cur && cur.parentId ? cur.parentId : root;
    if (state.location === 'hidden') goToHiddenFolder(parentId);
    else goToFolder(parentId);
  }

  function syncNavActive() {
    document.querySelectorAll('.nav-item[data-location]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.location === state.location);
    });
    document.querySelectorAll('.mobile-nav-item[data-mobile]').forEach(btn => {
      const m = btn.dataset.mobile;
      const active = (m === 'device' && state.location === 'device') ||
                     (m === 'files' && (state.location === 'files' || (state.location === 'vault' && state.mobileTab !== 'search'))) ||
                     (m === 'favorites' && state.location === 'favorites') ||
                     (m === 'hidden' && state.location === 'hidden') ||
                     (m === 'search' && state.mobileTab === 'search');
      btn.classList.toggle('active', active);
    });
  }

  // -------------------- Filtering / sorting --------------------
  function isSupportedDeviceFile(name, mime = '') {
    const k = fileKind({ kind: 'file', name: name || '', mime: mime || '' });
    return k === 'image' || k === 'pdf' || k === 'text';
  }

  async function readTextFile(file) {
    return await file.text();
  }

  async function scanDeviceDirectory() {
    if (!window.showDirectoryPicker) {
      // Fallback: use file picker with webkitdirectory
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.webkitdirectory = true;
      input.addEventListener('change', () => {
        const files = Array.from(input.files || []).filter(f => isSupportedDeviceFile(f.name));
        state.device.entries = files.map((f, i) => ({ id: 'dev_' + i + '_' + Math.random().toString(36).slice(2), name: f.name, size: f.size || 0, type: f.type || '', lastModified: f.lastModified || Date.now(), file: f, kind: 'file', isDevice: true }));
        state.device.folderName = (files[0] && files[0].webkitRelativePath ? files[0].webkitRelativePath.split('/')[0] : 'Selected Files');
        state.device.lastScanAt = Date.now();
        render();
        toast(`Found ${state.device.entries.length} supported file(s)`);
      }, { once: true });
      input.click();
      return;
    }
    try {
      const dir = await window.showDirectoryPicker();
      state.device.scanning = true;
      state.device.folderName = dir.name || 'Selected Folder';
      render();
      const entries = [];
      let counter = 0;
      async function walk(handle, prefix) {
        for await (const [name, child] of handle.entries()) {
          if (child.kind === 'file') {
            if (!isSupportedDeviceFile(name)) continue;
            const file = await child.getFile();
            entries.push({ id: 'dev_' + (++counter) + '_' + Math.random().toString(36).slice(2), name: file.name || name, size: file.size || 0, type: file.type || '', lastModified: file.lastModified || Date.now(), file, kind: 'file', isDevice: true, relPath: prefix ? (prefix + '/' + name) : name });
          } else if (child.kind === 'directory') {
            await walk(child, prefix ? (prefix + '/' + name) : name);
          }
        }
      }
      await walk(dir, '');
      entries.sort((a,b) => (a.relPath || a.name).localeCompare(b.relPath || b.name));
      state.device.entries = entries;
      state.device.lastScanAt = Date.now();
      toast(`Found ${entries.length} supported file(s)`);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      handleError(err);
    } finally {
      state.device.scanning = false;
      render();
    }
  }

  function getVisibleItems() {
    const q = state.search.trim().toLowerCase();
    let items = [];

    if (state.location === 'hidden') {
      if (!state.hidden.unlocked) return [];
      items = allItems().filter(it => it.hidden && !it.trashed && it.parentId === state.hidden.currentFolderId);
      if (q) {
        items = allItems().filter(it => it.hidden && !it.trashed && isWithinFolder(it, state.hidden.currentFolderId));
        items = items.filter(it => matchesSearch(it, q));
      }
    } else if (state.location === 'trash') {
      items = allItems().filter(it => !it.hidden && it.trashed);
      items = items.filter(it => {
        const parent = getItem(it.parentId);
        return !parent || !parent.trashed;
      });
      if (q) items = items.filter(it => matchesSearch(it, q) || (it.name || '').toLowerCase().includes(q));
    } else if (state.location === 'recents') {
      items = allItems().filter(it => !it.hidden && !it.trashed && it.kind === 'file' && it.openedAt);
      if (q) items = items.filter(it => matchesSearch(it, q));
      items = items.filter(matchesFilters);
      items.sort((a,b) => (b.openedAt || 0) - (a.openedAt || 0));
      return items.slice(0, 100);
    } else if (state.location === 'folders') {
      items = allItems().filter(it => !it.hidden && !it.trashed && it.kind === 'folder');
      if (q) items = items.filter(it => matchesSearch(it, q) || (it.name || '').toLowerCase().includes(q));
      items = items.filter(matchesFilters);
      items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * (state.sortDir === 'desc' ? -1 : 1));
      return items;
    } else if (state.location === 'favorites') {
      items = allItems().filter(it => !it.hidden && !it.trashed && it.favorite);
      if (q) items = items.filter(it => matchesSearch(it, q));
      items = items.filter(matchesFilters);
    } else if (state.location === 'files') {
      items = allItems().filter(it => !it.hidden && !it.trashed && it.kind === 'file');
      if (q) items = items.filter(it => matchesSearch(it, q));
      items = items.filter(matchesFilters);
    } else if (state.location === 'device') {
      items = (state.device.entries || []).slice();
      if (q) items = items.filter(it => (it.name || '').toLowerCase().includes(q) || (it.relPath || '').toLowerCase().includes(q));
      items.sort((a,b) => (a.relPath || a.name || '').localeCompare(b.relPath || b.name || '', undefined, { numeric: true, sensitivity: 'base' }) * (state.sortDir === 'desc' ? -1 : 1));
      return items;
    } else {
      items = allItems().filter(it => !it.hidden && !it.trashed && it.parentId === state.currentFolderId);
      if (q) {
        items = allItems().filter(it => !it.hidden && !it.trashed && isWithinFolder(it, state.currentFolderId));
        items = items.filter(it => matchesSearch(it, q));
      }
      items = items.filter(matchesFilters);
    }

    sortItems(items);
    return items;
  }

  function isWithinFolder(item, folderId) {
    if (folderId === ROOT_FOLDER_ID || folderId === HIDDEN_ROOT_ID) return true;
    if (item.id === folderId) return false;
    let cur = item;
    const guard = new Set();
    while (cur) {
      if (guard.has(cur.id)) return false;
      guard.add(cur.id);
      if (cur.parentId === folderId) return true;
      if (cur.parentId === ROOT_FOLDER_ID || cur.parentId === HIDDEN_ROOT_ID) return false;
      cur = getItem(cur.parentId);
      if (!cur) return false;
    }
    return false;
  }

  function sortItems(items) {
    const sortBy = state.sortBy;
    const dir = state.sortDir === 'desc' ? -1 : 1;
    items.sort((a, b) => {
      // Folders first in normal views
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      let cmp = 0;
      if (sortBy === 'date') cmp = ((a.updatedAt || 0) - (b.updatedAt || 0));
      else if (sortBy === 'size') cmp = ((a.size || 0) - (b.size || 0));
      else if (sortBy === 'type') cmp = displayTypeLabel(a).localeCompare(displayTypeLabel(b));
      else cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      if (cmp === 0) cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      return cmp * dir;
    });
  }
  // -------------------- Rendering --------------------
  function render() {
    syncNavActive();
    syncTopbarForLayout();
    renderTopbar();
    renderSelectionBar();
    renderItems();
    renderEmptyState();
    refreshStorageInfo();
  }

  function canCreateFolderHere() {
    if (state.location === 'vault' || state.location === 'folders') return true;
    if (state.location === 'hidden') return !!state.hidden.unlocked;
    return false;
  }

  function renderTopbar() {
    let title = 'On My Device';
    let subtitle = 'VDV';
    if (state.location === 'recents') {
      title = 'Recents';
      subtitle = 'Recently opened files';
    } else if (state.location === 'folders') {
      title = 'Folders';
      subtitle = 'Create and access your folders';
    } else if (state.location === 'files') {
      title = 'Files';
      subtitle = 'All files imported into this app';
    } else if (state.location === 'device') {
      title = 'Device';
      subtitle = state.device.folderName ? `Scanning: ${state.device.folderName}` : 'Scan a device folder for supported files';
    } else if (state.location === 'trash') {
      title = 'Recently Deleted';
      subtitle = 'Items are kept for 30 days';
    } else if (state.location === 'favorites') {
      title = 'Favorites';
      subtitle = 'Pinned files and folders';
    } else if (state.location === 'settings') {
      title = 'Settings';
      subtitle = 'VDV';
    } else if (state.location === 'hidden') {
      const folder = state.hidden.unlocked && state.hidden.currentFolderId !== HIDDEN_ROOT_ID
        ? getItem(state.hidden.currentFolderId) : null;
      title = folder ? folder.name : 'Hidden';
      subtitle = state.hidden.unlocked ? 'Encrypted • unlocked'
        : (state.hidden.hasPassword ? 'Locked' : 'Set up a password to begin');
    } else {
      const folder = state.currentFolderId === ROOT_FOLDER_ID ? null : getItem(state.currentFolderId);
      title = folder ? folder.name : 'On My Device';
      subtitle = folder ? 'Folder' : 'Local vault';
    }
    topbarTitle.textContent = title;
    topbarSubtitle.textContent = subtitle;

    const inSettings = state.location === 'settings';
    searchWrap.style.display = inSettings ? 'none' : '';
    searchInput.placeholder = state.location === 'trash' ? 'Search Trash'
      : state.location === 'recents' ? 'Search Recents'
      : state.location === 'folders' ? 'Search Folders'
      : state.location === 'files' ? 'Search Files'
      : state.location === 'device' ? 'Search Device Files'
      : state.location === 'favorites' ? 'Search Favorites'
      : state.location === 'hidden' ? 'Search Hidden'
      : 'Search';

    viewToggleBtn.title = state.viewMode === 'list' ? 'Show as grid' : 'Show as list';
    viewToggleBtn.innerHTML = state.viewMode === 'list'
      ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

    emptyImportBtn.style.display = (state.location === 'trash' || state.location === 'device' || inSettings) ? 'none' : 'inline-flex';
    if (importBtn) importBtn.style.display = (state.location === 'trash' || state.location === 'device' || inSettings || (state.location === 'hidden' && !state.hidden.unlocked)) ? 'none' : 'inline-flex';
    if (selectBtn) selectBtn.style.display = (state.location === 'device' || inSettings) ? 'none' : '';
    if (sortBtn) sortBtn.style.display = inSettings ? 'none' : '';
    if (viewToggleBtn) viewToggleBtn.style.display = inSettings ? 'none' : '';
    if (newFolderBtn) newFolderBtn.style.display = 'none';
    if (newTextBtn) newTextBtn.style.display = 'none';
    if (hiddenLockBtn) hiddenLockBtn.style.display = (state.location === 'hidden' && state.hidden.unlocked) ? 'inline-flex' : 'none';
    if (hiddenChangeBtn) hiddenChangeBtn.style.display = state.location === 'hidden' ? 'inline-flex' : 'none';
    if (sidebarNewFolderBtn) {
      sidebarNewFolderBtn.style.display = 'flex';
      sidebarNewFolderBtn.disabled = !canCreateFolderHere();
      sidebarNewFolderBtn.title = canCreateFolderHere() ? 'Create a new folder' : 'Open a folder location to create a folder';
    }
    const emptyTrashBtn = document.getElementById('emptyTrashBtn');
    if (emptyTrashBtn) {
      const hasTrash = allItems().some(i => !i.hidden && i.trashed);
      emptyTrashBtn.style.display = state.location === 'trash' ? 'inline-flex' : 'none';
      emptyTrashBtn.disabled = !hasTrash;
    }
    if (sidebarSortDirLabel) sidebarSortDirLabel.textContent = `Sort: ${state.sortDir === 'desc' ? 'Descending' : 'Ascending'}`;
    const breadcrumb = $('sidebarBreadcrumb');
    if (breadcrumb) {
      if (state.location === 'hidden') {
        breadcrumb.textContent = state.hidden.unlocked ? folderPathLabel(state.hidden.currentFolderId) : 'Hidden (locked)';
      } else {
        breadcrumb.textContent = folderPathLabel(activeFolderId());
      }
    }
    syncFilterControls();
  }


  function renderSelectionBar() {
    selectionBar.style.display = state.selecting ? 'flex' : 'none';
    selectionCount.textContent = `${state.selectedIds.size} selected`;
    // Adjust bulk action labels for trash
    if (state.location === 'trash') {
      bulkDeleteBtn.textContent = 'Delete Permanently';
      bulkExportBtn.textContent = 'Restore';
    } else {
      bulkDeleteBtn.textContent = 'Delete';
      bulkExportBtn.textContent = 'Export';
    }
  }

  function renderItems() {
    const showSettings = state.location === 'settings';
    const showLocked = state.location === 'hidden' && !state.hidden.unlocked;
    if (settingsPane) settingsPane.hidden = !showSettings;
    if (hiddenLockedPane) hiddenLockedPane.hidden = !showLocked;
    if (showSettings) {
      itemsContainer.innerHTML = '';
      itemsContainer.style.display = 'none';
      state.currentItems = [];
      return;
    }
    itemsContainer.style.display = '';
    if (showLocked) {
      itemsContainer.innerHTML = '';
      state.currentItems = [];
      if (hiddenLockedTitle) hiddenLockedTitle.textContent = state.hidden.hasPassword ? 'Hidden folder is locked' : 'Set up your hidden folder';
      if (hiddenLockedMsg) hiddenLockedMsg.textContent = state.hidden.hasPassword
        ? 'Enter your password to unlock encrypted files. Hidden items never appear in Recents, Favorites, Search, or Trash.'
        : 'Create a local password to protect a private, encrypted area of your vault. There is no account or recovery key — keep your password safe.';
      if (hiddenPrimaryBtn) hiddenPrimaryBtn.textContent = state.hidden.hasPassword ? 'Unlock' : 'Set Password';
      if (hiddenError) hiddenError.textContent = '';
      return;
    }

    const items = getVisibleItems();
    state.currentItems = items;
    itemsContainer.className = `items-grid ${state.viewMode === 'grid' ? 'grid-mode' : 'list-mode'}${state.selecting ? ' selecting' : ''}`;
    itemsContainer.innerHTML = '';

    for (const item of items) {
      itemsContainer.appendChild(renderItemRow(item));
    }
  }

  function renderItemRow(item) {
    const row = document.createElement('div');
    row.className = 'item-row' + (state.selectedIds.has(item.id) ? ' selected' : '');
    row.dataset.id = item.id;
    row.tabIndex = 0;

    const selected = state.selectedIds.has(item.id);
    const kind = fileKind(item);
    const isDevice = !!item.isDevice;
    const metaLeft = item.kind === 'folder'
      ? `${childrenOf(item.id).length} item${childrenOf(item.id).length === 1 ? '' : 's'}`
      : isDevice
        ? `${displayTypeLabel(item)} • ${item.relPath || item.name}`
        : `${displayTypeLabel(item)} • ${formatDate(item.updatedAt || item.createdAt)}`;
    const metaRight = item.kind === 'folder' ? '' : formatBytes(item.size);

    row.innerHTML = `
      <span class="select-indicator" aria-hidden="true">${selected ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m5 12 4 4 10-9"/></svg>' : ''}</span>
      <div class="item-thumb ${escapeHtml(kind)}">${iconSvg(kind)}</div>
      <div class="item-main">
        <div class="item-name-row">
          ${item.favorite ? '<span class="fav-dot" title="Favorite"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="m12 4 2.5 5 5.5.8-4 3.9.9 5.6-4.9-2.6-4.9 2.6.9-5.6-4-3.9 5.5-.8z"/></svg></span>' : ''}
          <div class="item-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
          ${item.ocrText ? '<span class="ocr-item-badge" title="OCR text available">OCR</span>' : ''}
        </div>
        <div class="item-meta">${escapeHtml(metaLeft)}</div>
        ${Array.isArray(item.tags) && item.tags.length ? `<div class="item-tagline">#${escapeHtml(item.tags.join(' #'))}</div>` : ''}
      </div>
      <div class="item-side">
        <span class="item-size">${escapeHtml(metaRight)}</span>
        <button class="kebab-btn" data-action="menu" title="More" aria-label="More actions">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
        </button>
        <span class="item-chevron" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m9 6 6 6-6 6"/></svg>
        </span>
      </div>
    `;

    // Thumbnail for images (async)
    if (kind === 'image' && item.blobId && !item.isDevice) {
      attachImageThumbnail(row.querySelector('.item-thumb'), item);
    } else if (kind === 'image' && item.isDevice && item.file) {
      const url = URL.createObjectURL(item.file);
      const img = document.createElement('img');
      img.src = url; img.alt = item.name; img.loading = 'lazy';
      img.onload = () => setTimeout(() => URL.revokeObjectURL(url), 30000);
      const thumb = row.querySelector('.item-thumb'); thumb.innerHTML=''; thumb.appendChild(img);
    }

    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="menu"]')) return;
      onItemActivate(item, e);
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onItemActivate(item, e);
      }
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openContextMenuForItem(item, e.clientX, e.clientY);
    });

    const menuBtn = row.querySelector('[data-action="menu"]');
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = menuBtn.getBoundingClientRect();
      openContextMenuForItem(item, rect.left, rect.bottom + 6);
    });

    return row;
  }

  async function attachImageThumbnail(container, item) {
    try {
      const blob = await dbGetBlob(item.blobId);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const img = document.createElement('img');
      img.alt = item.name;
      img.loading = 'lazy';
      img.src = url;
      img.onload = () => { /* keep url until element replaced; revoke on next render not tracked */ };
      // Revoke when image is removed later by replacing container content on re-render
      // Simpler: revoke after a delay to allow paint
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      container.innerHTML = '';
      container.appendChild(img);
    } catch (err) {
      console.warn('Thumbnail failed', err);
    }
  }

  function renderEmptyState() {
    const hiddenLocked = state.location === 'hidden' && !state.hidden.unlocked;
    const showSettings = state.location === 'settings';
    const items = state.currentItems;
    const show = !showSettings && items.length === 0 && !hiddenLocked;
    emptyState.style.display = show ? 'block' : 'none';

    if (!show) return;

    if (deviceScanBtn) deviceScanBtn.style.display = 'none';
    if (devicePickFilesBtn) devicePickFilesBtn.style.display = 'none';

    if (state.location === 'trash') {
      emptyTitle.textContent = state.search ? 'No matching items' : 'Trash is empty';
      emptySub.textContent = state.search ? 'Try a different search term.' : 'Deleted files will appear here for 30 days before being removed automatically.';
      emptyImportBtn.style.display = 'none';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'none';
    } else if (state.location === 'recents') {
      emptyTitle.textContent = state.search ? 'No matching recents' : 'No recent documents';
      emptySub.textContent = state.search ? 'Try a different search term.' : 'Documents you open will show up here for quick access.';
      emptyImportBtn.style.display = 'none';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'none';
    } else if (state.location === 'folders') {
      emptyTitle.textContent = state.search ? 'No matching folders' : 'No folders yet';
      emptySub.textContent = state.search ? 'Try a different search term.' : 'Create a folder to organize your documents.';
      emptyImportBtn.style.display = 'none';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'inline-flex';
    } else if (state.location === 'files') {
      emptyTitle.textContent = state.search ? 'No matching files' : 'No imported files yet';
      emptySub.textContent = state.search ? 'Try a different search term.' : 'Files you import into this app will appear here.';
      emptyImportBtn.style.display = 'inline-flex';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'none';
    } else if (state.location === 'device') {
      emptyTitle.textContent = state.search ? 'No matching device files' : 'Scan your device for files';
      emptySub.textContent = state.search
        ? 'Try a different search term.'
        : 'Choose a folder on your device and this app will list supported files (PDF, images, text, etc.). Files are only copied into the vault when you import them.';
      emptyImportBtn.style.display = 'none';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'none';
      if (deviceScanBtn) deviceScanBtn.style.display = 'inline-flex';
      if (devicePickFilesBtn) devicePickFilesBtn.style.display = 'inline-flex';
    } else if (state.location === 'favorites') {
      emptyTitle.textContent = state.search ? 'No matching favorites' : 'No favorites yet';
      emptySub.textContent = state.search ? 'Try a different search term.' : 'Use … > Add to Favorites on a file or folder to pin it here.';
      emptyImportBtn.style.display = 'none';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'none';
    } else if (state.location === 'hidden') {
      const inFolder = state.hidden.currentFolderId !== HIDDEN_ROOT_ID;
      emptyTitle.textContent = state.search ? 'No results' : (inFolder ? 'This folder is empty' : 'Hidden folder is empty');
      emptySub.textContent = state.search
        ? 'Try a different name or clear the search.'
        : 'Import files here to store them encrypted on this device. They stay hidden from the rest of the vault.';
      emptyImportBtn.style.display = 'inline-flex';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'inline-flex';
    } else {
      const inFolder = state.currentFolderId !== ROOT_FOLDER_ID;
      emptyTitle.textContent = state.search ? 'No results' : (inFolder ? 'This folder is empty' : 'No files yet');
      emptySub.textContent = state.search
        ? 'Try a different name or clear the search.'
        : 'Import files from your device. They’ll be copied into this app’s local vault and stay here even if the original file is deleted.';
      emptyImportBtn.style.display = 'inline-flex';
      if (emptyNewFolderBtn) emptyNewFolderBtn.style.display = 'inline-flex';
    }
  }
  // -------------------- Item actions --------------------
  function onItemActivate(item, e) {
    if (state.selecting) {
      toggleSelection(item.id);
      return;
    }
    if (item.isDevice) {
      openDevicePreview(item);
      return;
    }
    if (item.kind === 'folder') {
      if (state.location === 'trash') {
        // In trash, open details/restore menu instead of navigating into trashed folder structure
        openContextMenuForItem(item, e?.clientX || window.innerWidth/2, e?.clientY || window.innerHeight/2);
        return;
      }
      if (state.location === 'hidden') goToHiddenFolder(item.id);
      else goToFolder(item.id);
      return;
    }
    openViewer(item.id);
  }

  function toggleSelection(id) {
    if (state.selectedIds.has(id)) state.selectedIds.delete(id);
    else state.selectedIds.add(id);
    render();
  }

  function setSelecting(on) {
    state.selecting = !!on;
    if (!state.selecting) state.selectedIds.clear();
    render();
  }

  function selectAllVisible() {
    state.currentItems.forEach(it => state.selectedIds.add(it.id));
    render();
  }

  // -------------------- Context menu --------------------
  function closeContextMenu() {
    contextMenu.style.display = 'none';
    contextMenu.innerHTML = '';
  }

  function openContextMenuForItem(item, x, y) {
    const items = [];
    if (state.location === 'trash') {
      items.push({ label: 'Restore', action: () => restoreFromTrash([item.id]) });
      items.push({ label: 'Delete Permanently', danger: true, action: () => confirmDeletePermanently([item.id]) });
      items.push({ sep: true });
      items.push({ label: 'Info', action: () => showInfo(item) });
    } else if (item.isDevice) {
      items.push({ label: 'Preview', action: () => openDevicePreview(item) });
      items.push({ label: 'Import to Vault', action: () => importDeviceEntry(item) });
      items.push({ sep: true });
      items.push({ label: 'Info', action: () => showDeviceInfo(item) });
    } else {
      if (item.kind === 'folder') {
        items.push({ label: 'Open', action: () => state.location === 'hidden' ? goToHiddenFolder(item.id) : goToFolder(item.id) });
      } else {
        items.push({ label: 'Open', action: () => openViewer(item.id) });
        items.push({ label: 'Export / Save to Device', action: () => exportItem(item.id) });
        items.push({ label: 'Convert…', action: () => convertAndSaveItem(item.id) });
        items.push({ label: 'Share', action: () => shareItem(item) });
        if (isImageLike(item) || isPdfLike(item)) {
          items.push({ label: item.ocrText ? 'View OCR Text' : 'Run OCR', action: () => openViewer(item.id, { openOcr: true }) });
        }
      }
      items.push({ sep: true });
      items.push({ label: item.favorite ? 'Remove from Favorites' : 'Add to Favorites', action: () => toggleFavorite(item.id) });
      items.push({ label: 'Tags…', action: () => promptTags(item) });
      items.push({ label: 'Move to Folder', action: () => promptMoveItems([item.id]) });
      if (item.kind === 'file') {
        items.push({ label: 'Version History', action: () => openVersionHistory(item.id) });
        items.push({ label: 'Activity', action: () => openActivityLog(item.id) });
        items.push({ label: 'Comments & Changes', action: () => openCommentsPanel(item.id) });
      }
      items.push({ sep: true });
      items.push({ label: 'Rename', action: () => promptRename(item) });
      if (item.kind === 'file') items.push({ label: 'Duplicate', action: () => doDuplicate(item.id) });
      items.push({ label: 'Info', action: () => showInfo(item) });
      items.push({ sep: true });
      if (state.location === 'hidden') {
        items.push({ label: 'Delete Permanently', danger: true, action: () => confirmDeletePermanently([item.id]) });
      } else {
        items.push({ label: 'Delete', danger: true, action: () => confirmMoveToTrash([item.id]) });
      }
    }
    renderContextMenu(items, x, y);
  }

  function showDeviceInfo(item) {
    const rows = [
      ['Name', item.name],
      ['Path', item.relPath || item.name],
      ['Type', displayTypeLabel(item)],
      ['Size', formatBytes(item.size || 0)],
      ['Modified', item.lastModified ? new Date(item.lastModified).toLocaleString() : '—'],
      ['Source', 'Device (not imported)'],
    ];
    showModal({
      title: 'File Info',
      bodyHtml: `<div class="info-grid">${rows.map(([k,v]) => `<div class="info-k">${escapeHtml(k)}</div><div class="info-v">${escapeHtml(String(v ?? ''))}</div>`).join('')}</div>`,
      actions: [{ label: 'Close', primary: true, onClick: () => true }, { label: 'Import to Vault', onClick: async () => { await importDeviceEntry(item); } }]
    });
  }

  async function importDeviceEntry(item) {
    if (!item || !item.file) return;
    try {
      await handleImportFiles([item.file]);
    } catch (err) { handleError(err); }
  }

  async function openDevicePreview(item) {
    if (!item || !item.file) return;
    showModal({
      title: item.name,
      bodyHtml: `<p class="modal-message">Loading preview…</p>`,
      actions: [
        { label: 'Close', onClick: () => true },
        { label: 'Import to Vault', primary: true, onClick: async () => { await importDeviceEntry(item); } }
      ]
    });
    try {
      const file = item.file;
      const kind = fileKind({ kind: 'file', name: item.name, mime: item.type || file.type || '' });
      let html = '';
      if (kind === 'image') {
        const url = URL.createObjectURL(file);
        html = `<div style="max-height:60vh;overflow:auto;"><img src="${url}" alt="${escapeHtml(item.name)}" style="max-width:100%;height:auto;display:block;border-radius:10px;"/></div>`;
        showModal({ title: item.name, bodyHtml: html, actions: [{ label: 'Close', primary: true, onClick: () => { URL.revokeObjectURL(url); return true; } }, { label: 'Import to Vault', onClick: async () => { URL.revokeObjectURL(url); await importDeviceEntry(item); } }] });
        return;
      }
      if (kind === 'pdf') {
        const url = URL.createObjectURL(file);
        showModal({ title: item.name, bodyHtml: `<div id="devicePdfPreview" style="height:65vh;overflow:auto;background:#000;border-radius:10px;padding:10px;"><div style="padding:24px;color:#a1a1a6;text-align:center;">Loading PDF…</div></div>`, actions: [{ label: 'Close', primary: true, onClick: () => { URL.revokeObjectURL(url); return true; } }, { label: 'Import to Vault', onClick: async () => { URL.revokeObjectURL(url); await importDeviceEntry(item); } }] });
        setTimeout(async () => {
          let pdf = null;
          let loadTask = null;
          try {
            const host = document.getElementById('devicePdfPreview');
            if (!host) return;
            if (!window.pdfjsLib) throw new Error('PDF preview unavailable');
            const bytes = await file.arrayBuffer();
            loadTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)), url: undefined });
            pdf = await loadTask.promise;
            host.innerHTML = '';
            const page = await pdf.getPage(1);
            const base = page.getViewport({ scale: 1 });
            const targetW = Math.min(240, Math.max(160, host.clientWidth - 20));
            const vp = page.getViewport({ scale: targetW / Math.max(1, base.width) });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(vp.width));
            canvas.height = Math.max(1, Math.floor(vp.height));
            canvas.style.width = targetW + 'px';
            canvas.style.height = 'auto';
            canvas.style.display = 'block';
            canvas.style.margin = '0 auto 10px';
            canvas.style.background = '#fff';
            host.appendChild(canvas);
            const ctx = canvas.getContext('2d', { alpha: false });
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            try { page.cleanup(); } catch {}
            const note = document.createElement('div');
            note.style.cssText = 'padding:10px;color:#a1a1a6;text-align:center;font-size:12px;';
            note.textContent = pdf.numPages > 1
              ? `Page 1 of ${pdf.numPages}. Import to open the full reader.`
              : 'Import to open the full reader.';
            host.appendChild(note);
          } catch (e) {
            const host = document.getElementById('devicePdfPreview');
            if (host) {
              host.innerHTML = '';
              const msg = document.createElement('div');
              msg.style.cssText = 'padding:24px;color:#ff453a;text-align:center;';
              msg.textContent = `Could not preview: ${(e && e.name) || 'Error'}: ${(e && e.message) || String(e)}`;
              host.appendChild(msg);
            }
          } finally {
            try { if (pdf) await pdf.destroy(); else if (loadTask) await loadTask.destroy(); } catch {}
          }
        }, 0);
        return;
      }
      if (kind === 'text') {
        const text = await readTextFile(file);
        const clipped = text.length > 30000 ? text.slice(0, 30000) + '\n\n[Preview truncated]' : text;
        html = `<pre class="preview-pre" style="max-height:60vh;overflow:auto;">${escapeHtml(clipped)}</pre>`;
      } else {
        html = `<p class="modal-message">Preview not available for this file type. You can still import it into the vault.</p><div class="info-grid"><div class="info-k">Name</div><div class="info-v">${escapeHtml(item.name)}</div><div class="info-k">Type</div><div class="info-v">${escapeHtml(displayTypeLabel(item))}</div><div class="info-k">Size</div><div class="info-v">${escapeHtml(formatBytes(item.size||0))}</div></div>`;
      }
      showModal({ title: item.name, bodyHtml: html, actions: [{ label: 'Close', primary: true, onClick: () => true }, { label: 'Import to Vault', onClick: async () => { await importDeviceEntry(item); } }] });
    } catch (err) { handleError(err); }
  }

  function openBackgroundMenu(x, y) {
    if (state.location !== 'vault' && !(state.location === 'hidden' && state.hidden.unlocked)) return;
    const items = [
      { label: 'New Folder', action: () => promptNewFolder() },
      { label: 'New Text File', action: () => promptNewTextFile() },
      { label: 'Import Files', action: () => { if (fileInput) fileInput.click(); else toast('Import unavailable'); } },
    ];
    renderContextMenu(items, x, y);
  }

  function renderContextMenu(menuItems, x, y) {
    contextMenu.innerHTML = '';
    for (const mi of menuItems) {
      if (mi.sep) {
        const sep = document.createElement('div');
        sep.className = 'menu-sep';
        contextMenu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.className = 'menu-item' + (mi.danger ? ' danger' : '');
      btn.textContent = mi.label;
      btn.addEventListener('click', async () => {
        closeContextMenu();
        try { await mi.action(); } catch (err) { handleError(err); }
      });
      contextMenu.appendChild(btn);
    }
    contextMenu.style.display = 'block';
    // position
    const pad = 8;
    const rect = contextMenu.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - pad) left = window.innerWidth - rect.width - pad;
    if (top + rect.height > window.innerHeight - pad) top = window.innerHeight - rect.height - pad;
    if (left < pad) left = pad;
    if (top < pad) top = pad;
    contextMenu.style.left = left + 'px';
    contextMenu.style.top = top + 'px';
  }

  // -------------------- Modals --------------------
  let modalCleanups = [];
  function runModalCleanups() {
    const cleanups = modalCleanups;
    modalCleanups = [];
    for (const cleanup of cleanups) { try { cleanup(); } catch {} }
  }
  function showModal({ title, bodyHtml, actions }) {
    runModalCleanups();
    modalTitle.textContent = title || '';
    modalBody.innerHTML = bodyHtml || '';
    modalActions.innerHTML = '';
    for (const action of (actions || [])) {
      const btn = document.createElement('button');
      btn.className = 'pill-btn ' + (action.primary ? 'primary' : '') + (action.danger ? ' danger' : '');
      btn.textContent = action.label;
      btn.addEventListener('click', async () => {
        try {
          const shouldClose = await action.onClick();
          if (shouldClose !== false) hideModal();
        } catch (err) { handleError(err); }
      });
      modalActions.appendChild(btn);
    }
    modalOverlay.style.display = 'flex';
    // focus first input
    const input = modalBody.querySelector('input, textarea');
    if (input) { input.focus(); input.select?.(); }
  }
  function hideModal() {
    runModalCleanups();
    modalOverlay.style.display = 'none';
    modalTitle.textContent = '';
    modalBody.innerHTML = '';
    modalActions.innerHTML = '';
  }

  function setModalError(msg) {
    let el = modalBody.querySelector('.modal-error');
    if (!el) {
      el = document.createElement('p');
      el.className = 'modal-error';
      modalBody.appendChild(el);
    }
    el.textContent = msg || '';
  }

  function dbGetAllVersions() {
    return openDB().then(db => {
      const tx = db.transaction(STORE_VERSIONS, 'readonly');
      return reqToPromise(tx.objectStore(STORE_VERSIONS).getAll()).then(v => { try { txDone(tx); } catch {} return v || []; });
    });
  }
  function dbPutVersion(rec) {
    return openDB().then(db => {
      const tx = db.transaction(STORE_VERSIONS, 'readwrite');
      tx.objectStore(STORE_VERSIONS).put(rec);
      return txDone(tx);
    });
  }
  function dbDeleteVersion(id) {
    return openDB().then(db => {
      const tx = db.transaction(STORE_VERSIONS, 'readwrite');
      tx.objectStore(STORE_VERSIONS).delete(id);
      return txDone(tx);
    });
  }
  function dbGetAllActivity() {
    return openDB().then(db => {
      const tx = db.transaction(STORE_ACTIVITY, 'readonly');
      return reqToPromise(tx.objectStore(STORE_ACTIVITY).getAll()).then(v => { try { txDone(tx); } catch {} return v || []; });
    });
  }
  function dbPutActivity(rec) {
    return openDB().then(db => {
      const tx = db.transaction(STORE_ACTIVITY, 'readwrite');
      tx.objectStore(STORE_ACTIVITY).put(rec);
      return txDone(tx);
    });
  }
  function logActivity(action, fileId = null, detail = '') {
    try { dbPutActivity({ id: uid(), action, fileId, detail, createdAt: now() }).catch(() => {}); } catch {}
  }

  async function createVersionSnapshot(item, note = 'Auto') {
    // Hidden files are stored encrypted; never write their plaintext into the versions store.
    if (!item || item.kind !== 'file' || !item.blobId || isHiddenItem(item)) return null;
    const versions = await dbGetAllVersions();
    const fileVersions = versions.filter(v => v.fileId === item.id);
    fileVersions.sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (fileVersions.length >= 20) await dbDeleteVersion(fileVersions[fileVersions.length - 1].id);
    const blob = await dbGetBlob(item.blobId);
    if (!blob) return null;
    const rec = {
      id: uid(),
      fileId: item.id,
      name: item.name,
      blob,
      mime: item.mime || blob.type || '',
      size: blob.size || item.size || 0,
      note,
      createdAt: now(),
    };
    await dbPutVersion(rec);
    logActivity('version', item.id, note);
    return rec;
  }

  async function openVersionHistory(fileId) {
    const item = getItem(fileId);
    if (!item) return;
    const versions = (await dbGetAllVersions()).filter(v => v.fileId === fileId).sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0));
    const rows = versions.length
      ? versions.map(v => `<div class="history-row" data-vid="${escapeHtml(v.id)}"><div class="history-main"><strong>${escapeHtml(v.name || item.name)}</strong><span>${escapeHtml(formatBytes(v.size || 0))} • ${escapeHtml(v.note || 'Snapshot')}</span></div><time>${new Date(v.createdAt).toLocaleString()}</time><div class="history-actions"><button class="pill-btn" data-hist="preview" data-vid="${escapeHtml(v.id)}">Preview</button><button class="pill-btn" data-hist="restore" data-vid="${escapeHtml(v.id)}">Restore</button><button class="pill-btn danger" data-hist="delete" data-vid="${escapeHtml(v.id)}">Delete</button></div></div>`).join('')
      : '<p class="modal-message">No snapshots yet. Save a version to start history.</p>';
    showModal({
      title: 'Version History',
      bodyHtml: `<p class="modal-message">Local snapshots are kept on this device (up to 20 per file).</p><div class="history-list">${rows}</div><div class="settings-actions" style="margin-top:12px;"><button class="pill-btn primary" id="snapshotNowBtn">Save Current as Version</button></div>`,
      actions: [{ label: 'Close', primary: true, onClick: () => true }]
    });
    const snapshotBtn = document.getElementById('snapshotNowBtn');
    if (snapshotBtn) snapshotBtn.addEventListener('click', async () => {
      await createVersionSnapshot(item, 'Manual');
      hideModal();
      toast('Version saved');
      openVersionHistory(fileId);
    });
    modalBody.querySelectorAll('[data-hist]').forEach(btn => btn.addEventListener('click', async () => {
      const vid = btn.dataset.vid;
      const mode = btn.dataset.hist;
      const rec = versions.find(v => v.id === vid);
      if (!rec) return;
      if (mode === 'delete') {
        await dbDeleteVersion(vid);
        hideModal(); openVersionHistory(fileId); toast('Version deleted'); return;
      }
      if (mode === 'restore') {
        const copyItem = await createVersionFile(item, rec, 'restored');
        hideModal(); render(); toast('Restored as a new file'); openViewer(copyItem.id); return;
      }
      if (mode === 'preview') {
        const previewImage = isImageLike({ name: rec.name, mime: rec.mime });
        const url = previewImage ? URL.createObjectURL(rec.blob) : '';
        showModal({ title: rec.name || item.name, bodyHtml: `<div class="version-preview">${previewImage ? `<img src="${url}" alt="${escapeHtml(rec.name)}" style="max-width:100%;max-height:60vh;display:block;margin:0 auto;"/>` : `<p class="modal-message">Preview is available after restoring this version.</p>`}</div>`, actions: [{ label: 'Close', primary: true, onClick: () => true }] });
        if (url) modalCleanups.push(() => URL.revokeObjectURL(url));
      }
    }));
  }

  async function createVersionFile(sourceItem, versionRec, suffix = 'version') {
    const id = uid();
    const blobId = 'blob_' + id;
    const blob = versionRec.blob;
    await dbPutBlob(blobId, blob, { mime: versionRec.mime, size: blob.size }, isHiddenItem(sourceItem));
    const base = getBaseName(sourceItem.name);
    const ext = getExt(sourceItem.name);
    const name = uniqueName(sourceItem.parentId, `${base}_${suffix}${ext ? '.' + ext : ''}`, 'file');
    const item = {
      ...sourceItem,
      id, blobId, name, size: blob.size || 0, mime: versionRec.mime || sourceItem.mime,
      createdAt: now(), updatedAt: now(), openedAt: null,
      trashed: false, deletedAt: null, originalParentId: null,
    };
    await dbPutItem(item);
    state.itemsById.set(item.id, item);
    logActivity('restore-version', item.id, versionRec.note || 'Version');
    return item;
  }

  async function openActivityLog(fileId = null) {
    let entries = (await dbGetAllActivity()).sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (fileId) entries = entries.filter(e => e.fileId === fileId);
    entries = entries.slice(0, 200);
    const html = entries.length ? entries.map(e => `<div class="history-row"><div class="history-main"><strong>${escapeHtml(e.action)}</strong><span>${escapeHtml(e.detail || '')}</span></div><time>${new Date(e.createdAt).toLocaleString()}</time></div>`).join('') : '<p class="modal-message">No activity recorded yet.</p>';
    showModal({ title: fileId ? 'File Activity' : 'Recent Activity', bodyHtml: `<div class="history-list">${html}</div>`, actions: [{ label: 'Close', primary: true, onClick: () => true }] });
  }

  // -------------------- Local undo/redo and drafts --------------------
  const appHistory = { undo: [], redo: [] };
  function pushHistory(label, undoFn, redoFn) {
    appHistory.undo.push({ label, undoFn, redoFn });
    if (appHistory.undo.length > 50) appHistory.undo.shift();
    appHistory.redo.length = 0;
    syncHistoryButtons();
  }
  async function undoAppAction() {
    const entry = appHistory.undo.pop();
    if (!entry) { toast('Nothing to undo'); return; }
    try { await entry.undoFn(); appHistory.redo.push(entry); toast(`Undid: ${entry.label}`); logActivity('undo', null, entry.label); }
    catch (err) { appHistory.undo.push(entry); handleError(err); }
    syncHistoryButtons();
  }
  async function redoAppAction() {
    const entry = appHistory.redo.pop();
    if (!entry) { toast('Nothing to redo'); return; }
    try { await entry.redoFn(); appHistory.undo.push(entry); toast(`Redid: ${entry.label}`); logActivity('redo', null, entry.label); }
    catch (err) { appHistory.redo.push(entry); handleError(err); }
    syncHistoryButtons();
  }
  function syncHistoryButtons() {
    if (sidebarUndoBtn) { sidebarUndoBtn.disabled = !appHistory.undo.length; sidebarUndoBtn.title = appHistory.undo.length ? `Undo: ${appHistory.undo[appHistory.undo.length - 1].label}` : 'Nothing to undo'; }
    if (sidebarRedoBtn) { sidebarRedoBtn.disabled = !appHistory.redo.length; sidebarRedoBtn.title = appHistory.redo.length ? `Redo: ${appHistory.redo[appHistory.redo.length - 1].label}` : 'Nothing to redo'; }
  }
  function draftKey(id) { return 'vdv_draft_' + id; }
  function draftAllowed(id) { const item = getItem(id); return !!item && !isHiddenItem(item); }
  function saveDraft(id, text) { if (!draftAllowed(id)) return; try { localStorage.setItem(draftKey(id), String(text)); } catch {} }
  function clearDraft(id) { try { localStorage.removeItem(draftKey(id)); } catch {} }
  function getDraft(id) { if (!draftAllowed(id)) return null; try { return localStorage.getItem(draftKey(id)); } catch { return null; } }

  // -------------------- Comments / change log on files --------------------
  function addFileComment(fileId, text) {
    const item = getItem(fileId);
    if (!item || !text) return;
    item.comments = Array.isArray(item.comments) ? item.comments : [];
    item.comments.push({ id: uid(), text: String(text), author: 'Local user', createdAt: now() });
    item.updatedAt = now();
    return dbPutItem(item).then(() => { logActivity('comment', fileId, String(text).slice(0, 80)); });
  }
  function addChangeRecord(fileId, before, after, note = 'Edit') {
    const item = getItem(fileId);
    if (!item) return;
    item.changeLog = Array.isArray(item.changeLog) ? item.changeLog : [];
    item.changeLog.push({ id: uid(), note, before: String(before || '').slice(0, 600), after: String(after || '').slice(0, 600), createdAt: now() });
    if (item.changeLog.length > 100) item.changeLog = item.changeLog.slice(-100);
    item.updatedAt = now();
    return dbPutItem(item);
  }
  function openCommentsPanel(fileId) {
    const item = getItem(fileId);
    if (!item) return;
    const comments = Array.isArray(item.comments) ? item.comments : [];
    const changes = Array.isArray(item.changeLog) ? item.changeLog : [];
    const cHtml = comments.length ? comments.map(c => `<div class="history-row"><div class="history-main"><strong>${escapeHtml(c.author || 'Local user')}</strong><span>${escapeHtml(c.text)}</span></div><time>${new Date(c.createdAt).toLocaleString()}</time></div>`).join('') : '<p class="modal-message">No comments yet.</p>';
    const chHtml = changes.length ? changes.slice().reverse().map(c => `<div class="history-row"><div class="history-main"><strong>${escapeHtml(c.note)}</strong><span>${escapeHtml(c.after || c.before || '')}</span></div><time>${new Date(c.createdAt).toLocaleString()}</time></div>`).join('') : '<p class="modal-message">No tracked changes yet.</p>';
    showModal({
      title: 'Comments & Changes',
      bodyHtml: `<div class="settings-actions"><button class="pill-btn" id="addCommentBtn">Add Comment</button></div><div class="sidebar-section-label" style="margin-top:12px;">Comments</div><div class="history-list">${cHtml}</div><div class="sidebar-section-label" style="margin-top:12px;">Tracked Changes</div><div class="history-list">${chHtml}</div>`,
      actions: [{ label: 'Close', primary: true, onClick: () => true }]
    });
    document.getElementById('addCommentBtn')?.addEventListener('click', () => {
      showModal({
        title: 'Add Comment',
        bodyHtml: `<textarea id="commentTextInput" class="text-input" rows="4" placeholder="Write a local comment..."></textarea>`,
        actions: [
          { label: 'Cancel', onClick: () => true },
          { label: 'Add', primary: true, onClick: async () => {
            const text = document.getElementById('commentTextInput').value.trim();
            if (!text) return true;
            await addFileComment(fileId, text);
            hideModal(); openCommentsPanel(fileId); return true;
          }}
        ]
      });
    });
  }

  // -------------------- Minimal ZIP reader/writer (offline Office MVP) --------------------
  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
    }
    return (c ^ -1) >>> 0;
  }
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') return bytes;
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch { return bytes; }
  }
  async function readZip(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid ZIP-based document');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const files = new Map();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const compSize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const localOff = dv.getUint32(off + 42, true);
      const name = textDecoder.decode(buf.subarray(off + 46, off + 46 + nameLen));
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compSize);
      const data = method === 8 ? await inflateRaw(compressed) : compressed;
      files.set(name, data);
      off += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }
  function zipWrite(files) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const [name, str] of files) {
      const nameBytes = textEncoder.encode(name);
      const data = typeof str === 'string' ? textEncoder.encode(str) : new Uint8Array(str);
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length + data.length);
      const ldv = new DataView(local.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0, true);
      ldv.setUint16(8, 0, true); // stored
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, data.length, true);
      ldv.setUint32(22, data.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);
      local.set(data, 30 + nameBytes.length);
      locals.push(local);
      const cen = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(cen.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, data.length, true);
      cdv.setUint32(24, data.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint32(42, offset, true);
      cen.set(nameBytes, 46);
      central.push(cen);
      offset += local.length;
    }
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    return new Blob([...locals, ...central, eocd], { type: 'application/octet-stream' });
  }

  function xmlText(xml) {
    return String(xml || '')
      .replace(/<w:tab[^>]*\/>/g, '\t')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<a:br[^>]*\/>/g, '\n')
      .replace(/<text:p[^>]*>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    return (doc.body.innerText || doc.body.textContent || '').trim();
  }
  function textToParagraphs(text) {
    return String(text || '').replace(/\r\n?/g, '\n').split('\n').filter((l, i, arr) => l.trim() || (i > 0 && arr[i - 1].trim()));
  }
  function escapeXml(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  async function extractDocumentText(blob, name) {
    const ext = getExt(name);
    if (ext === 'rtf') {
      return String(await blob.text())
        .replace(/\\par[d]?\b/g, '\n')
        .replace(/\\tab\b/g, '\t')
        .replace(/\\'[0-9a-fA-F]{2}/g, '')
        .replace(/\{\\\*[^}]*\}/g, '')
        .replace(/[{}]/g, '')
        .replace(/\\([a-zA-Z]+)(-?\d+)?\s?/g, '')
        .trim();
    }
    if (['docx', 'odt', 'xlsx', 'ods', 'pptx', 'odp'].includes(ext)) {
      const files = await readZip(blob);
      if (ext === 'docx') {
        const doc = files.get('word/document.xml');
        return doc ? xmlText(textDecoder.decode(doc)) : '';
      }
      if (ext === 'odt' || ext === 'ods' || ext === 'odp') {
        const content = files.get('content.xml');
        return content ? xmlText(textDecoder.decode(content)) : '';
      }
      if (ext === 'xlsx') {
        let out = '';
        for (const [name, data] of files) {
          if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) continue;
          out += xmlText(textDecoder.decode(data)) + '\n';
        }
        return out.trim();
      }
      if (ext === 'pptx') {
        let out = '';
        for (const [name, data] of files) {
          if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
          out += xmlText(textDecoder.decode(data)) + '\n';
        }
        return out.trim();
      }
    }
    return await blob.text();
  }
  function buildDocx(text) {
    const paras = textToParagraphs(text).map(p => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`).join('');
    return zipWrite([
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
      ['word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}<w:sectPr/></w:body></w:document>`]
    ]);
  }
  function buildOdt(text, mime = 'application/vnd.oasis.opendocument.text') {
    const paras = textToParagraphs(text).map(p => `<text:p text:style-name="P1">${escapeXml(p)}</text:p>`).join('');
    return zipWrite([
      ['mimetype', textEncoder.encode(mime)],
      ['META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`],
      ['content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:text>${paras}</office:text></office:body></office:document-content>`],
      ['styles.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"/>`]
    ]);
  }
  function buildXlsx(text) {
    const rows = parseCsv(text);
    const rowXml = rows.map((r, i) => `<row r="${i + 1}">${r.map((cell, j) => {
      const ref = String.fromCharCode(65 + (j % 26)) + (i + 1);
      const v = String(cell ?? '');
      const num = Number(v);
      return v !== '' && !isNaN(num) ? `<c r="${ref}"><v>${num}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    return zipWrite([
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
      ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`]
    ]);
  }
  function buildPptx(text) {
    const paras = textToParagraphs(text).map(p => `<a:p><a:r><a:t>${escapeXml(p)}</a:t></a:r></a:p>`).join('');
    return zipWrite([
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`],
      ['ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`],
      ['ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`],
      ['ppt/slides/slide1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="5943600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`]
    ]);
  }
  function buildRtf(text) {
    const body = textToParagraphs(text).map(p => escapeXml(p).replace(/[{}]/g, '\\$&') + '\\par').join('\n');
    return new Blob([`{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Arial;}}\\f0\\fs24 ${body}\n}`], { type: 'application/rtf' });
  }
  async function convertBlobTo(blob, name, targetExt) {
    const ext = getExt(name);
    const from = ext.toLowerCase();
    const to = String(targetExt || '').replace(/^\./, '').toLowerCase();
    if (from === to) return { blob, name };
    const mime = {
      txt: 'text/plain', md: 'text/markdown', html: 'text/html', json: 'application/json',
      csv: 'text/csv', xml: 'application/xml', js: 'application/javascript', css: 'text/css',
      rtf: 'application/rtf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      odt: 'application/vnd.oasis.opendocument.text', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ods: 'application/vnd.oasis.opendocument.spreadsheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      odp: 'application/vnd.oasis.opendocument.presentation', pdf: 'application/pdf',
      png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp'
    };
    let text = null;
    if (['txt','md','html','json','csv','xml','js','css','rtf','docx','odt','xlsx','ods','pptx','odp'].includes(from)) {
      text = await extractDocumentText(blob, name);
    } else if (isPdfLike({ name, mime: blob.type })) {
      text = await extractPdfText(blob).catch(() => '');
    }
    if (text !== null) {
      if (to === 'docx') return { blob: buildDocx(text), name: getBaseName(name) + '.docx' };
      if (to === 'odt') return { blob: buildOdt(text), name: getBaseName(name) + '.odt' };
      if (to === 'xlsx') return { blob: buildXlsx(text), name: getBaseName(name) + '.xlsx' };
      if (to === 'ods') return { blob: buildOdt(text, 'application/vnd.oasis.opendocument.spreadsheet'), name: getBaseName(name) + '.ods' };
      if (to === 'pptx') return { blob: buildPptx(text), name: getBaseName(name) + '.pptx' };
      if (to === 'odp') return { blob: buildOdt(text, 'application/vnd.oasis.opendocument.presentation'), name: getBaseName(name) + '.odp' };
      if (to === 'rtf') return { blob: buildRtf(text), name: getBaseName(name) + '.rtf' };
      if (to === 'html') return { blob: new Blob([`<!doctype html><meta charset="utf-8"><title>${escapeHtml(getBaseName(name))}</title><body><pre>${escapeHtml(text)}</pre></body>`], { type: mime[to] }), name: getBaseName(name) + '.html' };
      if (to === 'json') {
        let value = text;
        try { value = JSON.stringify(JSON.parse(text), null, 2); } catch {}
        return { blob: new Blob([value], { type: mime[to] }), name: getBaseName(name) + '.json' };
      }
      return { blob: new Blob([text], { type: mime[to] || 'text/plain' }), name: getBaseName(name) + '.' + to };
    }
    if (['png','jpg','jpeg','webp'].includes(from) && ['png','jpeg','jpg','webp'].includes(to)) {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close && bitmap.close();
      const out = await new Promise(res => canvas.toBlob(res, to === 'jpg' ? 'image/jpeg' : (mime[to] || 'image/png'), 0.92));
      if (!out) throw new Error('Image conversion failed');
      return { blob: out, name: getBaseName(name) + '.' + (to === 'jpeg' ? 'jpg' : to) };
    }
    throw new Error(`Cannot convert ${from || 'file'} to ${to} offline`);
  }
  async function convertAndSaveItem(itemId) {
    const item = getItem(itemId);
    if (!item || item.kind !== 'file') return;
    const options = ['txt','md','html','json','csv','rtf','docx','odt','xlsx','pptx','png','jpg','webp','pdf'];
    showModal({
      title: 'Convert File',
      bodyHtml: `<p class="modal-message">Converts locally in this browser. Complex formatting may be simplified.</p><label class="field-label" for="convertTarget">Convert ${escapeHtml(item.name)} to</label><select id="convertTarget" class="text-input">${options.map(o => `<option value="${o}">.${o}</option>`).join('')}</select>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Convert', primary: true, onClick: async () => {
          const to = document.getElementById('convertTarget').value;
          const blob = await dbGetBlob(item.blobId);
          if (!blob) throw new Error('File data is missing');
          const out = await convertBlobTo(blob, item.name, to);
          const id = uid(); const blobId = 'blob_' + id;
          const hidden = isHiddenItem(item);
          await dbPutBlob(blobId, out.blob, { mime: out.blob.type, size: out.blob.size }, hidden);
          const copy = {
            ...item, id, blobId, name: uniqueName(item.parentId, out.name, 'file', id),
            mime: out.blob.type || guessMimeFromName(out.name), size: out.blob.size || 0,
            createdAt: now(), updatedAt: now(), openedAt: null, trashed: false, deletedAt: null, originalParentId: null
          };
          await dbPutItem(copy);
          state.itemsById.set(id, copy);
          logActivity('convert', id, `${getExt(item.name)} → ${to}`);
          render(); toast(`Saved ${copy.name}`);
          return true;
        }}
      ]
    });
  }

  function promptHiddenSetup() {
    showModal({
      title: 'Set Hidden Folder Password',
      bodyHtml: `
        <p class="modal-message">This password encrypts hidden files on this device. There is no account or recovery key — store it somewhere safe.</p>
        <label class="field-label" for="hiddenPw1">Password</label>
        <input id="hiddenPw1" class="text-input" type="password" autocomplete="new-password" />
        <label class="field-label" for="hiddenPw2" style="margin-top:10px;">Confirm password</label>
        <input id="hiddenPw2" class="text-input" type="password" autocomplete="new-password" />
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Set Password', primary: true, onClick: async () => {
          const pw = document.getElementById('hiddenPw1').value;
          const confirm = document.getElementById('hiddenPw2').value;
          if (!pw) { setModalError('Enter a password.'); return false; }
          if (pw.length < 4) { setModalError('Use at least 4 characters.'); return false; }
          if (pw !== confirm) { setModalError('Passwords do not match.'); return false; }
          try {
            await setupHiddenPassword(pw);
            render();
            toast('Hidden folder is ready');
            return true;
          } catch (err) { setModalError(err.message || 'Could not set password'); return false; }
        }}
      ]
    });
  }

  function promptHiddenUnlock() {
    showModal({
      title: 'Unlock Hidden Folder',
      bodyHtml: `
        <p class="modal-message">Enter your password to decrypt your hidden files.</p>
        <label class="field-label" for="hiddenPw">Password</label>
        <input id="hiddenPw" class="text-input" type="password" autocomplete="current-password" />
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Unlock', primary: true, onClick: async () => {
          const pw = document.getElementById('hiddenPw').value;
          if (!pw) { setModalError('Enter your password.'); return false; }
          try {
            await unlockHiddenPassword(pw);
            render();
            toast('Hidden folder unlocked');
            return true;
          } catch (err) { setModalError(err.message || 'Incorrect password'); return false; }
        }}
      ]
    });
  }

  function promptHiddenChange() {
    if (!state.hidden.hasPassword) { promptHiddenSetup(); return; }
    showModal({
      title: 'Change Hidden Password',
      bodyHtml: `
        <p class="modal-message">Enter your current password to authenticate, then choose a new one. All hidden files will be re-encrypted with the new password.</p>
        <label class="field-label" for="hiddenPwCurrent">Current password</label>
        <input id="hiddenPwCurrent" class="text-input" type="password" autocomplete="current-password" />
        <label class="field-label" for="hiddenPwNew" style="margin-top:10px;">New password</label>
        <input id="hiddenPwNew" class="text-input" type="password" autocomplete="new-password" />
        <label class="field-label" for="hiddenPwConfirm" style="margin-top:10px;">Confirm new password</label>
        <input id="hiddenPwConfirm" class="text-input" type="password" autocomplete="new-password" />
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Change Password', primary: true, onClick: async () => {
          const cur = document.getElementById('hiddenPwCurrent').value;
          const next = document.getElementById('hiddenPwNew').value;
          const confirm = document.getElementById('hiddenPwConfirm').value;
          if (!cur) { setModalError('Enter your current password.'); return false; }
          if (!next) { setModalError('Enter a new password.'); return false; }
          if (next.length < 4) { setModalError('Use at least 4 characters.'); return false; }
          if (next !== confirm) { setModalError('New passwords do not match.'); return false; }
          try {
            await changeHiddenPassword(cur, next);
            render();
            toast('Hidden password changed');
            return true;
          } catch (err) { setModalError(err.message || 'Could not change password'); return false; }
        }}
      ]
    });
  }

  function promptNewFolder() {
    showModal({
      title: 'New Folder',
      bodyHtml: `
        <label class="field-label" for="nameInput">Folder name</label>
        <input id="nameInput" class="text-input" type="text" value="New Folder" maxlength="120" />
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Create', primary: true, onClick: async () => {
          const name = document.getElementById('nameInput').value;
          await createFolder(activeFolderId(), name);
          hideModal();
          render();
          toast('Folder created');
        }}
      ]
    });
  }

  function promptNewTextFile() {
    showModal({
      title: 'New Text File',
      bodyHtml: `
        <label class="field-label" for="nameInput">File name</label>
        <input id="nameInput" class="text-input" type="text" value="Untitled.txt" maxlength="120" />
        <p class="modal-message" style="margin-top:10px;">The file will be created in the current folder and stored in your local vault.</p>
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Create', primary: true, onClick: async () => {
          const raw = normalizeName(document.getElementById('nameInput').value) || 'Untitled.txt';
          const name = raw.includes('.') ? raw : raw + '.txt';
          const id = uid();
          const blobId = 'blob_' + id;
          const parentId = activeFolderId();
          const hidden = isHiddenId(parentId);
          const blob = new Blob([''], { type: guessMimeFromName(name) || 'text/plain' });
          await dbPutBlob(blobId, blob, { mime: blob.type, size: blob.size }, hidden);
          const item = {
            id, kind: 'file', name: uniqueName(parentId, name, 'file'),
            parentId, hidden, size: 0, mime: blob.type, blobId,
            createdAt: now(), updatedAt: now(), openedAt: null, trashed: false, deletedAt: null, originalParentId: null,
            favorite: false, tags: []
          };
          await dbPutItem(item);
          state.itemsById.set(item.id, item);
          hideModal();
          render();
          openViewer(item.id, { autoEdit: true });
        }}
      ]
    });
  }

  function promptRename(item) {
    showModal({
      title: `Rename ${item.kind === 'folder' ? 'Folder' : 'File'}`,
      bodyHtml: `
        <label class="field-label" for="nameInput">Name</label>
        <input id="nameInput" class="text-input" type="text" value="${escapeHtml(item.name)}" maxlength="120" />
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Save', primary: true, onClick: async () => {
          const name = document.getElementById('nameInput').value;
          await renameItem(item.id, name);
          hideModal();
          render();
          if (state.viewer.itemId === item.id) updateViewerHeader(getItem(item.id));
          toast('Renamed');
        }}
      ]
    });
  }

  function showInfo(item) {
    const rootLabel = item.hidden ? 'Hidden' : 'On My Device';
    const path = (item.hidden ? item.parentId === HIDDEN_ROOT_ID : item.parentId === ROOT_FOLDER_ID)
      ? rootLabel : getPathItems(item.parentId).map(p => p.name).join(' / ') || rootLabel;
    const lines = [
      `<div class="modal-message"><strong>Name:</strong> ${escapeHtml(item.name)}</div>`,
      `<div class="modal-message" style="margin-top:8px;"><strong>Type:</strong> ${escapeHtml(item.kind === 'folder' ? 'Folder' : (item.mime || displayTypeLabel(item)))}</div>`,
      `<div class="modal-message" style="margin-top:8px;"><strong>Size:</strong> ${escapeHtml(item.kind === 'folder' ? '—' : formatBytes(item.size))}</div>`,
      `<div class="modal-message" style="margin-top:8px;"><strong>Location:</strong> ${escapeHtml(path)}</div>`,
      `<div class="modal-message" style="margin-top:8px;"><strong>Created:</strong> ${escapeHtml(formatDateTime(item.createdAt))}</div>`,
      `<div class="modal-message" style="margin-top:8px;"><strong>Modified:</strong> ${escapeHtml(formatDateTime(item.updatedAt))}</div>`,
    ];
    if (item.trashed && item.deletedAt) {
      lines.push(`<div class="modal-message" style="margin-top:8px;"><strong>Deleted:</strong> ${escapeHtml(formatDateTime(item.deletedAt))}</div>`);
      const daysLeft = Math.max(0, Math.ceil((item.deletedAt + TRASH_RETENTION_MS - now()) / (24*60*60*1000)));
      lines.push(`<div class="modal-message" style="margin-top:8px;"><strong>Auto-removal:</strong> ${daysLeft} day${daysLeft === 1 ? '' : 's'} left</div>`);
    }
    lines.push(`<div class="modal-message" style="margin-top:10px;"><strong>Favorite:</strong> ${item.favorite ? 'Yes' : 'No'}</div>`);
    lines.push(`<div class="modal-message" style="margin-top:8px;"><strong>Tags:</strong> ${escapeHtml(item.tags && item.tags.length ? item.tags.join(', ') : '—')}</div>`);
    if (item.kind === 'file' && (isImageLike(item) || isPdfLike(item))) {
      lines.push(`<div class="modal-message" style="margin-top:8px;"><strong>OCR:</strong> ${item.ocrText ? `Available (${escapeHtml(item.ocrLang || 'eng')}, ${escapeHtml(formatDateTime(item.ocrUpdatedAt))})` : 'Not run yet'}</div>`);
    }
    lines.push(`<div class="modal-message" style="margin-top:10px;">Stored locally in this app’s vault.</div>`);
    showModal({
      title: 'Info',
      bodyHtml: lines.join(''),
      actions: [{ label: 'Done', primary: true, onClick: () => true }]
    });
  }

  function confirmMoveToTrash(ids) {
    const count = ids.length;
    showModal({
      title: 'Delete',
      bodyHtml: `<p class="modal-message">${count === 1 ? 'Move this item to Recently Deleted?' : `Move ${count} items to Recently Deleted?`} Items are kept for 30 days unless you delete them permanently.</p>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Delete', danger: true, onClick: async () => {
          await moveItemsToTrash(ids);
          state.selectedIds.clear();
          state.selecting = false;
          hideModal();
          render();
          toast('Moved to Recently Deleted');
        }}
      ]
    });
  }

  function confirmDeletePermanently(ids) {
    const count = ids.length;
    showModal({
      title: 'Delete Permanently',
      bodyHtml: `<p class="modal-message">${count === 1 ? 'Delete this item permanently?' : `Delete ${count} items permanently?`} This cannot be undone.</p>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Delete Permanently', danger: true, onClick: async () => {
          await deleteItemsPermanently(ids);
          state.selectedIds.clear();
          state.selecting = false;
          hideModal();
          render();
          toast('Deleted permanently');
        }}
      ]
    });
  }
  async function restoreFromTrash(ids) {
    const n = await restoreItems(ids);
    state.selectedIds.clear();
    state.selecting = false;
    render();
    toast(n ? 'Restored' : 'Nothing to restore');
  }

  async function toggleFavorite(id) {
    const item = getItem(id);
    if (!item) return;
    item.favorite = !item.favorite;
    item.updatedAt = now();
    await dbPutItem(item);
    render();
    toast(item.favorite ? 'Added to Favorites' : 'Removed from Favorites');
  }

  async function updateTags(id, tagsRaw) {
    const item = getItem(id);
    if (!item) return;
    item.tags = normalizeTags(tagsRaw);
    item.updatedAt = now();
    await dbPutItem(item);
    render();
    toast('Tags updated');
  }

  function promptTags(item) {
    showModal({
      title: 'Tags',
      bodyHtml: `
        <label class="field-label" for="tagsInput">Tags (comma separated)</label>
        <input id="tagsInput" class="text-input" type="text" value="${escapeHtml(tagsToString(item.tags))}" maxlength="240" placeholder="work, important, ideas" />
        <p class="modal-message" style="margin-top:10px;">Search by tag from the search bar (for example: <strong>work</strong>).</p>
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Save', primary: true, onClick: async () => {
          const value = document.getElementById('tagsInput').value;
          await updateTags(item.id, value);
          hideModal();
        }}
      ]
    });
  }

  async function doDuplicate(id) {
    const copy = await duplicateFile(id);
    if (copy) {
      render();
      toast('Duplicated');
    }
  }

  async function exportItem(id) {
    const item = getItem(id);
    if (!item || item.kind !== 'file') return;
    const blob = await dbGetBlob(item.blobId);
    if (!blob) { toast('File data not found'); return; }
    downloadBlob(blob, item.name);
    toast('Export started');
  }

  async function exportItems(ids) {
    const fileIds = ids.filter(id => {
      const it = getItem(id);
      return it && it.kind === 'file';
    });
    if (!fileIds.length) { toast('No files to export'); return; }
    // Export sequentially (simple, offline). Browsers may prompt for multiple downloads.
    for (const id of fileIds) {
      await exportItem(id);
      await new Promise(r => setTimeout(r, 150));
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleError(err) {
    console.error(err);
    const msg = (err && err.message) ? err.message : 'Something went wrong';
    toast(msg, { duration: 3200 });
  }
  // -------------------- Viewer / Editor --------------------
  const PDF_MODE_KEY = 'vdv_pdfReaderMode';
  function getPdfMode() { const m = localStorage.getItem(PDF_MODE_KEY); return (m === 'page' || m === 'spread' || m === 'continuous') ? m : 'continuous'; }
  function savePdfMode(m) { localStorage.setItem(PDF_MODE_KEY, m); }
  function isPdfSpreadMode() { return getPdfMode() === 'spread' && window.innerWidth >= 900; }
  function pdfDocOpen() { return !!state.viewer.pdfDoc; }

  function clearViewerObjectUrl() {
    if (state.viewer.objectUrl) {
      try { URL.revokeObjectURL(state.viewer.objectUrl); } catch {}
      state.viewer.objectUrl = null;
    }
  }

  function cancelAllPdfRenders() {
    const v = state.viewer;
    if (!v) return;
    if (v.pdfPages && v.pdfPages.size) {
      for (const rec of v.pdfPages.values()) {
        if (rec.job) {
          rec.job.cancelled = true;
          if (rec.job.task) { try { rec.job.task.cancel(); } catch {} }
          rec.job = null;
        }
        if (rec.canvas) {
          // Release the iPadOS WebKit backing store immediately; don't wait for GC.
          rec.canvas.width = 0;
          rec.canvas.height = 0;
          rec.canvas.remove();
          rec.canvas = null;
        }
        rec.renderStarted = false;
        rec.rendered = false;
      }
    }
    if (v.pdfRenderQueue) v.pdfRenderQueue.length = 0;
    if (v.pdfRenderTasks && v.pdfRenderTasks.size) {
      for (const t of v.pdfRenderTasks.values()) { try { t.cancel && t.cancel(); } catch {} }
      v.pdfRenderTasks.clear();
    }
  }

  function cleanupPdfViewer() {
    const v = state.viewer;
    if (!v) return;
    cancelAllPdfRenders();
    if (v.pdfObserver) { try { v.pdfObserver.disconnect(); } catch {} v.pdfObserver = null; }
    if (v.pdfResizeObserver) { try { v.pdfResizeObserver.disconnect(); } catch {} v.pdfResizeObserver = null; }
    if (v.pdfResizeHandler) { window.removeEventListener('resize', v.pdfResizeHandler); v.pdfResizeHandler = null; }
    if (v.pdfDoc) { try { v.pdfDoc.destroy(); } catch {} v.pdfDoc = null; }
    if (v.pdfLoadingTask) { try { v.pdfLoadingTask.destroy(); } catch {} v.pdfLoadingTask = null; }
    v.pdfPageSizes = new Map();
    v.pdfPages = new Map();
    v.pdfTextCache = new Map();
    v.pdfSearchIndex = -1;
    v.pdfSearchMatches = [];
    v.pdfPageCount = 0;
    v.pdfCurrentPage = 1;
    v.pdfZoom = 1;
    v.pdfPanX = 0; v.pdfPanY = 0;
    v.pdfLastLayoutWidth = 0;
    setVdvStage(null);
  }

  function setViewerChromeVisible(visible) {
    if (!state.viewer) return;
    state.viewer.chromeVisible = visible;
    viewerTopbar.classList.toggle('hidden', !visible);
    // keep text toolbar in sync (only shown for text docs when chrome is visible)
    const item = getItem(state.viewer.itemId);
    const showTextTools = visible && !!item && (((isTextLike(item) || isOfficeLike(item)) && !isPdfLike(item)) || isImageLike(item));
    viewerTextToolbar.style.display = showTextTools ? 'flex' : 'none';
    viewerTextToolbar.classList.toggle('visible', showTextTools);
    if (showTextTools) viewerBody.style.paddingTop = 'calc(110px + var(--safe-top))';
    else if (viewerBody.classList.contains('text-mode')) viewerBody.style.paddingTop = 'calc(16px + var(--safe-top))';
  }
  function toggleViewerChrome() { setViewerChromeVisible(!state.viewer?.chromeVisible); }

  function updatePdfBubble() {
    if (!pdfDocOpen()) { pdfPageBubbleWrap.style.display = 'none'; pdfModePopover.style.display = 'none'; closePdfToolsPopover(); pdfPageBubble.setAttribute('aria-expanded','false'); return; }
    pdfPageBubbleWrap.style.display = 'flex';
    const mode = getPdfMode();
    const total = state.viewer.pdfPageCount || 1;
    let text = `${state.viewer.pdfCurrentPage || 1} of ${total}`;
    if (mode === 'spread' && isPdfSpreadMode()) {
      const a = state.viewer.pdfCurrentPage || 1;
      const b = Math.min(total, a + 1);
      text = a === b ? `${a} of ${total}` : `${a}\u2013${b} of ${total}`;
    }
    pdfPageBubbleText.textContent = text;
    pdfModePopover.querySelectorAll('[data-pdf-mode]').forEach(btn => {
      const active = btn.dataset.pdfMode === mode;
      btn.classList.toggle('active', active);
      const check = btn.querySelector('.pdf-mode-check');
      if (check) check.textContent = active ? '\u2713' : '';
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }

  const pdfToolsPopover = $('pdfToolsPopover');
  const pdfToolsBubble = $('pdfToolsBubble');
  const pdfSearchInput = $('pdfSearchInput');
  const pdfSearchMeta = $('pdfSearchMeta');

  function closePdfPopover() {
    pdfModePopover.style.display = 'none';
    pdfPageBubble.setAttribute('aria-expanded', 'false');
  }
  function closePdfToolsPopover() {
    if (pdfToolsPopover) pdfToolsPopover.style.display = 'none';
    if (pdfToolsBubble) pdfToolsBubble.setAttribute('aria-expanded', 'false');
  }
  function togglePdfPopover() {
    const open = pdfModePopover.style.display !== 'none';
    closePdfToolsPopover();
    pdfModePopover.style.display = open ? 'none' : 'block';
    pdfPageBubble.setAttribute('aria-expanded', open ? 'false' : 'true');
  }
  function togglePdfToolsPopover() {
    const open = pdfToolsPopover && pdfToolsPopover.style.display !== 'none';
    closePdfPopover();
    if (!pdfToolsPopover) return;
    pdfToolsPopover.style.display = open ? 'none' : 'block';
    pdfToolsBubble.setAttribute('aria-expanded', open ? 'false' : 'true');
    if (!open) setTimeout(() => pdfSearchInput && pdfSearchInput.focus(), 0);
  }

  function closeViewer(force = false) {
    if (!force && state.viewer.dirty) {
      showModal({
        title: 'Unsaved Changes',
        bodyHtml: '<p class="modal-message">You have unsaved changes. Save before closing?</p>',
        actions: [
          { label: 'Discard', danger: true, onClick: async () => { hideModal(); actuallyCloseViewer(); } },
          { label: 'Cancel', onClick: () => true },
          { label: 'Save', primary: true, onClick: async () => { await saveViewerEdits(); hideModal(); actuallyCloseViewer(); } },
        ]
      });
      return;
    }
    actuallyCloseViewer();
  }

  function actuallyCloseViewer() {
    clearViewerObjectUrl();
    cleanupPdfViewer();
    if (OCR_STATE.pdfDoc && typeof OCR_STATE.pdfDoc.destroy === 'function') {
      try { OCR_STATE.pdfDoc.destroy(); } catch {}
      OCR_STATE.pdfDoc = null;
      OCR_STATE.pdfSourceId = null;
    }
    if (OCR_STATE.pdfLoadingTask && typeof OCR_STATE.pdfLoadingTask.destroy === 'function') {
      try { OCR_STATE.pdfLoadingTask.destroy(); } catch {}
      OCR_STATE.pdfLoadingTask = null;
    }
    if (state.viewer && state.viewer.saveTimer) { clearTimeout(state.viewer.saveTimer); state.viewer.saveTimer = null; }
    state.viewer = { itemId: null, mode: 'view', dirty: false, originalText: '', objectUrl: null, saveTimer: null, findOpen: false, mdView: 'preview', chromeVisible: false, pdfDoc: null, pdfLoadingTask: null, pdfPageCount: 0, pdfCurrentPage: 1, pdfRenderTasks: new Map(), pdfObserver: null, pdfResizeObserver: null, pdfResizeHandler: null, pdfZoom: 1, pdfPanX: 0, pdfPanY: 0, pdfPageSizes: new Map(), pdfPages: new Map(), pdfRenderQueue: [], pdfQueueBusy: false, pdfLastLayoutWidth: 0 };
    viewerOverlay.style.display = 'none';
    viewerBody.innerHTML = '';
    viewerBody.className = 'viewer-body';
    viewerBody.style.paddingTop = '';
    viewerBody.style.overflow = '';
    viewerToolbarLeft.innerHTML = '';
    viewerStatus.textContent = '';
    viewerTextToolbar.style.display = 'none';
    viewerSaveBtn.style.display = 'none';
    viewerEditToggleBtn.style.display = 'none';
    const findBtn = document.getElementById('viewerFindBtn');
    if (findBtn) findBtn.style.display = 'none';
    if (viewerOcrBtn) viewerOcrBtn.style.display = 'none';
    pdfPageBubbleWrap.style.display = 'none';
    closePdfPopover();
    setViewerChromeVisible(false);
    closeFindBar();
    closeOcrPanel();
    document.body.style.overflow = '';
  }

  function updateViewerHeader(item) {
    viewerTitle.textContent = item ? item.name : 'Document';
    const parts = [];
    if (item) {
      parts.push(item.mime || displayTypeLabel(item));
      if (item.size) parts.push(formatBytes(item.size));
      if (item.ocrText) parts.push('OCR text available');
      parts.push('Saved locally');
    }
    viewerSub.textContent = parts.join(' • ');
  }

  async function openViewer(itemId, opts = {}) {
    const item = getItem(itemId);
    if (!item || item.kind !== 'file') return;
    if (item.trashed) { toast('Restore this file before opening'); return; }

    cleanupPdfViewer();
    clearViewerObjectUrl();
    viewerOverlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    setViewerChromeVisible(false); // clean full-screen mode on open
    updateViewerHeader(item);
    state.viewer.itemId = itemId;
    try { logActivity('open', itemId, item.name || ''); } catch {}
    state.viewer.mode = 'view';
    state.viewer.dirty = false;
    state.viewer.originalText = '';
    state.viewer.mdView = state.viewer.mdView || 'preview';
    state.viewer.chromeVisible = false;
    state.viewer.pdfDoc = null;
    state.viewer.pdfLoadingTask = null;
    state.viewer.pdfPageCount = 0;
    state.viewer.pdfCurrentPage = 1;
    state.viewer.pdfRenderTasks = new Map();
    state.viewer.pdfObserver = null;
    state.viewer.pdfResizeObserver = null;
    state.viewer.pdfResizeHandler = null;
    state.viewer.pdfPageSizes = new Map();
    state.viewer.pdfPages = new Map();
    state.viewer.pdfRenderQueue = [];
    state.viewer.pdfQueueBusy = false;
    state.viewer.pdfLastLayoutWidth = 0;
    state.viewer.pdfZoom = 1;
    state.viewer.pdfPanX = 0;
    state.viewer.pdfPanY = 0;
    closePdfPopover();
    closeFindBar();
    closeOcrPanel();
    viewerSaveBtn.style.display = 'none';
    viewerEditToggleBtn.style.display = isEditableTextFile(item) ? 'inline-flex' : 'none';
    viewerEditToggleBtn.textContent = 'Edit';
    const findBtn = document.getElementById('viewerFindBtn');
    if (findBtn) findBtn.style.display = (isTextLike(item) || isOfficeLike(item)) ? 'inline-flex' : 'none';
    if (viewerOcrBtn) viewerOcrBtn.style.display = (isImageLike(item) || isPdfLike(item)) ? 'inline-flex' : 'none';
    viewerTextToolbar.style.display = 'none';
    viewerToolbarLeft.innerHTML = '';
    viewerStatus.textContent = '';
    viewerBody.innerHTML = '';
    viewerBody.className = 'viewer-body';
    viewerBody.style.paddingTop = '';

    await touchOpened(itemId);
    await renderAsyncSafe();

    try {
      const blob = await dbGetBlob(item.blobId);
      if (!blob) throw new Error('File data is missing from the local vault');
      await renderViewerContent(item, blob);

      if (opts.autoEdit && isEditableTextFile(item)) {
        setViewerChromeVisible(true);
        await enterViewerEditMode();
        syncViewerTextToolbar();
      }
      if (opts.openOcr && (isImageLike(item) || isPdfLike(item))) {
        setViewerChromeVisible(true);
        openOcrPanel();
        loadOcrResultIntoPanel(item);
      }
    } catch (err) {
      handleError(err);
      setViewerChromeVisible(true);
      viewerBody.className = 'viewer-body text-mode';
      viewerBody.innerHTML = `<div class="viewer-content-card"><div class="doc-unsupported"><strong>Unable to open file</strong><p>${escapeHtml(err.message || 'Unknown error')}</p></div></div>`;
    }
  }
  function syncViewerTextToolbar() {
    const item = getItem(state.viewer.itemId);
    const show = !!item && isTextLike(item) && !isPdfLike(item);
    viewerTextToolbar.style.display = show ? 'flex' : 'none';
    viewerTextToolbar.classList.toggle('visible', show);
    viewerBody.classList.toggle('text-mode', show);
    // when text toolbar is visible, give content room below overlay bars
    if (show) {
      viewerBody.style.paddingTop = 'calc(110px + var(--safe-top))';
    } else {
      viewerBody.style.paddingTop = '';
    }
  }

  function getPdfViewport() { return viewerBody.querySelector('#pdfViewport'); }
  function getPdfPagesWrap() { return viewerBody.querySelector('#pdfPages'); }



  function updatePdfZoomTransform() {
    const wrap = getPdfPagesWrap();
    if (!wrap) return;
    const z = state.viewer.pdfZoom || 1;
    wrap.style.transform = `scale(${z})`;
    wrap.style.transformOrigin = 'top center';
    wrap.style.width = z > 1.01 ? `${100 / z}%` : '';
    const vp = getPdfViewport();
    if (vp) {
      const paged = getPdfMode() !== 'continuous';
      vp.style.overflow = (paged && z <= 1.01) ? 'hidden' : 'auto';
      vp.style.touchAction = (paged && z <= 1.01) ? 'none' : (paged ? 'pan-x pan-y pinch-zoom' : 'pan-x pan-y pinch-zoom');
    }
  }

  function setPdfZoom(nextZoom, opts = {}) {
    const vp = getPdfViewport();
    const wrap = getPdfPagesWrap();
    if (!vp || !wrap) return;
    const prev = state.viewer.pdfZoom || 1;
    const z = clamp(nextZoom, 1, 4);
    // keep center anchored roughly
    const cx = opts.centerX ?? (vp.clientWidth / 2);
    const cy = opts.centerY ?? (vp.clientHeight / 2);
    const rect = wrap.getBoundingClientRect();
    const contentX = (vp.scrollLeft + cx - (rect.left - vp.getBoundingClientRect().left + vp.scrollLeft)) / prev;
    const contentY = (vp.scrollTop + cy - (rect.top - vp.getBoundingClientRect().top + vp.scrollTop)) / prev;
    state.viewer.pdfZoom = z;
    updatePdfZoomTransform();
    // adjust scroll to keep point stable
    requestAnimationFrame(() => {
      const rect2 = wrap.getBoundingClientRect();
      const vpRect = vp.getBoundingClientRect();
      const originOffsetX = rect2.left - vpRect.left + vp.scrollLeft;
      const originOffsetY = rect2.top - vpRect.top + vp.scrollTop;
      vp.scrollLeft = (contentX * z + originOffsetX) - cx;
      vp.scrollTop = (contentY * z + originOffsetY) - cy;
    });
  }

  const PDF_MAX_CANVAS_PIXELS = 4000000;

  function pdfIsLarge() {
    const v = state.viewer;
    return (v.pdfPageCount || 0) > 100 || (v.pdfBlobSize || 0) > 8 * 1024 * 1024;
  }

  function computePdfScale(size, targetWidth) {
    const dprCap = pdfIsLarge() ? 1.25 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    let scale = (targetWidth / Math.max(1, size.width)) * dpr;
    const w = size.width * scale;
    const h = size.height * scale;
    if (w * h > PDF_MAX_CANVAS_PIXELS) {
      scale *= Math.sqrt(PDF_MAX_CANVAS_PIXELS / (w * h));
    }
    return { scale: Math.max(0.01, scale), dpr };
  }

  async function loadPdfPageSizes(pdf) {
    const sizes = new Map();
    for (let start = 1; start <= pdf.numPages; start += 40) {
      const end = Math.min(pdf.numPages, start + 39);
      const batch = [];
      for (let p = start; p <= end; p++) {
        batch.push(pdf.getPage(p).then((page) => {
          const vp = page.getViewport({ scale: 1 });
          sizes.set(p, { width: Math.max(1, vp.width), height: Math.max(1, vp.height) });
        }).catch(() => {}));
      }
      await Promise.all(batch);
    }
    const fallback = sizes.get(1) || { width: 612, height: 792 };
    for (let p = 1; p <= pdf.numPages; p++) {
      if (!sizes.has(p)) sizes.set(p, { ...fallback });
    }
    state.viewer.pdfPageSizes = sizes;
  }

  function applyPdfPlaceholderSize(rec) {
    const size = state.viewer.pdfPageSizes.get(rec.pageNum);
    if (!size) return;
    const width = getPdfTargetWidth(isPdfSpreadMode());
    if (rec.placeholder) {
      rec.placeholder.style.width = width + 'px';
      rec.placeholder.style.height = Math.max(1, Math.floor(width * size.height / size.width)) + 'px';
      rec.placeholder.style.aspectRatio = 'auto';
    }
    rec.shell.style.width = width + 'px';
  }

  function showPdfPageError(rec, err) {
    if (!rec || !rec.shell) return;
    if (rec.canvas) {
      rec.canvas.width = 0; rec.canvas.height = 0;
      rec.canvas.remove(); rec.canvas = null;
    }
    rec.renderStarted = false;
    if (rec.placeholder) rec.placeholder.style.display = '';
    const card = document.createElement('div');
    card.className = 'pdf-page-error';
    const name = (err && err.name) || 'Error';
    const msg = (err && err.message) || String(err);
    const title = document.createElement('strong');
    title.textContent = `Could not render page ${rec.pageNum}`;
    const detail = document.createElement('span');
    detail.textContent = `${name}: ${msg}`;
    const retry = document.createElement('button');
    retry.className = 'pill-btn';
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => {
      card.remove();
      if (rec.placeholder) rec.placeholder.style.display = 'none';
      startPdfPageRender(rec.pageNum);
    });
    card.appendChild(title);
    card.appendChild(detail);
    card.appendChild(retry);
    rec.shell.appendChild(card);
  }

  async function runPdfRenderJob(job) {
    const v = state.viewer;
    if (job.cancelled || !v.pdfDoc) return;
    const rec = v.pdfPages.get(job.pageNum);
    if (!rec || rec.job !== job) return;
    const size = v.pdfPageSizes.get(job.pageNum);
    if (!size) return;
    const targetWidth = getPdfTargetWidth(isPdfSpreadMode());
    const { scale } = computePdfScale(size, targetWidth);

    // Size the canvas before it is attached to the DOM: never show the default 300x150 box.
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-page-canvas';
    canvas.width = Math.max(1, Math.floor(size.width * scale));
    canvas.height = Math.max(1, Math.floor(size.height * scale));
    canvas.style.width = targetWidth + 'px';
    canvas.style.height = Math.max(1, Math.floor(targetWidth * size.height / size.width)) + 'px';
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (job.cancelled || rec.job !== job) { canvas.width = 0; canvas.height = 0; return; }

    rec.shell.appendChild(canvas);
    rec.canvas = canvas;
    if (rec.placeholder) rec.placeholder.style.display = 'none';

    let page = null;
    try {
      page = await v.pdfDoc.getPage(job.pageNum);
      if (job.cancelled || rec.job !== job) return;
      const viewport = page.getViewport({ scale });
      // Text overlays use CSS-pixel scale; the canvas may use a higher DPR-backed scale.
      const cssViewport = page.getViewport({ scale: targetWidth / Math.max(1, size.width) });
      const task = page.render({ canvasContext: ctx, viewport });
      job.task = task;
      v.pdfRenderTasks.set(canvas, task);
      await task.promise;
      if (!job.cancelled && rec.job === job) {
        canvas.classList.add('ready');
        rec.rendered = true;
        if (job.pageNum === 1) setVdvStage(null);
        if (state.viewer.pdfTextEnabled !== false) {
          try { await renderPdfTextLayer(page, cssViewport, rec, job); } catch (err) { console.warn('Text layer failed', err); }
        }
        if (!job.cancelled && rec.job === job) renderPdfPageAnnotations(rec);
      }
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      console.warn('PDF render error', err);
      showPdfPageError(rec, err);
    } finally {
      if (v.pdfRenderTasks.get(canvas) === job.task) v.pdfRenderTasks.delete(canvas);
      if (page) { try { page.cleanup(); } catch {} }
    }
  }

  function pumpPdfRenderQueue() {
    const v = state.viewer;
    if (!v || v.pdfQueueBusy) return;
    v.pdfQueueBusy = true;
    (async () => {
      try {
        while (v.pdfDoc && v.pdfRenderQueue.length) {
          const job = v.pdfRenderQueue.shift();
          if (!job || job.cancelled) continue;
          await runPdfRenderJob(job);
        }
      } finally {
        v.pdfQueueBusy = false;
        if (v.pdfDoc && v.pdfRenderQueue.length) pumpPdfRenderQueue();
      }
    })();
  }

  function startPdfPageRender(pageNum) {
    const v = state.viewer;
    const rec = v.pdfPages.get(pageNum);
    if (!rec || !v.pdfDoc || rec.renderStarted) return;
    rec.renderStarted = true;
    if (rec.placeholder) rec.placeholder.style.display = 'none';
    const job = { pageNum, cancelled: false, task: null, rec };
    rec.job = job;
    v.pdfRenderQueue.push(job);
    pumpPdfRenderQueue();
  }

  function evictPdfPage(pageNum) {
    const v = state.viewer;
    const rec = v.pdfPages.get(pageNum);
    if (!rec) return;
    if (rec.job) {
      rec.job.cancelled = true;
      if (rec.job.task) { try { rec.job.task.cancel(); } catch {} }
      rec.job = null;
    }
    if (rec.textTask) { try { rec.textTask.cancel(); } catch {} rec.textTask = null; }
    if (rec.textLayer) rec.textLayer.innerHTML = '';
    if (rec.annotationLayer) rec.annotationLayer.innerHTML = '';
    if (rec.formLayer) rec.formLayer.innerHTML = '';
    if (rec.canvas) {
      // Free the iPadOS backing store before removing the element.
      rec.canvas.width = 0;
      rec.canvas.height = 0;
      rec.canvas.remove();
      rec.canvas = null;
    }
    rec.renderStarted = false;
    rec.rendered = false;
    if (rec.placeholder) {
      rec.placeholder.style.display = '';
      if (rec.placeholder.parentNode !== rec.shell) rec.shell.insertBefore(rec.placeholder, rec.shell.firstChild);
      applyPdfPlaceholderSize(rec);
    }
  }

  function pdfDesiredPageNumbers() {
    const v = state.viewer;
    const mode = getPdfMode();
    const total = v.pdfPageCount || 1;
    const cur = clamp(v.pdfCurrentPage || 1, 1, total);
    if (mode === 'continuous') return [cur - 1, cur, cur + 1].filter((p) => p >= 1 && p <= total);
    if (isPdfSpreadMode()) {
      const a = (cur % 2 === 0) ? Math.max(1, cur - 1) : cur;
      return [a, a + 1].filter((p) => p <= total);
    }
    return [cur];
  }

  function pdfPageAtScrollCenter() {
    const v = state.viewer;
    const vp = getPdfViewport();
    if (!vp || !v.pdfPageSizes.size) return v.pdfCurrentPage || 1;
    const width = getPdfTargetWidth(false);
    const center = vp.scrollTop + vp.clientHeight / 2;
    let y = parseFloat(getComputedStyle(vp).paddingTop) || 0;
    for (let p = 1; p <= v.pdfPageCount; p++) {
      const s = v.pdfPageSizes.get(p);
      if (!s) continue;
      const h = width * s.height / s.width + 10;
      if (y + h / 2 >= center) return p;
      y += h;
    }
    return v.pdfPageCount;
  }

  function syncPdfCanvases() {
    const v = state.viewer;
    if (!v.pdfDoc || !v.pdfPages) return;
    const desired = new Set(pdfDesiredPageNumbers());
    for (const pageNum of Array.from(v.pdfPages.keys())) {
      if (!desired.has(pageNum)) evictPdfPage(pageNum);
    }
    for (const pageNum of desired) {
      const rec = v.pdfPages.get(pageNum);
      if (rec && !rec.canvas && !rec.renderStarted) startPdfPageRender(pageNum);
    }
  }

  function getPdfTargetWidth(spread) {
    const bodyW = viewerBody.clientWidth || window.innerWidth;
    const pad = 24;
    if (spread) {
      const gap = 10;
      return Math.floor(Math.min(900, (bodyW - pad * 2 - gap) / 2));
    }
    return Math.floor(Math.min(1100, bodyW - pad));
  }

  function buildPdfShells(mode) {
    const v = state.viewer;
    const vp = getPdfViewport();
    const wrap = getPdfPagesWrap();
    if (!vp || !wrap) return;
    if (v.pdfObserver) { try { v.pdfObserver.disconnect(); } catch {} v.pdfObserver = null; }
    vp.onscroll = null;
    wrap.innerHTML = '';
    v.pdfPages = new Map();

    const total = v.pdfPageCount || 1;
    const spread = isPdfSpreadMode();
    const paged = mode !== 'continuous';
    vp.className = paged ? 'pdf-reader fit-height' : 'pdf-reader';

    let cur = clamp(v.pdfCurrentPage || 1, 1, total);
    if (spread && cur % 2 === 0) cur = Math.max(1, cur - 1);
    v.pdfCurrentPage = cur;

    const rows = [];
    if (paged) {
      rows.push(pdfDesiredPageNumbers());
    } else {
      for (let p = 1; p <= total; p++) rows.push([p]);
    }

    for (const pages of rows) {
      let row = wrap;
      if (spread) {
        row = document.createElement('div');
        row.className = 'pdf-spread';
        wrap.appendChild(row);
      }
      for (const p of pages) {
        const shell = document.createElement('div');
        shell.className = 'pdf-page-shell';
        shell.dataset.page = String(p);
        const ph = document.createElement('div');
        ph.className = 'pdf-page-placeholder';
        shell.appendChild(ph);
        const textLayer = document.createElement('div');
        textLayer.className = 'pdf-text-layer';
        const annotationLayer = document.createElement('div');
        annotationLayer.className = 'pdf-annotation-layer';
        const formLayer = document.createElement('div');
        formLayer.className = 'pdf-form-layer';
        shell.appendChild(textLayer);
        shell.appendChild(annotationLayer);
        shell.appendChild(formLayer);
        row.appendChild(shell);
        const rec = { pageNum: p, shell, placeholder: ph, canvas: null, textLayer, annotationLayer, formLayer, textTask: null, job: null, renderStarted: false, rendered: false };
        v.pdfPages.set(p, rec);
        applyPdfPlaceholderSize(rec);
      }
    }

    if (!paged) {
      const io = new IntersectionObserver((entries) => {
        const visible = [];
        for (const e of entries) {
          if (e.isIntersecting) visible.push(Number(e.target.dataset.page));
        }
        if (visible.length) {
          const next = Math.min.apply(null, visible);
          if (next !== v.pdfCurrentPage) { v.pdfCurrentPage = next; updatePdfBubble(); }
        }
        syncPdfCanvases();
      }, { root: vp, rootMargin: '150px 0px', threshold: 0 });
      v.pdfObserver = io;
      for (const rec of v.pdfPages.values()) io.observe(rec.shell);

      let scrollTick = null;
      vp.onscroll = () => {
        if (scrollTick) return;
        scrollTick = requestAnimationFrame(() => {
          scrollTick = null;
          const next = pdfPageAtScrollCenter();
          if (next !== v.pdfCurrentPage) { v.pdfCurrentPage = next; updatePdfBubble(); }
          syncPdfCanvases();
        });
      };
    }
    updatePdfBubble();
  }

  async function renderPdfCurrentMode() {
    const v = state.viewer;
    if (!v.pdfDoc) return;
    cancelAllPdfRenders();
    buildPdfShells(getPdfMode());
    updatePdfZoomTransform();
    updatePdfBubble();
    syncPdfCanvases();
  }

  function goPdfPage(delta) {
    const mode = getPdfMode();
    if (mode === 'continuous') return;
    const total = state.viewer.pdfPageCount || 1;
    const spread = isPdfSpreadMode();
    const step = spread ? 2 : 1;
    let next = (state.viewer.pdfCurrentPage || 1) + (delta * step);
    next = clamp(next, 1, total);
    if (spread && next % 2 === 0) next = Math.max(1, next - 1);
    if (next === state.viewer.pdfCurrentPage) return;
    state.viewer.pdfCurrentPage = next;
    renderPdfCurrentMode().catch(handleError);
  }

  function attachPdfInteractions(viewport) {
    let pointers = new Map();
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let lastTapTime = 0;
    let lastTapX = 0; let lastTapY = 0;
    let swipeStart = null;
    let suppressClickUntil = 0;

    const dist = (a,b) => Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
    viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#pdfPageBubbleWrap')) return;
      viewport.setPointerCapture && viewport.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x:e.clientX, y:e.clientY, startX:e.clientX, startY:e.clientY, t:Date.now() });
      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        pinchStartDist = Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y);
        pinchStartZoom = state.viewer.pdfZoom || 1;
        swipeStart = null;
      } else if (pointers.size === 1) {
        swipeStart = { x:e.clientX, y:e.clientY, t:Date.now(), moved:false };
      }
    });
    viewport.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      const p = pointers.get(e.pointerId); p.x = e.clientX; p.y = e.clientY; pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        const d = Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y);
        if (pinchStartDist > 0) {
          const ratio = d / pinchStartDist;
          setPdfZoom(pinchStartZoom * ratio, { centerX: (pts[0].x+pts[1].x)/2 - viewport.getBoundingClientRect().left, centerY: (pts[0].y+pts[1].y)/2 - viewport.getBoundingClientRect().top });
          suppressClickUntil = Date.now() + 400;
        }
      } else if (swipeStart && pointers.size === 1) {
        const dx = e.clientX - swipeStart.x;
        const dy = e.clientY - swipeStart.y;
        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) swipeStart.moved = true;
      }
    });
    function endPointer(e) {
      const start = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) { pinchStartDist = 0; }
      if (!start) return;
      if (e.target.closest('#pdfPageBubbleWrap')) return;
      const dx = e.clientX - start.startX;
      const dy = e.clientY - start.startY;
      const dt = Date.now() - start.t;
      const moved = Math.abs(dx) > 10 || Math.abs(dy) > 10;
      const zoomed = (state.viewer.pdfZoom || 1) > 1.02;
      const mode = getPdfMode();

      // swipe page turn (paged modes, not zoomed)
      if (!zoomed && mode !== 'continuous' && moved && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2 && dt < 800) {
        goPdfPage(dx < 0 ? 1 : -1);
        suppressClickUntil = Date.now() + 400;
        swipeStart = null;
        return;
      }

      // tap / double tap
      if (!moved && dt < 350 && pointers.size === 0) {
        const now = Date.now();
        const nearLast = (now - lastTapTime) < 320 && Math.hypot(e.clientX-lastTapX, e.clientY-lastTapY) < 24;
        if (nearLast) {
          // double tap zoom
          const rect = viewport.getBoundingClientRect();
          if ((state.viewer.pdfZoom || 1) > 1.2) setPdfZoom(1, { centerX: e.clientX-rect.left, centerY: e.clientY-rect.top });
          else setPdfZoom(2.2, { centerX: e.clientX-rect.left, centerY: e.clientY-rect.top });
          lastTapTime = 0;
          suppressClickUntil = Date.now() + 500;
          return;
        }
        lastTapTime = now; lastTapX = e.clientX; lastTapY = e.clientY;

        if (Date.now() < suppressClickUntil) return;
        // tap zones / center toggle
        const rect = viewport.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const ratio = x / Math.max(1, rect.width);
        if (mode !== 'continuous' && !zoomed) {
          if (ratio < 0.28) { goPdfPage(-1); return; }
          if (ratio > 0.72) { goPdfPage(1); return; }
        }
        // center tap toggles chrome
        toggleViewerChrome();
      }
      swipeStart = null;
    }
    viewport.addEventListener('pointerup', endPointer);
    viewport.addEventListener('pointercancel', endPointer);

    // mouse wheel zoom (desktop convenience)
    viewport.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.12 : 0.9;
      setPdfZoom((state.viewer.pdfZoom || 1) * factor, { centerX: e.clientX-rect.left, centerY: e.clientY-rect.top });
    }, { passive:false });
  }

  async function renderPdfViewer(item, blob) {
    clearViewerObjectUrl();
    viewerBody.className = 'viewer-body';
    viewerBody.style.paddingTop = '';
    viewerBody.style.overflow = 'hidden';
    viewerTextToolbar.style.display = 'none';
    viewerTextToolbar.classList.remove('visible');
    viewerToolbarLeft.innerHTML = '';
    viewerStatus.textContent = '';
    pdfPageBubbleWrap.style.display = 'flex';
    closePdfPopover();

    const url = URL.createObjectURL(blob);
    state.viewer.objectUrl = url;

    viewerBody.innerHTML = `
      <div class="pdf-reader" id="pdfViewport">
        <div class="pdf-reader-loading" id="pdfLoading">Loading PDF…</div>
        <div class="pdf-pages" id="pdfPages" style="display:none;"></div>
      </div>
    `;

    const viewport = getPdfViewport();
    attachPdfInteractions(viewport);

    try {
      if (!window.pdfjsLib || typeof pdfjsLib.getDocument !== 'function') {
        throw new Error('PDF rendering library is not loaded');
      }
      setVdvStage('worker-init');
      state.viewer.pdfBlobSize = blob.size || 0;
      const bytes = await blob.arrayBuffer();
      const data = new Uint8Array(bytes.slice(0));
      const task = pdfjsLib.getDocument({ data, url: undefined });
      state.viewer.pdfLoadingTask = task;
      const pdf = await task.promise;
      state.viewer.pdfDoc = pdf;
      state.viewer.pdfPageCount = pdf.numPages;
      state.viewer.pdfCurrentPage = 1;
      state.viewer.pdfZoom = 1;
      state.viewer.pdfPanX = 0;
      state.viewer.pdfPanY = 0;
      setVdvStage('pdf-open');
      await loadPdfPageSizes(pdf);
      setVdvStage('render-page-1');
      const loading = viewerBody.querySelector('#pdfLoading');
      if (loading) loading.remove();
      const pagesWrap = getPdfPagesWrap();
      if (pagesWrap) pagesWrap.style.display = '';
      await renderPdfCurrentMode();
      updatePdfBubble();

      let rt = null;
      state.viewer.pdfLastLayoutWidth = viewport.clientWidth;
      if (typeof ResizeObserver === 'function') {
        state.viewer.pdfResizeObserver = new ResizeObserver(() => {
          const w = viewport.clientWidth;
          if (Math.abs(w - (state.viewer.pdfLastLayoutWidth || 0)) < 8) return;
          state.viewer.pdfLastLayoutWidth = w;
          clearTimeout(rt);
          rt = setTimeout(() => { if (state.viewer.pdfDoc) renderPdfCurrentMode().catch(console.warn); }, 180);
        });
        state.viewer.pdfResizeObserver.observe(viewport);
      } else {
        state.viewer.pdfResizeHandler = () => {
          const w = viewport.clientWidth;
          if (Math.abs(w - (state.viewer.pdfLastLayoutWidth || 0)) < 8) return;
          state.viewer.pdfLastLayoutWidth = w;
          clearTimeout(rt);
          rt = setTimeout(() => { if (state.viewer.pdfDoc) renderPdfCurrentMode().catch(console.warn); }, 180);
        };
        window.addEventListener('resize', state.viewer.pdfResizeHandler);
      }
    } catch (err) {
      console.error(err);
      const loading = viewerBody.querySelector('#pdfLoading');
      if (loading) {
        loading.className = 'pdf-reader-error';
        loading.innerHTML = '';
        const title = document.createElement('strong');
        title.textContent = 'Could not open this PDF';
        const detail = document.createElement('div');
        detail.textContent = `${(err && err.name) || 'Error'}: ${(err && err.message) || String(err)}`;
        const retry = document.createElement('button');
        retry.className = 'pill-btn';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => {
          cleanupPdfViewer();
          renderPdfViewer(item, blob).catch(handleError);
        });
        loading.appendChild(title);
        loading.appendChild(detail);
        loading.appendChild(retry);
      }
      throw err;
    }
  }

  async function renderViewerContent(item, blob) {
    viewerBody.innerHTML = '';
    viewerBody.style.overflow = '';
    viewerToolbarLeft.innerHTML = '';
    viewerTextToolbar.style.display = 'none';
    viewerTextToolbar.classList.remove('visible');
    pdfPageBubbleWrap.style.display = 'none';
    closePdfPopover();
    closePdfToolsPopover();

    if (isImageLike(item)) {
      viewerBody.className = 'viewer-body';
    viewerBody.style.paddingTop = '';
      const url = URL.createObjectURL(blob);
      state.viewer.objectUrl = url;
      const card = document.createElement('div');
      card.className = 'viewer-content-card';
      card.style.background = '#000';
      card.style.border = 'none';
      card.style.borderRadius = '0';
      card.innerHTML = `<div class="doc-image-wrap"><img src="${url}" alt="${escapeHtml(item.name)}"></div>`;
      viewerToolbarLeft.innerHTML = `<span style="font-size:13px;color:#a1a1a6;">${escapeHtml(displayTypeLabel(item))} • ${escapeHtml(formatBytes(item.size))}</span><button class="pill-btn" id="imageToolsBtn" style="margin-left:8px;">Edit Image</button><button class="pill-btn" id="imageConvertBtn" style="margin-left:8px;">Convert</button><button class="pill-btn" id="imageCommentsBtn" style="margin-left:8px;">Comments</button><button class="pill-btn" id="imageHistoryBtn" style="margin-left:8px;">Versions</button><button class="pill-btn" id="imageActivityBtn" style="margin-left:8px;">Activity</button>`;
      setTimeout(() => {
        document.getElementById('imageToolsBtn')?.addEventListener('click', () => openImageTools(item.id).catch(handleError));
        document.getElementById('imageConvertBtn')?.addEventListener('click', () => convertAndSaveItem(item.id).catch(handleError));
        document.getElementById('imageCommentsBtn')?.addEventListener('click', () => openCommentsPanel(item.id));
        document.getElementById('imageHistoryBtn')?.addEventListener('click', () => openVersionHistory(item.id).catch(handleError));
        document.getElementById('imageActivityBtn')?.addEventListener('click', () => openActivityLog(item.id).catch(handleError));
      }, 0);
      viewerTextToolbar.style.display = state.viewer.chromeVisible ? 'flex' : 'none';
      viewerTextToolbar.classList.toggle('visible', !!state.viewer.chromeVisible);
      viewerBody.appendChild(card);
      return;
    }

    if (isPdfLike(item)) {
      await renderPdfViewer(item, blob);
      return;
    }

    if (isTextLike(item) || isOfficeLike(item)) {
      viewerBody.className = 'viewer-body text-mode';
      const card = document.createElement('div');
      card.className = 'viewer-content-card';

      const text = isOfficeLike(item) ? await extractDocumentText(blob, item.name) : await blob.text();
      state.viewer.originalText = text;
      const note = document.createElement('div');
      note.className = 'inline-note';
      const markdown = isMarkdownFile(item);
      note.textContent = markdown
        ? 'Markdown file (local). Preview uses a safe local renderer. Switch to Source to edit.'
        : (isEditableTextFile(item)
          ? 'Text file (local). Find & Replace and autosave are available.'
          : 'Text preview (local). Find is available.');
      card.appendChild(note);

      const pre = document.createElement('pre');
      pre.className = 'doc-text';
      pre.id = 'docTextView';
      const codeExt = getExt(item.name);
      if (['json','xml','html','js','css'].includes(codeExt)) {
        pre.classList.add('doc-code');
        pre.innerHTML = highlightCode(text, codeExt);
      } else {
        pre.textContent = text;
      }

      if (markdown && state.viewer.mdView !== 'source') {
        const md = document.createElement('div');
        md.className = 'doc-markdown';
        md.id = 'docMarkdownView';
        md.innerHTML = renderMarkdownToHtml(text);
        card.appendChild(md);
        pre.hidden = true;
        card.appendChild(pre);
      } else {
        card.appendChild(pre);
      }

      const ext = getExt(item.name);
      let tools = `<span style="font-size:13px;color:#a1a1a6;">${escapeHtml(displayTypeLabel(item))} • ${escapeHtml(formatBytes(item.size))}</span>`;
      if (markdown) {
        tools += `<button class="pill-btn" id="mdViewBtn" style="margin-left:8px;">${state.viewer.mdView === 'source' ? 'Markdown Preview' : 'Source'}</button>`;
      }
      if (ext === 'json' || ext === 'xml') {
        tools += `<button class="pill-btn" id="formatBtn" style="margin-left:8px;">Format</button>`;
      } else if (ext === 'csv') {
        tools += `<button class="pill-btn" id="csvTableBtn" style="margin-left:8px;">Table View</button>`;
      }
      if (isRichEditable(item)) tools += `<button class="pill-btn" id="richEditBtn" style="margin-left:8px;">Rich Edit</button>`;
      tools += `<button class="pill-btn" id="validateBtn" style="margin-left:8px;">Validate</button>`;
      tools += `<button class="pill-btn" id="commentsBtn" style="margin-left:8px;">Comments</button>`;
      tools += `<button class="pill-btn" id="historyBtn" style="margin-left:8px;">Versions</button>`;
      tools += `<button class="pill-btn" id="activityBtn" style="margin-left:8px;">Activity</button>`;
      viewerToolbarLeft.innerHTML = tools;
      // keep hidden if chrome is hidden (full-screen open); setViewerChromeVisible manages visibility
      const showTextTools = !!state.viewer.chromeVisible;
      viewerTextToolbar.style.display = showTextTools ? 'flex' : 'none';
      viewerTextToolbar.classList.toggle('visible', showTextTools);
      viewerBody.style.paddingTop = showTextTools ? 'calc(110px + var(--safe-top))' : 'calc(16px + var(--safe-top))';

      setTimeout(() => {
        const mdBtn = viewerBody.querySelector('#mdViewBtn');
        if (mdBtn) mdBtn.addEventListener('click', async () => {
          state.viewer.mdView = state.viewer.mdView === 'source' ? 'preview' : 'source';
          const b = await dbGetBlob(getItem(item.id)?.blobId);
          if (b) await renderViewerContent(getItem(item.id), b);
        });
        const formatBtn = viewerBody.querySelector('#formatBtn');
        if (formatBtn) formatBtn.addEventListener('click', () => formatTextDocument(item.id));
        const csvBtn = viewerBody.querySelector('#csvTableBtn');
        if (csvBtn) csvBtn.addEventListener('click', () => toggleCsvTableView(item.id));
        const richBtn = viewerBody.querySelector('#richEditBtn');
        if (richBtn) richBtn.addEventListener('click', () => openRichEditor(item.id).catch(handleError));
        const validateBtn = viewerBody.querySelector('#validateBtn');
        if (validateBtn) validateBtn.addEventListener('click', () => validateTextDocument(item.id));
        const commentsBtn = viewerBody.querySelector('#commentsBtn');
        if (commentsBtn) commentsBtn.addEventListener('click', () => openCommentsPanel(item.id));
        const historyBtn = viewerBody.querySelector('#historyBtn');
        if (historyBtn) historyBtn.addEventListener('click', () => openVersionHistory(item.id).catch(handleError));
        const activityBtn = viewerBody.querySelector('#activityBtn');
        if (activityBtn) activityBtn.addEventListener('click', () => openActivityLog(item.id).catch(handleError));
      }, 0);

      viewerBody.appendChild(card);
      return;
    }

    viewerBody.className = 'viewer-body text-mode';
    const kindLabel = displayTypeLabel(item);
    const card = document.createElement('div');
    card.className = 'viewer-content-card';
    card.innerHTML = `
      <div class="doc-unsupported">
        <div style="font-size:18px;font-weight:700;color:#f5f5f7;margin-bottom:8px;">Preview not available</div>
        <p><strong>${escapeHtml(item.name)}</strong></p>
        <p>This file type (${escapeHtml(kindLabel)}) is stored in your local vault, but rich viewing/editing for it isn’t enabled yet.</p>
        <p>You can export the original file to your device.</p>
        <div class="actions" style="margin-top:14px;">
          <button class="pill-btn primary" id="fallbackExportBtn">Export / Save to Device</button>
          <button class="pill-btn" id="fallbackConvertBtn">Try Convert…</button>
        </div>
      </div>
    `;
    setTimeout(() => {
      const btn = card.querySelector('#fallbackExportBtn');
      if (btn) btn.addEventListener('click', () => exportItem(item.id));
      const conv = card.querySelector('#fallbackConvertBtn');
      if (conv) conv.addEventListener('click', () => convertAndSaveItem(item.id).catch(handleError));
    }, 0);
    viewerBody.appendChild(card);
  }
  async function enterViewerEditMode() {
    const item = getItem(state.viewer.itemId);
    if (!item || !isEditableTextFile(item)) return;
    setViewerChromeVisible(true);

    // For markdown preview mode, switch to source view first so the text node exists.
    if (isMarkdownFile(item) && !viewerBody.querySelector('#docTextView')) {
      state.viewer.mdView = 'source';
      const blob = await dbGetBlob(item.blobId);
      if (blob) await renderViewerContent(item, blob);
    }

    const pre = viewerBody.querySelector('#docTextView');
    if (!pre) return;
    state.viewer.mode = 'edit';
    state.viewer.editStartedAt = item.updatedAt || 0;
    let initialText = state.viewer.originalText ?? pre.textContent ?? '';
    let restoredDraft = false;
    const draft = getDraft(item.id);
    if (draft !== null && draft !== initialText) {
      const decision = await new Promise(resolve => {
        showModal({
          title: 'Draft Found',
          bodyHtml: '<p class="modal-message">A local unsaved draft exists for this file. Restore it or discard it?</p>',
          actions: [
            { label: 'Discard', onClick: () => { clearDraft(item.id); resolve('discard'); return true; } },
            { label: 'Restore Draft', primary: true, onClick: () => { resolve('restore'); return true; } }
          ]
        });
      });
      if (decision === 'restore') { initialText = draft; restoredDraft = true; }
    }
    state.viewer.dirty = restoredDraft;
    viewerEditToggleBtn.textContent = 'Preview';
    viewerSaveBtn.style.display = 'inline-flex';
    viewerSaveBtn.disabled = true;
    viewerStatus.textContent = 'Editing';

    const textarea = document.createElement('textarea');
    textarea.className = 'doc-textarea';
    textarea.id = 'docTextEditor';
    textarea.value = initialText;
    textarea.spellcheck = false;
    viewerSaveBtn.disabled = !state.viewer.dirty;
    viewerStatus.textContent = state.viewer.dirty ? 'Draft restored' : 'Editing';
    textarea.addEventListener('input', () => {
      state.viewer.dirty = textarea.value !== (state.viewer.originalText ?? '');
      viewerSaveBtn.disabled = !state.viewer.dirty;
      viewerStatus.textContent = state.viewer.dirty ? 'Unsaved changes' : 'No changes';
      saveDraft(item.id, textarea.value);
      scheduleAutosave();
    });

    pre.replaceWith(textarea);
    textarea.focus();
    syncViewerTextToolbar();
  }

  async function exitViewerEditMode() {
    const item = getItem(state.viewer.itemId);
    if (!item) return;
    const textarea = viewerBody.querySelector('#docTextEditor');
    if (!textarea) {
      state.viewer.mode = 'view';
      viewerEditToggleBtn.textContent = 'Edit';
      viewerSaveBtn.style.display = 'none';
      viewerStatus.textContent = '';
      return;
    }
    if (state.viewer.dirty) {
      // Ask to save
      let decision = 'cancel';
      await new Promise((resolve) => {
        showModal({
          title: 'Save changes?',
          bodyHtml: '<p class="modal-message">Save your changes before switching back to preview?</p>',
          actions: [
            { label: 'Discard', danger: true, onClick: () => { decision = 'discard'; resolve(); return true; } },
            { label: 'Cancel', onClick: () => { decision = 'cancel'; resolve(); return true; } },
            { label: 'Save', primary: true, onClick: async () => { decision = 'save'; resolve(); return true; } },
          ]
        });
      });
      if (decision === 'cancel') return;
      if (decision === 'save') await saveViewerEdits();
      if (decision === 'discard') {
        state.viewer.dirty = false;
      }
    }
    // Re-render content in view mode from saved blob
    const blob = await dbGetBlob(item.blobId);
    if (!blob) return;
    state.viewer.mode = 'view';
    viewerEditToggleBtn.textContent = 'Edit';
    viewerSaveBtn.style.display = 'none';
    viewerStatus.textContent = '';
    await renderViewerContent(getItem(item.id), blob);
  }

  function scheduleAutosave() {
    if (state.viewer.saveTimer) clearTimeout(state.viewer.saveTimer);
    state.viewer.saveTimer = setTimeout(() => {
      // Autosave only when in edit mode and dirty
      if (state.viewer.mode === 'edit' && state.viewer.dirty) {
        saveViewerEdits({ silent: true }).catch(handleError);
      }
    }, 1200);
  }

  // -------------------- Phase 2: Find / Replace / Format tools --------------------
  function openFindBar() {
    if (!(state.viewer.itemId && state.viewer.mode === 'view') && !(state.viewer.itemId && viewerBody.querySelector('#docTextEditor'))) return;
    const isText = !!viewerBody.querySelector('#docTextView') || !!viewerBody.querySelector('#docTextEditor');
    if (!isText) { toast('Find is only available for text documents'); return; }
    state.viewer.findOpen = true;
    viewerFindBar.style.display = 'flex';
    updateFindMeta();
    setTimeout(() => findInput.focus(), 0);
  }

  function closeFindBar() {
    state.viewer.findOpen = false;
    viewerFindBar.style.display = 'none';
    findMeta.textContent = '';
  }

  function getFindTarget() {
    return viewerBody.querySelector('#docTextEditor') || viewerBody.querySelector('#docTextView');
  }

  function getFindText() {
    const el = getFindTarget();
    return el ? (el.value ?? el.textContent ?? '') : '';
  }

  function setFindText(text) {
    const editor = viewerBody.querySelector('#docTextEditor');
    if (editor) {
      editor.value = text;
      state.viewer.dirty = text !== (state.viewer.originalText ?? '');
      viewerSaveBtn.disabled = !state.viewer.dirty;
      viewerStatus.textContent = state.viewer.dirty ? 'Unsaved changes' : 'No changes';
      scheduleAutosave();
    } else {
      const pre = viewerBody.querySelector('#docTextView');
      if (pre) pre.textContent = text;
    }
  }

  function findAllMatches(needle, text) {
    const query = String(needle || '');
    if (!query) return [];
    const hay = String(text || '');
    const out = [];
    let start = 0;
    const lowerHay = hay.toLowerCase();
    const lowerNeedle = query.toLowerCase();
    while (true) {
      const idx = lowerHay.indexOf(lowerNeedle, start);
      if (idx === -1) break;
      out.push({ start: idx, end: idx + query.length });
      start = idx + Math.max(1, query.length);
      // safety: avoid pathological loops on very short needles
      if (out.length > 100000) break;
    }
    return out;
  }

  let findMatchIndex = -1;
  function updateFindMeta() {
    const q = findInput.value || '';
    const matches = findAllMatches(q, getFindText());
    findMeta.textContent = q ? `${matches.length ? findMatchIndex + 1 : 0} / ${matches.length}` : '';
  }

  function highlightMatch(index) {
    const query = findInput.value || '';
    const text = getFindText();
    const matches = findAllMatches(query, text);
    if (!matches.length || !query) { updateFindMeta(); return; }
    findMatchIndex = ((index % matches.length) + matches.length) % matches.length;
    updateFindMeta();

    const editor = viewerBody.querySelector('#docTextEditor');
    if (editor) {
      const m = matches[findMatchIndex];
      editor.focus();
      editor.setSelectionRange(m.start, m.end);
      const lineHeight = 20;
      const approxLine = text.slice(0, m.start).split('\n').length - 1;
      editor.scrollTop = Math.max(0, approxLine * lineHeight - editor.clientHeight / 2);
    } else {
      // Preview mode: use CSS Custom Highlight when available, otherwise just count
      const pre = viewerBody.querySelector('#docTextView');
      if (!pre) return;
      const match = matches[findMatchIndex];
      const range = document.createRange();
      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      let node;
      let pos = 0;
      let startNode = null, startOffset = 0, endNode = null, endOffset = 0;
      while ((node = walker.nextNode())) {
        const len = node.textContent.length;
        if (!startNode && match.start >= pos && match.start <= pos + len) {
          startNode = node; startOffset = match.start - pos;
        }
        if (startNode && match.end <= pos + len) {
          endNode = node; endOffset = match.end - pos;
          break;
        }
        pos += len;
      }
      if (startNode && endNode) {
        try {
          range.setStart(startNode, startOffset);
          range.setEnd(endNode, endOffset);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          pre.scrollIntoView({ block: 'nearest' });
        } catch {}
      }
    }
  }

  async function persistCurrentText(text) {
    const item = getItem(state.viewer.itemId);
    if (!item) return;
    // In edit mode autosave handles persistence; in preview mode save immediately.
    if (state.viewer.mode === 'edit') {
      state.viewer.originalText = text;
      return;
    }
    const mime = item.mime || guessMimeFromName(item.name) || 'text/plain';
    const blob = new Blob([text], { type: mime });
    await updateFileBlob(item.id, blob, item.name);
    state.viewer.originalText = text;
    updateViewerHeader(getItem(item.id));
    render();
  }

  async function doReplaceOne() {
    const q = findInput.value || '';
    if (!q) return;
    const replacement = replaceInput.value ?? '';
    const text = getFindText();
    const matches = findAllMatches(q, text);
    if (!matches.length) { toast('No matches'); return; }
    const idx = findMatchIndex >= 0 ? findMatchIndex : 0;
    const m = matches[idx];
    const next = text.slice(0, m.start) + replacement + text.slice(m.end);
    setFindText(next);
    await persistCurrentText(next);
    toast('Replaced 1 match');
    setTimeout(() => highlightMatch(idx), 0);
  }

  async function doReplaceAll() {
    const q = findInput.value || '';
    if (!q) return;
    const replacement = replaceInput.value ?? '';
    const text = getFindText();
    const matches = findAllMatches(q, text);
    if (!matches.length) { toast('No matches'); return; }
    // Build result by walking matches across original positions (case-insensitive)
    let result = '';
    let cursor = 0;
    for (const m of matches) {
      result += text.slice(cursor, m.start) + replacement;
      cursor = m.end;
    }
    result += text.slice(cursor);
    setFindText(result);
    await persistCurrentText(result);
    findMatchIndex = -1;
    updateFindMeta();
    toast(`Replaced ${matches.length} match${matches.length === 1 ? '' : 'es'}`);
  }

  async function formatTextDocument(itemId) {
    const item = getItem(itemId);
    if (!item) return;
    const ext = getExt(item.name);
    const target = viewerBody.querySelector('#docTextEditor') || viewerBody.querySelector('#docTextView');
    if (!target) return;
    try {
      let formatted = '';
      const text = getFindText();
      if (ext === 'json') {
        const parsed = JSON.parse(text);
        formatted = JSON.stringify(parsed, null, 2);
      } else if (ext === 'xml') {
        formatted = formatXml(text);
      } else {
        toast('Format is not available for this file type');
        return;
      }
      setFindText(formatted);
      await persistCurrentText(formatted);
      if (state.viewer.mode === 'edit') await saveViewerEdits();
      toast('Formatted');
    } catch (err) {
      toast('Invalid ' + ext.toUpperCase() + ': ' + (err.message || 'Could not format'));
    }
  }

  function formatXml(xml) {
    const trimmed = String(xml || '').trim();
    const formatted = trimmed.replace(/>\s*</g, '>\n<');
    const lines = formatted.split('\n');
    let indent = 0;
    return lines.map(line => {
      const l = line.trim();
      if (!l) return '';
      if (l.startsWith('</')) indent = Math.max(0, indent - 1);
      const out = '  '.repeat(indent) + l;
      if (l.startsWith('<') && !l.startsWith('</') && !l.startsWith('<?') && !l.endsWith('/>') && !l.includes('</')) indent++;
      return out;
    }).join('\n');
  }

  function toggleCsvTableView(itemId) {
    const item = getItem(itemId);
    if (!item) return;
    const isTable = !!viewerBody.querySelector('.csv-table-wrap');
    if (isTable) {
      // Return to text view
      renderViewerFromCurrentBlob(item);
      return;
    }
    const text = getFindText();
    const rows = parseCsv(text);
    if (!rows.length) { toast('CSV appears empty'); return; }
    const card = document.createElement('div');
    card.className = 'csv-table-wrap';
    card.style.cssText = 'padding:12px;overflow:auto;';
    const table = document.createElement('table');
    table.className = 'csv-table';
    table.style.cssText = 'border-collapse:collapse;width:100%;font:13px/1.4 ui-monospace, monospace;';
    rows.slice(0, 500).forEach((row, r) => {
      const tr = document.createElement('tr');
      row.slice(0, 50).forEach(cell => {
        const el = document.createElement(r === 0 ? 'th' : 'td');
        el.textContent = cell;
        el.style.cssText = 'border:1px solid var(--border-soft);padding:6px 8px;text-align:left;white-space:pre;';
        if (r === 0) el.style.fontWeight = '600';
        tr.appendChild(el);
      });
      table.appendChild(tr);
    });
    card.appendChild(table);
    const note = document.createElement('div');
    note.className = 'inline-note';
    note.textContent = 'Table preview (first 500 rows). Edit text to change values.';
    const wrapper = document.createElement('div');
    wrapper.className = 'viewer-content-card';
    wrapper.appendChild(note);
    wrapper.appendChild(card);
    viewerBody.innerHTML = '';
    viewerBody.appendChild(wrapper);
    viewerToolbarLeft.innerHTML = `<span style="font-size:13px;color:var(--text-muted);">CSV Table View</span><button class="pill-btn" id="csvTextBtn" style="margin-left:8px;">Text View</button>`;
    document.getElementById('csvTextBtn')?.addEventListener('click', () => renderViewerFromCurrentBlob(item));
  }

  async function renderViewerFromCurrentBlob(item) {
    const blob = await dbGetBlob(item.blobId);
    if (!blob) return;
    await renderViewerContent(item, blob);
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else if (ch !== '\r') field += ch;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  async function saveViewerEdits(opts = {}) {
    const item = getItem(state.viewer.itemId);
    if (!item || !isEditableTextFile(item)) return;
    const textarea = viewerBody.querySelector('#docTextEditor');
    if (!textarea) return;
    const text = textarea.value;
    if (!opts.force && state.viewer.editStartedAt && item.updatedAt && item.updatedAt > state.viewer.editStartedAt + 1000) {
      const decision = await new Promise(resolve => {
        showModal({
          title: 'File Changed Elsewhere',
          bodyHtml: '<p class="modal-message">This file was modified while you were editing. Choose which copy to keep.</p>',
          actions: [
            { label: 'Keep Saved', danger: true, onClick: () => { resolve('saved'); return true; } },
            { label: 'Use My Draft', primary: true, onClick: () => { resolve('mine'); return true; } }
          ]
        });
      });
      if (decision === 'saved') {
        clearDraft(item.id);
        state.viewer.dirty = false;
        viewerSaveBtn.disabled = true;
        const blob = await dbGetBlob(item.blobId);
        if (blob) await renderViewerContent(getItem(item.id), blob);
        toast('Kept the saved version');
        return;
      }
      state.viewer.editStartedAt = item.updatedAt;
    }
    const before = state.viewer.originalText || '';
    if (before !== text) { try { await addChangeRecord(item.id, before, text, 'Text edit'); } catch {} }
    const mime = item.mime || guessMimeFromName(item.name) || 'text/plain';
    const blob = new Blob([text], { type: mime });
    await updateFileBlob(item.id, blob, item.name);
    clearDraft(item.id);
    state.viewer.originalText = text;
    state.viewer.dirty = false;
    viewerSaveBtn.disabled = true;
    viewerStatus.textContent = opts.silent ? 'Saved locally' : 'Saved';
    updateViewerHeader(getItem(item.id));
    render(); // update modified date/size in list
    if (!opts.silent) toast('Saved to vault');
    // revert status after a moment
    setTimeout(() => {
      if (state.viewer.itemId === item.id && !state.viewer.dirty) {
        viewerStatus.textContent = state.viewer.mode === 'edit' ? 'Editing' : '';
      }
    }, 1200);
  }
  // -------------------- Storage summary --------------------
  async function renderAsyncSafe() {
    // Keep UI responsive when called from background-ish places
    render();
  }

  // -------------------- Phase 3: Offline OCR --------------------
  function closeOcrPanel() {
    OCR_STATE.panelOpen = false;
    if (ocrPanel) ocrPanel.style.display = 'none';
  }

  function openOcrPanel() {
    const item = getItem(state.viewer.itemId);
    if (!item || !(isImageLike(item) || isPdfLike(item))) return;
    OCR_STATE.panelOpen = true;
    if (ocrPanel) ocrPanel.style.display = 'flex';
    if (ocrPageRangeField) ocrPageRangeField.style.display = isPdfLike(item) ? 'block' : 'none';
    if (isPdfLike(item) && OCR_STATE.pdfDoc) {
      ocrPageEnd.max = String(OCR_STATE.pdfDoc.numPages);
      ocrPageEnd.value = String(Math.min(Number(ocrPageEnd.value) || OCR_STATE.pdfDoc.numPages, OCR_STATE.pdfDoc.numPages));
    }
    if (!ocrVendorsAvailable()) {
      ocrStatus.textContent = ocrRequiresLocalServer()
        ? 'OCR needs a local web server (Workers cannot run from file://). Run serve.ps1 and open http://localhost:8000.'
        : 'OCR libraries are missing. Ensure vendor/tesseract and vendor/pdfjs are present.';
    } else {
      ocrStatus.textContent = item.ocrText
        ? `Saved OCR text from ${formatDateTime(item.ocrUpdatedAt)}.`
        : 'No OCR text saved yet. Run OCR to extract copyable text.';
    }
  }

  function loadOcrResultIntoPanel(item) {
    if (!item) return;
    if (ocrLangSelect) ocrLangSelect.value = item.ocrLang || 'eng';
    OCR_STATE.lastPages = Array.isArray(item.ocrPages) ? item.ocrPages.slice() : [];
    const pages = OCR_STATE.lastPages;
    const combined = item.ocrText || '';
    rebuildOcrPageSelect(pages.length);
    if (ocrResult) ocrResult.value = combined;
    if (ocrStatus) {
      ocrStatus.textContent = combined
        ? `Saved OCR text from ${formatDateTime(item.ocrUpdatedAt)}.`
        : 'No OCR text saved yet. Run OCR to extract copyable text.';
    }
  }

  function rebuildOcrPageSelect(pageCount) {
    if (!ocrPageSelect) return;
    const current = ocrPageSelect.value || 'all';
    ocrPageSelect.innerHTML = '<option value="all">All pages</option>';
    for (let i = 1; i <= pageCount; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `Page ${i}`;
      ocrPageSelect.appendChild(opt);
    }
    ocrPageSelect.value = (current && (current === 'all' || Number(current) <= pageCount)) ? current : 'all';
  }

  function displayOcrSelection() {
    const pages = OCR_STATE.lastPages || [];
    const sel = ocrPageSelect ? ocrPageSelect.value : 'all';
    if (sel === 'all' || !pages.length) {
      const item = getItem(state.viewer.itemId);
      if (ocrResult) ocrResult.value = item?.ocrText || '';
      return;
    }
    const idx = Number(sel) - 1;
    if (ocrResult) ocrResult.value = pages[idx] || '';
  }

  function setOcrBusy(busy) {
    OCR_STATE.busy = !!busy;
    if (ocrRunBtn) ocrRunBtn.disabled = !!busy;
    if (ocrCancelBtn) ocrCancelBtn.disabled = !busy;
    if (ocrProgressWrap) ocrProgressWrap.style.display = busy ? 'flex' : 'none';
    if (!busy && ocrProgressFill) ocrProgressFill.style.width = '0%';
  }

  function updateOcrProgress(text, pct) {
    if (ocrProgressText) ocrProgressText.textContent = text || 'Working…';
    if (ocrProgressFill) ocrProgressFill.style.width = `${clamp(Math.round(pct || 0), 0, 100)}%`;
  }

  function handleOcrLogger(m) {
    if (!m) return;
    const status = String(m.status || '');
    let label = status;
    if (status === 'loading tesseract core') label = 'Loading OCR engine…';
    else if (status === 'initializing tesseract') label = 'Initializing OCR…';
    else if (status === 'loading language traineddata') label = 'Loading language data…';
    else if (status === 'initializing api') label = 'Preparing recognizer…';
    else if (status === 'recognizing text') label = 'Recognizing text…';
    else label = status ? `${status}…` : 'Working…';

    const pageIndex = OCR_STATE.pageIndex || 0;
    const pageCount = OCR_STATE.pageCount || 1;
    const local = status === 'recognizing text' ? (m.progress || 0) : 0;
    const overall = ((pageIndex - 1 + local) / Math.max(1, pageCount)) * 100;
    updateOcrProgress(`${label}${pageCount > 1 ? ` (page ${pageIndex} of ${pageCount})` : ''}`, overall);
  }

  async function ensureOcrWorker(lang) {
    if (!window.Tesseract || typeof window.Tesseract.createWorker !== 'function') {
      throw new Error('Tesseract.js OCR library is not loaded');
    }
    if (OCR_STATE.worker && OCR_STATE.workerLang === lang) return OCR_STATE.worker;
    if (OCR_STATE.initPromise) return OCR_STATE.initPromise;

    if (OCR_STATE.worker) {
      try { await OCR_STATE.worker.terminate(); } catch {}
      OCR_STATE.worker = null;
      OCR_STATE.workerLang = null;
    }

    OCR_STATE.initPromise = window.Tesseract.createWorker(lang, 1, {
      workerPath: ocrVendorUrl('vendor/tesseract/worker.min.js'),
      corePath: ocrVendorUrl('vendor/tesseract/core'),
      langPath: ocrVendorUrl('vendor/tesseract/lang'),
      gzip: true,
      cacheMethod: 'write',
      logger: handleOcrLogger,
    }).then(worker => {
      OCR_STATE.worker = worker;
      OCR_STATE.workerLang = lang;
      return worker;
    }).finally(() => {
      OCR_STATE.initPromise = null;
    });

    return OCR_STATE.initPromise;
  }

  async function prepareImageCanvas(blob, minWidth = 1200) {
    let bitmap = null;
    let objectUrl = null;
    try {
      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(blob);
        const scale = Math.max(1, minWidth / Math.max(1, bitmap.width));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return canvas;
      }
      objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Could not decode image'));
        img.src = objectUrl;
      });
      const scale = Math.max(1, minWidth / Math.max(1, img.naturalWidth));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  async function getPdfDocumentForItem(item, blob) {
    if (!window.pdfjsLib || typeof window.pdfjsLib.getDocument !== 'function') {
      throw new Error('PDF rendering library is not loaded');
    }
    const key = `${item.id}:${item.updatedAt || 0}`;
    if (OCR_STATE.pdfDoc && OCR_STATE.pdfSourceId === key) return OCR_STATE.pdfDoc;
    const bytes = await blob.arrayBuffer();
    const data = new Uint8Array(bytes.slice(0));
    const task = window.pdfjsLib.getDocument({ data, url: undefined });
    const doc = await task.promise;
    if (OCR_STATE.pdfDoc && typeof OCR_STATE.pdfDoc.destroy === 'function') {
      try { await OCR_STATE.pdfDoc.destroy(); } catch {}
    }
    if (OCR_STATE.pdfLoadingTask && OCR_STATE.pdfLoadingTask !== task && typeof OCR_STATE.pdfLoadingTask.destroy === 'function') {
      try { await OCR_STATE.pdfLoadingTask.destroy(); } catch {}
    }
    OCR_STATE.pdfLoadingTask = task;
    OCR_STATE.pdfDoc = doc;
    OCR_STATE.pdfSourceId = key;
    return doc;
  }

  async function getPdfTextContent(pageNum) {
    const v = state.viewer;
    if (!v?.pdfDoc) return null;
    if (v.pdfTextCache?.has(pageNum)) return v.pdfTextCache.get(pageNum);
    const page = await v.pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();
    try { page.cleanup(); } catch {}
    const text = (content.items || []).map(i => i.str || '').join(' ').replace(/\s+/g, ' ').trim();
    const rec = { items: content.items || [], text };
    if (!v.pdfTextCache) v.pdfTextCache = new Map();
    v.pdfTextCache.set(pageNum, rec);
    return rec;
  }

  async function renderPdfTextLayer(page, viewport, rec, job) {
    const v = state.viewer;
    const content = await page.getTextContent();
    if (job.cancelled || rec.job !== job) return;
    const style = getComputedStyle(rec.textLayer);
    const scale = parseFloat(style.getPropertyValue('--scale-factor')) || 1;
    rec.textLayer.style.setProperty('--scale-factor', String(viewport.scale || scale));
    rec.textLayer.style.width = Math.floor(viewport.width) + 'px';
    rec.textLayer.style.height = Math.floor(viewport.height) + 'px';
    rec.textLayer.innerHTML = '';
    if (rec.textTask) { try { rec.textTask.cancel(); } catch {} }
    const task = pdfjsLib.renderTextLayer({
      textContentSource: content,
      container: rec.textLayer,
      viewport,
      textDivs: []
    });
    rec.textTask = task;
    await task.promise;
    if (rec.textTask === task) rec.textTask = null;
    if (job.cancelled || rec.job !== job) return;
    if (v.pdfSearchQuery) highlightPdfSearchInPage(rec.pageNum);
  }

  async function extractPdfText(blob) {
    if (!window.pdfjsLib) throw new Error('PDF library is not loaded');
    const data = new Uint8Array(await blob.arrayBuffer());
    const task = pdfjsLib.getDocument({ data, useWorkerFetch: false, isEvalSupported: false });
    const doc = await task.promise;
    const out = [];
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        out.push((content.items || []).map(i => i.str || '').join(' ').replace(/\s+/g, ' ').trim());
        try { page.cleanup(); } catch {}
      }
    } finally {
      try { await doc.destroy(); } catch {}
    }
    return out.filter(Boolean).join('\n\n');
  }

  function pdfAnnotationsFor(itemId) {
    const item = getItem(itemId);
    if (!item) return [];
    if (!Array.isArray(item.pdfAnnotations)) item.pdfAnnotations = [];
    return item.pdfAnnotations;
  }
  function pdfFormValuesFor(itemId) {
    const item = getItem(itemId);
    if (!item) return {};
    if (!item.pdfFormValues || typeof item.pdfFormValues !== 'object') item.pdfFormValues = {};
    return item.pdfFormValues;
  }
  function renderPdfPageAnnotations(rec) {
    if (!rec.annotationLayer) return;
    rec.annotationLayer.innerHTML = '';
    const anns = pdfAnnotationsFor(state.viewer.itemId).filter(a => Number(a.page) === rec.pageNum);
    for (const ann of anns) {
      if (ann.type === 'highlight' && Array.isArray(ann.rects)) {
        for (const r of ann.rects) {
          const div = document.createElement('div');
          div.className = 'pdf-hl-rect';
          div.style.left = (Number(r.x) || 0) + 'px';
          div.style.top = (Number(r.y) || 0) + 'px';
          div.style.width = Math.max(2, Number(r.w) || 0) + 'px';
          div.style.height = Math.max(2, Number(r.h) || 0) + 'px';
          div.title = ann.note || 'Highlight';
          rec.annotationLayer.appendChild(div);
        }
      } else if (ann.type === 'comment') {
        const btn = document.createElement('button');
        btn.className = 'pdf-note-marker';
        btn.type = 'button';
        btn.textContent = '💬';
        btn.style.left = (Number(ann.x) || 0) + 'px';
        btn.style.top = (Number(ann.y) || 0) + 'px';
        btn.title = ann.note || 'Comment';
        btn.addEventListener('click', () => toast(ann.note || 'Comment'));
        rec.annotationLayer.appendChild(btn);
      }
    }
    if (rec.formLayer) {
      rec.formLayer.innerHTML = '';
      const values = pdfFormValuesFor(state.viewer.itemId);
      const fields = Array.isArray(state.viewer.pdfFormFields) ? state.viewer.pdfFormFields.filter(f => Number(f.page) === rec.pageNum) : [];
      const size = state.viewer.pdfPageSizes?.get(rec.pageNum) || { width: 612, height: 792 };
      const scale = getPdfTargetWidth(isPdfSpreadMode()) / Math.max(1, size.width);
      for (const f of fields) {
        const input = document.createElement('input');
        input.className = 'pdf-form-field';
        input.value = values[f.id] || f.value || '';
        input.placeholder = f.name || 'Field';
        // PDF annotation rects use bottom-left origin; convert to top-left CSS pixels.
        const rect = f.rect || [40, size.height - 64, 160, size.height - 40];
        input.style.left = (rect[0] * scale) + 'px';
        input.style.top = ((size.height - rect[3]) * scale) + 'px';
        input.style.width = Math.max(40, (rect[2] - rect[0]) * scale) + 'px';
        input.style.height = Math.max(20, (rect[3] - rect[1]) * scale) + 'px';
        input.addEventListener('change', () => {
          values[f.id] = input.value;
          const item = getItem(state.viewer.itemId);
          if (item) { item.pdfFormValues = values; item.updatedAt = now(); dbPutItem(item); }
        });
        rec.formLayer.appendChild(input);
      }
    }
  }

  function highlightPdfSearchInPage(pageNum) {
    const q = String(state.viewer.pdfSearchQuery || '').toLowerCase();
    const rec = state.viewer.pdfPages?.get(pageNum);
    if (!rec?.textLayer) return;
    rec.textLayer.querySelectorAll('.pdf-search-hit,.pdf-search-current').forEach(el => el.classList.remove('pdf-search-hit', 'pdf-search-current'));
    if (!q) return;
    const hits = [];
    rec.textLayer.querySelectorAll('span').forEach(span => {
      const t = (span.textContent || '').toLowerCase();
      let from = 0;
      let found = false;
      while (true) {
        const at = t.indexOf(q, from);
        if (at < 0) break;
        found = true;
        hits.push(span); // one entry per occurrence, matching searchPdfText's matchOnPage index
        from = at + q.length;
      }
      if (found) span.classList.add('pdf-search-hit');
    });
    const current = state.viewer.pdfSearchMatches?.find(m => m.page === pageNum && m.index === state.viewer.pdfSearchIndex);
    if (current && hits[current.matchOnPage]) hits[current.matchOnPage].classList.add('pdf-search-current');
  }

  async function searchPdfText(query) {
    const v = state.viewer;
    v.pdfSearchQuery = query || '';
    v.pdfSearchMatches = [];
    v.pdfSearchIndex = -1;
    if (!v.pdfDoc || !query) {
      for (const rec of v.pdfPages.values()) highlightPdfSearchInPage(rec.pageNum);
      if (pdfSearchMeta) pdfSearchMeta.textContent = 'Text layer is available for selection and search.';
      return;
    }
    try {
      for (let p = 1; p <= v.pdfPageCount; p++) {
        const content = await getPdfTextContent(p);
        if (!content) continue;
        const hay = content.text.toLowerCase();
        const needle = query.toLowerCase();
        let from = 0;
        let onPage = 0;
        while (true) {
          const at = hay.indexOf(needle, from);
          if (at < 0) break;
          v.pdfSearchMatches.push({ page: p, index: v.pdfSearchMatches.length - 1, matchOnPage: onPage++, at });
          from = at + Math.max(1, needle.length);
        }
      }
      for (const rec of v.pdfPages.values()) highlightPdfSearchInPage(rec.pageNum);
      if (pdfSearchMeta) pdfSearchMeta.textContent = v.pdfSearchMatches.length
        ? `${v.pdfSearchMatches.length} match${v.pdfSearchMatches.length === 1 ? '' : 'es'} found`
        : 'No matches in the text layer. Scanned pages need OCR first.';
      if (v.pdfSearchMatches.length) goPdfSearchMatch(0);
    } catch (err) {
      if (pdfSearchMeta) pdfSearchMeta.textContent = 'Search failed: ' + (err?.message || String(err));
    }
  }

  function goPdfSearchMatch(index) {
    const v = state.viewer;
    if (!v.pdfSearchMatches?.length) return;
    index = (index + v.pdfSearchMatches.length) % v.pdfSearchMatches.length;
    v.pdfSearchIndex = index;
    const match = v.pdfSearchMatches[index];
    if (v.pdfCurrentPage !== match.page) {
      v.pdfCurrentPage = match.page;
      renderPdfCurrentMode().catch(() => {});
    } else {
      for (const p of v.pdfPages.keys()) highlightPdfSearchInPage(p);
    }
    if (pdfSearchMeta) pdfSearchMeta.textContent = `${index + 1} of ${v.pdfSearchMatches.length}`;
  }

  async function loadPdfFormFields() {
    const v = state.viewer;
    if (!v?.pdfDoc) return;
    const fields = [];
    for (let p = 1; p <= v.pdfPageCount; p++) {
      const page = await v.pdfDoc.getPage(p);
      const anns = await page.getAnnotations({ intent: 'display' });
      for (const a of anns) {
        if (!a.fieldName || a.subtype !== 'Widget') continue;
        fields.push({ id: a.fieldName, name: a.fieldName, value: a.fieldValue || '', page: p, rect: a.rect || [40, 40, 160, 64] });
      }
      try { page.cleanup(); } catch {}
    }
    v.pdfFormFields = fields;
    for (const [p, rec] of v.pdfPages) renderPdfPageAnnotations(rec);
    toast(fields.length ? `${fields.length} form field${fields.length === 1 ? '' : 's'} found` : 'No fillable form fields found');
    if (fields.length) openPdfFormFields(fields);
  }

  function openPdfFormFields(fields) {
    const values = pdfFormValuesFor(state.viewer.itemId);
    const html = fields.map((f, i) => `<label class="sidebar-field"><span>${escapeHtml(f.name)} (page ${f.page})</span><input class="text-input pdf-form-input" data-field="${escapeHtml(f.id)}" value="${escapeHtml(values[f.id] || f.value || '')}" /></label>`).join('');
    showModal({
      title: 'Fill PDF Form',
      bodyHtml: `<p class="modal-message">Values are stored locally with this document and shown over the PDF.</p>${html}`,
      actions: [
        { label: 'Close', onClick: () => true },
        { label: 'Save', primary: true, onClick: async () => {
          document.querySelectorAll('.pdf-form-input').forEach(inp => { values[inp.dataset.field] = inp.value; });
          const item = getItem(state.viewer.itemId);
          if (item) { item.pdfFormValues = values; item.updatedAt = now(); await dbPutItem(item); }
          for (const rec of state.viewer.pdfPages.values()) renderPdfPageAnnotations(rec);
          toast('Form values saved locally');
          return true;
        }}
      ]
    });
  }

  async function highlightSelectionInPdf() {
    const v = state.viewer;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !sel.toString().trim()) { toast('Select text on the PDF first'); return; }
    const range = sel.getRangeAt(0);
    const shell = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer.closest('.pdf-page-shell')
      : range.commonAncestorContainer.parentElement?.closest('.pdf-page-shell');
    if (!shell) { toast('Select text inside a PDF page'); return; }
    const page = Number(shell.dataset.page);
    const shellRect = shell.getBoundingClientRect();
    const rects = Array.from(range.getClientRects()).map(r => ({
      x: Math.round(r.left - shellRect.left), y: Math.round(r.top - shellRect.top),
      w: Math.round(r.width), h: Math.round(r.height)
    })).filter(r => r.w > 1 && r.h > 1);
    if (!rects.length) { toast('Could not measure selection'); return; }
    const anns = pdfAnnotationsFor(v.itemId);
    anns.push({ id: uid(), type: 'highlight', page, rects, note: sel.toString().slice(0, 200), createdAt: now() });
    const item = getItem(v.itemId);
    if (item) { item.pdfAnnotations = anns; item.updatedAt = now(); await dbPutItem(item); }
    renderPdfPageAnnotations(v.pdfPages.get(page));
    logActivity('highlight', v.itemId, `Page ${page}`);
    toast('Highlight saved locally');
    sel.removeAllRanges();
  }

  async function addPdfCommentAtPage() {
    const v = state.viewer;
    showModal({
      title: 'Add PDF Comment',
      bodyHtml: `<p class="modal-message">Add a local comment. It will be pinned to the current page.</p><label class="field-label" for="pdfCommentText">Comment</label><textarea id="pdfCommentText" class="text-input" rows="4"></textarea>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Add', primary: true, onClick: async () => {
          const text = document.getElementById('pdfCommentText').value.trim();
          if (!text) return true;
          const anns = pdfAnnotationsFor(v.itemId);
          anns.push({ id: uid(), type: 'comment', page: v.pdfCurrentPage || 1, x: 12, y: 12 + (anns.filter(a => a.page === v.pdfCurrentPage).length * 26), note: text, createdAt: now() });
          const item = getItem(v.itemId);
          if (item) { item.pdfAnnotations = anns; item.updatedAt = now(); await dbPutItem(item); }
          const rec = v.pdfPages.get(v.pdfCurrentPage);
          if (rec) renderPdfPageAnnotations(rec);
          addFileComment(v.itemId, text);
          toast('Comment added locally');
          return true;
        }}
      ]
    });
  }

  function openPdfAnnotationsPanel() {
    const item = getItem(state.viewer.itemId);
    const anns = pdfAnnotationsFor(state.viewer.itemId);
    const html = anns.length ? anns.map(a => `<div class="history-row"><div class="history-main"><strong>${escapeHtml(a.type)} · page ${a.page}</strong><span>${escapeHtml(a.note || '')}</span></div><button class="pill-btn danger" data-ann-del="${escapeHtml(a.id)}">Delete</button></div>`).join('') : '<p class="modal-message">No annotations yet.</p>';
    showModal({ title: 'PDF Annotations', bodyHtml: `<div class="history-list">${html}</div>`, actions: [{ label: 'Close', primary: true, onClick: () => true }] });
    modalBody.querySelectorAll('[data-ann-del]').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.annDel;
      if (item) { item.pdfAnnotations = anns.filter(a => a.id !== id); item.updatedAt = now(); await dbPutItem(item); }
      for (const rec of state.viewer.pdfPages.values()) renderPdfPageAnnotations(rec);
      hideModal(); openPdfAnnotationsPanel();
    }));
  }

  async function createPdfFromCanvasList(canvases, name) {
    if (!canvases.length) throw new Error('No pages to export');
    const enc = new TextEncoder();
    const chunks = [];
    let offset = 0;
    const offsets = [0];
    const push = (value) => {
      const bytes = typeof value === 'string' ? enc.encode(value) : value;
      chunks.push(bytes);
      offset += bytes.length;
    };
    const writeObj = (num, body) => { offsets[num] = offset; push(body); };
    const imageObjs = [];
    for (let i = 0; i < canvases.length; i++) {
      const dataUrl = canvases[i].toDataURL('image/jpeg', 0.9);
      const base64 = dataUrl.split(',')[1] || '';
      const raw = atob(base64);
      const bytes = new Uint8Array(raw.length);
      for (let j = 0; j < raw.length; j++) bytes[j] = raw.charCodeAt(j);
      const w = canvases[i].width; const h = canvases[i].height;
      const objNum = 5 + i * 3; // image, content, page - keeps object numbers unique
      imageObjs.push({ objNum, w, h, bytes, contentNum: objNum + 1, pageNum: objNum + 2 });
    }
    push('%PDF-1.4\n');
    writeObj(1, '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    writeObj(2, `2 0 obj\n<< /Type /Pages /Kids [${imageObjs.map(o => `${o.pageNum} 0 R`).join(' ')}] /Count ${imageObjs.length} >>\nendobj\n`);
    writeObj(3, '3 0 obj\n<< /Font << /F1 4 0 R >> >>\nendobj\n');
    writeObj(4, '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
    for (const o of imageObjs) {
      writeObj(o.objNum, `${o.objNum} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${o.w} /Height ${o.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${o.bytes.length} >>\nstream\n`);
      push(o.bytes);
      push('\nendstream\nendobj\n');
      const content = `q ${o.w} 0 0 ${o.h} 0 0 cm /Im${o.objNum} Do Q`;
      writeObj(o.contentNum, `${o.contentNum} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    }
    for (const o of imageObjs) {
      const page = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${o.w} ${o.h}] /Resources << /XObject << /Im${o.objNum} ${o.objNum} 0 R >> /Font << /F1 4 0 R >> >> /Contents ${o.contentNum} 0 R >>`;
      writeObj(o.pageNum, `${o.pageNum} 0 obj\n${page}\nendobj\n`);
    }
    const xrefOffset = offset;
    const maxObj = imageObjs.length ? imageObjs[imageObjs.length - 1].pageNum : 4;
    let xref = `xref\n0 ${maxObj + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= maxObj; i++) xref += String(offsets[i] || 0).padStart(10, '0') + ' 00000 n \n';
    push(xref);
    push(`trailer\n<< /Size ${maxObj + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
    return new Blob(chunks, { type: 'application/pdf' });
  }
  async function renderPdfPagesToCanvases(doc, pages) {
    const out = [];
    for (const p of pages) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1.6 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      try { page.cleanup(); } catch {}
      out.push(canvas);
      await new Promise(r => setTimeout(r, 0));
    }
    return out;
  }
  function savePdfBlobAsItem(blob, name) {
    const item = getItem(state.viewer.itemId);
    if (!item) return;
    const id = uid(); const blobId = 'blob_' + id;
    return dbPutBlob(blobId, blob, { mime: 'application/pdf', size: blob.size }, isHiddenItem(item)).then(async () => {
      const copy = { ...item, id, blobId, name: uniqueName(item.parentId, name, 'file', id), mime: 'application/pdf', size: blob.size, createdAt: now(), updatedAt: now(), openedAt: null, trashed: false, deletedAt: null, originalParentId: null };
      await dbPutItem(copy);
      state.itemsById.set(id, copy);
      logActivity('pdf-edit', id, name);
      render();
      openViewer(id);
      toast(`Saved ${copy.name}`);
    });
  }
  function promptPdfReorder() {
    const total = state.viewer.pdfPageCount || 0;
    if (!total) return;
    let order = Array.from({ length: total }, (_, i) => i + 1);
    showModal({
      title: 'Reorder Pages',
      bodyHtml: `<p class="modal-message">Use the arrows to reorder, then save a new PDF.</p><div id="reorderList" class="history-list">${order.map((p, i) => `<div class="history-row" data-page="${p}"><div class="history-main"><strong>Page ${p}</strong></div><div class="history-actions"><button class="pill-btn" data-move="up" data-i="${i}">↑</button><button class="pill-btn" data-move="down" data-i="${i}">↓</button></div></div>`).join('')}</div>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Save New PDF', primary: true, onClick: async () => {
          const canvases = await renderPdfPagesToCanvases(state.viewer.pdfDoc, order);
          const blob = await createPdfFromCanvasList(canvases, 'reordered.pdf');
          await savePdfBlobAsItem(blob, getBaseName(getItem(state.viewer.itemId).name) + '_reordered.pdf');
          return true;
        }}
      ]
    });
    const sync = () => {
      modalBody.querySelectorAll('[data-page]').forEach(row => {
        const i = Number(row.dataset.i ?? Array.from(row.parentNode.children).indexOf(row));
        row.querySelector('[data-move="up"]').disabled = i === 0;
        row.querySelector('[data-move="down"]').disabled = i === order.length - 1;
      });
    };
    modalBody.querySelectorAll('[data-move]').forEach(btn => btn.addEventListener('click', () => {
      const row = btn.closest('[data-page]');
      const i = Array.from(row.parentNode.children).indexOf(row);
      const j = btn.dataset.move === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= order.length) return;
      const rows = Array.from(modalBody.querySelectorAll('[data-page]'));
      [order[i], order[j]] = [order[j], order[i]];
      [rows[i], rows[j]] = [rows[j], rows[i]];
      rows[j].parentNode.insertBefore(rows[j], rows[i]);
      sync();
    }));
    sync();
  }
  function promptPdfSplit() {
    const total = state.viewer.pdfPageCount || 0;
    if (!total) return;
    showModal({
      title: 'Split PDF',
      bodyHtml: `<p class="modal-message">Save a new PDF containing a page range.</p><label class="sidebar-field"><span>From page</span><input id="splitFrom" class="text-input" type="number" min="1" max="${total}" value="1" /></label><label class="sidebar-field"><span>To page</span><input id="splitTo" class="text-input" type="number" min="1" max="${total}" value="${total}" /></label>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Save Split', primary: true, onClick: async () => {
          const from = clamp(Number(document.getElementById('splitFrom').value) || 1, 1, total);
          const to = clamp(Number(document.getElementById('splitTo').value) || total, from, total);
          const pages = Array.from({ length: to - from + 1 }, (_, i) => from + i);
          const canvases = await renderPdfPagesToCanvases(state.viewer.pdfDoc, pages);
          const blob = await createPdfFromCanvasList(canvases, 'split.pdf');
          await savePdfBlobAsItem(blob, getBaseName(getItem(state.viewer.itemId).name) + `_pages_${from}-${to}.pdf`);
          return true;
        }}
      ]
    });
  }
  async function promptPdfMerge() {
    const current = getItem(state.viewer.itemId);
    const candidates = allItems().filter(i => i.kind === 'file' && isPdfLike(i) && i.id !== current.id && !i.trashed);
    if (!candidates.length) { toast('Import another PDF first to merge'); return; }
    showModal({
      title: 'Merge PDFs',
      bodyHtml: `<p class="modal-message">Select a PDF to append after the current document. Pages are rasterized locally.</p><label class="field-label" for="mergeTarget">PDF to append</label><select id="mergeTarget" class="text-input">${candidates.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select>`,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Merge', primary: true, onClick: async () => {
          const id = document.getElementById('mergeTarget').value;
          const blob = await dbGetBlob(getItem(id).blobId);
          const data = new Uint8Array(await blob.arrayBuffer());
          const task = pdfjsLib.getDocument({ data, useWorkerFetch: false, isEvalSupported: false });
          const doc = await task.promise;
          const pages = [];
          for (let p = 1; p <= state.viewer.pdfPageCount; p++) pages.push(p);
          const extra = [];
          for (let p = 1; p <= doc.numPages; p++) extra.push(p);
          const canvases = await renderPdfPagesToCanvases(state.viewer.pdfDoc, pages);
          const canvases2 = await renderPdfPagesToCanvases(doc, extra);
          try { await doc.destroy(); } catch {}
          const out = await createPdfFromCanvasList([...canvases, ...canvases2], 'merged.pdf');
          await savePdfBlobAsItem(out, getBaseName(current.name) + '_merged.pdf');
          return true;
        }}
      ]
    });
  }

  // -------------------- Rich editing, validation and image tools --------------------
  const RICH_EXTS = new Set(['html', 'htm', 'md', 'markdown', 'txt', 'rtf', 'docx', 'odt']);
  function isRichEditable(item) {
    return !!item && item.kind === 'file' && (RICH_EXTS.has(getExt(item.name)) || isMarkdownFile(item));
  }
  async function loadRichHtml(item) {
    const blob = await dbGetBlob(item.blobId);
    if (!blob) return '';
    const ext = getExt(item.name);
    if (ext === 'html' || ext === 'htm') return textDecoder.decode(new Uint8Array(await blob.arrayBuffer()));
    const text = await extractDocumentText(blob, item.name);
    if (isMarkdownFile(item)) return renderMarkdownToHtml(text);
    return textToParagraphs(text).map(p => `<p>${escapeHtml(p)}</p>`).join('') || '<p><br></p>';
  }
  async function openRichEditor(itemId) {
    const item = getItem(itemId);
    if (!item || !isRichEditable(item)) { toast('Rich editing is not available for this file'); return; }
    let html = '';
    try { html = await loadRichHtml(item); } catch (err) { handleError(err); return; }
    showModal({
      title: `Rich Edit — ${item.name}`,
      bodyHtml: `
        <div class="rich-toolbar">
          <button class="pill-btn rich-tool" data-rich="bold"><b>B</b></button>
          <button class="pill-btn rich-tool" data-rich="italic"><i>I</i></button>
          <button class="pill-btn rich-tool" data-rich="underline"><u>U</u></button>
          <button class="pill-btn rich-tool" data-rich="insertUnorderedList">• List</button>
          <button class="pill-btn rich-tool" data-rich="insertOrderedList">1. List</button>
          <button class="pill-btn rich-tool" id="richLinkBtn">Link</button>
          <button class="pill-btn rich-tool" id="richTableBtn">Table</button>
          <button class="pill-btn rich-tool" id="richImageBtn">Image</button>
          <button class="pill-btn rich-tool" data-rich="formatBlock" data-value="h2">Heading</button>
          <button class="pill-btn rich-tool" id="richCodeBtn">Code</button>
        </div>
        <div class="rich-editor" id="richEditor" contenteditable="true" spellcheck="false">${html}</div>
        <input type="file" id="richImageInput" accept="image/*" hidden />
      `,
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Save to Vault', primary: true, onClick: async () => {
          const inner = document.getElementById('richEditor').innerHTML;
          const ext = getExt(item.name);
          let blob;
          if (ext === 'html' || ext === 'htm') blob = new Blob([inner], { type: 'text/html' });
          else {
            const text = htmlToText(inner);
            const converted = await convertBlobTo(new Blob([text], { type: 'text/plain' }), getBaseName(item.name) + '.txt', ext || 'txt');
            blob = converted.blob;
          }
          await addChangeRecord(item.id, '', htmlToText(inner), 'Rich edit');
          await updateFileBlob(item.id, blob, item.name);
          logActivity('rich-edit', item.id, item.name);
          render();
          toast('Saved to vault');
          const fresh = getItem(item.id);
          if (fresh) await renderViewerContent(fresh, await dbGetBlob(fresh.blobId));
          return true;
        }}
      ]
    });
    modalBody.querySelectorAll('[data-rich]').forEach(btn => btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      document.execCommand(btn.dataset.rich, false, btn.dataset.value || null);
      document.getElementById('richEditor').focus();
    }));
    document.getElementById('richLinkBtn').addEventListener('mousedown', (e) => {
      e.preventDefault();
      const url = window.prompt('Link URL');
      if (url) document.execCommand('createLink', false, url);
    });
    document.getElementById('richTableBtn').addEventListener('mousedown', (e) => {
      e.preventDefault();
      const html = '<table><tbody><tr><td>Cell</td><td>Cell</td></tr><tr><td>Cell</td><td>Cell</td></tr></tbody></table><p><br></p>';
      document.execCommand('insertHTML', false, html);
    });
    document.getElementById('richCodeBtn').addEventListener('mousedown', (e) => {
      e.preventDefault();
      document.execCommand('insertHTML', false, '<pre><code>code here</code></pre><p><br></p>');
    });
    const imageInput = document.getElementById('richImageInput');
    document.getElementById('richImageBtn').addEventListener('mousedown', (e) => { e.preventDefault(); imageInput.click(); });
    imageInput.addEventListener('change', async () => {
      const file = imageInput.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      document.execCommand('insertHTML', false, `<img src="${url}" alt="embedded image" /><p><br></p>`);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }

  function validateTextDocument(itemId) {
    const item = getItem(itemId);
    if (!item) return;
    const target = viewerBody.querySelector('#docTextEditor') || viewerBody.querySelector('#docTextView');
    const text = target ? (target.value ?? target.textContent ?? '') : '';
    const ext = getExt(item.name);
    const errors = [];
    if (ext === 'json') {
      try { JSON.parse(text); } catch (err) { errors.push(String(err.message || err)); }
    } else if (ext === 'xml') {
      const stack = [];
      const re = /<\/?([\w:.-]+)(?:\s[^>]*)?\/?>/g;
      let m;
      while ((m = re.exec(text))) {
        const tag = m[0];
        if (tag.startsWith('</')) {
          const last = stack.pop();
          if (last !== m[1]) errors.push(`Closing tag </${m[1]}> does not match <${last || 'nothing'}>`);
        } else if (!tag.endsWith('/>')) stack.push(m[1]);
      }
      if (stack.length) errors.push(`Unclosed tags: ${stack.join(', ')}`);
    } else if (ext === 'csv') {
      const rows = parseCsv(text);
      const width = rows[0]?.length || 0;
      rows.forEach((r, i) => { if (r.length !== width) errors.push(`Row ${i + 1} has ${r.length} columns; expected ${width}`); });
    } else if (['js', 'css'].includes(ext)) {
      let depth = 0;
      for (const ch of text) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        if (depth < 0) { errors.push('Unexpected closing brace'); break; }
      }
      if (depth > 0) errors.push(`${depth} unclosed brace(s)`);
    } else {
      errors.push('Validation is available for JSON, XML, CSV, JS and CSS files');
    }
    showModal({
      title: 'Validation',
      bodyHtml: errors.length
        ? `<p class="modal-message">${escapeHtml(item.name)} has ${errors.length} issue${errors.length === 1 ? '' : 's'}:</p><ul class="validation-list">${errors.slice(0, 50).map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`
        : '<p class="modal-message">No issues found.</p>',
      actions: [{ label: 'Close', primary: true, onClick: () => true }]
    });
  }

  function highlightCode(text, ext) {
    let out = escapeHtml(text);
    if (ext === 'json') {
      out = out.replace(/(&quot;(?:\\.|[^&])*?&quot;\s*:)/g, '<span class="tok-key">$1</span>')
        .replace(/:\s*(&quot;(?:\\.|[^&])*?&quot;)/g, ': <span class="tok-str">$1</span>')
        .replace(/\b(-?\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
    } else if (ext === 'xml' || ext === 'html') {
      out = out.replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="tok-com">$1</span>')
        .replace(/(&lt;\/?)([\w:.-]+)/g, '$1<span class="tok-key">$2</span>')
        .replace(/(&quot;[^&]*?&quot;)/g, '<span class="tok-str">$1</span>');
    } else if (['js', 'css'].includes(ext)) {
      const kw = /\b(const|let|var|function|return|if|else|for|while|class|new|import|export|from|async|await)\b/g;
      out = out.replace(/(\/\/[^\n]*)/g, '<span class="tok-com">$1</span>')
        .replace(kw, '<span class="tok-key">$1</span>')
        .replace(/(&quot;[^&]*?&quot;|'[^']*?')/g, '<span class="tok-str">$1</span>')
        .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
    }
    return out;
  }

  async function openImageTools(itemId) {
    const item = getItem(itemId);
    if (!item || !isImageLike(item)) return;
    const blob = await dbGetBlob(item.blobId);
    if (!blob) throw new Error('Image data is missing');
    const bitmap = await createImageBitmap(blob);
    showModal({
      title: 'Edit Image',
      bodyHtml: `
        <canvas id="imageEditCanvas" class="image-editor-canvas"></canvas>
        <div class="image-editor-tools">
          <button class="pill-btn" id="imgRotateLeft">↺ Rotate Left</button>
          <button class="pill-btn" id="imgRotateRight">↻ Rotate Right</button>
          <button class="pill-btn" id="imgFlipH">Flip H</button>
          <label class="image-editor-field">W <input id="imgResizeW" type="number" min="1" value="${bitmap.width}" /></label>
          <label class="image-editor-field">H <input id="imgResizeH" type="number" min="1" value="${bitmap.height}" /></label>
          <button class="pill-btn" id="imgResizeBtn">Resize</button>
        </div>
        <div class="image-editor-tools">
          <label class="image-editor-field">Crop X <input id="imgCropX" type="number" value="0" /></label>
          <label class="image-editor-field">Y <input id="imgCropY" type="number" value="0" /></label>
          <label class="image-editor-field">W <input id="imgCropW" type="number" value="${bitmap.width}" /></label>
          <label class="image-editor-field">H <input id="imgCropH" type="number" value="${bitmap.height}" /></label>
          <button class="pill-btn" id="imgCropBtn">Crop</button>
          <button class="pill-btn" id="imgResetBtn">Reset</button>
        </div>
        <div class="image-editor-tools">
          <label class="image-editor-field">Annotation <input id="imgAnnotationText" type="text" placeholder="Text" /></label>
          <label class="image-editor-field"><input id="imgAnnotateMode" type="checkbox" /> Draw mode</label>
          <label class="image-editor-field">Color <input id="imgDrawColor" type="color" value="#ff453a" /></label>
        </div>
      `,
      actions: [
        { label: 'Cancel', onClick: () => { bitmap.close && bitmap.close(); return true; } },
        { label: 'Save as New Image', primary: true, onClick: async () => {
          const canvas = document.getElementById('imageEditCanvas');
          const out = await new Promise(res => canvas.toBlob(res, item.mime || 'image/png', 0.92));
          if (!out) throw new Error('Could not save image');
          const id = uid(); const blobId = 'blob_' + id;
          await dbPutBlob(blobId, out, { mime: out.type, size: out.size }, isHiddenItem(item));
          const name = uniqueName(item.parentId, getBaseName(item.name) + '_edited.' + (out.type.includes('png') ? 'png' : 'jpg'), 'file', id);
          const copy = { ...item, id, blobId, name, mime: out.type, size: out.size, createdAt: now(), updatedAt: now(), openedAt: null, trashed: false, deletedAt: null, originalParentId: null };
          await dbPutItem(copy);
          state.itemsById.set(id, copy);
          logActivity('image-edit', id, name);
          bitmap.close && bitmap.close();
          render(); openViewer(id); toast(`Saved ${name}`);
          return true;
        }}
      ]
    });
    const canvas = document.getElementById('imageEditCanvas');
    const ctx = canvas.getContext('2d');
    const draw = (source, w, h) => {
      canvas.width = w; canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
    };
    draw(bitmap, bitmap.width, bitmap.height);
    const rotate = (deg) => {
      const tmp = document.createElement('canvas');
      tmp.width = canvas.height; tmp.height = canvas.width;
      const tctx = tmp.getContext('2d');
      tctx.translate(tmp.width / 2, tmp.height / 2);
      tctx.rotate(deg * Math.PI / 180);
      tctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
      draw(tmp, tmp.width, tmp.height);
      document.getElementById('imgResizeW').value = tmp.width;
      document.getElementById('imgResizeH').value = tmp.height;
    };
    document.getElementById('imgRotateLeft').addEventListener('click', () => rotate(-90));
    document.getElementById('imgRotateRight').addEventListener('click', () => rotate(90));
    document.getElementById('imgFlipH').addEventListener('click', () => {
      const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
      const tctx = tmp.getContext('2d');
      tctx.translate(tmp.width, 0); tctx.scale(-1, 1); tctx.drawImage(canvas, 0, 0);
      draw(tmp, tmp.width, tmp.height);
    });
    document.getElementById('imgResizeBtn').addEventListener('click', () => {
      const w = clamp(Number(document.getElementById('imgResizeW').value) || canvas.width, 1, 8000);
      const h = clamp(Number(document.getElementById('imgResizeH').value) || canvas.height, 1, 8000);
      const tmp = document.createElement('canvas');
      tmp.width = w; tmp.height = h;
      tmp.getContext('2d').drawImage(canvas, 0, 0, w, h);
      draw(tmp, w, h);
    });
    document.getElementById('imgCropBtn').addEventListener('click', () => {
      const x = Number(document.getElementById('imgCropX').value) || 0;
      const y = Number(document.getElementById('imgCropY').value) || 0;
      const w = clamp(Number(document.getElementById('imgCropW').value) || canvas.width, 1, canvas.width - x);
      const h = clamp(Number(document.getElementById('imgCropH').value) || canvas.height, 1, canvas.height - y);
      const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
      tmp.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
      draw(tmp, w, h);
      document.getElementById('imgResizeW').value = w; document.getElementById('imgResizeH').value = h;
    });
    document.getElementById('imgResetBtn').addEventListener('click', () => draw(bitmap, bitmap.width, bitmap.height));
    let drawing = false;
    canvas.addEventListener('pointerdown', (e) => {
      const mode = document.getElementById('imgAnnotateMode').checked;
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * canvas.width / rect.width;
      const y = (e.clientY - rect.top) * canvas.height / rect.height;
      ctx.strokeStyle = document.getElementById('imgDrawColor').value;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = Math.max(2, canvas.width / 250);
      if (!mode) {
        const text = document.getElementById('imgAnnotationText').value || 'Note';
        ctx.font = `${Math.max(14, canvas.width / 30)}px sans-serif`;
        ctx.fillText(text, x, y);
        return;
      }
      drawing = true; ctx.beginPath(); ctx.moveTo(x, y);
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const rect = canvas.getBoundingClientRect();
      ctx.lineTo((e.clientX - rect.left) * canvas.width / rect.width, (e.clientY - rect.top) * canvas.height / rect.height);
      ctx.stroke();
    });
    canvas.addEventListener('pointerup', () => { drawing = false; });
  }

  async function renderPdfPageToCanvas(doc, pageNum, maxDim = 2400) {
    const page = await doc.getPage(pageNum);
    let scale = 2;
    let viewport = page.getViewport({ scale });
    const longest = Math.max(viewport.width, viewport.height);
    if (longest > maxDim) {
      scale *= maxDim / longest;
      viewport = page.getViewport({ scale });
    }
    if (viewport.width * viewport.height > 4000000) {
      scale *= Math.sqrt(4000000 / (viewport.width * viewport.height));
      viewport = page.getViewport({ scale });
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    try { page.cleanup(); } catch {}
    return canvas;
  }

  async function recognizeCanvas(canvas, lang) {
    const worker = await ensureOcrWorker(lang);
    const { data } = await worker.recognize(canvas);
    return data?.text || '';
  }

  function combineOcrPages(pages, isPdf) {
    return pages.map((text, i) => {
      if (!text) return '';
      const t = String(text).trim();
      if (!t) return '';
      return isPdf ? `--- Page ${i + 1} ---\n${t}\n` : `${t}\n`;
    }).filter(Boolean).join('\n');
  }

  async function saveOcrResult(itemId, pages, combined, lang) {
    const item = getItem(itemId);
    if (!item) return;
    item.ocrPages = pages.slice();
    item.ocrText = combined;
    item.ocrLang = lang;
    item.ocrUpdatedAt = now();
    item.updatedAt = now();
    await dbPutItem(item);
    updateViewerHeader(item);
    render();
  }

  async function runOcrForCurrentItem() {
    if (OCR_STATE.busy) return;
    const item = getItem(state.viewer.itemId);
    if (!item || item.kind !== 'file') return;
    if (!(isImageLike(item) || isPdfLike(item))) { toast('OCR is available for images and PDFs'); return; }
    if (ocrRequiresLocalServer()) {
      toast('Run the app from a local server for OCR (file:// blocks Web Workers)');
      return;
    }
    if (!ocrVendorsAvailable()) {
      toast('OCR libraries are missing from vendor/');
      return;
    }

    const lang = (ocrLangSelect?.value || 'eng').trim() || 'eng';
    OCR_STATE.cancelRequested = false;
    setOcrBusy(true);
    if (ocrStatus) ocrStatus.textContent = '';

    try {
      const blob = await dbGetBlob(item.blobId);
      if (!blob) throw new Error('File data is missing from the vault');

      let pages = [];
      if (isImageLike(item)) {
        OCR_STATE.pageIndex = 1;
        OCR_STATE.pageCount = 1;
        updateOcrProgress('Preparing image…', 2);
        const canvas = await prepareImageCanvas(blob);
        if (OCR_STATE.cancelRequested) throw new Error('__ocr_cancelled__');
        const text = await recognizeCanvas(canvas, lang);
        pages = [text];
      } else {
        OCR_STATE.pageIndex = 0;
        OCR_STATE.pageCount = 1;
        updateOcrProgress('Opening PDF…', 2);
        const doc = await getPdfDocumentForItem(item, blob);
        const total = doc.numPages;
        let start = Math.max(1, Number(ocrPageStart?.value) || 1);
        let end = Math.min(total, Number(ocrPageEnd?.value) || total);
        if (end < start) [start, end] = [end, start];

        pages = new Array(total).fill('');
        OCR_STATE.pageCount = end - start + 1;
        OCR_STATE.pageIndex = 0;
        for (let p = start; p <= end; p++) {
          if (OCR_STATE.cancelRequested) throw new Error('__ocr_cancelled__');
          OCR_STATE.pageIndex = p - start + 1;
          updateOcrProgress(`Rendering page ${p} of ${total}…`, ((OCR_STATE.pageIndex - 1) / OCR_STATE.pageCount) * 100);
          const canvas = await renderPdfPageToCanvas(doc, p);
          if (OCR_STATE.cancelRequested) throw new Error('__ocr_cancelled__');
          const text = await recognizeCanvas(canvas, lang);
          pages[p - 1] = text;
        }
      }

      if (OCR_STATE.cancelRequested) throw new Error('__ocr_cancelled__');
      const combined = combineOcrPages(pages, isPdfLike(item));
      await saveOcrResult(item.id, pages, combined, lang);
      loadOcrResultIntoPanel(getItem(item.id));
      updateOcrProgress('Done', 100);
      if (ocrStatus) ocrStatus.textContent = combined
        ? `OCR complete. ${combined.length.toLocaleString()} characters extracted and saved locally.`
        : 'OCR completed but no text was detected.';
      toast(combined ? 'OCR text saved. You can copy it now.' : 'No text detected');
    } catch (err) {
      if (OCR_STATE.cancelRequested || (err && err.message === '__ocr_cancelled__')) {
        if (ocrStatus) ocrStatus.textContent = 'OCR canceled.';
        updateOcrProgress('Canceled', 0);
        toast('OCR canceled');
      } else {
        console.error('OCR failed', err);
        const msg = (err && err.message) ? err.message : 'OCR failed';
        if (ocrStatus) ocrStatus.textContent = `OCR failed: ${msg}`;
        updateOcrProgress('Failed', 0);
        toast(`OCR failed: ${msg}`, { duration: 3500 });
      }
    } finally {
      OCR_STATE.cancelRequested = false;
      setOcrBusy(false);
      setTimeout(() => { if (!OCR_STATE.busy) updateOcrProgress('', 0); }, 900);
    }
  }

  function cancelOcr() {
    OCR_STATE.cancelRequested = true;
    if (ocrStatus) ocrStatus.textContent = 'Canceling OCR…';
    if (OCR_STATE.worker) {
      try { OCR_STATE.worker.terminate(); } catch {}
      OCR_STATE.worker = null;
      OCR_STATE.workerLang = null;
    }
    OCR_STATE.initPromise = null;
  }

  async function copyTextToClipboard(text) {
    const value = String(text || '');
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function copyOcrText(all = false) {
    const item = getItem(state.viewer.itemId);
    let text = '';
    if (all) text = item?.ocrText || '';
    else text = ocrResult?.value || item?.ocrText || '';
    if (!text) { toast('No OCR text to copy'); return; }
    const ok = await copyTextToClipboard(text);
    toast(ok ? 'Copied to clipboard' : 'Copy blocked; select the text and copy manually');
  }

  async function saveOcrTextAsFile() {
    const source = getItem(state.viewer.itemId);
    if (!source) return;
    const text = source.ocrText || '';
    if (!text) { toast('Run OCR first'); return; }
    const id = uid();
    const blobId = 'blob_' + id;
    const blob = new Blob([text], { type: 'text/plain' });
    await dbPutBlob(blobId, blob, { mime: 'text/plain', size: blob.size }, isHiddenItem(source));
    const item = {
      id,
      kind: 'file',
      name: uniqueName(source.parentId, `${getBaseName(source.name)}_OCR.txt`, 'file'),
      parentId: source.parentId,
      hidden: !!source.hidden,
      size: blob.size,
      mime: 'text/plain',
      blobId,
      createdAt: now(),
      updatedAt: now(),
      openedAt: null,
      trashed: false,
      deletedAt: null,
      originalParentId: null,
      favorite: false,
      tags: [],
      ocrText: '',
      ocrPages: [],
      ocrLang: '',
      ocrUpdatedAt: null,
    };
    await dbPutItem(item);
    state.itemsById.set(item.id, item);
    render();
    toast('Saved OCR text as .txt in the vault');
  }

  function clearOcrResult() {
    const item = getItem(state.viewer.itemId);
    if (!item || !item.ocrText) { toast('No OCR text to clear'); return; }
    showModal({
      title: 'Clear OCR Text',
      bodyHtml: '<p class="modal-message">Remove the saved OCR text for this file? The original document will not be changed.</p>',
      actions: [
        { label: 'Cancel', onClick: () => true },
        { label: 'Clear', danger: true, onClick: async () => {
          item.ocrText = '';
          item.ocrPages = [];
          item.ocrLang = '';
          item.ocrUpdatedAt = null;
          item.updatedAt = now();
          await dbPutItem(item);
          updateViewerHeader(item);
          loadOcrResultIntoPanel(item);
          render();
          hideModal();
          toast('OCR text cleared');
        }}
      ]
    });
  }

  // -------------------- Event wiring --------------------
  function wireEvents() {
    window.addEventListener('resize', debounce(() => {
      const next = detectLayout();
      if (next !== state.layout) applyLayout();
      else syncTopbarForLayout();
    }, 100));

    sidebarToggleBtn.addEventListener('click', toggleSidebar);
    sidebarCloseBtn.addEventListener('click', closeSidebar);
    sidebarBackdrop.addEventListener('click', closeSidebar);

    backBtn.addEventListener('click', navigateUp);

    // Sidebar location nav
    sidebar.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item[data-location]');
      if (!btn) return;
      const loc = btn.dataset.location;
      goLocation(loc);
      if (isCompactLayout()) closeSidebar();
    });

    // Mobile nav
    mobileNav.addEventListener('click', (e) => {
      const btn = e.target.closest('.mobile-nav-item[data-mobile]');
      if (!btn) return;
      const tab = btn.dataset.mobile;
      if (tab === 'device') {
        goLocation('device');
      } else if (tab === 'files') {
        goLocation('files');
      } else if (tab === 'folders') {
        goLocation('folders');
      } else if (tab === 'favorites') {
        goLocation('favorites');
      } else if (tab === 'hidden') {
        goLocation('hidden');
      } else if (tab === 'search') {
        goLocation('vault');
        state.mobileTab = 'search';
        syncTopbarForLayout();
        focusSearch();
      }
      syncNavActive();
    });

    // Search
    searchInput.addEventListener('input', (e) => {
      state.search = e.target.value || '';
      render();
      if (state.layout === 'compact' && state.mobileTab !== 'search') {
        // keep tab state reasonable
      }
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        searchInput.value = '';
        state.search = '';
        render();
        searchInput.blur();
      }
    });

    if (sidebarNewFolderBtn) sidebarNewFolderBtn.addEventListener('click', () => {
      if (!canCreateFolderHere()) { toast('Open a folder location to create a folder'); return; }
      promptNewFolder();
      if (isCompactLayout()) closeSidebar();
    });

    if (sidebarNewFileBtn) sidebarNewFileBtn.addEventListener('click', () => {
      if (!canCreateFolderHere()) { toast('Open a folder location to create a file'); return; }
      promptNewDocument();
      if (isCompactLayout()) closeSidebar();
    });

    if (sidebarMoveBtn) sidebarMoveBtn.addEventListener('click', () => {
      const ids = selectedItemIds();
      if (!ids.length) { toast('Select items first, or open a folder with one item'); return; }
      bulkMoveItems(ids);
      if (isCompactLayout()) closeSidebar();
    });

    if (sidebarFavoriteBtn) sidebarFavoriteBtn.addEventListener('click', () => {
      bulkFavoriteItems(selectedItemIds()).catch(handleError);
      if (isCompactLayout()) closeSidebar();
    });

    if (sidebarTagBtn) sidebarTagBtn.addEventListener('click', () => {
      bulkTagItems(selectedItemIds());
      if (isCompactLayout()) closeSidebar();
    });

    if (sidebarUndoBtn) sidebarUndoBtn.addEventListener('click', () => undoAppAction().catch(handleError));
    if (sidebarRedoBtn) sidebarRedoBtn.addEventListener('click', () => redoAppAction().catch(handleError));
    if (sidebarActivityBtn) sidebarActivityBtn.addEventListener('click', () => { openActivityLog().catch(handleError); if (isCompactLayout()) closeSidebar(); });

    if (sidebarSortDirBtn) sidebarSortDirBtn.addEventListener('click', () => {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      localStorage.setItem('dv_sortDir', state.sortDir);
      render();
    });

    if (filterType) filterType.addEventListener('change', () => { state.filters.type = filterType.value; render(); });
    if (filterDate) filterDate.addEventListener('change', () => { state.filters.date = filterDate.value; render(); });
    if (filterTag) filterTag.addEventListener('input', () => { state.filters.tag = filterTag.value; render(); });
    if (filterOwner) filterOwner.addEventListener('change', () => { state.filters.owner = filterOwner.value; render(); });
    if (filterLocation) filterLocation.addEventListener('change', () => { state.filters.location = filterLocation.value; render(); });
    if (filterFav) filterFav.addEventListener('change', () => { state.filters.favoritesOnly = !!filterFav.checked; render(); });
    if (clearFiltersBtn) clearFiltersBtn.addEventListener('click', () => { resetFilters(); syncFilterControls(); render(); });

    // View/sort/select
    viewToggleBtn.addEventListener('click', () => {
      state.viewMode = state.viewMode === 'list' ? 'grid' : 'list';
      localStorage.setItem('dv_viewMode', state.viewMode);
      render();
    });

    sortBtn.addEventListener('click', (e) => {
      const rect = sortBtn.getBoundingClientRect();
      openSortMenu(rect.left - 120, rect.bottom + 6);
    });

    selectBtn.addEventListener('click', () => {
      setSelecting(!state.selecting);
    });

    selectAllBtn.addEventListener('click', selectAllVisible);
    cancelSelectBtn.addEventListener('click', () => setSelecting(false));

    bulkDeleteBtn.addEventListener('click', async () => {
      const ids = Array.from(state.selectedIds);
      if (!ids.length) { toast('No items selected'); return; }
      if (state.location === 'trash' || state.location === 'hidden') confirmDeletePermanently(ids);
      else confirmMoveToTrash(ids);
    });

    bulkExportBtn.addEventListener('click', async () => {
      const ids = Array.from(state.selectedIds);
      if (!ids.length) { toast('No items selected'); return; }
      if (state.location === 'trash') {
        await restoreFromTrash(ids);
      } else {
        await exportItems(ids);
      }
    });

    // PDF page bubble / mode popover
    if (pdfPageBubble) pdfPageBubble.addEventListener('click', (e) => { e.stopPropagation(); togglePdfPopover(); });
    if (pdfModePopover) pdfModePopover.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pdf-mode]');
      if (!btn) return;
      e.stopPropagation();
      const mode = btn.dataset.pdfMode;
      savePdfMode(mode);
      updatePdfBubble();
      closePdfPopover();
      if (pdfDocOpen()) { renderPdfCurrentMode().catch(handleError); }
    });
    document.addEventListener('click', (e) => {
      if (pdfModePopover && pdfModePopover.style.display !== 'none' && !e.target.closest('#pdfPageBubbleWrap')) closePdfPopover();
      if (pdfToolsPopover && pdfToolsPopover.style.display !== 'none' && !e.target.closest('#pdfPageBubbleWrap')) closePdfToolsPopover();
    });
    if (pdfToolsBubble) pdfToolsBubble.addEventListener('click', (e) => { e.stopPropagation(); togglePdfToolsPopover(); });
    if (pdfSearchInput) {
      let timer = null;
      pdfSearchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => searchPdfText(pdfSearchInput.value.trim()), 250);
      });
      pdfSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); goPdfSearchMatch(e.shiftKey ? -1 : 1); }
        if (e.key === 'Escape') { pdfSearchInput.value = ''; searchPdfText(''); closePdfToolsPopover(); }
      });
    }
    $('pdfSearchPrevBtn')?.addEventListener('click', () => goPdfSearchMatch(-1));
    $('pdfSearchNextBtn')?.addEventListener('click', () => goPdfSearchMatch(1));
    $('pdfCopyTextBtn')?.addEventListener('click', async () => {
      const text = await getPdfTextContent(state.viewer.pdfCurrentPage || 1);
      if (!text?.text) { toast('No selectable text on this page'); return; }
      toast(await copyTextToClipboard(text.text) ? 'Page text copied' : 'Copy blocked');
    });
    $('pdfHighlightBtn')?.addEventListener('click', () => highlightSelectionInPdf().catch(handleError));
    $('pdfCommentBtn')?.addEventListener('click', () => addPdfCommentAtPage().catch(handleError));
    $('pdfFormBtn')?.addEventListener('click', () => loadPdfFormFields().catch(handleError));
    $('pdfReorderBtn')?.addEventListener('click', () => promptPdfReorder());
    $('pdfMergeBtn')?.addEventListener('click', () => promptPdfMerge().catch(handleError));
    $('pdfSplitBtn')?.addEventListener('click', () => promptPdfSplit());
    $('pdfAnnotationsBtn')?.addEventListener('click', () => openPdfAnnotationsPanel());
    $('pdfCommentsBtn')?.addEventListener('click', () => openCommentsPanel(state.viewer.itemId));
    $('pdfHistoryBtn')?.addEventListener('click', () => openVersionHistory(state.viewer.itemId).catch(handleError));
    $('pdfActivityBtn')?.addEventListener('click', () => openActivityLog(state.viewer.itemId).catch(handleError));

    // Full-screen chrome toggle for non-PDF documents (PDF uses its own gesture handler)
    viewerBody.addEventListener('click', (e) => {
      if (pdfDocOpen()) return;
      if (e.target.closest('button,a,input,textarea,select,label,.pdf-page-bubble-wrap,.viewer-text-toolbar,#ocrPanel,#findBar,.modal-overlay,.context-menu')) return;
      const sel = window.getSelection && String(window.getSelection());
      if (sel) return;
      toggleViewerChrome();
    });

    // Import
    if (importBtn) importBtn.addEventListener('click', () => {
      if (state.location === 'trash') { toast('Switch out of Trash to import files'); return; }
      if (state.location === 'hidden' && !state.hidden.unlocked) { toast('Unlock the hidden folder first'); return; }
      fileInput && fileInput.click();
    });
    if (emptyImportBtn) emptyImportBtn.addEventListener('click', () => {
      if (state.location === 'trash') { toast('Switch out of Trash to import files'); return; }
      if (state.location === 'hidden' && !state.hidden.unlocked) { toast('Unlock the hidden folder first'); return; }
      fileInput && fileInput.click();
    });
    if (fileInput) fileInput.addEventListener('change', async (e) => {
      const files = e.target.files;
      if (!files || !files.length) return;
      await handleImportFiles(files);
      fileInput.value = '';
    });

    // New folder
    if (newFolderBtn) newFolderBtn.addEventListener('click', promptNewFolder);
  
    if (emptyNewFolderBtn) emptyNewFolderBtn.addEventListener('click', promptNewFolder);
    if (deviceScanBtn) deviceScanBtn.addEventListener('click', scanDeviceDirectory);
    if (devicePickFilesBtn) devicePickFilesBtn.addEventListener('click', () => {
      // fallback: open file picker for device files
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.addEventListener('change', () => {
        const files = Array.from(input.files || []).filter(f => isSupportedDeviceFile(f.name));
        state.device.entries = files.map((f, i) => ({ id: 'dev_' + i + '_' + Math.random().toString(36).slice(2), name: f.name, size: f.size || 0, type: f.type || '', lastModified: f.lastModified || Date.now(), file: f, kind: 'file', isDevice: true }));
        state.device.folderName = 'Selected Files';
        state.device.lastScanAt = Date.now();
        render();
        toast(`Found ${state.device.entries.length} supported file(s)`);
      }, { once: true });
      input.click();
    });

    // Hidden folder controls
    if (hiddenPrimaryBtn) hiddenPrimaryBtn.addEventListener('click', () => {
      if (state.hidden.hasPassword) promptHiddenUnlock();
      else promptHiddenSetup();
    });
    if (hiddenLockBtn) hiddenLockBtn.addEventListener('click', () => {
      lockHidden();
      render();
      toast('Hidden folder locked');
    });
    if (hiddenChangeBtn) hiddenChangeBtn.addEventListener('click', promptHiddenChange);

    // Empty trash
    const emptyTrashBtn = document.getElementById('emptyTrashBtn');
    if (emptyTrashBtn) {
      emptyTrashBtn.addEventListener('click', () => {
        const hasTrash = allItems().some(i => !i.hidden && i.trashed);
        if (!hasTrash) { toast('Trash is already empty'); return; }
        showModal({
          title: 'Empty Trash',
          bodyHtml: '<p class="modal-message">Delete all items in Recently Deleted permanently? This cannot be undone.</p>',
          actions: [
            { label: 'Cancel', onClick: () => true },
            { label: 'Empty Trash', danger: true, onClick: async () => {
              const n = await emptyTrash();
              hideModal();
              render();
              toast(n ? 'Trash emptied' : 'Trash is already empty');
            }}
          ]
        });
      });
    }

    // Content background context menu
    contentArea.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.item-row')) return; // item handler handles it
      if (state.location !== 'vault') return;
      e.preventDefault();
      openBackgroundMenu(e.clientX, e.clientY);
    });

    // Close menus on click outside / escape / scroll
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.context-menu') && !e.target.closest('[data-action="menu"]')) {
        closeContextMenu();
      }
    });
    window.addEventListener('resize', closeContextMenu);
    contentArea.addEventListener('scroll', closeContextMenu);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (contextMenu.style.display === 'block') { closeContextMenu(); return; }
        if (modalOverlay.style.display === 'flex') { hideModal(); return; }
        if (viewerOverlay.style.display === 'flex') { closeViewer(); return; }
        if (state.sidebarOpen) { closeSidebar(); return; }
        if (state.selecting) { setSelecting(false); return; }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        // Focus in-app search
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag !== 'TEXTAREA' && !(tag === 'INPUT' && document.activeElement !== searchInput)) {
          e.preventDefault();
          focusSearch();
        }
      }
    });

    // Modal close
    modalCloseBtn.addEventListener('click', hideModal);
    modalOverlay.addEventListener('click', (e) => {
      if (e.target === modalOverlay) hideModal();
    });

    // Viewer controls
    viewerBackBtn.addEventListener('click', () => closeViewer());
    viewerDownloadBtn.addEventListener('click', async () => {
      const id = state.viewer.itemId;
      if (id) await exportItem(id);
    });
    viewerEditToggleBtn.addEventListener('click', async () => {
      if (state.viewer.mode === 'edit') await exitViewerEditMode();
      else await enterViewerEditMode();
    });
    viewerOcrBtn.addEventListener('click', () => {
      if (OCR_STATE.panelOpen) closeOcrPanel();
      else {
        openOcrPanel();
        loadOcrResultIntoPanel(getItem(state.viewer.itemId));
      }
    });
    ocrCloseBtn.addEventListener('click', closeOcrPanel);
    ocrRunBtn.addEventListener('click', () => { runOcrForCurrentItem().catch(handleError); });
    ocrCancelBtn.addEventListener('click', cancelOcr);
    ocrCopyBtn.addEventListener('click', () => { copyOcrText(false).catch(handleError); });
    ocrCopyAllBtn.addEventListener('click', () => { copyOcrText(true).catch(handleError); });
    ocrSaveTxtBtn.addEventListener('click', () => { saveOcrTextAsFile().catch(handleError); });
    ocrClearBtn.addEventListener('click', clearOcrResult);
    ocrPageSelect.addEventListener('change', displayOcrSelection);

    viewerFindBtn.addEventListener('click', () => {
      if (state.viewer.findOpen) closeFindBar();
      else openFindBar();
    });
    findInput.addEventListener('input', () => { findMatchIndex = -1; updateFindMeta(); });
    findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        highlightMatch(findMatchIndex + (e.shiftKey ? -1 : 1));
      }
    });
    findNextBtn.addEventListener('click', () => highlightMatch(findMatchIndex + 1));
    findPrevBtn.addEventListener('click', () => highlightMatch(findMatchIndex - 1));
    replaceBtn.addEventListener('click', () => { doReplaceOne().catch(handleError); });
    replaceAllBtn.addEventListener('click', () => { doReplaceAll().catch(handleError); });
    closeFindBtn.addEventListener('click', closeFindBar);
    viewerSaveBtn.addEventListener('click', async () => {
      try { await saveViewerEdits(); } catch (err) { handleError(err); }
    });

    if (newTextBtn) newTextBtn.addEventListener('click', promptNewTextFile);

    // Backup / Restore (Phase 5)
    backupBtn.addEventListener('click', async () => {
      try {
        backupBtn.disabled = true;
        toast('Creating backup...', { duration: 1200 });
        const res = await exportVaultBackup();
        toast(`Backup exported (${res.fileCount + res.hiddenFileCount} files)`);
      } catch (err) {
        handleError(err);
      } finally {
        backupBtn.disabled = false;
      }
    });
    restoreBtn.addEventListener('click', () => {
      showModal({
        title: 'Restore Backup',
        bodyHtml: `
          <p class="modal-message">Restore a VDV backup file (<code>.vault.json</code>).</p>
          <p class="modal-message" style="margin-top:8px;"><strong>This will replace everything currently in this vault on this device</strong>, including hidden items. Export a backup first if needed.</p>
        `,
        actions: [
          { label: 'Cancel', onClick: () => true },
          { label: 'Choose Backup…', primary: true, onClick: async () => { hideModal(); if (restoreInput) restoreInput.click(); else toast('Restore unavailable'); } }
        ]
      });
    });
    if (restoreInput) restoreInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        restoreBtn.disabled = true;
        toast('Restoring backup...', { duration: 1500 });
        const res = await importVaultBackupFromFile(file);
        toast(`Restore complete (${res.items} items, ${res.hiddenItems} hidden)`);
      } catch (err) {
        handleError(err);
      } finally {
        restoreBtn.disabled = false;
        restoreInput.value = '';
      }
    });

    // Drag and drop import
    let dragCounter = 0;
    contentArea.addEventListener('dragenter', (e) => {
      if (state.location === 'trash') return;
      if (!hasFileDrag(e)) return;
      e.preventDefault();
      dragCounter++;
      dropOverlay.classList.add('show');
    });
    contentArea.addEventListener('dragover', (e) => {
      if (state.location === 'trash') return;
      if (!hasFileDrag(e)) return;
      e.preventDefault();
    });
    contentArea.addEventListener('dragleave', (e) => {
      if (!hasFileDrag(e)) return;
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) dropOverlay.classList.remove('show');
    });
    contentArea.addEventListener('drop', async (e) => {
      if (state.location === 'trash') return;
      if (!hasFileDrag(e)) return;
      e.preventDefault();
      dragCounter = 0;
      dropOverlay.classList.remove('show');
      const files = e.dataTransfer?.files;
      if (files && files.length) await handleImportFiles(files);
    });
  }

  function hasFileDrag(e) {
    return Array.from(e.dataTransfer?.types || []).includes('Files');
  }

  function focusSearch() {
    // On small screens search can be hidden; reveal it
    if (window.innerWidth <= 680) {
      searchWrap.classList.add('mobile-open');
      searchInput.focus();
      // hide when blurred if empty
      searchInput.addEventListener('blur', () => {
        if (!searchInput.value.trim()) searchWrap.classList.remove('mobile-open');
      }, { once: true });
    } else {
      searchInput.focus();
    }
  }

  function openSortMenu(x, y) {
    const options = [
      { value: 'name', label: 'Name' },
      { value: 'date', label: 'Date Modified' },
      { value: 'size', label: 'Size' },
      { value: 'type', label: 'Kind' },
    ];
    const items = options.map(opt => ({
      label: `${state.sortBy === opt.value ? '✓ ' : ''}${opt.label}`,
      action: () => {
        state.sortBy = opt.value;
        localStorage.setItem('dv_sortBy', state.sortBy);
        render();
      }
    }));
    items.push({ sep: true });
    items.push({
      label: state.sortDir === 'desc' ? '✓ Descending' : 'Descending',
      action: () => { state.sortDir = 'desc'; localStorage.setItem('dv_sortDir', state.sortDir); render(); }
    });
    items.push({
      label: state.sortDir !== 'desc' ? '✓ Ascending' : 'Ascending',
      action: () => { state.sortDir = 'asc'; localStorage.setItem('dv_sortDir', state.sortDir); render(); }
    });
    renderContextMenu(items, x, y);
  }

  async function handleImportFiles(fileList) {
    if (state.location === 'trash') { toast('Switch out of Trash to import files'); return; }
    if (state.location === 'hidden' && !state.hidden.unlocked) { toast('Unlock the hidden folder first'); return; }
    const target = activeFolderId();
    const count = fileList.length;
    toast(count === 1 ? 'Importing file...' : `Importing ${count} files...`, { duration: 1200 });
    try {
      const res = await importFiles(fileList, target);
      render();
      if (res.failed) toast(`Imported ${res.added} file(s), ${res.failed} failed`);
      else toast(`Imported ${res.added} file${res.added === 1 ? '' : 's'} to vault`);
    } catch (err) {
      handleError(err);
    }
  }
  // -------------------- Bootstrap --------------------
  async function init() {
    wireEvents();
    applyLayout();

    if ('serviceWorker' in navigator && (location.protocol === 'http:' || location.protocol === 'https:')) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration failed', err);
      });
    }

    if (window.pdfjsLib) {
      try {
        setVdvStage('worker-init');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.js', document.baseURI).href;
      } catch (err) {
        console.warn('PDF worker setup failed', err);
      }
    }

    try {
      await migrateLegacyVault();
      await openDB();
      await loadHiddenConfigState();
      const items = await dbGetAllItems();
      rebuildIndex(items);
      await ensureRootExists();

      const purged = await purgeExpiredTrash();
      if (purged > 0) {
        // index changed by purge
        const fresh = await dbGetAllItems();
        rebuildIndex(fresh);
      }
      render();
      syncHistoryButtons();
      refreshStorageInfo();
      setVdvStage(null);
      window.__VDV.ready = true;
    } catch (err) {
      console.error('Init failed', err);
      // Fallback message in UI
      itemsContainer.innerHTML = '';
      emptyState.style.display = 'block';
      emptyTitle.textContent = 'Storage unavailable';
      emptySub.textContent = 'This browser blocked local storage (IndexedDB). Try opening the app in a normal browser context.';
      emptyImportBtn.style.display = 'none';
      handleError(err);
    }
  }

  // Expose minimal debug handle
  window.__VDV = {
    ready: false,
    get state() { return state; },
    get items() { return allItems(); },
    openDB,
    get hiddenConfig() { return state.hidden.config; },
    get hiddenState() { return state.hidden; },
    readHiddenRawRecords,
    setupHiddenPassword,
    unlockHiddenPassword,
    changeHiddenPassword,
    lockHidden,
    createFolder,
    importFiles,
    getVisibleItems,
    goLocation,
    goToHiddenFolder,
    dbGetBlob,
    deleteItemsPermanently,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();


