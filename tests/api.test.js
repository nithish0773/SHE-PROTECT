import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import nodemailer from 'nodemailer';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { initDatabase } from '../src/db.js';
import { verifyMessagingStatus } from '../src/notifications.js';
import { classifyVoiceCommand, validateVoiceCommands } from '../src/voiceCommands.js';

describe('ProtectHer (She Protect) API Integration Tests', () => {
  let server;
  let baseUrl;
  let tempDir;
  let db;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'protecther-test-'));
    const created = createApp({ dbPath: ':memory:', uploadDir: tempDir });
    db = created.db;
    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function loginAs(email, password, role) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, role })
    });
    const cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
    const body = await res.json();
    return { res, cookie, body };
  }

  it('returns health and public overview', async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const overview = await fetch(`${baseUrl}/api/public/overview`).then((r) => r.json());
    assert.ok(overview.lawyers >= 3);
    assert.ok(Array.isArray(overview.helplines));
  });

  it('rejects duplicate registration, invalid email, and role mismatch', async () => {
    const badEmail = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: 'Test', email: 'not-an-email', password: 'Password@123' })
    });
    assert.equal(badEmail.status, 400);

    const dup = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: 'Dup', email: 'user@protecther.local', password: 'Password@123' })
    });
    assert.equal(dup.status, 409);

    const roleMismatch = await loginAs('user@protecther.local', 'Password@123', 'admin');
    assert.equal(roleMismatch.res.status, 403);
  });

  it('supports user registration, profile update, custom voice keywords, and contacts CRUD', async () => {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Meera Nair',
        email: 'meera@test.local',
        phone: '+91 9000011111',
        password: 'Password@123',
        role: 'user'
      })
    });
    assert.equal(regRes.status, 201);
    const cookie = regRes.headers.get('set-cookie').split(';')[0];

    const profRes = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        full_name: 'Meera K Nair',
        phone: '+91 9000022222',
        address: 'Mysuru',
        voice_keywords: 'help me, urgent sos'
      })
    });
    assert.equal(profRes.status, 200);
    const profBody = await profRes.json();
    assert.equal(profBody.user.voice_keywords, 'help me,urgent sos');

    const contactRes = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Kiran Nair',
        phone: '+91 9888877777',
        email: 'kiran@test.local',
        relationship: 'Brother'
      })
    });
    assert.equal(contactRes.status, 201);
    const { contact } = await contactRes.json();
    assert.equal(contact.name, 'Kiran Nair');

    const listContacts = await fetch(`${baseUrl}/api/contacts`, { headers: { Cookie: cookie } }).then((r) => r.json());
    assert.equal(listContacts.contacts.length, 1);

    const favToggleRes = await fetch(`${baseUrl}/api/contacts/${contact.id}/favourite`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ is_favourite: true })
    });
    assert.equal(favToggleRes.status, 200);
    const favToggleBody = await favToggleRes.json();
    assert.equal(favToggleBody.contact.is_favourite, 1);

    const delRes = await fetch(`${baseUrl}/api/contacts/${contact.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delRes.status, 200);
  });

  it('triggers text-and-GPS voice SOS without audio recording, tracks live GPS updates, and resolves safely', async () => {
    const { cookie } = await loginAs('user@protecther.local', 'Password@123', 'user');

    const form = new FormData();
    form.append('description', 'Stalking near bus stop');
    form.append('latitude', '12.29947');
    form.append('longitude', '76.65684');
    form.append('trigger_type', 'voice');
    form.append('trigger_phrase', 'help me');

    const sosRes = await fetch(`${baseUrl}/api/sos`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: form
    });
    assert.equal(sosRes.status, 201);
    const { alert, notifications, emailSummary, smsSummary, policeDispatchConfirmed } = await sosRes.json();
    assert.equal(alert.trigger_type, 'voice');
    assert.equal(alert.trigger_phrase, 'help me');
    assert.equal(alert.emergency_level, 1);
    assert.equal(alert.voice_command, 'HELP ME');
    assert.equal(alert.audio_path, '');
    assert.ok(alert.map_link.includes('google.com/maps?q=12.29947,76.65684'));
    assert.equal(notifications.length, 3);
    assert.equal(emailSummary.configured, false);
    assert.equal(smsSummary.configured, false);
    assert.equal(policeDispatchConfirmed, false);

    const locRes = await fetch(`${baseUrl}/api/sos/${alert.id}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ latitude: 12.301, longitude: 76.659 })
    });
    assert.equal(locRes.status, 200);
    const locBody = await locRes.json();
    assert.equal(locBody.trail.length, 2);

    const resolveRes = await fetch(`${baseUrl}/api/sos/${alert.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(resolveRes.status, 200);
    const resolved = await resolveRes.json();
    assert.equal(resolved.alert.status, 'Resolved');
  });

  it('supports complaints, police updates, lawyer acceptance, and admin overview', async () => {
    const userAuth = await loginAs('user@protecther.local', 'Password@123', 'user');
    const compForm = new FormData();
    compForm.append('title', 'Harassment at Market');
    compForm.append('category', 'Public Harassment');
    compForm.append('description', 'Need immediate patrol intervention');
    compForm.append('incident_at', '2026-04-13 20:00');
    compForm.append('latitude', '12.305');
    compForm.append('longitude', '76.655');

    const compRes = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { Cookie: userAuth.cookie },
      body: compForm
    });
    assert.equal(compRes.status, 201);
    const { complaint } = await compRes.json();

    // Police updates complaint
    const policeAuth = await loginAs('police@protecther.local', 'Password@123', 'police');
    const policePatch = await fetch(`${baseUrl}/api/police/complaints/${complaint.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: policeAuth.cookie },
      body: JSON.stringify({ status: 'In Review', police_notes: 'Patrol team dispatched.' })
    });
    assert.equal(policePatch.status, 200);

    // Lawyer accepts legal request
    const lawyerAuth = await loginAs('lawyer@protecther.local', 'Password@123', 'lawyer');
    const reqList = await fetch(`${baseUrl}/api/lawyer/requests`, { headers: { Cookie: lawyerAuth.cookie } }).then((r) =>
      r.json()
    );
    assert.ok(reqList.requests.length >= 1);

    const acceptRes = await fetch(`${baseUrl}/api/lawyer/requests/${reqList.requests[0].id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: lawyerAuth.cookie },
      body: JSON.stringify({ status: 'Accepted', lawyer_response: 'Ready to assist.' })
    });
    assert.equal(acceptRes.status, 200);

    // Admin overview
    const adminAuth = await loginAs('admin@protecther.local', 'Password@123', 'admin');
    const adminOverview = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: adminAuth.cookie }
    }).then((r) => r.json());
    assert.ok(adminOverview.users.length >= 6);
    assert.ok(adminOverview.notifications.length >= 1);
  });

  it('enforces security headers, CSRF origin check, APK Bearer auth, upload ownership, safe MIME types, and rejects SOS audio uploads', async () => {
    const resHealth = await fetch(`${baseUrl}/api/health`);
    assert.equal(resHealth.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(resHealth.headers.get('x-frame-options'), 'DENY');
    assert.ok(resHealth.headers.get('permissions-policy')?.includes('microphone=(self)'));

    // Cross-origin CSRF guard blocks untrusted origins
    const csrfRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'user@protecther.local', password: 'Password@123' })
    });
    assert.equal(csrfRes.status, 403);

    const userAuth = await loginAs('user@protecther.local', 'Password@123', 'user');
    const lawyerAuth = await loginAs('lawyer@protecther.local', 'Password@123', 'lawyer');
    assert.ok(userAuth.body.token);

    // Android WebView virtual origin + Bearer token works cleanly
    const apkMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Origin: 'https://appassets.androidplatform.net',
        Authorization: `Bearer ${userAuth.body.token}`
      }
    });
    assert.equal(apkMe.status, 200);
    const apkMeBody = await apkMe.json();
    assert.equal(apkMeBody.messagingStatus.emailConfigured, false);
    assert.equal(apkMeBody.messagingStatus.smsConfigured, false);

    // Reject unsafe .html evidence upload
    const badForm = new FormData();
    badForm.append('title', 'XSS Upload');
    badForm.append('category', 'Cyber Harassment');
    badForm.append('description', 'Should fail');
    badForm.append('incident_at', '2026-04-13 21:00');
    badForm.append('evidence', new Blob([Buffer.from('<script>alert(1)</script>')], { type: 'text/html' }), 'payload.html');
    const badUpload = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { Cookie: userAuth.cookie },
      body: badForm
    });
    assert.equal(badUpload.status, 400);

    // SOS must reject microphone audio uploads
    const audioForm = new FormData();
    audioForm.append('trigger_type', 'manual');
    audioForm.append('audio', new Blob([Buffer.from('fake-mp4-audio')], { type: 'audio/mp4' }), 'sos_voice_iphone.m4a');
    const audioRejectRes = await fetch(`${baseUrl}/api/sos`, {
      method: 'POST',
      headers: { Cookie: userAuth.cookie },
      body: audioForm
    });
    assert.equal(audioRejectRes.status, 400);

    // Complaint evidence ownership: owner gets 200, unrelated lawyer gets 403
    const evForm = new FormData();
    evForm.append('title', 'Evidence Ownership Test');
    evForm.append('category', 'Stalking');
    evForm.append('description', 'Photo attached');
    evForm.append('incident_at', '2026-04-13 21:30');
    evForm.append('evidence', new Blob([Buffer.from('png-bytes')], { type: 'image/png' }), 'evidence.png');
    const evRes = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { Cookie: userAuth.cookie },
      body: evForm
    });
    assert.equal(evRes.status, 201);
    const { complaint } = await evRes.json();
    assert.ok(complaint.evidence_path.startsWith('/uploads/evidence/'));

    const ownerFetch = await fetch(`${baseUrl}${complaint.evidence_path}`, { headers: { Cookie: userAuth.cookie } });
    assert.equal(ownerFetch.status, 200);
    const otherFetch = await fetch(`${baseUrl}${complaint.evidence_path}`, { headers: { Cookie: lawyerAuth.cookie } });
    assert.equal(otherFetch.status, 403);
  });

  it('validates reverse geocode coordinates and rejects unauthenticated requests', async () => {
    const unauth = await fetch(`${baseUrl}/api/geocode/reverse?lat=12.554768&lng=75.387291`);
    assert.equal(unauth.status, 401);

    const { cookie } = await loginAs('user@protecther.local', 'Password@123', 'user');
    const badCoords = await fetch(`${baseUrl}/api/geocode/reverse?lat=999&lng=75.387291`, {
      headers: { Cookie: cookie }
    });
    assert.equal(badCoords.status, 400);
  });

  it('classifies Level 1 (HELP ME), Level 2 (HELP ME POLICE), and rejects invalid voice commands', () => {
    const lvl1 = classifyVoiceCommand('Please help me right now', 'save me,sos');
    assert.equal(lvl1.matched, true);
    assert.equal(lvl1.level, 1);
    assert.equal(lvl1.command, 'HELP ME');

    // Level 2 must take priority over Level 1 even though "help me" is inside "help me police"
    const lvl2 = classifyVoiceCommand('Help me police!', 'help me,save me');
    assert.equal(lvl2.matched, true);
    assert.equal(lvl2.level, 2);
    assert.equal(lvl2.emergencyType, 'High-Risk Emergency');
    assert.equal(lvl2.command, 'HELP ME POLICE');

    // Invalid or partial-word utterances must not trigger SOS
    assert.equal(classifyVoiceCommand('hello friend how are you').matched, false);
    assert.equal(classifyVoiceCommand('I felt helpless yesterday').matched, false);

    // Custom Level 1 ("ANGEL") and Level 2 ("CALL POLICE") validation & classification
    assert.equal(validateVoiceCommands('SAME PHRASE', 'same phrase').valid, false);
    assert.equal(validateVoiceCommands('MY CODE', 'CODE').valid, false);
    const singleWordVal = validateVoiceCommands('ANGEL', 'CALL POLICE');
    assert.equal(singleWordVal.valid, true);
    assert.equal(singleWordVal.requiresSingleWordAck, true);
    assert.equal(singleWordVal.isSingleWordLevel1, true);
    assert.ok(singleWordVal.warnings.length >= 1);

    const customL1 = classifyVoiceCommand('Angel please', { level1Command: 'ANGEL', level2Command: 'CALL POLICE', customKeywords: '' });
    assert.equal(customL1.matched, true);
    assert.equal(customL1.level, 1);
    assert.equal(customL1.command, 'ANGEL');

    const customL2 = classifyVoiceCommand('Angel call police now', { level1Command: 'ANGEL', level2Command: 'CALL POLICE', customKeywords: '' });
    assert.equal(customL2.matched, true);
    assert.equal(customL2.level, 2);
    assert.equal(customL2.command, 'CALL POLICE');

    // Similar phrases trigger warning & partial words never false-trigger
    const similarVal = validateVoiceCommands('HELP STOP', 'HELP SHOP');
    assert.equal(similarVal.valid, true);
    assert.ok(similarVal.warnings.some((w) => w.toLowerCase().includes('similar')));
    assert.equal(classifyVoiceCommand('Anger room', { level1Command: 'ANGEL', level2Command: 'CALL POLICE', customKeywords: '' }).matched, false);
  });

  it('supports custom Level 1 / Level 2 voice command configuration, single-word acknowledgement, restore defaults, authorization, duplicate Level 2 prevention, and /api/sos/:id/escalate', async () => {
    assert.equal((await fetch(`${baseUrl}/api/voice-commands`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/sos/1/escalate`, { method: 'POST' })).status, 401);

    const { cookie } = await loginAs('user@protecther.local', 'Password@123', 'user');
    const lawyerAuth = await loginAs('lawyer@protecther.local', 'Password@123', 'lawyer');

    const getRes = await fetch(`${baseUrl}/api/voice-commands`, { headers: { Cookie: cookie } });
    assert.equal(getRes.status, 200);
    const initial = await getRes.json();
    assert.equal(initial.level1_command, 'HELP ME');
    assert.equal(initial.level2_command, 'HELP ME POLICE');

    // Single-word command without acknowledgement must be rejected
    const noAckRes = await fetch(`${baseUrl}/api/voice-commands`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ level1_command: 'ANGEL', level2_command: 'CALL POLICE', acknowledge_single_word: false })
    });
    assert.equal(noAckRes.status, 400);

    // Identical Level 1 and Level 2 must be rejected
    const sameRes = await fetch(`${baseUrl}/api/voice-commands`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ level1_command: 'EMERGENCY NOW', level2_command: 'EMERGENCY NOW', acknowledge_single_word: true })
    });
    assert.equal(sameRes.status, 400);

    // Save custom commands with single-word ack
    const saveRes = await fetch(`${baseUrl}/api/voice-commands`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ level1_command: 'ANGEL', level2_command: 'CALL POLICE', acknowledge_single_word: true })
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.level1_command, 'ANGEL');
    assert.equal(saved.level2_command, 'CALL POLICE');

    // Trigger custom Level 1 via SOS
    const l1Form = new FormData();
    l1Form.append('trigger_type', 'voice');
    l1Form.append('voice_command', 'Angel');
    l1Form.append('latitude', '12.3051');
    l1Form.append('longitude', '76.6552');
    const l1Res = await fetch(`${baseUrl}/api/sos`, { method: 'POST', headers: { Cookie: cookie }, body: l1Form });
    assert.equal(l1Res.status, 201);
    const l1Data = await l1Res.json();
    assert.equal(l1Data.alert.emergency_level, 1);
    assert.equal(l1Data.alert.voice_command, 'ANGEL');

    // Unauthorized cross-user escalate (404) & resolve (403)
    const unauthEsc = await fetch(`${baseUrl}/api/sos/${l1Data.alert.id}/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: lawyerAuth.cookie },
      body: JSON.stringify({ voice_command: 'CALL POLICE' })
    });
    assert.equal(unauthEsc.status, 404);
    const unauthRes = await fetch(`${baseUrl}/api/sos/${l1Data.alert.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: lawyerAuth.cookie }
    });
    assert.equal(unauthRes.status, 403);

    // Explicitly escalate active Level 1 to Level 2
    const escRes = await fetch(`${baseUrl}/api/sos/${l1Data.alert.id}/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ latitude: 12.3055, longitude: 76.6559, voice_command: 'CALL POLICE' })
    });
    assert.equal(escRes.status, 200);
    const escData = await escRes.json();
    assert.equal(escData.escalated, true);
    assert.equal(escData.alert.id, l1Data.alert.id);
    assert.equal(escData.alert.emergency_level, 2);
    assert.equal(escData.alert.voice_command, 'CALL POLICE');

    // Duplicate Level 2 within 15s is blocked with 409
    const dupL2Form = new FormData();
    dupL2Form.append('trigger_type', 'voice');
    dupL2Form.append('voice_command', 'CALL POLICE');
    const dupL2Res = await fetch(`${baseUrl}/api/sos`, { method: 'POST', headers: { Cookie: cookie }, body: dupL2Form });
    assert.equal(dupL2Res.status, 409);

    // Resolve SOS and restore defaults cleanly
    const resDone = await fetch(`${baseUrl}/api/sos/${l1Data.alert.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(resDone.status, 200);
    const resDoneBody = await resDone.json();
    assert.equal(resDoneBody.alert.status, 'Resolved');

    const restoreRes = await fetch(`${baseUrl}/api/voice-commands`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ restore_defaults: true })
    });
    assert.equal(restoreRes.status, 200);
    const restored = await restoreRes.json();
    assert.equal(restored.level1_command, 'HELP ME');
    assert.equal(restored.level2_command, 'HELP ME POLICE');
  });

  it('supports two-level voice SOS, exact SMS format, no audio attachments, honest email/SMS failures, and no-fake-GPS/police', async () => {
    const sentEmails = [];
    const sentSms = [];
    let failEmailNext = false;

    const testTransporter = {
      async sendMail(mail) {
        if (failEmailNext) {
          throw new Error('Invalid Gmail credentials');
        }
        sentEmails.push(mail);
        return { accepted: [mail.to] };
      }
    };
    const testSmsSender = async ({ to, message }) => {
      sentSms.push({ to, message });
      return { provider: 'Test SMS Gateway' };
    };

    const tempUpload = fs.mkdtempSync(path.join(os.tmpdir(), 'protecther-voice-'));
    const created = createApp({
      dbPath: ':memory:',
      uploadDir: tempUpload,
      emailTransporter: testTransporter,
      smsSender: testSmsSender
    });
    const appServer = await new Promise((resolve) => {
      const s = created.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${appServer.address().port}`;

    try {
      // Register user and add favourite + regular emergency contacts
      const reg = await fetch(`${url}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: 'Divya Rao', email: 'divya@test.org', password: 'Password@123' })
      });
      assert.equal(reg.status, 201);
      const userCookie = reg.headers.get('set-cookie').split(';')[0];

      const favContactRes = await fetch(`${url}/api/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({
          name: 'Asha Rao',
          phone: '+91 9000033333',
          email: 'asha.contact@test.org',
          relationship: 'Mother',
          is_favourite: true
        })
      });
      assert.equal(favContactRes.status, 201);
      const favContact = (await favContactRes.json()).contact;
      assert.equal(favContact.is_favourite, 1);

      // Invalid voice command rejected
      const invalidForm = new FormData();
      invalidForm.append('trigger_type', 'voice');
      invalidForm.append('voice_command', 'hello friend');
      const invalidRes = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: userCookie },
        body: invalidForm
      });
      assert.equal(invalidRes.status, 400);

      // Level 1 ("HELP ME") triggers Level 1 with real GPS + Gmail + exact SMS format, NO audio
      const l1Form = new FormData();
      l1Form.append('trigger_type', 'voice');
      l1Form.append('voice_command', 'HELP ME');
      l1Form.append('latitude', '12.554768');
      l1Form.append('longitude', '75.387291');
      const l1Res = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: userCookie },
        body: l1Form
      });
      assert.equal(l1Res.status, 201);
      const l1Body = await l1Res.json();
      assert.equal(l1Body.alert.emergency_level, 1);
      assert.equal(l1Body.alert.emergency_type, 'Normal Emergency');
      assert.equal(l1Body.alert.voice_command, 'HELP ME');
      assert.equal(l1Body.alert.audio_path, '');
      assert.equal(l1Body.alert.map_link, 'https://www.google.com/maps?q=12.554768,75.387291');
      assert.equal(l1Body.emailSummary.sent, 1);
      assert.equal(l1Body.smsSummary.sent, 1);
      assert.equal(l1Body.policeDispatchConfirmed, false);
      assert.equal(sentEmails[0].attachments, undefined);
      assert.ok(sentEmails[0].text.startsWith('SHE PROTECT Emergency Alert\nUser: Divya Rao\nEmergency Level: LEVEL 1\nDate and Time: '));
      assert.ok(sentEmails[0].text.includes('GPS Coordinates: 12.554768, 75.387291'));
      assert.ok(sentEmails[0].text.includes('Google Maps Location: https://www.google.com/maps?q=12.554768,75.387291'));
      assert.ok(sentEmails[0].text.includes('Message: '));

      // Duplicate contact email/phone must be deduplicated
      await fetch(`${url}/api/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({
          name: 'Asha Duplicate',
          phone: '9000033333',
          email: 'ASHA.CONTACT@test.org',
          relationship: 'Guardian'
        })
      });
      assert.equal(sentSms[0].to, '+919000033333');
      assert.ok(sentSms[0].message.startsWith('SHE PROTECT EMERGENCY ALERT\nEmergency Level: LEVEL 1\nUser: Divya Rao\nLocation: https://www.google.com/maps?q=12.554768,75.387291\nGPS: 12.554768, 75.387291\nTime: '));
      assert.ok(sentSms[0].message.endsWith('\nPlease contact the user and provide assistance.'));

      // Duplicate Level 1 prevented (409)
      const dupRes = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: userCookie },
        body: l1Form
      });
      assert.equal(dupRes.status, 409);

      // Level 2 ("HELP ME POLICE") escalates existing active Level 1 alert in-place without duplicating,
      // and never sends SMS to 112
      const l2Form = new FormData();
      l2Form.append('trigger_type', 'voice');
      l2Form.append('voice_command', 'HELP ME POLICE');
      const l2Res = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: userCookie },
        body: l2Form
      });
      assert.equal(l2Res.status, 200);
      const l2Body = await l2Res.json();
      assert.equal(l2Body.escalated, true);
      assert.equal(l2Body.alert.id, l1Body.alert.id);
      assert.equal(l2Body.alert.emergency_level, 2);
      assert.equal(l2Body.alert.emergency_type, 'High-Risk Emergency');
      assert.equal(l2Body.alert.voice_command, 'HELP ME POLICE');
      assert.equal(l2Body.policeDispatchConfirmed, false);
      assert.equal(l2Body.notifications.length, 3);
      assert.ok(l2Body.notifications.some((n) => n.delivery_status.includes('Call 112 Directly')));
      assert.equal(sentEmails[1].subject, 'SHE PROTECT – LEVEL 2 ESCALATION EMERGENCY ALERT');
      assert.ok(sentEmails[1].text.includes('Emergency Level: LEVEL 2'));
      assert.equal(sentSms.length, 2);
      assert.ok(sentSms[1].message.includes('Emergency Level: LEVEL 2'));

      // Failed email must never claim "Sent" / "Delivered"
      failEmailNext = true;
      const manualFailForm = new FormData();
      manualFailForm.append('trigger_type', 'manual');
      manualFailForm.append('description', 'Email failure check');
      const failRes = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: userCookie },
        body: manualFailForm
      });
      assert.equal(failRes.status, 201);
      const failBody = await failRes.json();
      assert.equal(failBody.emailSummary.sent, 0);
      assert.equal(failBody.emailSummary.failed, 1);
      assert.ok(failBody.emailSummary.status.startsWith('Failed'));
      // Duplicate contact only produced 1 SMS (deduplicated)
      assert.equal(failBody.smsSummary.sent, 1);

      // Empty voice command must be rejected with 400
      const emptyVoiceForm = new FormData();
      emptyVoiceForm.append('trigger_type', 'voice');
      const emptyVoiceRes = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: userCookie },
        body: emptyVoiceForm
      });
      assert.equal(emptyVoiceRes.status, 400);

      // Verify GET /api/sos returns enriched alerts with notifications and trail
      const sosHistory = await fetch(`${url}/api/sos`, { headers: { Cookie: userCookie } }).then((r) => r.json());
      assert.ok(sosHistory.alerts.length >= 2);
      assert.ok(Array.isArray(sosHistory.alerts[0].notifications));
      assert.ok(Array.isArray(sosHistory.alerts[0].trail));
    } finally {
      await new Promise((resolve) => appServer.close(resolve));
      created.db.close();
      fs.rmSync(tempUpload, { recursive: true, force: true });
    }
  });

  it('migrates existing SQLite tables non-destructively without deleting user data', () => {
    const tmpDbFile = path.join(os.tmpdir(), `protecther-migrate-${Date.now()}.sqlite`);
    try {
      const legacyDb = new DatabaseSync(tmpDbFile);
      legacyDb.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          full_name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          phone TEXT DEFAULT '',
          address TEXT DEFAULT '',
          specialization TEXT DEFAULT '',
          experience_years INTEGER DEFAULT 0,
          rating REAL DEFAULT 4.5,
          location_city TEXT DEFAULT 'Mysuru',
          voice_keywords TEXT DEFAULT 'help me,save me,sos,protect me,bachao',
          is_active INTEGER DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE emergency_contacts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          phone TEXT NOT NULL,
          email TEXT DEFAULT '',
          relationship TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE sos_alerts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          description TEXT DEFAULT '',
          latitude REAL,
          longitude REAL,
          map_link TEXT DEFAULT '',
          audio_path TEXT DEFAULT '',
          evidence_path TEXT DEFAULT '',
          trigger_type TEXT NOT NULL DEFAULT 'manual',
          trigger_phrase TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'Active',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          resolved_at TEXT
        );
        INSERT INTO users (full_name, email, password_hash, role) VALUES ('Existing User', 'existing@test.org', 'hash', 'user');
        INSERT INTO emergency_contacts (user_id, name, phone, email, relationship) VALUES (1, 'Mom', '9999999999', 'mom@test.org', 'Mother');
      `);
      legacyDb.close();

      const migratedDb = initDatabase(tmpDbFile);
      const userRow = migratedDb.prepare('SELECT full_name FROM users WHERE email = ?').get('existing@test.org');
      assert.equal(userRow.full_name, 'Existing User');
      const contactCols = migratedDb.prepare('PRAGMA table_info(emergency_contacts)').all().map((c) => c.name);
      assert.ok(contactCols.includes('is_favourite'));
      const sosCols = migratedDb.prepare('PRAGMA table_info(sos_alerts)').all().map((c) => c.name);
      assert.ok(sosCols.includes('emergency_level'));
      assert.ok(sosCols.includes('voice_command'));
      assert.ok(sosCols.includes('notification_status'));
      migratedDb.close();
    } finally {
      fs.rmSync(tmpDbFile, { force: true });
    }
  });

  it('delivers real Nodemailer SMTP email over TCP without audio attachments', async () => {
    const receivedMessages = [];
    const smtpServer = net.createServer((socket) => {
      let dataMode = false;
      let buffer = '';
      let msg = '';
      socket.write('220 protecther.local ESMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (true) {
          if (dataMode) {
            const endIdx = buffer.indexOf('\r\n.\r\n');
            if (endIdx === -1) break;
            msg += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            receivedMessages.push(msg);
            msg = '';
            dataMode = false;
            socket.write('250 2.0.0 OK queued\r\n');
          } else {
            const lineIdx = buffer.indexOf('\r\n');
            if (lineIdx === -1) break;
            const line = buffer.slice(0, lineIdx);
            buffer = buffer.slice(lineIdx + 2);
            const upper = line.toUpperCase();
            if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
              socket.write('250-protecther.local\r\n250 OK\r\n');
            } else if (upper.startsWith('MAIL FROM:') || upper.startsWith('RCPT TO:')) {
              socket.write('250 2.1.0 OK\r\n');
            } else if (upper === 'DATA') {
              dataMode = true;
              socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
            } else if (upper === 'QUIT') {
              socket.write('221 Bye\r\n');
              socket.end();
            } else {
              socket.write('250 OK\r\n');
            }
          }
        }
      });
    });

    await new Promise((resolve) => smtpServer.listen(0, '127.0.0.1', resolve));
    const smtpPort = smtpServer.address().port;
    const realTransporter = nodemailer.createTransport({
      host: '127.0.0.1',
      port: smtpPort,
      secure: false,
      tls: { rejectUnauthorized: false }
    });

    const tempDirSmtp = fs.mkdtempSync(path.join(os.tmpdir(), 'protecther-smtp-'));
    const created = createApp({ dbPath: ':memory:', uploadDir: tempDirSmtp, emailTransporter: realTransporter });
    const appServer = await new Promise((resolve) => {
      const s = created.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${appServer.address().port}`;

    try {
      const reg = await fetch(`${url}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: 'Kavya S', email: 'kavya@test.org', password: 'Password@123' })
      });
      const cookie = reg.headers.get('set-cookie').split(';')[0];

      await fetch(`${url}/api/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          name: 'Test Recipient',
          phone: '+91 9123456789',
          email: 'recipient@test.org',
          relationship: 'Sister',
          is_favourite: true
        })
      });

      const form = new FormData();
      form.append('trigger_type', 'voice');
      form.append('voice_command', 'HELP ME POLICE');
      form.append('latitude', '12.554662');
      form.append('longitude', '75.387299');

      const res = await fetch(`${url}/api/sos`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: form
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.emailSummary.sent, 1);
      assert.equal(body.emailSummary.status, 'Delivered (1/1)');
      assert.equal(receivedMessages.length, 1);
      assert.ok(receivedMessages[0].includes('SHE PROTECT Emergency Alert'));
      assert.ok(receivedMessages[0].includes('Emergency Level: LEVEL 2'));
      assert.ok(receivedMessages[0].includes('https://www.google.com/maps?q=12.554662,75.387299'));
      assert.ok(!receivedMessages[0].includes('audio/'));
    } finally {
      await new Promise((resolve) => appServer.close(resolve));
      created.db.close();
      realTransporter.close();
      await new Promise((resolve) => smtpServer.close(resolve));
      fs.rmSync(tempDirSmtp, { recursive: true, force: true });
    }
  });

  it('distinguishes Backend Connected, SMTP Configuration Error, Backend Offline, SMS Unavailable, and GPS Success/Failure accurately', async () => {
    // 1. SMTP failure / auth error reported cleanly without exposing credentials
    const failTransporter = {
      async verify() {
        throw new Error('535-5.7.8 Invalid Gmail App Password user@secret.com abcdefghijklmnopqrstuvwxyz');
      },
      async sendMail() {
        throw new Error('535 Authentication failed');
      }
    };
    const failApp = createApp({ dbPath: ':memory:', uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'protecther-smtp-err-')), emailTransporter: failTransporter });
    const failServer = await new Promise((resolve) => {
      const s = failApp.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const failUrl = `http://127.0.0.1:${failServer.address().port}`;
    try {
      const loginRes = await fetch(`${failUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@protecther.local', password: 'Password@123', role: 'user' })
      });
      const cookie = loginRes.headers.get('set-cookie').split(';')[0];

      const smtpErrRes = await fetch(`${failUrl}/api/system/messaging-status?verify=1`, { headers: { Cookie: cookie } });
      assert.equal(smtpErrRes.status, 200);
      const smtpErrBody = await smtpErrRes.json();
      assert.equal(smtpErrBody.backendConnected, true);
      assert.equal(smtpErrBody.emailState, 'SMTP_CONFIG_ERROR');
      assert.equal(smtpErrBody.smtpVerified, false);
      assert.ok(smtpErrBody.emailReason.includes('SMTP Configuration Error'));
      assert.ok(!smtpErrBody.emailReason.includes('abcdefghijklmnopqrstuvwxyz'));

      // Direct ok transporter verifies Backend Connected
      const okCheck = await verifyMessagingStatus({
        verifySmtp: true,
        customTransporter: { async verify() { return true; } }
      });
      assert.equal(okCheck.backendConnected, true);
      assert.equal(okCheck.emailState, 'BACKEND_CONNECTED');
      assert.equal(okCheck.smtpVerified, true);
      assert.ok(okCheck.emailReason.includes('Backend Connected'));

      // GPS Failure (invalid / missing coordinates rejected cleanly on /location; missing on /sos stays null)
      const manualNoGps = new FormData();
      manualNoGps.append('trigger_type', 'manual');
      manualNoGps.append('latitude', 'not-a-coord');
      const noGpsRes = await fetch(`${failUrl}/api/sos`, { method: 'POST', headers: { Cookie: cookie }, body: manualNoGps });
      assert.equal(noGpsRes.status, 201);
      const noGpsData = await noGpsRes.json();
      assert.equal(noGpsData.alert.latitude, null);
      assert.equal(noGpsData.alert.map_link, '');
      assert.equal(noGpsData.emailSummary.state, 'EMAIL_FAILED');

      const badLocRes = await fetch(`${failUrl}/api/sos/${noGpsData.alert.id}/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ latitude: 999, longitude: 75.0 })
      });
      assert.equal(badLocRes.status, 400);

      // GPS Success updates live coordinates & map link cleanly
      const goodLocRes = await fetch(`${failUrl}/api/sos/${noGpsData.alert.id}/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ latitude: 12.305123, longitude: 76.655211 })
      });
      assert.equal(goodLocRes.status, 200);
      const goodLocData = await goodLocRes.json();
      assert.equal(goodLocData.alert.latitude, 12.305123);
      assert.equal(goodLocData.alert.map_link, 'https://www.google.com/maps?q=12.305123,76.655211');
    } finally {
      await new Promise((resolve) => failServer.close(resolve));
      failApp.db.close();
    }

    // 2. Standalone APK fetch wrapper: Backend Offline (503) & SMS Unavailable / SIM Not Ready
    const standaloneSrc = fs.readFileSync(path.join(process.cwd(), 'public', 'js', 'standalone-api.js'), 'utf8');
    const store = new Map();
    const mockWindow = {
      location: { hostname: 'appassets.androidplatform.net', origin: 'https://appassets.androidplatform.net', protocol: 'https:' },
      fetch: async () => { throw new Error('ECONNREFUSED'); },
      ProtectHerDispatch: {
        hasSmsPermission: () => true,
        getSmsDiagnosticsJson: () => JSON.stringify({
          hasSmsPermission: true,
          simReady: false,
          simState: 'SIM absent',
          smsCategory: 'SIM_NOT_READY',
          statusText: 'SIM Not Ready (SIM absent)'
        })
      }
    };
    const sandbox = {
      window: mockWindow,
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      },
      URL,
      Headers,
      Response,
      FormData,
      FileReader: class {},
      Blob
    };
    vm.runInNewContext(standaloneSrc, sandbox);

    // Offline standalone mode -> honest Backend Offline + SIM Not Ready
    await mockWindow.fetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'user@protecther.local', password: 'Password@123', role: 'user' })
    });
    const offlineMe = await (await mockWindow.fetch('/api/auth/me')).json();
    assert.equal(offlineMe.messagingStatus.backendConnected, false);
    assert.equal(offlineMe.messagingStatus.emailState, 'BACKEND_OFFLINE');
    assert.ok(offlineMe.messagingStatus.emailReason.startsWith('Backend Offline'));
    assert.equal(offlineMe.messagingStatus.smsConfigured, false);
    assert.equal(offlineMe.messagingStatus.smsReason, 'SIM Not Ready (SIM absent)');

    // Configured unreachable remote server -> explicit 503 Backend server offline
    store.set('protecther_server_url', 'http://127.0.0.1:59999');
    const unreachableRes = await mockWindow.fetch('/api/auth/me');
    assert.equal(unreachableRes.status, 503);
    const unreachableBody = await unreachableRes.json();
    assert.ok(unreachableBody.error.includes('Backend server offline'));
  });

  it('allows Android WebView CORS + Private Network Access on /api/health, bypasses stale localStorage on explicit health probes, and separates health from auth', async () => {
    // 1. CORS & Private Network Access preflight + GET from WebView virtual host
    const preflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://appassets.androidplatform.net',
        'Access-Control-Request-Private-Network': 'true'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://appassets.androidplatform.net');
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://appassets.androidplatform.net' }
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-private-network'), 'true');
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    // 2. Explicit remote fetch must bypass stale protecther_server_url, normalize URLs, and separate health from 401 auth
    const standaloneSrc = fs.readFileSync(path.join(process.cwd(), 'public', 'js', 'standalone-api.js'), 'utf8');
    const store = new Map([['protecther_server_url', 'http://192.168.99.99:3000']]);
    const mockWindow = {
      location: { hostname: 'appassets.androidplatform.net', origin: 'https://appassets.androidplatform.net', protocol: 'https:' },
      fetch: (input, init) => fetch(input, {
        ...init,
        headers: {
          ...(init?.headers || {}),
          Origin: 'https://appassets.androidplatform.net'
        }
      })
    };
    vm.runInNewContext(standaloneSrc, {
      window: mockWindow,
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      },
      URL,
      Headers,
      Response,
      FormData,
      Blob,
      FileReader: class {},
      AbortController,
      setTimeout,
      clearTimeout
    });

    const normLocal = mockWindow.ProtectHerNet.normalizeServerUrl(' 127.0.0.1:3000/api/health/ ');
    assert.equal(normLocal.ok, true);
    assert.equal(normLocal.url, 'http://127.0.0.1:3000');
    assert.equal(normLocal.error, '');
    assert.equal(mockWindow.ProtectHerNet.normalizeServerUrl('http://example.com:3000').ok, false);

    // Even with stale URL in localStorage, explicit health probe hits live test backend and succeeds
    const explicitHealth = await mockWindow.fetch(`${baseUrl}/api/health`);
    assert.equal(explicitHealth.status, 200);
    const explicitData = await explicitHealth.json();
    assert.equal(explicitData.ok, true);
    assert.equal(explicitData.service, 'ProtectHer / She Protect');

    // Public health passes even when auth token is invalid (401 on messaging-status) -> connected=true, authenticated=false
    const probeUnauth = await mockWindow.ProtectHerNet.probeBackendConnection(baseUrl, 'invalid-token');
    assert.equal(probeUnauth.connected, true);
    assert.equal(probeUnauth.authenticated, false);
    assert.ok(probeUnauth.statusText.includes('Backend Connected'));
  });
});
