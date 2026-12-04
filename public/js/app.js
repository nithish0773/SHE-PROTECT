const state = {
  user: null,
  stats: null,
  messagingStatus: null,
  currentView: 'dashboard',
  coords: { lat: null, lng: null, source: 'none', error: '', updatedAt: 0 },
  backendOffline: false,
  activeSosId: null,
  activeSosLevel: 0,
  trackingTimer: null,
  recognition: null,
  voiceGuardActive: false,
  voiceGuardMode: 'off',
  pendingVoiceEnableAfterPerm: false,
  sosDispatchInFlight: false,
  lastTriggeredAt: { 1: 0, 2: 0 },
  pendingVoiceTrigger: null,
  lastSpokenText: '',
  recentSpeech: { text: '', at: 0 },
  lastEmailStatus: '',
  lastSmsStatus: '',
  nativeSmsTracker: { total: 0, ok: 0, failed: 0, lastError: '' },
  contacts: [],
  cmdTest: { active: false, targetLevel: null, testedL1For: '', testedL2For: '', webRec: null }
};

const DEFAULT_LEVEL1_CMD = 'HELP ME';
const DEFAULT_LEVEL2_CMD = 'HELP ME POLICE';
const COMMON_FALSE_TRIGGER_WORDS = new Set([
  'help', 'police', 'hey', 'hi', 'hello', 'ok', 'okay', 'yes', 'no', 'stop', 'start', 'call', 'phone', 'home', 'go', 'come', 'please', 'sorry', 'wait'
]);

function normalizeVoicePhraseClient(value = '') {
  return String(value || '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getConfiguredCommands() {
  return {
    level1Command: normalizeVoicePhraseClient(state.user?.level1_command) || DEFAULT_LEVEL1_CMD,
    level2Command: normalizeVoicePhraseClient(state.user?.level2_command) || DEFAULT_LEVEL2_CMD,
    customKeywords: state.user?.voice_keywords || ''
  };
}

function validateVoiceCommandsClient(rawL1, rawL2) {
  const level1 = normalizeVoicePhraseClient(rawL1);
  const level2 = normalizeVoicePhraseClient(rawL2);
  const errors = [];
  const warnings = [];
  if (!level1 || !level2) {
    errors.push('Both Level 1 and Level 2 voice commands are required.');
  } else {
    if (level1.length < 2 || level1.length > 50 || level2.length < 2 || level2.length > 50) {
      errors.push('Each command must be between 2 and 50 characters.');
    }
    const w1 = level1.split(' ').filter(Boolean);
    const w2 = level2.split(' ').filter(Boolean);
    if (w1.length > 6 || w2.length > 6) {
      errors.push('Each command may contain at most 6 words.');
    }
    if (level1 === level2) {
      errors.push('Level 1 and Level 2 commands must be different.');
    }
    const esc2 = level2.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (level1 !== level2 && new RegExp(`(^|\\s)${esc2}(\\s|$)`).test(level1)) {
      errors.push('Level 1 command cannot contain the Level 2 command.');
    }
    let singleWordDetected = false;
    if (w1.length === 1) {
      singleWordDetected = true;
      warnings.push(`Level 1 ("${level1}") is a single-word command and can accidentally trigger during everyday speech.`);
    }
    if (w2.length === 1) {
      singleWordDetected = true;
      warnings.push(`Level 2 ("${level2}") is a single-word command and can accidentally escalate emergency alerts.`);
    }
    if (COMMON_FALSE_TRIGGER_WORDS.has(level1.toLowerCase()) || COMMON_FALSE_TRIGGER_WORDS.has(level2.toLowerCase())) {
      warnings.push('Common everyday words increase accidental activation risk.');
    }
    const sim = level1 === level2 || (w1.length === w2.length && w1.filter((w, i) => w !== w2[i]).length <= 1 && w1.length > 1);
    if (sim && level1 !== level2) {
      warnings.push('Level 1 and Level 2 sound very similar — make them clearly distinguishable.');
    }
    return { valid: errors.length === 0, errors, warnings, level1, level2, singleWordDetected };
  }
  return { valid: false, errors, warnings, level1, level2, singleWordDetected: false };
}

function syncNativeBridgeContext(activeSosObj = null) {
  if (!window.ProtectHerVoice) return;
  try {
    const cmds = getConfiguredCommands();
    window.ProtectHerVoice.setCommandConfigJson?.(JSON.stringify(cmds));
    window.ProtectHerVoice.setSessionContextJson?.(
      JSON.stringify({
        serverUrl: (localStorage.getItem('protecther_server_url') || '').trim(),
        authToken: (localStorage.getItem('protecther_auth_token') || '').trim(),
        userId: state.user?.id || 0,
        userName: state.user?.full_name || 'SHE PROTECT User',
        contacts: state.contacts || []
      })
    );
    const activePayload = activeSosObj !== undefined ? activeSosObj : state.stats?.activeSos;
    if (activePayload) {
      window.ProtectHerVoice.syncActiveSosJson?.(JSON.stringify(activePayload));
    } else if (!state.activeSosId) {
      window.ProtectHerVoice.syncActiveSosJson?.('');
    }
  } catch {
    // Ignore bridge sync issues outside Android
  }
}

function showToast(message, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast-banner ${type}`;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 4000);
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = '/login.html';
    throw new Error('Session expired');
  }
  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function startClock() {
  const el = document.getElementById('live-clock');
  const tick = () => {
    el.textContent = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };
  tick();
  setInterval(tick, 15000);
}

function setGpsStatusHtml(targetStatusEl, prefixText, lat, lng) {
  if (!targetStatusEl) return;
  const safeLat = Number(lat);
  const safeLng = Number(lng);
  targetStatusEl.innerHTML = `${escapeHtml(prefixText)}: ${safeLat}, ${safeLng} &nbsp;•&nbsp; <a href="https://www.google.com/maps?q=${safeLat},${safeLng}" target="_blank" style="color: var(--indigo); text-decoration: underline;">Open in Google Maps</a>`;
}

async function applyDetectedLocation(targetStatusEl, statusPrefix, options = {}) {
  const { targetInputEl = null, overwriteInput = false, resolveAddress = false } = options;
  const coordText = `${state.coords.lat}, ${state.coords.lng}`;

  updateGpsBanner();
  setGpsStatusHtml(targetStatusEl, statusPrefix, state.coords.lat, state.coords.lng);

  if (targetInputEl && (overwriteInput || !targetInputEl.value.trim())) {
    targetInputEl.value = coordText;
    if (resolveAddress) {
      try {
        const { address } = await api(
          `/api/geocode/reverse?lat=${encodeURIComponent(state.coords.lat)}&lng=${encodeURIComponent(state.coords.lng)}`
        );
        if (address && targetInputEl.value === coordText) {
          targetInputEl.value = `${address} (${coordText})`;
        }
      } catch {
        // Keep coordinates in input if reverse geocoding is unavailable
      }
    }
  }
}

function isCoordsFresh() {
  if (state.coords.source !== 'gps' || state.coords.lat === null || state.coords.lng === null) return false;
  if (Math.abs(state.coords.lat) < 0.0001 && Math.abs(state.coords.lng) < 0.0001) return false;
  return Date.now() - (state.coords.updatedAt || 0) <= 120000;
}

function readNativeLocationFallback(targetStatusEl, options = {}) {
  try {
    const raw = window.ProtectHerLocation?.getLastLocationJson?.();
    if (!raw) return { ok: false, reason: '' };
    const parsed = JSON.parse(raw);
    if (parsed && parsed.available && Number.isFinite(parsed.lat) && Number.isFinite(parsed.lng) && (parsed.ageMs ?? 0) <= 120000) {
      if (Math.abs(parsed.lat) < 0.0001 && Math.abs(parsed.lng) < 0.0001) {
        return { ok: false, reason: 'Invalid GPS coordinates (0, 0)' };
      }
      state.coords = {
        lat: Number(parsed.lat.toFixed(6)),
        lng: Number(parsed.lng.toFixed(6)),
        source: 'gps',
        error: '',
        updatedAt: parsed.timestampMs || (Date.now() - (parsed.ageMs || 0))
      };
      applyDetectedLocation(targetStatusEl, 'GPS Locked', options);
      return { ok: true, reason: '' };
    }
    return { ok: false, reason: parsed?.reason || '' };
  } catch {
    return { ok: false, reason: '' };
  }
}

function requestBrowserPosition(enableHighAccuracy, timeout, maximumAge) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy,
      timeout,
      maximumAge
    });
  });
}

async function detectLocation(targetStatusEl, options = {}) {
  if (targetStatusEl) {
    targetStatusEl.textContent = '📡 Detecting fresh GPS fix...';
  }
  window.ProtectHerLocation?.requestFreshLocation?.();

  const nativeCheck = readNativeLocationFallback(targetStatusEl, options);
  if (!navigator.geolocation) {
    if (!nativeCheck.ok) {
      state.coords = {
        lat: null,
        lng: null,
        source: 'error',
        error: nativeCheck.reason || 'Geolocation unavailable on this device.',
        updatedAt: 0
      };
      updateGpsBanner();
      if (targetStatusEl) {
        targetStatusEl.textContent = `${state.coords.error} Enter landmark or street address manually.`;
      }
    }
    return nativeCheck.ok;
  }

  let pos = null;
  let lastError = null;
  try {
    pos = await requestBrowserPosition(true, 6000, 15000);
  } catch (err) {
    lastError = err;
    if (err?.code !== 1) {
      try {
        pos = await requestBrowserPosition(false, 8000, 60000);
        lastError = null;
      } catch (fallbackErr) {
        lastError = fallbackErr;
      }
    }
  }

  if (pos && (Math.abs(pos.coords.latitude) >= 0.0001 || Math.abs(pos.coords.longitude) >= 0.0001)) {
    state.coords = {
      lat: Number(pos.coords.latitude.toFixed(6)),
      lng: Number(pos.coords.longitude.toFixed(6)),
      source: 'gps',
      error: '',
      updatedAt: pos.timestamp || Date.now()
    };
    await applyDetectedLocation(targetStatusEl, 'GPS Locked', options);
    return true;
  }

  // Re-check native location in case requestFreshLocation resolved during browser timeout
  const nativeRetry = readNativeLocationFallback(targetStatusEl, options);
  if (nativeRetry.ok) {
    return true;
  }

  let errorMsg = nativeRetry.reason || nativeCheck.reason || 'GPS unavailable on this device.';
  if (lastError?.code === 1) {
    errorMsg = 'Location permission denied.';
  } else if (lastError?.code === 2 && !nativeRetry.reason) {
    errorMsg = 'GPS / Location unavailable.';
  } else if (lastError?.code === 3 && !nativeRetry.reason) {
    errorMsg = 'GPS signal timed out (no fresh fix).';
  } else if (!window.isSecureContext) {
    errorMsg = 'GPS requires HTTPS or localhost.';
  }
  state.coords = { lat: null, lng: null, source: 'error', error: errorMsg, updatedAt: 0 };
  updateGpsBanner();
  if (targetStatusEl) {
    targetStatusEl.textContent = `${errorMsg} Enter landmark or street address manually.`;
  }
  return false;
}

function updateGpsBanner() {
  const banner = document.getElementById('gps-banner');
  const badge = document.getElementById('gps-state-badge');
  if (state.coords.source === 'gps' && !isCoordsFresh()) {
    state.coords = { lat: null, lng: null, source: 'error', error: 'Previous GPS fix expired (>120s); acquiring fresh fix', updatedAt: 0 };
  }
  const locSettingsBtn = document.getElementById('open-location-settings-btn');
  if (isCoordsFresh()) {
    if (badge) {
      badge.className = 'mic-pill mic-listening';
      badge.textContent = 'GPS Locked';
    }
    if (banner) {
      banner.innerHTML = `Latitude: <strong>${state.coords.lat}</strong>, Longitude: <strong>${state.coords.lng}</strong> &nbsp;•&nbsp; <a href="https://www.google.com/maps?q=${state.coords.lat},${state.coords.lng}" target="_blank" style="color: #60a5fa; text-decoration: underline;">Open in Google Maps</a>`;
    }
    locSettingsBtn?.classList.add('hidden');
  } else if (state.coords.source === 'error' && state.coords.error) {
    if (badge) {
      badge.className = 'mic-pill mic-error';
      badge.textContent = 'GPS Unavailable';
    }
    if (banner) {
      const cleanErr = state.coords.error.replace(/\.+$/, '');
      banner.textContent = `${cleanErr}. No fake coordinates will be sent.`;
    }
    const canOpenSettings = Boolean(window.ProtectHerLocation?.openLocationSettings) && /disabled|permission|unavailable/i.test(state.coords.error);
    locSettingsBtn?.classList.toggle('hidden', !canOpenSettings);
  } else {
    if (badge) {
      badge.className = 'mic-pill mic-off';
      badge.textContent = 'Acquiring...';
    }
    if (banner) {
      banner.textContent = 'Acquiring GPS coordinates...';
    }
    locSettingsBtn?.classList.add('hidden');
  }
  syncSafetyStatusUi();
}

function buildNav() {
  const nav = document.getElementById('portal-nav');
  const role = state.user.role;
  const tabs =
    role === 'user'
      ? [
          ['dashboard', '🏠 Dashboard'],
          ['profile', '👤 Profile'],
          ['contacts', '👥 Contacts'],
          ['complaint', '📄 Complaint'],
          ['my-complaints', '📋 My Complaints'],
          ['legal', '⚖️ Legal'],
          ['sos', '▲ SOS']
        ]
      : role === 'police'
        ? [
            ['police', '🚓 Police Command'],
            ['profile', '👤 Profile']
          ]
        : role === 'lawyer'
          ? [
              ['lawyer', '⚖️ Legal Requests'],
              ['legal', '📘 Rights Guide'],
              ['profile', '👤 Profile']
            ]
          : [
              ['admin', '⚙️ Admin Console'],
              ['police', '🚓 SOS & Complaints'],
              ['profile', '👤 Profile']
            ];

  nav.innerHTML = tabs
    .map(
      ([id, label]) =>
        `<button class="portal-tab ${id === 'sos' ? 'sos-tab' : ''}" data-view="${id}">${label}</button>`
    )
    .join('');

  nav.querySelectorAll('.portal-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
}

function switchView(viewId) {
  state.currentView = viewId;
  document.body.classList.toggle('sos-mode', viewId === 'sos');
  document.getElementById('brand-title').textContent = viewId === 'sos' ? 'PROTECTHER' : 'ProtectHer';

  document.querySelectorAll('.portal-view').forEach((sec) => sec.classList.add('hidden'));
  const target = document.getElementById(`view-${viewId}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('#portal-nav .portal-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewId);
  });

  if (viewId === 'dashboard') loadDashboard();
  if (viewId === 'profile') renderProfile();
  if (viewId === 'contacts') loadContacts();
  if (viewId === 'complaint') {
    detectLocation(document.getElementById('comp-gps-status'), {
      targetInputEl: document.getElementById('comp-location-text'),
      overwriteInput: false,
      resolveAddress: true
    });
  }
  if (viewId === 'my-complaints') loadComplaints();
  if (viewId === 'legal') loadLegalCenter();
  if (viewId === 'sos') loadSosView();
  if (viewId === 'police') loadPoliceView();
  if (viewId === 'lawyer') loadLawyerView();
  if (viewId === 'admin') loadAdminView();
}

async function verifyBackendMessagingIfConnected() {
  const isApk = window.location.hostname === 'appassets.androidplatform.net';
  const hasRemote = Boolean((localStorage.getItem('protecther_server_url') || '').trim());
  if (isApk && !hasRemote) return;
  try {
    const verified = await api('/api/system/messaging-status?verify=1');
    state.messagingStatus = { ...state.messagingStatus, ...verified };
    state.backendOffline = false;
    syncSafetyStatusUi();
  } catch (err) {
    if (err.message?.includes('Backend server offline')) {
      state.backendOffline = true;
      state.messagingStatus = {
        backendConnected: false,
        emailConfigured: false,
        emailState: 'BACKEND_OFFLINE',
        emailReason: err.message
      };
      syncSafetyStatusUi();
    }
  }
}

async function refreshSession() {
  let data = null;
  try {
    data = await api('/api/auth/me');
    state.backendOffline = false;
  } catch (err) {
    if (err.message?.includes('Backend server offline')) {
      state.backendOffline = true;
      state.messagingStatus = {
        backendConnected: false,
        emailConfigured: false,
        emailState: 'BACKEND_OFFLINE',
        emailReason: `Backend Offline (${err.message})`
      };
      syncSafetyStatusUi();
      showToast('Backend server offline — running with cached/native protections.', 'error');
      return;
    }
    throw err;
  }
  state.user = data.user;
  state.stats = data.stats;
  state.messagingStatus = data.messagingStatus || state.messagingStatus;
  state.activeSosId = data.stats.activeSos?.id || null;
  state.activeSosLevel = data.stats.activeSos?.emergency_level || 0;
  if (state.user?.role === 'user') {
    try {
      const cRes = await api('/api/contacts');
      state.contacts = cRes.contacts || [];
    } catch {
      // keep previous contacts cache
    }
  }
  syncNativeBridgeContext(data.stats.activeSos || null);
  document.getElementById('user-pill').textContent = `👤 ${state.user.full_name} (${state.user.role})`;
  verifyBackendMessagingIfConnected();
}

async function loadDashboard() {
  await refreshSession();
  if (!state.user) return;
  if (window.isSecureContext && !isCoordsFresh()) {
    detectLocation();
  }
  document.getElementById('dash-name').textContent = state.user.full_name;
  document.getElementById('stat-complaints').textContent = state.stats.complaintsCount;
  document.getElementById('stat-requests').textContent = state.stats.pendingRequestsCount;
  const sosEl = document.getElementById('stat-sos');
  const dashBanner = document.getElementById('dash-active-sos-banner');
  const dashTitle = document.getElementById('dash-active-sos-title');
  const dashMeta = document.getElementById('dash-active-sos-meta');
  const dashCall112 = document.getElementById('dash-call-112-btn');
  const dashEscalateBtn = document.getElementById('dash-escalate-sos-btn');

  if (state.stats.activeSos) {
    const a = state.stats.activeSos;
    const lvl = Number(a.emergency_level) === 2 ? 2 : 1;
    sosEl.textContent = lvl === 2 ? 'ACTIVE (L2)' : 'ACTIVE (L1)';
    sosEl.style.color = '#dc2626';
    if (dashBanner) {
      dashBanner.classList.remove('hidden');
      dashTitle.textContent =
        lvl === 2
          ? `🚨 LEVEL 2 — HIGH-RISK EMERGENCY ACTIVE (#${a.id})`
          : `🚨 LEVEL 1 — NORMAL EMERGENCY ACTIVE (#${a.id})`;
      dashMeta.textContent = `Trigger: ${a.voice_command || a.trigger_phrase || a.trigger_type} • ${a.notification_status || 'Pending'}`;
      dashCall112?.classList.toggle('hidden', lvl !== 2);
      dashEscalateBtn?.classList.toggle('hidden', lvl !== 1);
    }
  } else {
    sosEl.textContent = 'Inactive';
    sosEl.style.color = 'var(--emerald)';
    dashBanner?.classList.add('hidden');
  }
  syncSafetyStatusUi();
}

function renderCustomVoiceCommandsPanel() {
  const cmds = getConfiguredCommands();
  const l1El = document.getElementById('cmd-level1-input');
  const l2El = document.getElementById('cmd-level2-input');
  const badgeEl = document.getElementById('cmd-active-badge');
  if (!l1El || !l2El) return;
  l1El.value = cmds.level1Command;
  l2El.value = cmds.level2Command;
  if (badgeEl) {
    const isCustom = cmds.level1Command !== DEFAULT_LEVEL1_CMD || cmds.level2Command !== DEFAULT_LEVEL2_CMD;
    badgeEl.textContent = isCustom ? 'Custom Active' : 'Default Commands';
  }
  updateCustomVoiceValidationUi();
}

function updateCustomVoiceValidationUi() {
  const l1El = document.getElementById('cmd-level1-input');
  const l2El = document.getElementById('cmd-level2-input');
  const valBox = document.getElementById('cmd-validation-box');
  const ackWrap = document.getElementById('cmd-singleword-ack-wrap');
  const testBadge = document.getElementById('cmd-test-badge');
  if (!l1El || !l2El) return null;

  const v = validateVoiceCommandsClient(l1El.value, l2El.value);
  if (valBox) {
    const msgs = [...v.errors.map((e) => `❌ ${e}`), ...v.warnings.map((w) => `⚠️ ${w}`)];
    if (msgs.length) {
      valBox.innerHTML = msgs.map((m) => `<div>${escapeHtml(m)}</div>`).join('');
      valBox.style.borderColor = v.errors.length ? '#fca5a5' : '#fcd34d';
      valBox.style.background = v.errors.length ? '#fef2f2' : '#fffbeb';
      valBox.style.color = v.errors.length ? '#991b1b' : '#92400e';
      valBox.classList.remove('hidden');
    } else {
      valBox.classList.add('hidden');
    }
  }
  if (ackWrap) {
    ackWrap.classList.toggle('hidden', !v.singleWordDetected);
  }
  if (testBadge && !state.cmdTest.active) {
    const saved = getConfiguredCommands();
    const l1Ok = v.level1 === saved.level1Command || state.cmdTest.testedL1For === v.level1;
    const l2Ok = v.level2 === saved.level2Command || state.cmdTest.testedL2For === v.level2;
    if (l1Ok && l2Ok) {
      testBadge.className = 'status-badge badge-green';
      testBadge.textContent = 'Verified';
    } else {
      testBadge.className = 'status-badge badge-amber';
      testBadge.textContent = 'Test Required';
    }
  }
  return v;
}

function renderProfile() {
  const u = state.user;
  document.getElementById('profile-avatar').textContent = (u.full_name || 'U')[0].toUpperCase();
  document.getElementById('profile-card-name').textContent = u.full_name;
  document.getElementById('profile-card-email').textContent = u.email;
  document.getElementById('prof-stat-complaints').textContent = state.stats.complaintsCount;
  document.getElementById('prof-stat-contacts').textContent = state.stats.contactsCount;
  document.getElementById('prof-stat-requests').textContent = state.stats.requestsCount;
  document.getElementById('prof-id').textContent = `#${u.id}`;
  document.getElementById('prof-role').textContent = u.role;
  document.getElementById('prof-created').textContent = (u.created_at || '').slice(0, 10);

  document.getElementById('prof-name-input').value = u.full_name || '';
  document.getElementById('prof-email-input').value = u.email || '';
  document.getElementById('prof-phone-input').value = u.phone || '';
  document.getElementById('prof-address-input').value = u.address || '';
  document.getElementById('prof-keywords-input').value = u.voice_keywords || 'save me,sos,bachao';
  renderCustomVoiceCommandsPanel();

  const apkCard = document.getElementById('apk-server-card');
  const apkInput = document.getElementById('apk-server-url-input');
  if (apkCard && window.location.hostname === 'appassets.androidplatform.net') {
    apkCard.style.display = 'block';
    if (apkInput) apkInput.value = localStorage.getItem('protecther_server_url') || '';
  }
}

async function loadContacts() {
  const { contacts } = await api('/api/contacts');
  state.contacts = contacts || [];
  syncNativeBridgeContext();
  const container = document.getElementById('contacts-list');
  if (!contacts.length) {
    container.innerHTML = '<p style="color: var(--muted);">No emergency contacts added yet.</p>';
    return;
  }
  container.innerHTML = contacts
    .map(
      (c) => `
      <div class="list-item">
        <div>
          <strong>${escapeHtml(c.name)}</strong>
          ${c.is_favourite ? `<span class="status-badge badge-amber" style="margin-left: 6px;">⭐ Favourite</span>` : ''}
          <div style="font-size: 0.85rem; color: var(--muted);">
            📞 ${escapeHtml(c.phone)} ${c.email ? `• ✉️ ${escapeHtml(c.email)}` : ''}
          </div>
          <span class="status-badge badge-purple" style="margin-top: 6px;">❤️ ${escapeHtml(c.relationship)}</span>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button class="btn fav-contact-btn" data-id="${c.id}" data-fav="${c.is_favourite ? '1' : '0'}" style="padding: 7px 12px; font-size: 0.82rem; background: ${c.is_favourite ? '#fef3c7' : '#f1f5f9'}; color: ${c.is_favourite ? '#92400e' : '#334155'}; border: 1px solid #cbd5e1;">
            ${c.is_favourite ? '★ Favourite' : '☆ Mark Favourite'}
          </button>
          <a href="tel:${escapeHtml(c.phone)}" class="btn btn-emerald" style="padding: 7px 12px; font-size: 0.82rem;">📞 Call</a>
          <button class="btn btn-danger remove-contact-btn" data-id="${c.id}" style="padding: 7px 12px; font-size: 0.82rem;">Remove</button>
        </div>
      </div>`
    )
    .join('');

  container.querySelectorAll('.fav-contact-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextFav = btn.dataset.fav !== '1';
      await api(`/api/contacts/${btn.dataset.id}/favourite`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_favourite: nextFav })
      });
      showToast(nextFav ? 'Marked as favourite emergency contact.' : 'Removed favourite mark.');
      loadContacts();
    });
  });

  container.querySelectorAll('.remove-contact-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/contacts/${btn.dataset.id}`, { method: 'DELETE' });
      showToast('Emergency contact removed.');
      await refreshSession();
      loadContacts();
    });
  });
}

async function loadComplaints() {
  const { complaints } = await api('/api/complaints');
  const container = document.getElementById('my-complaints-list');
  if (!complaints.length) {
    container.innerHTML = '<p style="color: var(--muted);">No complaints submitted yet.</p>';
    return;
  }
  container.innerHTML = complaints
    .map((c) => {
      const badgeClass =
        c.status === 'Resolved' ? 'badge-green' : c.status === 'Pending' ? 'badge-amber' : 'badge-purple';
      return `
        <div class="list-item">
          <div style="flex: 1;">
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              <strong>#${c.id} — ${escapeHtml(c.title)}</strong>
              <span class="status-badge ${badgeClass}">${escapeHtml(c.status)}</span>
            </div>
            <div style="font-size: 0.86rem; color: var(--muted); margin: 4px 0;">
              ${escapeHtml(c.category)} • ${escapeHtml(c.incident_at)} • 📍 ${escapeHtml(c.location_text)}
              ${c.latitude !== null && c.longitude !== null ? ` • <a href="https://www.google.com/maps?q=${Number(c.latitude)},${Number(c.longitude)}" target="_blank" style="color: var(--indigo); text-decoration: underline;">View Map</a>` : ''}
            </div>
            <p style="font-size: 0.9rem;">${escapeHtml(c.description)}</p>
            ${c.assigned_police_name ? `<div style="font-size: 0.82rem; color: #4338ca; margin-top: 6px;">🚓 Assigned Officer: ${escapeHtml(c.assigned_police_name)}</div>` : ''}
            ${c.police_notes ? `<div style="font-size: 0.82rem; color: #047857; margin-top: 4px;">📝 Police Update: ${escapeHtml(c.police_notes)}</div>` : ''}
            ${c.evidence_path ? `<div style="margin-top: 6px;"><a href="${escapeHtml(c.evidence_path)}" target="_blank" style="color: var(--indigo); font-size: 0.84rem; text-decoration: underline;">📎 View Attached Evidence</a></div>` : ''}
          </div>
        </div>`;
    })
    .join('');
}

async function loadLegalCenter() {
  const [{ lawyers }, { requests }, { rights }] = await Promise.all([
    api('/api/lawyers'),
    api('/api/legal-requests'),
    api('/api/legal/guide')
  ]);

  const lawyersEl = document.getElementById('lawyers-list');
  lawyersEl.innerHTML = lawyers
    .map(
      (l) => `
      <div class="list-item green-accent">
        <div>
          <strong>${escapeHtml(l.full_name)}</strong>
          <div style="margin: 4px 0;"><span class="status-badge badge-green">${escapeHtml(l.specialization || 'Women Rights Law')}</span></div>
          <div style="font-size: 0.84rem; color: var(--muted);">
            💼 ${l.experience_years} yrs exp • ⭐ ${l.rating}/5 • 📍 ${escapeHtml(l.location_city)}
          </div>
        </div>
        <button class="btn btn-emerald send-lawyer-req" data-id="${l.id}" data-name="${escapeHtml(l.full_name)}">Send Request</button>
      </div>`
    )
    .join('');

  lawyersEl.querySelectorAll('.send-lawyer-req').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const notes = window.prompt(`Brief note for ${btn.dataset.name}:`, 'Requesting legal consultation and safety support.') || '';
      await api('/api/legal-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lawyer_id: Number(btn.dataset.id), notes })
      });
      showToast(`Legal request sent to ${btn.dataset.name}.`);
      loadLegalCenter();
    });
  });

  const reqsEl = document.getElementById('my-legal-requests');
  reqsEl.innerHTML = requests.length
    ? requests
        .map((r) => {
          const badge = r.status === 'Accepted' ? 'badge-green' : r.status === 'Rejected' ? 'badge-red' : 'badge-amber';
          return `
            <div class="list-item green-accent">
              <div>
                <strong>${escapeHtml(r.lawyer_name)}</strong>
                <div style="font-size: 0.82rem; color: var(--muted);">${escapeHtml((r.created_at || '').slice(0, 10))}</div>
                ${r.lawyer_response ? `<div style="font-size: 0.84rem; color: #065f46; margin-top: 4px;">💬 ${escapeHtml(r.lawyer_response)}</div>` : ''}
              </div>
              <span class="status-badge ${badge}">${escapeHtml(r.status)}</span>
            </div>`;
        })
        .join('')
    : '<p style="color: var(--muted);">No requests sent yet.</p>';

  const rightsEl = document.getElementById('legal-rights-list');
  rightsEl.innerHTML = rights
    .map(
      (item) => `
      <div class="list-item green-accent" style="display: block;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
          <strong>${escapeHtml(item.title)}</strong>
          <span class="status-badge badge-green">${escapeHtml(item.statute)}</span>
        </div>
        <p style="font-size: 0.87rem; color: #334155; margin: 8px 0;">${escapeHtml(item.summary)}</p>
        <ul style="padding-left: 18px; font-size: 0.83rem; color: var(--muted);">
          ${item.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
        </ul>
      </div>`
    )
    .join('');
}

// --- SOS & Hands-Free Voice Recognition (No Audio Recording Sent) ---
function classifyVoiceCommandClient(transcript = '', configInput = '') {
  const normalized = normalizeVoicePhraseClient(transcript);
  if (!normalized) return { matched: false, level: null, emergencyType: '', command: '' };

  const cfg = typeof configInput === 'string'
    ? { level1Command: DEFAULT_LEVEL1_CMD, level2Command: DEFAULT_LEVEL2_CMD, customKeywords: configInput }
    : (configInput || getConfiguredCommands());

  const l1 = normalizeVoicePhraseClient(cfg.level1Command) || DEFAULT_LEVEL1_CMD;
  const l2 = normalizeVoicePhraseClient(cfg.level2Command) || DEFAULT_LEVEL2_CMD;

  const hasPhrase = (phrase) => {
    const clean = normalizeVoicePhraseClient(phrase);
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(normalized);
  };

  // Level 2 must always be checked before Level 1 (configured L2 + default L2 safety net)
  if (hasPhrase(l2) || (l2 !== DEFAULT_LEVEL2_CMD && hasPhrase(DEFAULT_LEVEL2_CMD))) {
    return {
      matched: true,
      level: 2,
      emergencyType: 'High-Risk Emergency',
      command: hasPhrase(l2) ? l2 : DEFAULT_LEVEL2_CMD
    };
  }

  if (hasPhrase(l1)) {
    return {
      matched: true,
      level: 1,
      emergencyType: 'Normal Emergency',
      command: l1
    };
  }

  const extras = new Set();
  for (const raw of String(cfg.customKeywords || '').split(',')) {
    const clean = normalizeVoicePhraseClient(raw);
    if (clean && clean !== l2 && clean !== DEFAULT_LEVEL2_CMD) {
      if (l1 !== DEFAULT_LEVEL1_CMD && clean === DEFAULT_LEVEL1_CMD) continue;
      extras.add(clean);
    }
  }

  for (const phrase of extras) {
    if (hasPhrase(phrase)) {
      return {
        matched: true,
        level: 1,
        emergencyType: 'Normal Emergency',
        command: phrase
      };
    }
  }
  return { matched: false, level: null, emergencyType: '', command: '' };
}

function formatSmsTextClient({ userName, level, mapLink, coordsText, timestamp }) {
  return [
    'SHE PROTECT EMERGENCY ALERT',
    `Emergency Level: LEVEL ${level === 2 ? 2 : 1}`,
    `User: ${userName}`,
    `Location: ${mapLink}`,
    `GPS: ${coordsText}`,
    `Time: ${timestamp}`,
    'Please contact the user and provide assistance.'
  ].join('\n');
}

function getEmailReadinessLabel() {
  if (state.lastEmailStatus) return state.lastEmailStatus;
  if (state.backendOffline) {
    return state.messagingStatus?.emailReason || 'Backend Offline (Server unreachable)';
  }
  const ms = state.messagingStatus;
  if (!ms) return 'Checking backend & SMTP...';
  if (ms.backendConnected === false || ms.emailState === 'BACKEND_OFFLINE') {
    return ms.emailReason || 'Backend Offline (Connect Server URL for Gmail)';
  }
  if (!ms.emailConfigured || ms.emailState === 'SMTP_CONFIG_ERROR' || ms.smtpVerified === false) {
    return ms.emailReason || 'SMTP Configuration Error (Check Gmail .env credentials)';
  }
  if (ms.smtpVerified === true) {
    return `Backend Connected — Gmail SMTP Verified (${ms.emailProvider})`;
  }
  return `Backend Connected (${ms.emailProvider} configured)`;
}

function getSmsReadinessLabel() {
  if (state.lastSmsStatus) return state.lastSmsStatus;
  if (window.ProtectHerDispatch?.getSmsDiagnosticsJson) {
    try {
      const diag = JSON.parse(window.ProtectHerDispatch.getSmsDiagnosticsJson() || '{}');
      if (diag.statusText) return diag.statusText;
      if (!diag.hasSmsPermission) return 'SMS Dispatch Failed: Permission Needed (Grant SEND_SMS)';
      if (diag.hasTelephony === false || diag.airplaneMode) return 'Outgoing SMS Service Unavailable';
      if (!diag.simReady) return `SIM Not Ready (${diag.simState || 'Absent'})`;
      return `Ready (Android SIM${diag.operatorName ? ` — ${diag.operatorName}` : ''})`;
    } catch {
      // fall through
    }
  }
  if (window.ProtectHerDispatch?.hasSmsPermission) {
    return window.ProtectHerDispatch.hasSmsPermission()
      ? 'Ready (Android Device SIM)'
      : 'SMS Dispatch Failed: Permission Needed (Grant SEND_SMS)';
  }
  const ms = state.messagingStatus;
  if (!ms) return 'Checking SMS status...';
  return ms.smsConfigured
    ? `Ready (${ms.smsProvider})`
    : (ms.smsReason || 'Outgoing SMS Service Unavailable (Set Twilio / Fast2SMS or use Android SIM)');
}

function syncSafetyStatusUi() {
  const isListening = state.voiceGuardActive;
  const hasActiveSos = Boolean(state.activeSosId);
  const sosLabel = hasActiveSos
    ? state.activeSosLevel === 2
      ? `ACTIVE (LEVEL 2 #${state.activeSosId})`
      : `ACTIVE (LEVEL 1 #${state.activeSosId})`
    : 'Inactive';

  const voiceLabel = isListening
    ? state.voiceGuardMode === 'android-bg'
      ? 'Listening (Android Background)'
      : 'Listening'
    : 'Standby (Off)';

  const dashVoiceBadge = document.getElementById('dash-voice-badge');
  const dashToggleBtn = document.getElementById('dash-toggle-voice-btn');
  const dashSosState = document.getElementById('dash-sos-state');
  const dashGps = document.getElementById('dash-gps-status');
  const dashEmail = document.getElementById('dash-email-status');
  const dashSms = document.getElementById('dash-sms-status');

  if (dashVoiceBadge) {
    dashVoiceBadge.className = `status-badge ${isListening ? 'badge-green' : 'badge-amber'}`;
    dashVoiceBadge.textContent = voiceLabel;
  }
  if (dashToggleBtn) {
    dashToggleBtn.textContent = isListening ? 'Disable Voice Guard' : 'Enable Voice Guard';
    dashToggleBtn.className = `btn ${isListening ? 'btn-danger' : 'btn-emerald'}`;
  }
  if (dashSosState) {
    dashSosState.textContent = sosLabel;
    dashSosState.style.color = hasActiveSos ? '#dc2626' : 'var(--emerald)';
  }
  if (dashGps) {
    if (isCoordsFresh()) {
      dashGps.innerHTML = `GPS Locked: ${state.coords.lat}, ${state.coords.lng} (<a href="https://www.google.com/maps?q=${state.coords.lat},${state.coords.lng}" target="_blank" style="color: var(--indigo); text-decoration: underline;">Map</a>)`;
    } else if (state.coords.source === 'error' || (state.coords.source === 'gps' && !isCoordsFresh())) {
      dashGps.textContent = state.coords.error || 'GPS Unavailable (No fresh fix)';
    } else {
      dashGps.textContent = 'Acquiring fresh GPS...';
    }
  }
  const emailLabel = getEmailReadinessLabel();
  const smsLabel = getSmsReadinessLabel();
  if (dashEmail) dashEmail.textContent = emailLabel;
  if (dashSms) dashSms.textContent = smsLabel;

  const toggleBtn = document.getElementById('toggle-voice-btn');
  const sosBtn = document.getElementById('sos-trigger-btn');
  const sosModeLabel = document.getElementById('sos-mode-label');
  const endSosBtnTop = document.getElementById('mark-safe-btn');
  const call112Btn = document.getElementById('active-call-112-btn');
  const voiceStateEl = document.getElementById('voice-guard-state-display');
  const sosEmailEl = document.getElementById('sos-email-status');
  const sosSmsEl = document.getElementById('sos-sms-status');

  if (toggleBtn) {
    toggleBtn.textContent = isListening ? 'Disable Voice Guard' : 'Enable Voice Guard';
    toggleBtn.className = `btn ${isListening ? 'btn-danger' : 'btn-emerald'}`;
  }
  if (sosBtn) {
    sosBtn.classList.toggle('listening', isListening);
  }
  if (sosModeLabel) {
    sosModeLabel.className = `sos-state-pill ${hasActiveSos ? 'sos-active' : 'sos-inactive'}`;
    sosModeLabel.textContent = hasActiveSos
      ? `● SOS ACTIVE — LEVEL ${state.activeSosLevel === 2 ? 2 : 1}`
      : '● SOS INACTIVE';
  }
  if (endSosBtnTop) {
    endSosBtnTop.classList.toggle('hidden', !hasActiveSos);
  }
  if (call112Btn) {
    call112Btn.classList.toggle('hidden', !(hasActiveSos && state.activeSosLevel === 2));
  }
  if (voiceStateEl) {
    voiceStateEl.textContent = voiceLabel;
    voiceStateEl.style.color = isListening ? '#6ee7b7' : '#cbd5e1';
  }
  if (sosEmailEl) {
    sosEmailEl.textContent = emailLabel;
    sosEmailEl.style.color = /^(Email Sent|Backend Connected)/i.test(emailLabel)
      ? '#6ee7b7'
      : /Failed|Error|Offline/i.test(emailLabel)
        ? '#fca5a5'
        : '#fde047';
  }
  if (sosSmsEl) {
    sosSmsEl.textContent = smsLabel;
    sosSmsEl.style.color = /^(SMS Sent|Ready)/i.test(smsLabel)
      ? '#6ee7b7'
      : /Failed|Unavailable|SIM Not Ready|Permission Needed/i.test(smsLabel)
        ? '#fca5a5'
        : '#fde047';
  }
  const cmds = getConfiguredCommands();
  const dashCmdsEl = document.getElementById('dash-active-commands');
  if (dashCmdsEl) {
    dashCmdsEl.innerHTML = `Active commands: <code>"${escapeHtml(cmds.level1Command)}"</code> (Level 1) • <code>"${escapeHtml(cmds.level2Command)}"</code> (Level 2)`;
  }
  const sosCmdsEl = document.getElementById('sos-voice-cmds-display');
  if (sosCmdsEl) {
    sosCmdsEl.innerHTML = `<code>"${escapeHtml(cmds.level1Command)}"</code> (L1) • <code>"${escapeHtml(cmds.level2Command)}"</code> (L2)<span id="voice-keywords-display" class="hidden"></span>`;
  }
  const escalateBtn = document.getElementById('escalate-sos-btn');
  if (escalateBtn) {
    escalateBtn.classList.toggle('hidden', !(hasActiveSos && state.activeSosLevel === 1));
  }
  const dashEscalateBtn = document.getElementById('dash-escalate-sos-btn');
  if (dashEscalateBtn) {
    dashEscalateBtn.classList.toggle('hidden', !(hasActiveSos && state.activeSosLevel === 1));
  }
}

function setMicIndicator(mode, label) {
  const el = document.getElementById('mic-listening-indicator');
  if (el) {
    el.className = `mic-pill ${mode === 'listening' ? 'mic-listening' : mode === 'error' ? 'mic-error' : 'mic-off'}`;
    el.textContent = `● ${label}`;
  }
  syncSafetyStatusUi();
}

function setEmergencyTelemetry(commandText, level) {
  const cmdEl = document.getElementById('recognized-command-display');
  const lvlEl = document.getElementById('emergency-level-badge');
  if (cmdEl && commandText !== undefined) {
    cmdEl.textContent = commandText || 'None yet';
  }
  if (lvlEl) {
    if (level === 2) {
      lvlEl.className = 'level-badge level-2';
      lvlEl.textContent = 'LEVEL 2 — High-Risk Emergency';
    } else if (level === 1) {
      lvlEl.className = 'level-badge level-1';
      lvlEl.textContent = 'LEVEL 1 — Normal Emergency';
    } else {
      lvlEl.className = 'level-badge level-standby';
      lvlEl.textContent = 'Standby';
    }
  }
}

function setTranscriptNotice(text) {
  const t1 = document.getElementById('voice-transcript');
  const t2 = document.getElementById('dash-voice-transcript');
  if (t1) t1.textContent = text;
  if (t2) t2.textContent = text;
}

function cancelPendingVoiceTrigger(reason = 'Emergency trigger cancelled.') {
  if (!state.pendingVoiceTrigger) return;
  clearTimeout(state.pendingVoiceTrigger.timerId);
  state.pendingVoiceTrigger = null;
  state.recentSpeech = { text: '', at: 0 };
  document.getElementById('voice-cancel-wrap')?.classList.add('hidden');
  setTranscriptNotice(reason);
  setEmergencyTelemetry('Cancelled', state.activeSosLevel || 0);
  showToast(reason);
}

function dispatchPendingVoiceTriggerNow() {
  if (!state.pendingVoiceTrigger) return;
  const pending = state.pendingVoiceTrigger;
  clearTimeout(pending.timerId);
  state.pendingVoiceTrigger = null;
  document.getElementById('voice-cancel-wrap')?.classList.add('hidden');
  state.lastTriggeredAt[pending.level] = Date.now();
  triggerSos('voice', pending.command, pending.level);
}

function scheduleVoiceTrigger(classified, isFinal = false) {
  const now = Date.now();
  const level = classified.level;

  if (state.sosDispatchInFlight) return;

  // Duplicate prevention: ignore same-or-lower level trigger within 15s of last trigger
  // while allowing Level 2 ("HELP ME POLICE") to override Level 1.
  if (level === 1 && (now - state.lastTriggeredAt[1] < 15000 || now - state.lastTriggeredAt[2] < 15000)) {
    setTranscriptNotice(`Duplicate "${classified.command}" ignored (recent emergency already triggered).`);
    return;
  }
  if (level === 2 && now - state.lastTriggeredAt[2] < 15000) {
    setTranscriptNotice(`Duplicate "${classified.command}" ignored (Level 2 alert already triggered).`);
    return;
  }

  // Level 2 fires immediately and cancels any Level 1 disambiguation hold!
  if (level === 2) {
    if (state.pendingVoiceTrigger) {
      clearTimeout(state.pendingVoiceTrigger.timerId);
      state.pendingVoiceTrigger = null;
      document.getElementById('voice-cancel-wrap')?.classList.add('hidden');
    }
    setEmergencyTelemetry(classified.command, 2);
    state.lastTriggeredAt[2] = now;
    triggerSos('voice', classified.command, 2);
    return;
  }

  // Level 1: hold briefly (1000ms) so if the user is mid-phrase saying Level 2,
  // Level 2 cancels Level 1 and fires cleanly.
  if (state.pendingVoiceTrigger) {
    return;
  }

  const cfg = getConfiguredCommands();
  const holdMs = isFinal ? 750 : 1100;
  const wrap = document.getElementById('voice-cancel-wrap');
  const countdownEl = document.getElementById('voice-countdown-text');
  wrap?.classList.remove('hidden');
  setEmergencyTelemetry(classified.command, 1);
  if (countdownEl) {
    countdownEl.textContent = `🚨 "${classified.command}" recognized (Level 1). Triggering immediately unless "${cfg.level2Command}" or Cancel...`;
  }

  const timerId = setTimeout(() => {
    dispatchPendingVoiceTriggerNow();
  }, holdMs);

  state.pendingVoiceTrigger = { timerId, level: 1, command: classified.command };
}

async function triggerSos(triggerType = 'manual', triggerPhrase = '', emergencyLevel = 1) {
  if (state.sosDispatchInFlight) return;
  state.sosDispatchInFlight = true;
  const sosBtn = document.getElementById('sos-trigger-btn');
  if (sosBtn) sosBtn.disabled = true;

  try {
    const gpsWaitMs = isCoordsFresh() ? 900 : 2500;
    await Promise.race([detectLocation(), new Promise((resolve) => setTimeout(resolve, gpsWaitMs))]);

    const typedDesc = document.getElementById('sos-desc')?.value?.trim() || '';
    const autoDesc =
      typedDesc ||
      (triggerType === 'voice'
        ? `Voice emergency ("${triggerPhrase}")`
        : 'Manual emergency SOS');

    const form = new FormData();
    form.append('description', autoDesc);
    if (isCoordsFresh()) {
      form.append('latitude', String(state.coords.lat));
      form.append('longitude', String(state.coords.lng));
    }
    form.append('trigger_type', triggerType);
    form.append('trigger_phrase', triggerPhrase);
    form.append('voice_command', triggerType === 'voice' ? triggerPhrase : '');
    form.append('emergency_level', String(emergencyLevel));

    const evidenceInput = document.getElementById('sos-evidence');
    if (evidenceInput?.files?.[0]) {
      form.append('evidence', evidenceInput.files[0]);
    }

    const { alert, notifications, emailSummary, smsSummary, smsText, escalated } = await api('/api/sos', {
      method: 'POST',
      body: form
    });
    state.activeSosId = alert.id;
    state.activeSosLevel = alert.emergency_level || emergencyLevel;
    syncNativeBridgeContext(alert);
    state.lastEmailStatus = emailSummary?.sent > 0
      ? `Email Sent (${emailSummary.sent}/${emailSummary.attempted} via ${emailSummary.provider || 'Gmail'})`
      : emailSummary?.state === 'BACKEND_OFFLINE'
        ? (emailSummary.status || 'Backend Offline (Connect Server URL for Gmail)')
        : emailSummary?.state === 'SMTP_CONFIG_ERROR'
          ? (emailSummary.status || 'SMTP Configuration Error')
          : `Email Failed: ${emailSummary?.status || 'Unable to send email'}`;
    state.lastSmsStatus = smsSummary?.sent > 0
      ? `SMS Sent (${smsSummary.sent}/${smsSummary.attempted} via ${smsSummary.provider || 'SMS'})`
      : (smsSummary?.status || 'Outgoing SMS Service Unavailable');
    setEmergencyTelemetry(alert.voice_command || triggerPhrase || 'Manual SOS', state.activeSosLevel);

    // Native Android SIM SMS dispatch (real SmsManager, NO audio attachments)
    if (window.ProtectHerDispatch?.sendAutoSos && !(smsSummary?.sent > 0)) {
      const phones = notifications
        .map((n) => n.recipient_phone)
        .filter((p) => p && !['112', '100', '1091'].includes(String(p).replace(/\D/g, '')));
      const hasCoords = alert.latitude !== null && alert.longitude !== null;
      const mapLink = alert.map_link || (hasCoords ? `https://www.google.com/maps?q=${alert.latitude},${alert.longitude}` : 'Location unavailable');
      const coordsText = hasCoords ? `${alert.latitude}, ${alert.longitude}` : 'Location unavailable';
      const bodyToSend =
        smsText ||
        formatSmsTextClient({
          userName: state.user?.full_name || 'SHE PROTECT User',
          level: state.activeSosLevel,
          mapLink,
          coordsText,
          timestamp: alert.created_at || new Date().toLocaleString('en-IN')
        });

      state.nativeSmsTracker = { total: phones.length, sentOk: 0, deliveredOk: 0, failed: 0, lastError: '' };
      const dispatchRaw = window.ProtectHerDispatch.sendAutoSos(JSON.stringify({ phones, body: bodyToSend }));
      const dispatchInfo = JSON.parse(dispatchRaw || '{}');
      if (dispatchInfo.smsQueued > 0) {
        state.lastSmsStatus = `Queued (Awaiting carrier confirmation for ${dispatchInfo.smsQueued} recipient(s))`;
      } else {
        state.lastSmsStatus = dispatchInfo.failReason || 'SMS Dispatch Failed: No valid contact phone numbers';
      }
    }

    if (emailSummary?.sent > 0 || smsSummary?.sent > 0) {
      showToast(escalated
        ? `🚨 SOS #${alert.id} ESCALATED to Level 2 (Police Priority).`
        : `🚨 Level ${state.activeSosLevel} SOS #${alert.id} active.`);
    } else {
      showToast(escalated
        ? `🚨 SOS #${alert.id} ESCALATED to Level 2. Check Notifications status.`
        : `🚨 Level ${state.activeSosLevel} SOS #${alert.id} active. Check Notifications status.`);
    }

    startContinuousTracking(alert.id);
    if (state.currentView === 'sos') {
      await loadSosView();
    } else if (state.currentView === 'dashboard') {
      await loadDashboard();
    } else {
      syncSafetyStatusUi();
    }
  } catch (err) {
    if (err.message?.includes('Backend server offline')) {
      state.backendOffline = true;
      state.lastEmailStatus = `Backend Offline (${err.message})`;
      syncSafetyStatusUi();
    }
    showToast(err.message, 'error');
  } finally {
    state.sosDispatchInFlight = false;
    if (sosBtn) sosBtn.disabled = false;
  }
}

function startContinuousTracking(sosId) {
  if (state.trackingTimer) clearInterval(state.trackingTimer);
  state.trackingTimer = setInterval(async () => {
    if (!state.activeSosId) return;
    const ok = await detectLocation();
    if (!ok || state.coords.lat === null || state.coords.lng === null) return;
    await api(`/api/sos/${sosId}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latitude: state.coords.lat, longitude: state.coords.lng })
    }).catch(() => {});
  }, 15000);
}

function hasVoiceGuardConsent() {
  if (window.ProtectHerVoice?.hasConsentAccepted) {
    return Boolean(window.ProtectHerVoice.hasConsentAccepted());
  }
  return localStorage.getItem('protecther_voice_consent') === '1';
}

function showVoiceConsentModal() {
  const modal = document.getElementById('voice-consent-modal');
  const checkbox = document.getElementById('voice-consent-checkbox');
  if (!modal) return false;
  if (checkbox) checkbox.checked = false;
  modal.classList.remove('hidden');
  return true;
}

function handleRecognizedSpeechText(rawText, isFinal = false) {
  const spoken = String(rawText || '').trim();
  if (!spoken) return;

  if (state.cmdTest.active) {
    handleVoiceCommandTestSpeech(spoken);
    return;
  }

  const now = Date.now();
  const cfg = getConfiguredCommands();
  state.lastSpokenText = spoken;
  setTranscriptNotice(`Heard: "${spoken}"`);

  // On Android APK background service, VoiceGuardService natively handles SOS classification
  // and dispatch via SosDispatcher (and notifies WebView via onNativeSosStateUpdated) so
  // emergencies trigger identically whether WebView is open, backgrounded, or screen-locked.
  if (state.voiceGuardMode === 'android-bg' && window.ProtectHerVoice) {
    return;
  }

  let classified = classifyVoiceCommandClient(spoken, cfg);
  if ((!classified.matched || classified.level === 1) && state.recentSpeech.text && now - state.recentSpeech.at < 4000) {
    const combined = classifyVoiceCommandClient(`${state.recentSpeech.text} ${spoken}`, cfg);
    if (combined.matched && combined.level === 2) {
      classified = combined;
    }
  }
  state.recentSpeech = { text: spoken, at: now };

  if (classified.matched) {
    if (classified.level === 2) {
      state.recentSpeech = { text: '', at: 0 };
    }
    scheduleVoiceTrigger(classified, isFinal);
  }
}

async function toggleVoiceGuard(bypassConsentCheck = false) {
  if (state.voiceGuardActive) {
    state.voiceGuardActive = false;
    state.voiceGuardMode = 'off';
    cancelPendingVoiceTrigger('Voice Guard disabled (standby).');
    try {
      state.recognition?.stop();
    } catch {
      // ignore
    }
    state.recognition = null;
    window.ProtectHerVoice?.stopListening?.();
    setMicIndicator('off', 'MIC OFF');
    setTranscriptNotice('Voice Guard is off. Enable it to listen hands-free (does not activate SOS).');
    return;
  }

  if (!bypassConsentCheck && !hasVoiceGuardConsent() && showVoiceConsentModal()) {
    return;
  }

  if (!window.isSecureContext) {
    const httpsUrl = `https://${window.location.hostname}:3443/dashboard.html`;
    const msg = `Microphone & GPS require HTTPS or localhost (${httpsUrl}).`;
    setTranscriptNotice(msg);
    setMicIndicator('error', 'HTTPS REQUIRED');
    showToast('Open the HTTPS URL (:3443) or localhost for mic & GPS.', 'error');
    return;
  }

  syncNativeBridgeContext();
  const cmds = getConfiguredCommands();
  const handleRecognizedText = (rawText, isFinal = false) => handleRecognizedSpeechText(rawText, isFinal);

  // Prefer native Android VoiceBridge (VoiceGuardService) whenever running inside Android APK
  if (window.ProtectHerVoice) {
    let diag = { hasMicPermission: false, recognitionAvailable: false };
    try {
      diag = JSON.parse(window.ProtectHerVoice.getDiagnosticsJson?.() || '{}');
    } catch {
      diag = {
        hasMicPermission: Boolean(window.ProtectHerVoice.hasMicPermission?.()),
        recognitionAvailable: Boolean(window.ProtectHerVoice.isAvailable?.())
      };
    }

    if (!diag.hasMicPermission) {
      state.pendingVoiceEnableAfterPerm = true;
      setMicIndicator('error', 'MIC PERMISSION');
      setTranscriptNotice('Requesting Android RECORD_AUDIO permission for Voice Guard...');
      const alreadyGranted = window.ProtectHerVoice.requestMicPermission?.();
      if (!alreadyGranted) {
        return;
      }
      state.pendingVoiceEnableAfterPerm = false;
    }

    if (!diag.recognitionAvailable) {
      state.voiceGuardActive = false;
      state.voiceGuardMode = 'off';
      setMicIndicator('error', 'RECOGNIZER UNAVAILABLE');
      const msg = `Android Speech Recognition service unavailable (SDK ${diag.sdkInt || '?'}). Enable Google Speech Services in device settings.`;
      setTranscriptNotice(msg);
      showToast(msg, 'error');
      return;
    }

    window.onNativeSpeechResult = (txt, isFin) => handleRecognizedText(txt, Boolean(isFin));
    window.onNativeSpeechError = (err) => {
      if (err === 'microphone_permission_required' || err === 'speech_error_9_insufficient_permissions' || String(err).includes('INSUFFICIENT_PERMISSIONS')) {
        state.voiceGuardActive = false;
        state.voiceGuardMode = 'off';
        setMicIndicator('error', 'MIC DENIED');
        const msg = `Android microphone permission error (${err}). Grant RECORD_AUDIO in Android App Info → Permissions.`;
        setTranscriptNotice(msg);
        showToast(msg, 'error');
        return;
      }
      if (err === 'speech_recognition_unavailable') {
        state.voiceGuardActive = false;
        state.voiceGuardMode = 'off';
        setMicIndicator('error', 'RECOGNIZER UNAVAILABLE');
        setTranscriptNotice('Android Speech Recognition service is unavailable on this device.');
        showToast('Speech recognition service unavailable on device.', 'error');
        return;
      }
      if (String(err).includes('foreground') || err === 'foreground_service_denied') {
        state.voiceGuardActive = false;
        state.voiceGuardMode = 'off';
        setMicIndicator('error', 'SERVICE BLOCKED');
        setTranscriptNotice(`Android blocked foreground microphone service (${err}). Ensure app is in foreground and RECORD_AUDIO is allowed.`);
        showToast('Android blocked microphone foreground service.', 'error');
        return;
      }
      setMicIndicator('error', 'MIC NOTICE');
      setTranscriptNotice(`Android Voice Guard notice: ${err}`);
    };
    window.onNativeVoiceStateChanged = (running) => {
      state.voiceGuardActive = Boolean(running);
      state.voiceGuardMode = running ? 'android-bg' : 'off';
      setMicIndicator(running ? 'listening' : 'off', running ? 'LISTENING (ANDROID BG)' : 'MIC OFF');
      if (running && !state.cmdTest.active) {
        setTranscriptNotice(`Android Foreground Voice Guard active — listening for "${cmds.level1Command}" (L1) or "${cmds.level2Command}" (L2). SOS is INACTIVE.`);
      }
    };

    window.ProtectHerVoice.startListening();
    state.voiceGuardActive = true;
    state.voiceGuardMode = 'android-bg';
    setMicIndicator('listening', 'LISTENING (ANDROID BG)');
    setTranscriptNotice(`Android Foreground Voice Guard active — listening for "${cmds.level1Command}" (L1) or "${cmds.level2Command}" (L2). SOS is INACTIVE.`);
    return;
  }

  // Browser Web Speech API path
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    setMicIndicator('error', 'UNSUPPORTED');
    setTranscriptNotice('Hands-free speech recognition is unavailable in this browser. Use Chrome/Edge or the Android APK, or tap SOS manually.');
    showToast('Speech recognition unsupported in this browser. Use manual SOS.', 'error');
    return;
  }

  if (navigator.mediaDevices?.getUserMedia) {
    try {
      const permStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      permStream.getTracks().forEach((t) => t.stop());
    } catch (err) {
      setMicIndicator('error', 'MIC ERROR');
      const errDetail = `${err?.name || 'Error'}: ${err?.message || 'Unable to access microphone'}`;
      setTranscriptNotice(`Microphone access failed (${errDetail}). Check permissions or use manual SOS.`);
      showToast(`Microphone error (${err?.name || 'Error'}).`, 'error');
      return;
    }
  }

  const rec = new SpeechRecognition();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-IN';

  rec.onresult = (event) => {
    const parts = [];
    let anyFinal = false;
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      parts.push(event.results[i][0].transcript.trim());
      if (event.results[i].isFinal) anyFinal = true;
    }
    handleRecognizedText(parts.filter(Boolean).join(' '), anyFinal);
  };

  rec.onerror = (err) => {
    if (err.error === 'not-allowed' || err.error === 'service-not-allowed' || err.error === 'audio-capture') {
      state.voiceGuardActive = false;
      state.voiceGuardMode = 'off';
      setMicIndicator('error', 'MIC DENIED');
      setTranscriptNotice(`Microphone access blocked (${err.error}). Allow microphone permission or use manual SOS.`);
      showToast('Microphone permission denied.', 'error');
      return;
    }
    if (err.error === 'network') {
      setTranscriptNotice('Speech recognition network error — will keep retrying while Voice Guard is enabled.');
      return;
    }
    if (err.error !== 'no-speech') {
      setTranscriptNotice(`Voice listener notice: ${err.error}. Listening continues while active.`);
    }
  };

  rec.onend = () => {
    if (state.voiceGuardActive) {
      try {
        rec.start();
      } catch {
        // Ignore restart errors when stopping
      }
    }
  };

  try {
    rec.start();
    state.recognition = rec;
    state.voiceGuardActive = true;
    state.voiceGuardMode = 'web';
    setMicIndicator('listening', 'LISTENING');
    setTranscriptNotice(`Voice Guard active — listening for "${cmds.level1Command}" (L1) or "${cmds.level2Command}" (L2). SOS is INACTIVE.`);
  } catch (err) {
    setMicIndicator('error', 'MIC ERROR');
    setTranscriptNotice(`Unable to start speech recognition: ${err.message}`);
    showToast('Could not start voice recognition.', 'error');
  }
}

function handleVoiceCommandTestSpeech(spoken) {
  const statusEl = document.getElementById('cmd-test-status');
  const badgeEl = document.getElementById('cmd-test-badge');
  const l1Val = normalizeVoicePhraseClient(document.getElementById('cmd-level1-input')?.value || '');
  const l2Val = normalizeVoicePhraseClient(document.getElementById('cmd-level2-input')?.value || '');
  const result = classifyVoiceCommandClient(spoken, {
    level1Command: l1Val || DEFAULT_LEVEL1_CMD,
    level2Command: l2Val || DEFAULT_LEVEL2_CMD,
    customKeywords: ''
  });
  const target = state.cmdTest.targetLevel;

  if (result.matched && result.level === target) {
    if (target === 1) state.cmdTest.testedL1For = l1Val;
    if (target === 2) state.cmdTest.testedL2For = l2Val;
    if (statusEl) {
      statusEl.textContent = `✅ Heard "${spoken}" → Matched Level ${target} ("${result.command}"). Safe test only — no SOS created.`;
      statusEl.style.color = '#065f46';
    }
    if (badgeEl) {
      badgeEl.className = 'status-badge badge-green';
      badgeEl.textContent = `L${target} Verified`;
    }
    showToast(`Level ${target} command recognized cleanly!`);
    stopVoiceCommandTest(true);
    updateCustomVoiceValidationUi();
    return;
  }

  if (statusEl) {
    statusEl.textContent = result.matched
      ? `Heard "${spoken}" (matched Level ${result.level} "${result.command}", waiting for Level ${target} "${target === 2 ? l2Val : l1Val}")...`
      : `Heard "${spoken}" — speak "${target === 2 ? l2Val : l1Val}" clearly...`;
    statusEl.style.color = '#92400e';
  }
}

async function startVoiceCommandTest(targetLevel) {
  const l1El = document.getElementById('cmd-level1-input');
  const l2El = document.getElementById('cmd-level2-input');
  const v = validateVoiceCommandsClient(l1El?.value, l2El?.value);
  updateCustomVoiceValidationUi();
  if (!v.valid) {
    showToast(v.errors[0], 'error');
    return;
  }

  state.cmdTest.active = true;
  state.cmdTest.targetLevel = targetLevel;
  const targetPhrase = targetLevel === 2 ? v.level2 : v.level1;
  const statusEl = document.getElementById('cmd-test-status');
  const badgeEl = document.getElementById('cmd-test-badge');
  const stopBtn = document.getElementById('stop-cmd-test-btn');
  if (stopBtn) stopBtn.classList.remove('hidden');
  if (badgeEl) {
    badgeEl.className = 'status-badge badge-purple';
    badgeEl.textContent = `Testing L${targetLevel}`;
  }
  if (statusEl) {
    statusEl.textContent = `🎙️ Listening in Safe Test Mode... Speak "${targetPhrase}" now.`;
    statusEl.style.color = '#4338ca';
  }

  if (window.ProtectHerVoice) {
    if (!window.ProtectHerVoice.hasMicPermission?.()) {
      window.ProtectHerVoice.requestMicPermission?.();
      stopVoiceCommandTest(true);
      if (statusEl) statusEl.textContent = 'Allow Android Microphone permission, then tap Test again.';
      return;
    }
    window.onNativeSpeechResult = (txt, isFin) => handleRecognizedSpeechText(txt, Boolean(isFin));
    window.ProtectHerVoice.startTestMode?.();
    return;
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    stopVoiceCommandTest(true);
    if (statusEl) {
      statusEl.textContent = 'Browser SpeechRecognition unavailable here; command validation still active.';
      statusEl.style.color = '#92400e';
    }
    return;
  }
  try {
    state.cmdTest.webRec?.stop?.();
  } catch {
    // ignore
  }
  const rec = new SpeechRecognition();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-IN';
  rec.onresult = (event) => {
    const parts = [];
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      parts.push(event.results[i][0].transcript.trim());
    }
    const text = parts.filter(Boolean).join(' ');
    if (text && state.cmdTest.active) handleVoiceCommandTestSpeech(text);
  };
  rec.onerror = (err) => {
    if (statusEl && state.cmdTest.active) {
      statusEl.textContent = `Microphone test error: ${err.error}. Check mic permission.`;
      statusEl.style.color = '#991b1b';
    }
    stopVoiceCommandTest(true);
  };
  rec.start();
  state.cmdTest.webRec = rec;
}

function stopVoiceCommandTest(keepStatusText = false) {
  state.cmdTest.active = false;
  state.cmdTest.targetLevel = null;
  document.getElementById('stop-cmd-test-btn')?.classList.add('hidden');
  if (window.ProtectHerVoice?.stopTestMode) {
    window.ProtectHerVoice.stopTestMode();
  }
  try {
    state.cmdTest.webRec?.stop?.();
  } catch {
    // ignore
  }
  state.cmdTest.webRec = null;
  if (!keepStatusText) {
    const statusEl = document.getElementById('cmd-test-status');
    if (statusEl) {
      statusEl.textContent = 'Command test stopped.';
      statusEl.style.color = 'var(--muted)';
    }
    updateCustomVoiceValidationUi();
  }
}

async function saveCustomVoiceCommands() {
  const l1El = document.getElementById('cmd-level1-input');
  const l2El = document.getElementById('cmd-level2-input');
  const ackEl = document.getElementById('cmd-singleword-ack');
  const v = validateVoiceCommandsClient(l1El?.value, l2El?.value);
  updateCustomVoiceValidationUi();

  if (!v.valid) {
    showToast(v.errors[0], 'error');
    return;
  }
  if (v.singleWordDetected && !ackEl?.checked) {
    showToast('Please confirm the single-word false-trigger warning checkbox first.', 'error');
    return;
  }

  const saved = getConfiguredCommands();
  const micSupported = window.ProtectHerVoice
    ? Boolean(window.ProtectHerVoice.isAvailable?.())
    : Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const needTestL1 = v.level1 !== saved.level1Command && state.cmdTest.testedL1For !== v.level1;
  const needTestL2 = v.level2 !== saved.level2Command && state.cmdTest.testedL2For !== v.level2;
  if (micSupported && (needTestL1 || needTestL2)) {
    const which = needTestL1 ? 1 : 2;
    showToast(`Test Level ${which} with your microphone before saving!`, 'error');
    startVoiceCommandTest(which);
    return;
  }

  const { user, validation } = await api('/api/voice-commands', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      level1_command: v.level1,
      level2_command: v.level2,
      acknowledge_single_word: Boolean(ackEl?.checked)
    })
  });
  state.user = user;
  state.cmdTest.testedL1For = '';
  state.cmdTest.testedL2For = '';
  syncNativeBridgeContext();
  renderProfile();
  syncSafetyStatusUi();
  const warnings = validation?.warnings;
  showToast(warnings?.length ? `Voice commands saved (${warnings[0]})` : 'Custom voice commands saved and synced!');
}

async function restoreDefaultVoiceCommands() {
  stopVoiceCommandTest(true);
  const { user } = await api('/api/voice-commands', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ restore_defaults: true })
  });
  state.user = user;
  state.cmdTest.testedL1For = '';
  state.cmdTest.testedL2For = '';
  const ackEl = document.getElementById('cmd-singleword-ack');
  if (ackEl) ackEl.checked = false;
  syncNativeBridgeContext();
  renderProfile();
  syncSafetyStatusUi();
  showToast('Restored default commands ("HELP ME" and "HELP ME POLICE").');
}

async function escalateActiveSosToLevel2() {
  if (!state.activeSosId) return;
  const cmds = getConfiguredCommands();
  const data = await api(`/api/sos/${state.activeSosId}/escalate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      latitude: state.coords.lat,
      longitude: state.coords.lng,
      voice_command: cmds.level2Command
    })
  });
  state.activeSosLevel = 2;
  syncNativeBridgeContext(data.alert);
  showToast(`🚨 SOS #${state.activeSosId} escalated to Level 2 (Police Priority)!`);
  if (state.currentView === 'sos') await loadSosView();
  else await loadDashboard();
}

async function pullNativePendingSync() {
  if (!window.ProtectHerVoice?.getPendingSyncJson) return;
  let parsed = null;
  try {
    parsed = JSON.parse(window.ProtectHerVoice.getPendingSyncJson() || '{}');
  } catch {
    parsed = null;
  }
  const events = Array.isArray(parsed) ? parsed : (parsed?.events || []);
  if (parsed?.emailStatus) state.lastEmailStatus = parsed.emailStatus;
  if (parsed?.smsStatus) state.lastSmsStatus = parsed.smsStatus;
  if (parsed?.activeSos?.id) {
    state.activeSosId = parsed.activeSos.id;
    state.activeSosLevel = Number(parsed.activeSos.emergency_level) || 1;
  }
  if (!Array.isArray(events) || !events.length) return;

  const remoteBase = (localStorage.getItem('protecther_server_url') || '').trim();
  const token = (localStorage.getItem('protecther_auth_token') || '').trim();
  const isRemote = Boolean(remoteBase && token);

  let syncedAny = false;
  for (const ev of events) {
    const a = ev?.alert;
    if (!a) continue;
    try {
      if (isRemote && !ev.needsBackendRetry) {
        syncedAny = true;
        continue;
      }
      const form = new FormData();
      form.append('trigger_type', 'voice');
      form.append('voice_command', a.voice_command || a.trigger_phrase || DEFAULT_LEVEL1_CMD);
      form.append('trigger_phrase', a.trigger_phrase || a.voice_command || DEFAULT_LEVEL1_CMD);
      form.append('emergency_level', String(a.emergency_level || 1));
      form.append('description', a.description || 'Hands-free voice emergency');
      if (a.latitude !== null && a.latitude !== undefined && a.longitude !== null && a.longitude !== undefined) {
        form.append('latitude', String(a.latitude));
        form.append('longitude', String(a.longitude));
      }
      await api('/api/sos', { method: 'POST', body: form });
      if (ev.emailStatus) state.lastEmailStatus = ev.emailStatus;
      if (ev.smsStatus) state.lastSmsStatus = ev.smsStatus;
      syncedAny = true;
    } catch {
      // Ignore single replay failure (e.g. duplicate guard)
    }
  }
  window.ProtectHerVoice.clearPendingSync?.();
  if (syncedAny) {
    await refreshSession();
    if (state.currentView === 'sos') await loadSosView();
    else await loadDashboard();
  }
}

async function loadSosView() {
  if (!window.isSecureContext) {
    const httpsUrl = `https://${window.location.hostname}:3443/dashboard.html`;
    document.getElementById('gps-banner').innerHTML = `⚠️ <strong>HTTPS Required:</strong> Mic &amp; GPS are blocked on plain HTTP. Switch to <a href="${escapeHtml(httpsUrl)}" style="color:#fde047;text-decoration:underline;">${escapeHtml(httpsUrl)}</a>`;
    setMicIndicator('error', 'HTTPS REQUIRED');
  } else {
    detectLocation();
    updateGpsBanner();
  }
  document.getElementById('voice-keywords-display').textContent =
    state.user?.voice_keywords || 'help me, save me, sos, bachao';

  const { alerts } = await api('/api/sos');
  const active = alerts.find((a) => a.status === 'Active');
  state.activeSosId = active ? active.id : null;
  state.activeSosLevel = active ? Number(active.emergency_level) || 1 : 0;

  const controls = document.getElementById('active-sos-controls');
  if (active) {
    const lvl = Number(active.emergency_level) === 2 ? 2 : 1;
    const triggerLabel = active.trigger_type === 'voice'
      ? `Voice (${active.voice_command || active.trigger_phrase || 'Command'})`
      : 'Manual';
    controls.classList.remove('hidden');
    document.getElementById('active-sos-id').textContent = `#${active.id}`;
    document.getElementById('active-sos-level').textContent = `Level ${lvl} (${lvl === 2 ? 'High-Risk' : 'Normal'})`;
    document.getElementById('active-sos-trigger').textContent = triggerLabel;
    document.getElementById('active-sos-time').textContent = active.created_at || active.alert_datetime || 'Now';
    document.getElementById('active-sos-status').textContent = active.status || 'Active';
    setEmergencyTelemetry(active.voice_command || active.trigger_phrase || 'Manual SOS', lvl);
  } else {
    controls.classList.add('hidden');
    if (!state.pendingVoiceTrigger) {
      setEmergencyTelemetry(undefined, 0);
    }
  }
  syncSafetyStatusUi();

  const histEl = document.getElementById('sos-history-list');
  histEl.innerHTML = alerts.length
    ? alerts
        .map(
          (a) => `
          <div style="padding: 8px 10px; border-bottom: 1px solid #27272a;">
            <strong style="color: ${a.status === 'Active' ? '#f87171' : '#34d399'};">#${a.id} ${a.status}</strong>
            <span class="level-badge ${Number(a.emergency_level) === 2 ? 'level-2' : 'level-1'}" style="margin-left: 4px;">L${Number(a.emergency_level) === 2 ? 2 : 1}</span>
            <span>(${escapeHtml(a.voice_command || a.trigger_type)})</span>
            <div style="color: #a1a1aa;">${escapeHtml(a.created_at)} • ${escapeHtml(a.notification_status || '')} • ${a.map_link ? `<a href="${escapeHtml(a.map_link)}" target="_blank" style="color: #60a5fa;">Map</a>` : 'No GPS'}</div>
          </div>`
        )
        .join('')
    : '<div style="color: #71717a;">No SOS alerts triggered yet.</div>';
}

// --- Police, Lawyer & Admin Portals ---
async function loadPoliceView() {
  const { sosAlerts, complaints } = await api('/api/police/overview');
  document.getElementById('police-sos-list').innerHTML = sosAlerts.length
    ? sosAlerts
        .map(
          (s) => {
            const lvl = Number(s.emergency_level) === 2 ? 2 : 1;
            return `
          <div class="list-item" style="border-left-color: ${s.status === 'Active' ? '#dc2626' : '#059669'};">
            <div style="flex: 1;">
              <strong>SOS #${s.id} — ${escapeHtml(s.user_name)} (${escapeHtml(s.user_phone || 'No phone')})</strong>
              <span class="status-badge ${s.status === 'Active' ? 'badge-red' : 'badge-green'}" style="margin-left: 8px;">${s.status}</span>
              <span class="status-badge ${lvl === 2 ? 'badge-red' : 'badge-amber'}" style="margin-left: 6px;">${lvl === 2 ? 'LEVEL 2 — HIGH RISK' : 'LEVEL 1 — NORMAL'}</span>
              <div style="font-size: 0.85rem; color: var(--muted); margin-top: 4px;">
                Command/Trigger: ${escapeHtml(s.voice_command || s.trigger_phrase || s.trigger_type)} • ${escapeHtml(s.description || 'Emergency SOS')}
              </div>
              <div style="font-size: 0.82rem; color: var(--muted); margin-top: 2px;">
                Time: ${escapeHtml(s.created_at)} • Email: ${escapeHtml(s.notification_status || 'N/A')} • Police Status: ${escapeHtml(s.police_assistance_status || 'N/A')}
              </div>
              <div style="margin-top: 6px; font-size: 0.85rem;">
                ${s.map_link ? `<a href="${escapeHtml(s.map_link)}" target="_blank" style="color: var(--indigo); text-decoration: underline;">📍 Live GPS Map</a>` : '<span style="color: var(--muted);">GPS unavailable</span>'}
              </div>
            </div>
            ${s.status === 'Active' ? `<button class="btn btn-emerald police-resolve-sos" data-id="${s.id}">Mark Resolved</button>` : ''}
          </div>`;
          }
        )
        .join('')
    : '<p style="color: var(--muted);">No SOS alerts recorded.</p>';

  document.querySelectorAll('.police-resolve-sos').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/sos/${btn.dataset.id}/resolve`, { method: 'POST' });
      showToast('SOS alert marked resolved.');
      loadPoliceView();
    });
  });

  document.getElementById('police-complaints-list').innerHTML = complaints.length
    ? complaints
        .map(
          (c) => `
          <div class="list-item">
            <div style="flex: 1;">
              <strong>#${c.id} — ${escapeHtml(c.title)}</strong> (${escapeHtml(c.user_name)})
              <div style="font-size: 0.84rem; color: var(--muted);">
                ${escapeHtml(c.category)} • 📍 ${escapeHtml(c.location_text)}
                ${c.latitude !== null && c.longitude !== null ? ` • <a href="https://www.google.com/maps?q=${Number(c.latitude)},${Number(c.longitude)}" target="_blank" style="color: var(--indigo); text-decoration: underline;">View Map</a>` : ''}
              </div>
              <p style="font-size: 0.88rem; margin-top: 4px;">${escapeHtml(c.description)}</p>
            </div>
            <div style="display: flex; gap: 8px; align-items: center;">
              <select class="form-control police-comp-status" data-id="${c.id}" style="width: auto;">
                ${['Pending', 'Assigned', 'In Review', 'Resolved']
                  .map((st) => `<option value="${st}" ${c.status === st ? 'selected' : ''}>${st}</option>`)
                  .join('')}
              </select>
              <button class="btn btn-purple police-save-comp" data-id="${c.id}">Update</button>
            </div>
          </div>`
        )
        .join('')
    : '<p style="color: var(--muted);">No complaints in queue.</p>';

  document.querySelectorAll('.police-save-comp').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const status = document.querySelector(`.police-comp-status[data-id="${id}"]`).value;
      const police_notes = window.prompt('Officer notes for citizen:', 'Investigation status updated by Women Safety Cell.') || '';
      await api(`/api/police/complaints/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, police_notes })
      });
      showToast('Complaint status updated.');
      loadPoliceView();
    });
  });
}

async function loadLawyerView() {
  const { requests } = await api('/api/lawyer/requests');
  const el = document.getElementById('lawyer-requests-list');
  el.innerHTML = requests.length
    ? requests
        .map(
          (r) => `
          <div class="list-item green-accent">
            <div style="flex: 1;">
              <strong>Client: ${escapeHtml(r.client_name)}</strong> (${escapeHtml(r.client_email)})
              <span class="status-badge ${r.status === 'Accepted' ? 'badge-green' : r.status === 'Rejected' ? 'badge-red' : 'badge-amber'}" style="margin-left: 8px;">${r.status}</span>
              <p style="font-size: 0.88rem; margin-top: 6px;">${escapeHtml(r.notes || 'Legal consultation requested.')}</p>
            </div>
            <div style="display: flex; gap: 8px;">
              <button class="btn btn-emerald lawyer-act" data-id="${r.id}" data-status="Accepted">Accept</button>
              <button class="btn btn-danger lawyer-act" data-id="${r.id}" data-status="Rejected">Decline</button>
            </div>
          </div>`
        )
        .join('')
    : '<p style="color: var(--muted);">No legal requests assigned yet.</p>';

  el.querySelectorAll('.lawyer-act').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msg = window.prompt('Response message to client:', btn.dataset.status === 'Accepted' ? 'Accepted. Please share FIR/case details for immediate legal guidance.' : 'Unable to take this request.') || '';
      await api(`/api/lawyer/requests/${btn.dataset.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: btn.dataset.status, lawyer_response: msg })
      });
      showToast(`Request marked ${btn.dataset.status}.`);
      loadLawyerView();
    });
  });
}

async function loadAdminView() {
  const { users, notifications } = await api('/api/admin/overview');
  document.getElementById('admin-users-list').innerHTML = users
    .map(
      (u) => `
      <div class="list-item">
        <div>
          <strong>${escapeHtml(u.full_name)}</strong> (${escapeHtml(u.email)})
          <span class="status-badge badge-purple" style="margin-left: 6px; text-transform: capitalize;">${u.role}</span>
          <span class="status-badge ${u.is_active ? 'badge-green' : 'badge-red'}" style="margin-left: 4px;">${u.is_active ? 'Active' : 'Disabled'}</span>
        </div>
        ${u.role !== 'admin' ? `<button class="btn btn-ghost toggle-user-btn" data-id="${u.id}" style="border: 1px solid #cbd5e1;">${u.is_active ? 'Disable' : 'Enable'}</button>` : ''}
      </div>`
    )
    .join('');

  document.querySelectorAll('.toggle-user-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/admin/users/${btn.dataset.id}/toggle`, { method: 'PATCH' });
      showToast('User status updated.');
      loadAdminView();
    });
  });

  document.getElementById('admin-logs-list').innerHTML = notifications.length
    ? notifications
        .map(
          (n) => `
          <div class="list-item">
            <div>
              <strong>SOS #${n.sos_id} → ${escapeHtml(n.recipient_name)}</strong> (${escapeHtml(n.channel)})
              <div style="font-size: 0.82rem; color: var(--muted);">${escapeHtml(n.delivery_status)} • ${escapeHtml(n.created_at)}</div>
            </div>
          </div>`
        )
        .join('')
    : '<p style="color: var(--muted);">No SOS notifications logged yet.</p>';
}

// --- Event Listeners ---
function bindEvents() {
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login.html';
  });

  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => switchView(el.dataset.nav));
  });

  document.getElementById('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { user } = await api('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: document.getElementById('prof-name-input').value,
        phone: document.getElementById('prof-phone-input').value,
        address: document.getElementById('prof-address-input').value,
        voice_keywords: document.getElementById('prof-keywords-input').value
      })
    });
    state.user = user;
    syncNativeBridgeContext();
    document.getElementById('user-pill').textContent = `👤 ${user.full_name} (${user.role})`;
    renderProfile();
    showToast('Profile and voice keywords updated.');
  });

  document.getElementById('password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = document.getElementById('cur-pass').value;
    const nw = document.getElementById('new-pass').value;
    const cf = document.getElementById('conf-pass').value;
    if (nw !== cf) {
      showToast('New password and confirmation do not match.', 'error');
      return;
    }
    try {
      await api('/api/profile/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: cur, new_password: nw })
      });
      e.target.reset();
      showToast('Password updated.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('contact-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('contact-name').value,
          phone: document.getElementById('contact-phone').value,
          email: document.getElementById('contact-email').value,
          relationship: document.getElementById('contact-rel').value,
          is_favourite: document.getElementById('contact-fav')?.checked || false
        })
      });
      e.target.reset();
      showToast('Emergency contact added.');
      await refreshSession();
      loadContacts();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('detect-comp-gps').addEventListener('click', async () => {
    const btn = document.getElementById('detect-comp-gps');
    const statusEl = document.getElementById('comp-gps-status');
    const inputEl = document.getElementById('comp-location-text');
    btn.disabled = true;
    btn.textContent = 'Detecting...';
    try {
      const ok = await detectLocation(statusEl, {
        targetInputEl: inputEl,
        overwriteInput: true,
        resolveAddress: true
      });
      if (ok) {
        showToast('Current GPS location captured.');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Use Current GPS';
    }
  });

  document.getElementById('complaint-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const locationText = document.getElementById('comp-location-text').value.trim();
    const form = new FormData();
    form.append('title', document.getElementById('comp-title').value);
    form.append('category', document.getElementById('comp-category').value);
    form.append('description', document.getElementById('comp-desc').value);
    form.append('incident_at', document.getElementById('comp-date').value);
    if (state.coords.lat !== null && state.coords.lng !== null) {
      form.append('latitude', String(state.coords.lat));
      form.append('longitude', String(state.coords.lng));
    }
    form.append('location_text', locationText);

    const file = document.getElementById('comp-evidence').files[0];
    if (file) form.append('evidence', file);

    try {
      await api('/api/complaints', { method: 'POST', body: form });
      e.target.reset();
      document.getElementById('comp-gps-status').textContent = '';
      showToast('Complaint submitted and assigned to nearest Women Safety Cell.');
      await refreshSession();
      switchView('my-complaints');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('test-apk-server-btn')?.addEventListener('click', async () => {
    const rawVal = document.getElementById('apk-server-url-input')?.value || '';
    const statusEl = document.getElementById('apk-server-test-status');
    const norm = window.ProtectHerNet?.normalizeServerUrl?.(rawVal);
    if (norm && !norm.ok) {
      if (statusEl) statusEl.textContent = norm.error;
      return;
    }
    const targetUrl = norm?.url || rawVal.trim().replace(/\/+$/, '');
    if (!targetUrl) {
      if (statusEl) statusEl.textContent = 'Enter a server URL first (e.g. http://127.0.0.1:3000).';
      return;
    }
    const urlInput = document.getElementById('apk-server-url-input');
    if (urlInput) urlInput.value = targetUrl;
    if (statusEl) statusEl.textContent = `Testing ${targetUrl}/api/health...`;

    const token = localStorage.getItem('protecther_auth_token') || '';
    const probe = await window.ProtectHerNet.probeBackendConnection(targetUrl, token);
    if (statusEl) statusEl.textContent = probe.statusText;
    if (probe.connected) {
      state.backendOffline = false;
      state.lastEmailStatus = '';
      if (probe.messagingStatus) {
        state.messagingStatus = probe.messagingStatus;
      } else {
        state.messagingStatus = {
          backendConnected: true,
          emailConfigured: Boolean(probe.health?.emailConfigured),
          emailState: probe.health?.emailConfigured ? 'BACKEND_CONNECTED' : 'SMTP_CONFIG_ERROR',
          emailReason: probe.health?.emailConfigured
            ? 'Backend Connected — Sign In to verify Gmail SMTP'
            : 'SMTP Configuration Error: Set Gmail credentials in .env',
          smtpVerified: probe.health?.smtpVerified ?? null
        };
      }
      syncSafetyStatusUi();
    } else {
      state.backendOffline = true;
      state.messagingStatus = {
        backendConnected: false,
        emailConfigured: false,
        emailState: 'BACKEND_OFFLINE',
        emailReason: probe.statusText
      };
      syncSafetyStatusUi();
    }
  });

  document.getElementById('save-apk-server-btn')?.addEventListener('click', () => {
    const rawVal = document.getElementById('apk-server-url-input')?.value || '';
    const statusEl = document.getElementById('apk-server-test-status');
    const norm = window.ProtectHerNet?.normalizeServerUrl?.(rawVal) || { ok: true, url: rawVal.trim().replace(/\/+$/, '') };
    if (!norm.ok) {
      showToast(norm.error, 'error');
      return;
    }
    const val = norm.url;
    const urlInput = document.getElementById('apk-server-url-input');
    if (urlInput) urlInput.value = val;
    if (val) {
      localStorage.setItem('protecther_server_url', val);
      localStorage.removeItem('protecther_auth_token');
      syncNativeBridgeContext();
      if (statusEl) statusEl.textContent = `Saved ${val}. Please Logout and Sign In again to authenticate with this server.`;
      showToast('Server URL saved. Sign in again to authenticate with backend.');
    } else {
      localStorage.removeItem('protecther_server_url');
      localStorage.removeItem('protecther_auth_token');
      syncNativeBridgeContext();
      if (statusEl) statusEl.textContent = 'Offline standalone mode active.';
      showToast('Switched to offline standalone APK mode.');
    }
  });

  document.getElementById('cmd-level1-input')?.addEventListener('input', () => {
    updateCustomVoiceValidationUi();
  });
  document.getElementById('cmd-level2-input')?.addEventListener('input', () => {
    updateCustomVoiceValidationUi();
  });
  document.getElementById('test-cmd-l1-btn')?.addEventListener('click', () => startVoiceCommandTest(1));
  document.getElementById('test-cmd-l2-btn')?.addEventListener('click', () => startVoiceCommandTest(2));
  document.getElementById('stop-cmd-test-btn')?.addEventListener('click', () => stopVoiceCommandTest(false));
  document.getElementById('save-voice-cmds-btn')?.addEventListener('click', () => {
    saveCustomVoiceCommands().catch((err) => showToast(err.message, 'error'));
  });
  document.getElementById('restore-voice-cmds-btn')?.addEventListener('click', () => {
    restoreDefaultVoiceCommands().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('escalate-sos-btn')?.addEventListener('click', () => {
    escalateActiveSosToLevel2().catch((err) => showToast(err.message, 'error'));
  });
  document.getElementById('dash-escalate-sos-btn')?.addEventListener('click', () => {
    escalateActiveSosToLevel2().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('voice-consent-cancel')?.addEventListener('click', () => {
    document.getElementById('voice-consent-modal')?.classList.add('hidden');
  });
  document.getElementById('voice-consent-confirm')?.addEventListener('click', () => {
    const checked = document.getElementById('voice-consent-checkbox')?.checked;
    if (!checked) {
      showToast('Please check the consent box to enable Voice Guard.', 'error');
      return;
    }
    localStorage.setItem('protecther_voice_consent', '1');
    window.ProtectHerVoice?.setConsentAccepted?.(true);
    document.getElementById('voice-consent-modal')?.classList.add('hidden');
    toggleVoiceGuard(true);
  });

  document.getElementById('dash-toggle-voice-btn')?.addEventListener('click', () => toggleVoiceGuard(false));
  document.getElementById('toggle-voice-btn').addEventListener('click', () => toggleVoiceGuard(false));
  document.getElementById('cancel-voice-sos-btn')?.addEventListener('click', () => cancelPendingVoiceTrigger('Emergency trigger cancelled by user.'));
  document.getElementById('send-now-voice-sos-btn')?.addEventListener('click', dispatchPendingVoiceTriggerNow);
  document.getElementById('sos-trigger-btn').addEventListener('click', () => triggerSos('manual', '', 1));

  window.onNativeVoiceStateChanged = (running) => {
    state.voiceGuardActive = Boolean(running);
    state.voiceGuardMode = running ? 'android-bg' : 'off';
    setMicIndicator(running ? 'listening' : 'off', running ? 'LISTENING (ANDROID BG)' : 'MIC OFF');
    syncSafetyStatusUi();
  };

  window.onNativeVoiceTestStateChanged = (testing) => {
    if (!testing && state.cmdTest.active) {
      stopVoiceCommandTest(true);
    }
  };

  window.onNativeSpeechResult = (txt, isFin) => handleRecognizedSpeechText(txt, Boolean(isFin));

  window.onNativeSosStateUpdated = async (payload) => {
    if (!payload) return;
    if (payload.emailStatus) state.lastEmailStatus = payload.emailStatus;
    if (payload.smsStatus) state.lastSmsStatus = payload.smsStatus;
    if (payload.active && payload.sos) {
      const s = payload.sos;
      if (s.id) state.activeSosId = s.id;
      if (s.emergency_level) state.activeSosLevel = Number(s.emergency_level) || 1;
      if (s.latitude !== null && s.latitude !== undefined && s.longitude !== null && s.longitude !== undefined) {
        state.coords = { lat: Number(s.latitude), lng: Number(s.longitude), source: 'gps', error: '', updatedAt: Date.now() };
      }
      await pullNativePendingSync().catch(() => {});
      await refreshSession().catch(() => {});
      if (state.currentView === 'sos') await loadSosView().catch(() => {});
      else if (state.currentView === 'dashboard') await loadDashboard().catch(() => {});
      else syncSafetyStatusUi();
    } else if (!payload.active) {
      await refreshSession().catch(() => {});
      syncSafetyStatusUi();
    }
  };

  window.onNativeSmsStatus = (info) => {
    if (!info) return;
    if (info.stage === 'delivered') {
      if (info.ok) {
        state.nativeSmsTracker.deliveredOk = (state.nativeSmsTracker.deliveredOk || 0) + 1;
        state.lastSmsStatus = `SMS Sent — Delivery Confirmed (${state.nativeSmsTracker.deliveredOk} part(s))`;
      }
      syncSafetyStatusUi();
      return;
    }

    if (info.ok) {
      state.nativeSmsTracker.sentOk = (state.nativeSmsTracker.sentOk || 0) + 1;
    } else {
      state.nativeSmsTracker.failed += 1;
      state.nativeSmsTracker.lastError = info.reason || 'SMS Dispatch Failed';
    }
    const t = state.nativeSmsTracker;
    if (t.failed > 0 && t.sentOk === 0) {
      state.lastSmsStatus = t.lastError;
    } else if (t.sentOk > 0 && t.failed > 0) {
      state.lastSmsStatus = `Partial SMS: ${t.sentOk} SMS Sent, ${t.failed} failed (${t.lastError})`;
    } else if (t.sentOk > 0 && !t.deliveredOk) {
      state.lastSmsStatus = `SMS Sent (${t.sentOk} part(s) confirmed by carrier)`;
    }
    syncSafetyStatusUi();
  };

  window.onNativePermissionsUpdated = (perms) => {
    detectLocation();
    if (state.pendingVoiceEnableAfterPerm) {
      state.pendingVoiceEnableAfterPerm = false;
      if (perms?.recordAudio) {
        if (!state.voiceGuardActive) {
          toggleVoiceGuard();
        }
      } else {
        setMicIndicator('error', 'MIC DENIED');
        setTranscriptNotice('Android RECORD_AUDIO permission was denied. Allow Microphone in App Settings to enable Voice Guard.');
        showToast('Android RECORD_AUDIO permission denied.', 'error');
      }
    }
    syncSafetyStatusUi();
  };

  const resolveActiveSos = async () => {
    if (!state.activeSosId) return;
    const { alerts } = await api('/api/sos');
    const activeIds = alerts.filter((a) => a.status === 'Active').map((a) => a.id);
    const idsToResolve = activeIds.length ? activeIds : [state.activeSosId];
    for (const id of idsToResolve) {
      await api(`/api/sos/${id}/resolve`, { method: 'POST' });
    }
    state.activeSosId = null;
    state.activeSosLevel = 0;
    if (state.trackingTimer) clearInterval(state.trackingTimer);
    syncNativeBridgeContext(null);
    showToast('SOS ended. Glad you are safe.');
    await loadSosView();
  };

  document.getElementById('mark-safe-btn')?.addEventListener('click', resolveActiveSos);
  document.getElementById('active-end-sos-btn')?.addEventListener('click', resolveActiveSos);
  document.getElementById('open-location-settings-btn')?.addEventListener('click', () => {
    window.ProtectHerLocation?.openLocationSettings?.();
  });
  document.getElementById('refresh-gps-btn')?.addEventListener('click', () => {
    detectLocation();
  });
}

(async function init() {
  startClock();
  bindEvents();
  await refreshSession();
  await pullNativePendingSync();
  if (window.ProtectHerVoice?.isListening?.()) {
    window.onNativeVoiceStateChanged?.(true);
  }
  if (!state.user) {
    state.user = { id: 0, full_name: 'Offline Mode User', role: 'user', level1_command: DEFAULT_LEVEL1_CMD, level2_command: DEFAULT_LEVEL2_CMD };
  }
  buildNav();
  const initialView =
    state.user.role === 'police'
      ? 'police'
      : state.user.role === 'lawyer'
        ? 'lawyer'
        : state.user.role === 'admin'
          ? 'admin'
          : 'dashboard';
  switchView(initialView);
})();
