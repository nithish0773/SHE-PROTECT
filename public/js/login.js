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
  if (apkStatus && saved) apkStatus.textContent = `Connected server: ${saved}`;
  apkTestBtn?.addEventListener('click', async () => {
    const val = (apkInput?.value || '').trim().replace(/\/+$/, '');
    if (!val || !/^https?:\/\//i.test(val)) {
      if (apkStatus) apkStatus.textContent = 'Enter a valid http:// or https:// server URL first.';
      return;
    }
    if (apkStatus) apkStatus.textContent = `Testing ${val}/api/health...`;
    try {
      const res = await fetch(`${val}/api/health`, { method: 'GET' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error('Health check failed');
      if (apkStatus) apkStatus.textContent = `✅ Server reachable (${data.service || 'ProtectHer'}). Click Save, then Sign In.`;
    } catch (err) {
      if (apkStatus) apkStatus.textContent = `❌ Backend unreachable at ${val} (${err.message}). Check npm start & Wi-Fi/USB.`;
    }
  });
  apkSaveBtn?.addEventListener('click', () => {
    const val = (apkInput?.value || '').trim().replace(/\/+$/, '');
    if (val && !/^https?:\/\//i.test(val)) {
      errBox.textContent = 'Server URL must start with http:// or https://';
      return;
    }
    errBox.textContent = '';
    if (val) {
      localStorage.setItem('protecther_server_url', val);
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
