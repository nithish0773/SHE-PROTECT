# She Protect (ProtectHer) — Voice-Activated Safety & Legal Support Platform

A full-stack safety, emergency SOS, live GPS tracking, audio evidence capture, complaint management, and legal support web platform built with **Node.js**, **Express**, **SQLite (`node:sqlite`)**, **Web Speech API**, and **MediaRecorder API**.

## Key Features

- **Landing Page (`public/index.html`)**: 24/7 emergency helplines (`1091`, `112`, `100`), services overview, and live platform statistics.
- **Role-Based Authentication (`public/login.html`)**: Secure registration & login for **User**, **Police**, **Lawyer**, and **Admin** roles.
- **User Safety Dashboard (`public/dashboard.html`)**:
  - **Voice-Activated SOS & Dark Tactical Mode**: Continuous hands-free keyword listener (`help me`, `save me`, `sos`, `bachao`, customizable in Profile), automatic `.webm` microphone recording, GPS coordinate capture with Google Maps links, continuous live location trail updates, and instant emergency dispatch.
  - **Emergency Contacts Network**: Add, call, and manage trusted contacts who receive SOS alert dispatches.
  - **Safety Complaint Registration**: File complaints with optional file evidence and GPS location, automatically assigned to a Women Safety Police officer.
  - **Legal Assistance Center**: Browse Indian women's legal rights (Zero FIR, BNS Section 78 Stalking, PWDVA 2005, POSH Act 2013) and send consultation requests to verified lawyers.
- **Police, Lawyer & Admin Portals**:
  - **Police**: View live SOS alerts, play voice recordings, open GPS map links, and update complaint investigation statuses.
  - **Lawyer**: Review and accept/decline client legal requests with guidance notes.
  - **Admin**: Manage registered accounts and inspect SOS notification delivery logs.

## Running Locally

```bash
npm install
npm start
```

Open `http://localhost:3000` in Chrome or Edge (for Web Speech API & microphone support).

### Demo Accounts (Password: `Password@123`)

| Role | Email |
| :--- | :--- |
| User | `user@protecther.local` |
| Police | `police@protecther.local` |
| Lawyer | `lawyer@protecther.local` |
| Admin | `admin@protecther.local` |

### Optional Real Email Alerts

Copy `.env.example` to `.env` and configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, and `SMTP_PASS`. Without SMTP configured, all SOS alerts are still persisted in SQLite (`notification_logs`) and previewed in the UI.

## Running Tests

```bash
npm test
```
