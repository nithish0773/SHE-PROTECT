(() => {
  const isBundledApk =
    window.location.hostname === 'appassets.androidplatform.net' ||
    window.location.hostname === 'protecther.app' ||
    window.location.protocol === 'file:';
  if (!isBundledApk) return;

  const STORAGE_KEY = 'protecther_standalone_db_v1';
  const SERVER_URL_KEY = 'protecther_server_url';
  const TOKEN_KEY = 'protecther_auth_token';

  const DEFAULT_RIGHTS = [
    {
      id: 'zero-fir',
      title: 'Right to File a Zero FIR',
      statute: 'Section 173 BNSS (formerly Section 154 CrPC)',
      summary: 'You can file an FIR at ANY police station regardless of where the incident occurred.',
      steps: [
        'Visit the nearest police station or submit an emergency complaint.',
        'Provide a clear description of the incident, time, and location.',
        'Obtain a free copy of the registered FIR for your records.'
      ]
    },
    {
      id: 'virtual-complaint',
      title: 'Right to Privacy & Woman Officer Recording',
      statute: 'Section 173(1) & 183 BNSS',
      summary: 'Statements in cases of assault or harassment must be recorded by a woman police officer in private.',
      steps: [
        'Request a female officer or support counselor to be present.',
        'Your identity must be protected in official records.',
        'Attach digital evidence such as audio recordings or photos.'
      ]
    },
    {
      id: 'stalking-harassment',
      title: 'Protection Against Stalking & Cyber Harassment',
      statute: 'Section 78 BNS & IT Act Section 66E / 67',
      summary: 'Repeated physical following, unwanted digital contact, or non-consensual media sharing are punishable.',
      steps: [
        'Preserve call logs, messages, and screenshots.',
        'Report via Cyber Crime Helpline (1930) or cybercrime.gov.in.',
        'Request legal assistance for restraining orders.'
      ]
    },
    {
      id: 'domestic-violence',
      title: 'Protection of Women from Domestic Violence',
      statute: 'PWDVA, 2005',
      summary: 'Covers physical, emotional, verbal, sexual, and economic abuse within a household.',
      steps: [
        'Contact Women Helpline 1091 or 181.',
        'Connect with a family law advocate for a Domestic Incident Report.',
        'Seek urgent magistrate protection orders.'
      ]
    },
    {
      id: 'workplace-posh',
      title: 'Workplace Sexual Harassment Protection (POSH)',
      statute: 'POSH Act, 2013',
      summary: 'Organizations with 10+ employees must maintain an Internal Complaints Committee (ICC).',
      steps: [
        'Document dates, witnesses, and communications.',
        'Submit a written complaint to the ICC within 3 months.'
      ]
    }
  ];

  const DEFAULT_HELPLINES = [
    { name: 'National Emergency', number: '112', description: '24/7 Police, Fire & Ambulance' },
    { name: 'Women Helpline', number: '1091', description: '24/7 Dedicated Women Safety Support' },
    { name: 'Police Control Room', number: '100', description: 'Immediate Local Police Dispatch' }
  ];

  function createSeedDb() {
    return {
      nextId: 20,
      currentUserId: null,
      users: [
        {
          id: 1,
          full_name: 'Ananya Sharma',
          email: 'user@protecther.local',
          password: 'Password@123',
          role: 'user',
          phone: '+91 9876543210',
          address: 'Agrahara, Fort Mohalla, Mysuru',
          specialization: '',
          experience_years: 0,
          rating: 5.0,
          location_city: 'Mysuru',
          voice_keywords: 'help me,save me,sos,protect me,bachao',
          is_active: 1,
          created_at: '2026-04-12'
        },
        {
          id: 2,
          full_name: 'Inspector Kavitha Rao',
          email: 'police@protecther.local',
          password: 'Password@123',
          role: 'police',
          phone: '+91 9845011100',
          address: 'Devaraja Police Station, Mysuru',
          specialization: 'Women Safety Cell',
          experience_years: 10,
          rating: 4.9,
          location_city: 'Mysuru',
          voice_keywords: 'help me,save me,sos',
          is_active: 1,
          created_at: '2026-04-12'
        },
        {
          id: 3,
          full_name: 'Advocate Rajesh Kumar',
          email: 'lawyer@protecther.local',
          password: 'Password@123',
          role: 'lawyer',
          phone: '+91 9845122201',
          address: 'City Court Complex, Mysuru',
          specialization: 'Domestic Violence & Family Law',
          experience_years: 12,
          rating: 4.8,
          location_city: 'City Court Complex, Mysuru',
          voice_keywords: 'help me,save me,sos',
          is_active: 1,
          created_at: '2026-04-12'
        },
        {
          id: 4,
          full_name: 'Advocate Priya Sharma',
          email: 'priya.lawyer@protecther.local',
          password: 'Password@123',
          role: 'lawyer',
          phone: '+91 9845122202',
          address: 'High Court Legal Cell, Mysuru',
          specialization: 'Women Rights & Criminal Law',
          experience_years: 8,
          rating: 4.5,
          location_city: 'High Court Area',
          voice_keywords: 'help me,save me,sos',
          is_active: 1,
          created_at: '2026-04-12'
        },
        {
          id: 5,
          full_name: 'Advocate Sampath',
          email: 'sampath.lawyer@protecther.local',
          password: 'Password@123',
          role: 'lawyer',
          phone: '+91 9845122203',
          address: 'District Legal Services, Mysuru',
          specialization: 'Women Rights & Criminal Law',
          experience_years: 7,
          rating: 4.0,
          location_city: 'Mysuru',
          voice_keywords: 'help me,save me,sos',
          is_active: 1,
          created_at: '2026-04-12'
        },
        {
          id: 6,
          full_name: 'System Administrator',
          email: 'admin@protecther.local',
          password: 'Password@123',
          role: 'admin',
          phone: '+91 9845099900',
          address: 'ProtectHer Command Center, Mysuru',
          specialization: 'Platform Operations',
          experience_years: 5,
          rating: 5.0,
          location_city: 'Mysuru',
          voice_keywords: 'help me,save me,sos',
          is_active: 1,
          created_at: '2026-04-12'
        }
      ],
      contacts: [
        { id: 1, user_id: 1, name: 'Siddaraju M', phone: '+91 9159383481', email: 'siddaraju@example.com', relationship: 'Brother', is_favourite: 1 },
        { id: 2, user_id: 1, name: 'Niveditha R', phone: '+91 9731108566', email: 'niveditha@example.com', relationship: 'Sister', is_favourite: 1 },
        { id: 3, user_id: 1, name: 'Pavan B Y', phone: '+91 8867037447', email: 'pavan@example.com', relationship: 'Friend', is_favourite: 0 }
      ],
      complaints: [
        {
          id: 1,
          user_id: 1,
          title: 'Evening Commute Harassment Near Bus Stand',
          category: 'Public Harassment',
          description: 'Reported repeated stalking near the city bus terminal during evening hours.',
          incident_at: '2026-04-12 19:30',
          latitude: 12.3051,
          longitude: 76.6552,
          location_text: 'Mysuru City Bus Stand, Mysuru',
          evidence_path: '',
          assigned_police_id: 2,
          assigned_police_name: 'Inspector Kavitha Rao',
          status: 'In Review',
          police_notes: 'Assigned to patrol unit for verification.'
        }
      ],
      legalRequests: [
        {
          id: 1,
          user_id: 1,
          lawyer_id: 3,
          lawyer_name: 'Advocate Rajesh Kumar',
          notes: 'Need guidance on filing a Zero FIR.',
          lawyer_response: '',
          status: 'Pending',
          created_at: '2026-04-13'
        }
      ],
      sosAlerts: [],
      notifications: []
    };
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore parse errors
    }
    const seed = createSeedDb();
    saveDb(seed);
    return seed;
  }

  function saveDb(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      // Trim older base64 attachments if localStorage quota is exceeded on mobile
      for (let i = 0; i < Math.max(0, db.sosAlerts.length - 1); i += 1) {
        db.sosAlerts[i].audio_path = '';
      }
      for (let i = 0; i < Math.max(0, db.complaints.length - 1); i += 1) {
        db.complaints[i].evidence_path = '';
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      } catch {
        // Ignore if storage remains full
      }
    }
  }

  function jsonRes(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function safeUser(u) {
    const { password, ...rest } = u;
    return rest;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      if (!blob) return resolve('');
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  }

  const realFetch = window.fetch.bind(window);

  window.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input.url;
    const parsed = new URL(urlStr, window.location.origin);
    if (!parsed.pathname.startsWith('/api/')) {
      return realFetch(input, init);
    }

    const remoteBase = (localStorage.getItem(SERVER_URL_KEY) || '').trim().replace(/\/+$/, '');
    if (remoteBase && /^https?:\/\//i.test(remoteBase)) {
      const headers = new Headers(init.headers || {});
      const token = localStorage.getItem(TOKEN_KEY);
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      let res;
      try {
        res = await realFetch(`${remoteBase}${parsed.pathname}${parsed.search}`, { ...init, headers });
      } catch (err) {
        return jsonRes(
          {
            error: `Backend server offline or unreachable at ${remoteBase} (${err.message || 'Network error'}). Start server or check Server URL.`
          },
          503
        );
      }
      if ((parsed.pathname === '/api/auth/login' || parsed.pathname === '/api/auth/register') && res.ok) {
        try {
          const cloned = await res.clone().json();
          if (cloned.token) localStorage.setItem(TOKEN_KEY, cloned.token);
        } catch {
          // ignore
        }
      } else if (parsed.pathname === '/api/auth/logout' || res.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
      }
      return res;
    }

    const method = (init.method || 'GET').toUpperCase();
    const path = parsed.pathname;
    const db = loadDb();

    let body = {};
    if (init.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) {
        body[k] = v;
      }
    } else if (typeof init.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = {};
      }
    }

    if (path === '/api/health') {
      return jsonRes({ ok: true, service: 'ProtectHer Standalone Mobile', secure: true });
    }

    if (path === '/api/public/overview') {
      return jsonRes({
        lawyers: db.users.filter((u) => u.role === 'lawyer' && u.is_active).length,
        alerts: db.sosAlerts.length,
        complaints: db.complaints.length,
        helplines: DEFAULT_HELPLINES
      });
    }

    if (path === '/api/auth/register' && method === 'POST') {
      if (!body.full_name?.trim() || !body.email?.trim() || !body.password) {
        return jsonRes({ error: 'Full name, email, and password are required.' }, 400);
      }
      if (db.users.some((u) => u.email.toLowerCase() === body.email.trim().toLowerCase())) {
        return jsonRes({ error: 'An account with this email already exists.' }, 409);
      }
      const id = ++db.nextId;
      const newUser = {
        id,
        full_name: body.full_name.trim(),
        email: body.email.trim().toLowerCase(),
        password: body.password,
        role: ['user', 'lawyer', 'police'].includes(body.role) ? body.role : 'user',
        phone: (body.phone || '').trim(),
        address: '',
        specialization: (body.specialization || '').trim(),
        experience_years: 2,
        rating: 4.7,
        location_city: 'Mysuru',
        voice_keywords: 'help me,save me,sos,bachao',
        is_active: 1,
        created_at: new Date().toISOString().slice(0, 10)
      };
      db.users.push(newUser);
      db.currentUserId = id;
      saveDb(db);
      return jsonRes({ user: safeUser(newUser) }, 201);
    }

    if (path === '/api/auth/login' && method === 'POST') {
      const user = db.users.find(
        (u) => u.email.toLowerCase() === (body.email || '').trim().toLowerCase() && u.password === body.password
      );
      if (!user) return jsonRes({ error: 'Invalid email or password.' }, 401);
      if (!user.is_active) return jsonRes({ error: 'Account deactivated.' }, 403);
      if (body.role && user.role !== body.role) {
        return jsonRes({ error: `This account is registered as "${user.role}", not "${body.role}".` }, 403);
      }
      db.currentUserId = user.id;
      saveDb(db);
      return jsonRes({ user: safeUser(user) });
    }

    if (path === '/api/auth/logout' && method === 'POST') {
      db.currentUserId = null;
      saveDb(db);
      return jsonRes({ ok: true });
    }

    const me = db.users.find((u) => u.id === db.currentUserId && u.is_active);
    if (!me) {
      return jsonRes({ error: 'Authentication required' }, 401);
    }

    if (path === '/api/auth/me') {
      let smsDiag = { hasSmsPermission: Boolean(window.ProtectHerDispatch?.hasSmsPermission?.()), simReady: false, simState: 'Unknown' };
      try {
        if (window.ProtectHerDispatch?.getSmsDiagnosticsJson) {
          smsDiag = JSON.parse(window.ProtectHerDispatch.getSmsDiagnosticsJson() || '{}');
        }
      } catch {
        // ignore
      }
      const smsReady = Boolean(smsDiag.hasSmsPermission && smsDiag.simReady);
      return jsonRes({
        user: safeUser(me),
        messagingStatus: {
          emailConfigured: false,
          emailProvider: null,
          emailReason: 'Offline APK Mode — connect Backend Server URL for Gmail delivery',
          smsConfigured: smsReady,
          smsProvider: smsReady ? 'Android Device SIM (SmsManager)' : null,
          smsReason: !smsDiag.hasSmsPermission
            ? 'Android SEND_SMS permission required'
            : !smsDiag.simReady
              ? `No active SIM (${smsDiag.simState || 'Absent'})`
              : ''
        },
        stats: {
          complaintsCount: db.complaints.filter((c) => c.user_id === me.id).length,
          contactsCount: db.contacts.filter((c) => c.user_id === me.id).length,
          requestsCount: db.legalRequests.filter((r) => r.user_id === me.id).length,
          pendingRequestsCount: db.legalRequests.filter((r) => r.user_id === me.id && r.status === 'Pending').length,
          activeSos: db.sosAlerts.slice().reverse().find((s) => s.user_id === me.id && s.status === 'Active') || null
        }
      });
    }

    if (path === '/api/system/messaging-status') {
      let smsDiag = { hasSmsPermission: Boolean(window.ProtectHerDispatch?.hasSmsPermission?.()), simReady: false, simState: 'Unknown' };
      try {
        if (window.ProtectHerDispatch?.getSmsDiagnosticsJson) {
          smsDiag = JSON.parse(window.ProtectHerDispatch.getSmsDiagnosticsJson() || '{}');
        }
      } catch {
        // ignore
      }
      const smsReady = Boolean(smsDiag.hasSmsPermission && smsDiag.simReady);
      return jsonRes({
        emailConfigured: false,
        emailProvider: null,
        emailReason: 'Offline APK Mode — connect Backend Server URL for Gmail delivery',
        smsConfigured: smsReady,
        smsProvider: smsReady ? 'Android Device SIM (SmsManager)' : null,
        smsReason: !smsDiag.hasSmsPermission
          ? 'Android SEND_SMS permission required'
          : !smsDiag.simReady
            ? `No active SIM (${smsDiag.simState || 'Absent'})`
            : ''
      });
    }

    if (path === '/api/profile' && method === 'PUT') {
      if (!body.full_name?.trim()) {
        return jsonRes({ error: 'Full name cannot be empty.' }, 400);
      }
      me.full_name = body.full_name.trim();
      me.phone = (body.phone || '').trim();
      me.address = (body.address || '').trim();
      if (typeof body.voice_keywords === 'string' && body.voice_keywords.trim()) {
        me.voice_keywords = body.voice_keywords.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean).join(',');
      }
      saveDb(db);
      return jsonRes({ user: safeUser(me) });
    }

    if (path === '/api/profile/password' && method === 'PUT') {
      if (!body.current_password || !body.new_password || String(body.new_password).length < 6) {
        return jsonRes({ error: 'Current password and new password (min 6 chars) are required.' }, 400);
      }
      if (me.password !== body.current_password) {
        return jsonRes({ error: 'Current password is incorrect.' }, 400);
      }
      me.password = body.new_password;
      saveDb(db);
      return jsonRes({ ok: true });
    }

    if (path === '/api/contacts' && method === 'GET') {
      const list = db.contacts
        .filter((c) => c.user_id === me.id)
        .slice()
        .sort((a, b) => Number(Boolean(b.is_favourite)) - Number(Boolean(a.is_favourite)) || b.id - a.id);
      return jsonRes({ contacts: list });
    }

    if (path === '/api/contacts' && method === 'POST') {
      if (!body.name?.trim() || !body.phone?.trim() || !body.relationship?.trim()) {
        return jsonRes({ error: 'Name, phone number, and relationship are required.' }, 400);
      }
      const contact = {
        id: ++db.nextId,
        user_id: me.id,
        name: body.name.trim(),
        phone: body.phone.trim(),
        email: (body.email || '').trim(),
        relationship: body.relationship.trim(),
        is_favourite: body.is_favourite ? 1 : 0
      };
      db.contacts.push(contact);
      saveDb(db);
      return jsonRes({ contact }, 201);
    }

    if (path.match(/^\/api\/contacts\/\d+\/favourite$/) && method === 'PATCH') {
      const id = Number(path.split('/')[3]);
      const c = db.contacts.find((x) => x.id === id && x.user_id === me.id);
      if (!c) return jsonRes({ error: 'Emergency contact not found.' }, 404);
      c.is_favourite = body.is_favourite !== undefined ? (body.is_favourite ? 1 : 0) : (c.is_favourite ? 0 : 1);
      saveDb(db);
      return jsonRes({ contact: c });
    }

    if (path.startsWith('/api/contacts/') && method === 'DELETE') {
      const id = Number(path.split('/').pop());
      db.contacts = db.contacts.filter((c) => !(c.id === id && c.user_id === me.id));
      saveDb(db);
      return jsonRes({ ok: true });
    }

    if (path === '/api/complaints' && method === 'GET') {
      return jsonRes({ complaints: db.complaints.filter((c) => c.user_id === me.id).slice().reverse() });
    }

    if (path === '/api/complaints' && method === 'POST') {
      const police = db.users.find((u) => u.role === 'police' && u.is_active);
      const evidenceData = body.evidence instanceof Blob ? await blobToDataUrl(body.evidence) : '';
      const complaint = {
        id: ++db.nextId,
        user_id: me.id,
        title: (body.title || '').trim(),
        category: (body.category || '').trim(),
        description: (body.description || '').trim(),
        incident_at: (body.incident_at || '').trim(),
        latitude: Number(body.latitude) || null,
        longitude: Number(body.longitude) || null,
        location_text: (body.location_text || '').trim() || 'GPS Location',
        evidence_path: evidenceData,
        assigned_police_id: police?.id || null,
        assigned_police_name: police?.full_name || null,
        status: police ? 'Assigned' : 'Pending',
        police_notes: ''
      };
      db.complaints.push(complaint);
      saveDb(db);
      return jsonRes({ complaint }, 201);
    }

    if (path === '/api/lawyers') {
      return jsonRes({ lawyers: db.users.filter((u) => u.role === 'lawyer' && u.is_active).map(safeUser) });
    }

    if (path === '/api/legal/guide') {
      return jsonRes({ rights: DEFAULT_RIGHTS, helplines: DEFAULT_HELPLINES });
    }

    if (path === '/api/legal-requests' && method === 'GET') {
      return jsonRes({ requests: db.legalRequests.filter((r) => r.user_id === me.id).slice().reverse() });
    }

    if (path === '/api/legal-requests' && method === 'POST') {
      const lawyer = db.users.find((u) => u.id === Number(body.lawyer_id) && u.role === 'lawyer');
      if (!lawyer) return jsonRes({ error: 'Selected lawyer not found.' }, 404);
      const reqItem = {
        id: ++db.nextId,
        user_id: me.id,
        lawyer_id: lawyer.id,
        lawyer_name: lawyer.full_name,
        notes: (body.notes || '').trim(),
        lawyer_response: '',
        status: 'Pending',
        created_at: new Date().toISOString().slice(0, 10)
      };
      db.legalRequests.push(reqItem);
      saveDb(db);
      return jsonRes({ request: reqItem }, 201);
    }

    if (path === '/api/sos' && method === 'GET') {
      return jsonRes({ alerts: db.sosAlerts.filter((s) => s.user_id === me.id).slice().reverse() });
    }

    if (path === '/api/sos' && method === 'POST') {
      const rawLat = Number(body.latitude);
      const rawLng = Number(body.longitude);
      const hasCoords = Number.isFinite(rawLat) && Number.isFinite(rawLng) && body.latitude !== '' && body.longitude !== '';
      const lat = hasCoords ? rawLat : null;
      const lng = hasCoords ? rawLng : null;
      const mapLink = hasCoords ? `https://www.google.com/maps?q=${lat},${lng}` : '';
      const safeTrigger = body.trigger_type === 'voice' ? 'voice' : 'manual';
      const rawCmd = String(body.voice_command || body.trigger_phrase || '').trim();
      let level = Number(body.emergency_level) === 2 ? 2 : 1;
      let emergencyType = safeTrigger === 'voice' ? 'Normal Emergency' : 'Manual SOS';
      let cmd = rawCmd;

      if (safeTrigger === 'voice') {
        if (!rawCmd) {
          return jsonRes({ error: 'Voice emergency command is required.' }, 400);
        }
        const normalized = rawCmd.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
        if (/(^|\s)help me police(\s|$)/.test(normalized)) {
          level = 2;
          emergencyType = 'High-Risk Emergency';
          cmd = 'HELP ME POLICE';
        } else {
          const phrases = new Set(['help me']);
          for (const p of String(me.voice_keywords || '').split(',')) {
            const clean = p.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
            if (clean && clean !== 'help me police') phrases.add(clean);
          }
          const matchedPhrase = [...phrases].find((p) => {
            const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`(^|\\s)${esc}(\\s|$)`).test(normalized);
          });
          if (!matchedPhrase) {
            return jsonRes({ error: 'Unrecognized voice emergency command.' }, 400);
          }
          cmd = level === 2 ? 'HELP ME POLICE' : matchedPhrase.toUpperCase();
          emergencyType = level === 2 ? 'High-Risk Emergency' : 'Normal Emergency';
        }
      } else if (level === 2) {
        emergencyType = 'High-Risk Emergency';
      }

      if (safeTrigger === 'voice') {
        const nowMs = Date.now();
        const recent = db.sosAlerts
          .slice()
          .reverse()
          .find(
            (s) =>
              s.user_id === me.id &&
              s.status === 'Active' &&
              Number(s.emergency_level || 1) >= level &&
              s.created_at_ms &&
              nowMs - s.created_at_ms < 15000
          );
        if (recent) {
          return jsonRes(
            {
              error: `Duplicate emergency alert prevented. Level ${recent.emergency_level} alert #${recent.id} is already active.`,
              duplicate: true,
              alert: recent
            },
            409
          );
        }
      }

      const timestamp = new Date().toLocaleString('en-IN');
      const coordsText = hasCoords ? `${lat}, ${lng}` : 'Location unavailable';
      const mapDisplay = mapLink || 'Location unavailable';
      const smsText = [
        'SHE PROTECT EMERGENCY ALERT',
        `Emergency Level: LEVEL ${level}`,
        `User: ${me.full_name}`,
        `Location: ${mapDisplay}`,
        `GPS: ${coordsText}`,
        `Time: ${timestamp}`,
        'Please contact the user and provide assistance.'
      ].join('\n');

      const hasNativeSms = Boolean(window.ProtectHerDispatch?.hasSmsPermission?.());
      const alert = {
        id: ++db.nextId,
        user_id: me.id,
        user_name: me.full_name,
        user_phone: me.phone,
        description: (body.description || 'Immediate emergency assistance requested').trim(),
        latitude: lat,
        longitude: lng,
        map_link: mapLink,
        audio_path: '',
        trigger_type: safeTrigger,
        trigger_phrase: cmd,
        voice_command: cmd,
        emergency_level: level,
        emergency_type: emergencyType,
        notification_status: 'Email: Not Sent (Offline APK Mode) | SMS: Pending Android Dispatch',
        police_assistance_status: level === 2 ? 'Internal Portal Alerted — Call 112 Directly' : 'Not Required',
        status: 'Active',
        created_at: timestamp,
        created_at_ms: Date.now()
      };
      db.sosAlerts.push(alert);

      const contacts = db.contacts
        .filter((c) => c.user_id === me.id)
        .sort((a, b) => Number(Boolean(b.is_favourite)) - Number(Boolean(a.is_favourite)));
      const recipients = [
        ...contacts.map((c) => ({ name: c.is_favourite ? `${c.name} (Favourite)` : c.name, phone: c.phone, email: c.email, channel: 'Email + SMS' })),
        ...(level === 2 ? [{ name: 'India Emergency 112 (Direct Dial Required)', phone: '', email: '', channel: 'Internal Portal + 112 Dial' }] : [])
      ];
      const notifications = recipients.map((r) => {
        const deliveryStatus = r.channel.includes('112')
          ? 'Internal Portal Alerted — Call 112 Directly'
          : `Email: Not Sent (Offline APK Mode) | ${hasNativeSms && r.phone ? 'SMS Queued via Android SIM' : 'SMS Not Sent (Permission or Number Missing)'}`;
        const n = {
          id: ++db.nextId,
          sos_id: alert.id,
          recipient_name: r.name,
          recipient_phone: r.phone,
          recipient_email: r.email || '',
          channel: r.channel,
          message_body: smsText,
          sms_body: smsText,
          delivery_status: deliveryStatus,
          created_at: alert.created_at
        };
        db.notifications.push(n);
        return n;
      });
      saveDb(db);
      return jsonRes({
        alert,
        notifications,
        policeDispatchConfirmed: false,
        smsText,
        emailSummary: {
          configured: false,
          provider: null,
          attempted: 0,
          sent: 0,
          failed: 0,
          skipped: contacts.length,
          status: 'Not Sent — Offline APK Mode (Connect Backend Server URL for Gmail)'
        },
        smsSummary: {
          configured: hasNativeSms,
          provider: hasNativeSms ? 'Android Device SIM (SmsManager)' : null,
          attempted: hasNativeSms ? contacts.filter((c) => c.phone).length : 0,
          sent: 0,
          failed: 0,
          skipped: hasNativeSms ? 0 : contacts.length,
          status: hasNativeSms ? 'Checking Android SIM & Carrier...' : 'Failed: Android SEND_SMS permission not granted'
        }
      }, 201);
    }

    if (path.match(/^\/api\/sos\/\d+\/location$/) && method === 'POST') {
      const sosId = Number(path.split('/')[3]);
      const alert = db.sosAlerts.find((s) => s.id === sosId && s.user_id === me.id);
      if (!alert) return jsonRes({ error: 'SOS alert not found.' }, 404);
      alert.latitude = Number(body.latitude);
      alert.longitude = Number(body.longitude);
      alert.map_link = `https://www.google.com/maps?q=${alert.latitude},${alert.longitude}`;
      saveDb(db);
      return jsonRes({ alert, trail: [] });
    }

    if (path.match(/^\/api\/sos\/\d+\/resolve$/) && method === 'POST') {
      const sosId = Number(path.split('/')[3]);
      const alert = db.sosAlerts.find((s) => s.id === sosId);
      if (!alert) return jsonRes({ error: 'SOS alert not found.' }, 404);
      alert.status = 'Resolved';
      alert.resolved_at = new Date().toISOString();
      saveDb(db);
      return jsonRes({ alert });
    }

    if (path === '/api/police/overview') {
      return jsonRes({
        sosAlerts: db.sosAlerts.slice().reverse(),
        complaints: db.complaints.map((c) => {
          const u = db.users.find((x) => x.id === c.user_id);
          return { ...c, user_name: u?.full_name || 'Citizen', user_phone: u?.phone || '' };
        }).slice().reverse()
      });
    }

    if (path.startsWith('/api/police/complaints/') && method === 'PATCH') {
      const id = Number(path.split('/').pop());
      const c = db.complaints.find((x) => x.id === id);
      if (!c) return jsonRes({ error: 'Complaint not found.' }, 404);
      c.status = body.status;
      c.police_notes = (body.police_notes || '').trim();
      saveDb(db);
      return jsonRes({ complaint: c });
    }

    if (path === '/api/lawyer/requests') {
      const list = me.role === 'admin' ? db.legalRequests : db.legalRequests.filter((r) => r.lawyer_id === me.id);
      return jsonRes({
        requests: list.map((r) => {
          const client = db.users.find((u) => u.id === r.user_id);
          return { ...r, client_name: client?.full_name || 'Citizen', client_email: client?.email || '' };
        }).slice().reverse()
      });
    }

    if (path.startsWith('/api/lawyer/requests/') && method === 'PATCH') {
      const id = Number(path.split('/').pop());
      const r = db.legalRequests.find((x) => x.id === id);
      if (!r) return jsonRes({ error: 'Request not found.' }, 404);
      r.status = body.status;
      r.lawyer_response = (body.lawyer_response || '').trim();
      saveDb(db);
      return jsonRes({ request: r });
    }

    if (path === '/api/admin/overview') {
      return jsonRes({
        users: db.users.map(safeUser).slice().reverse(),
        notifications: db.notifications.slice().reverse(),
        sosAlerts: db.sosAlerts.slice().reverse(),
        complaints: db.complaints.slice().reverse()
      });
    }

    if (path.match(/^\/api\/admin\/users\/\d+\/toggle$/) && method === 'PATCH') {
      const id = Number(path.split('/')[4]);
      const u = db.users.find((x) => x.id === id);
      if (u && u.role !== 'admin') {
        u.is_active = u.is_active ? 0 : 1;
        saveDb(db);
      }
      return jsonRes({ id, is_active: u?.is_active ?? 1 });
    }

    return jsonRes({ error: 'Not found' }, 404);
  };
})();
