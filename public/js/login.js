let selectedRole = 'user';
const params = new URLSearchParams(window.location.search);

const loginView = document.getElementById('login-view');
const registerView = document.getElementById('register-view');
const errBox = document.getElementById('auth-error');

const apkWrap = document.getElementById('apk-login-server-wrap');
const apkInput = document.getElementById('apk-login-server-url');
const apkTestBtn = document.getElementById('apk-login-server-test');
const apkSaveBtn = document.getElementById('apk-login-server-save');
const apkStatus = document.getElementById('apk-login-server-status');
if (apkWrap && window.location.hostname === 'appassets.androidplatform.net') {
  apkWrap.style.display = 'block';
  const saved = localStorage.getItem('protecther_server_url') || '';
  if (apkInput) apkInput.value = saved;
  if (apkStatus && saved) apkStatus.textContent = `Configured server: ${saved}`;
  apkTestBtn?.addEventListener('click', async () => {
    const rawVal = apkInput?.value || '';
    const norm = window.ProtectHerNet?.normalizeServerUrl?.(rawVal);
    if (norm && !norm.ok) {
      if (apkStatus) apkStatus.textContent = norm.error;
      return;
    }
    const targetUrl = norm?.url || rawVal.trim().replace(/\/+$/, '');
    if (!targetUrl) {
      if (apkStatus) apkStatus.textContent = 'Enter a server URL first (e.g. http://127.0.0.1:3000).';
      return;
    }
    if (apkInput) apkInput.value = targetUrl;
    if (apkStatus) apkStatus.textContent = `Testing ${targetUrl}/api/health...`;
    const probe = await window.ProtectHerNet.probeBackendConnection(
      targetUrl,
      localStorage.getItem('protecther_auth_token') || ''
    );
    if (apkStatus) apkStatus.textContent = probe.statusText;
  });
  apkSaveBtn?.addEventListener('click', () => {
    const norm = window.ProtectHerNet?.normalizeServerUrl?.(apkInput?.value || '') || { ok: true, url: (apkInput?.value || '').trim().replace(/\/+$/, '') };
    if (!norm.ok) {
      errBox.textContent = norm.error;
      return;
    }
    const val = norm.url;
    if (apkInput) apkInput.value = val;
    errBox.textContent = '';
    if (val) {
      localStorage.setItem('protecther_server_url', val);
      localStorage.removeItem('protecther_auth_token');
      if (apkStatus) apkStatus.textContent = `Server URL saved: ${val}. Now Sign In to authenticate.`;
    } else {
      localStorage.removeItem('protecther_server_url');
      localStorage.removeItem('protecther_auth_token');
      if (apkStatus) apkStatus.textContent = 'Using offline standalone mode.';
    }
  });
}

function setRole(role) {
  selectedRole = role;
  document.querySelectorAll('#login-role-grid .role-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.role === role);
  });
}

if (params.get('mode') === 'register') {
  loginView.classList.add('hidden');
  registerView.classList.remove('hidden');
  if (params.get('role')) {
    document.getElementById('reg-role').value = params.get('role');
  }
}

document.getElementById('reg-role').addEventListener('change', (e) => {
  document.getElementById('reg-spec-group').classList.toggle('hidden', e.target.value !== 'lawyer');
});

document.querySelectorAll('#login-role-grid .role-btn').forEach((btn) => {
  btn.addEventListener('click', () => setRole(btn.dataset.role));
});

document.querySelectorAll('.demo-fill').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('login-email').value = btn.dataset.email;
    document.getElementById('login-password').value = 'Password@123';
    setRole(btn.dataset.role);
  });
});

document.getElementById('show-register').addEventListener('click', (e) => {
  e.preventDefault();
  errBox.textContent = '';
  loginView.classList.add('hidden');
  registerView.classList.remove('hidden');
});

document.getElementById('show-login').addEventListener('click', (e) => {
  e.preventDefault();
  errBox.textContent = '';
  registerView.classList.add('hidden');
  loginView.classList.remove('hidden');
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  errBox.textContent = '';
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value,
        role: selectedRole
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');
    window.location.href = '/dashboard.html';
  } catch (err) {
    errBox.textContent = err.message;
  }
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  errBox.textContent = '';
  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: document.getElementById('reg-name').value,
        email: document.getElementById('reg-email').value,
        phone: document.getElementById('reg-phone').value,
        role: document.getElementById('reg-role').value,
        specialization: document.getElementById('reg-spec').value,
        password: document.getElementById('reg-password').value
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed');
    window.location.href = '/dashboard.html';
  } catch (err) {
    errBox.textContent = err.message;
  }
});
