# SHE PROTECT: VOICE-ACTIVATED SAFETY AND LEGAL SUPPORT PLATFORM (ProtectHer)

**Department of Bachelor of Computer Applications**  
**BGS First Grade College, Mysuru-23**  
*(Affiliated to University of Mysore)*  
Academic Year: 2025–2026

**Submitted By:**
- Sagar B S — `U01CO23S0418`
- Pavan B Y — `U01CO23S0419`
- Siddaraju M — `U01CO23S0421`
- Nishanth D — `U01CO23S0422`

**Under the Guidance of:**  
Annapoorna M S, Assistant Professor, Dept. of BCA, BGS FGC, Mysuru  
**HOD:** Mrs. Shwetha Rani R S, Assistant Professor & HOD, Dept. of BCA, BGS FGC, Mysuru  
**Principal:** Dr. R S Narasegowda, BGS FGC, Mysuru

---

## DECLARATION

We, students of final semester BCA of BGS First Grade College, Mysuru, hereby declare that the dissertation entitled **“SHE PROTECT: VOICE ACTIVATED SAFETY AND LEGAL SUPPORT PLATFORM”** has been independently carried out at BGS First Grade College, Mysuru and submitted in partial fulfillment of the requirement for the award of Bachelor of Computer Applications affiliated to the University of Mysore during the academic year 2025–2026. Further, the matter embodied in the report is an original and bonafide work done by us and has not been submitted to any other college or university.

Place: Mysuru  
Sagar B S (`U01CO23S0418`), Pavan B Y (`U01CO23S0419`), Siddaraju M (`U01CO23S0421`), Nishanth D (`U01CO23S0422`)

---

## ACKNOWLEDGEMENT

The successful completion of this project would not have been possible without the support and guidance of several individuals to whom we express our heartfelt gratitude.

First and foremost, we are deeply grateful to our project guide, **Annapoorna M S**, Assistant Professor, Department of BCA, for her valuable guidance, constant encouragement, and constructive suggestions throughout the development of this project. Her expertise in software engineering, web technologies, and real-time systems was instrumental in shaping the direction of our work.

We extend our sincere thanks to the Principal (**Dr. R S Narasegowda**) and the Head of the Department of BCA (**Mrs. Shwetha Rani R S**), **BGS First Grade College, Mysuru**, for providing us with the necessary infrastructure and a conducive environment to carry out this project.

We also express our gratitude to all faculty members of the Department of BCA, the University of Mysore, and our family and friends for their continuous encouragement and support.

---

## ABSTRACT

Women’s safety remains a critical concern in today’s society, especially in emergency situations where immediate assistance is required. **“She Protect” (ProtectHer)** is a voice-activated safety and legal support platform designed to provide quick, hands-free access to help during distress situations. The system leverages browser-based speech recognition technology (`Web Speech API`) to detect predefined or user-customized emergency voice commands (such as *"help me"*, *"save me"*, *"sos"*, *"bachao"*) and instantly trigger emergency alerts.

Upon activation, the platform captures live WebM audio evidence (`MediaRecorder API`), fetches real-time GPS coordinates (`Geolocation API`) with Google Maps links, and dispatches emergency notifications to trusted contacts and the Police Emergency Command portal. In addition to emergency assistance, the platform integrates a **Legal Assistance Center**, offering instant awareness of key women's safety rights (Zero FIR, BNS Section 78 Stalking, PWDVA 2005, POSH Act 2013) alongside consultation requests with verified lawyers and confidential safety complaint filing.

**Keywords:** Women Safety, Voice Recognition, Emergency SOS Alert, GPS Tracking, Legal Support Platform, Audio Evidence Capture, Role-Based Access Control, Real-Time Monitoring.

---

## LIST OF ABBREVIATIONS

| Abbreviation | Full Form |
| :--- | :--- |
| API | Application Programming Interface |
| BCA | Bachelor of Computer Applications |
| BNS / BNSS | Bharatiya Nyaya Sanhita / Bharatiya Nagarik Suraksha Sanhita |
| CRUD | Create, Read, Update, Delete |
| CSS | Cascading Style Sheets |
| DFD | Data Flow Diagram |
| ER | Entity Relationship |
| FIR | First Information Report |
| GPS | Global Positioning System |
| HTML | HyperText Markup Language |
| HTTP | HyperText Transfer Protocol |
| JSON | JavaScript Object Notation |
| POSH | Prevention of Sexual Harassment |
| PWDVA | Protection of Women from Domestic Violence Act |
| REST | Representational State Transfer |
| SMTP | Simple Mail Transfer Protocol |
| SOS | Save Our Souls (Distress Signal) |
| SQL | Structured Query Language |
| SRS | Software Requirement Specification |
| UAT | User Acceptance Testing |
| UI | User Interface |

---

## CHAPTER 1: INTRODUCTION

### 1.1 Project Overview
Women’s safety is one of the most pressing challenges in daily life, particularly during late commutes or in unfamiliar environments. Traditional safety mechanisms require unlocking a smartphone, opening an application, and tapping a panic button—actions that may be impossible during physical restraint or high panic. **She Protect (ProtectHer)** solves this by providing a unified web platform with **hands-free voice-activated SOS**, **automatic audio evidence recording**, **continuous GPS tracking**, **safety complaint registration**, and **verified legal assistance**.

### 1.2 Scope of the Project
- Multi-role web application supporting **User**, **Police**, **Lawyer**, and **Admin** portals.
- Hands-free voice trigger recognition with customizable emergency phrases.
- Manual one-tap SOS trigger with WebM audio recording and optional file evidence.
- Continuous GPS location tracking and shareable Google Maps links until marked safe.
- Trusted Emergency Contact management with one-click calling and automated email/SMS alert logging.
- Confidential safety complaint filing with auto-assignment to the Women Safety Police Cell.
- Legal Assistance Center featuring verified advocate requests and structured Indian legal rights guidance.

### 1.3 Objectives
1. Develop a reliable voice-activated and one-tap emergency SOS system.
2. Capture microphone audio evidence and live GPS coordinates automatically during distress.
3. Dispatch immediate SOS notifications to registered emergency contacts and police responders.
4. Provide actionable legal awareness and direct access to verified lawyers.
5. Maintain an audit log of complaints, legal requests, location history, and notification deliveries.

### 1.4 Existing System and Drawbacks
- Requires manual unlocking and navigation, causing critical delays under stress.
- Most tools act solely as panic buttons without audio evidence capture or legal support.
- Lack of coordinated role-based workflows connecting citizens, police, and legal advocates.

### 1.5 Proposed System and Advantages
- **Hands-Free Voice Guard:** Detects spoken distress keywords continuously.
- **Evidence-Backed Alerts:** Attaches `.webm` voice recordings and GPS coordinates to alerts.
- **Unified Safety & Justice:** Combines SOS dispatch, complaint tracking, and legal consultation in one system.

---

## CHAPTER 2: LITERATURE SURVEY

1. **Mobile-Based Safety Applications:** Existing smartphone panic apps rely heavily on manual button presses and lack integrated legal workflows.
2. **GPS Tracking Systems:** Real-time geolocation enables faster rescue, especially when paired with persistent location trails and Google Maps links.
3. **Voice Recognition-Based Systems:** Speech recognition enables hands-free distress triggering when physical device interaction is restricted (e.g., AuraSafe, 2025).
4. **Legal Awareness Platforms:** Informational portals explain women's rights and FIR procedures but lack live emergency SOS and advocate request tracking.

---

## CHAPTER 3: SOFTWARE REQUIREMENT SPECIFICATION

### 3.1 Functional Requirements
| S.No | Requirement | Description |
| :--- | :--- | :--- |
| FR1 | Role-Based Authentication | Register and log in securely as User, Police, Lawyer, or Admin. |
| FR2 | Profile & Voice Keywords | Update profile details, password, and custom voice trigger phrases. |
| FR3 | Emergency Contacts | Add, view, call, and remove trusted emergency contacts. |
| FR4 | Voice-Activated SOS | Continuously listen for trigger keywords and fire SOS hands-free. |
| FR5 | Audio Evidence Recording | Record `.webm` microphone audio and attach to SOS dispatches. |
| FR6 | Live GPS & Tracking | Capture coordinates, generate Google Maps links, and log trail until resolved. |
| FR7 | Alert Notifications | Dispatch formatted SOS alerts via SMTP (if configured) and log deliveries. |
| FR8 | Safety Complaints | Submit complaints with evidence and track Police investigation status. |
| FR9 | Legal Assistance Center | Browse legal rights guides and send consultation requests to lawyers. |
| FR10 | Admin & Police Monitoring | Monitor active SOS alerts, complaints, user accounts, and notification logs. |

### 3.2 Non-Functional Requirements
- **Reliability:** Persistent SQLite storage with foreign-key integrity and graceful GPS fallback.
- **Security:** `bcryptjs` password hashing, `HttpOnly` session cookies, and role-based route protection.
- **Usability:** Clear, responsive UI tailored separately for everyday navigation (purple/emerald) and high-contrast emergencies (dark red tactical SOS mode).
- **Performance:** Lightweight Node.js + Express backend with sub-second API responses.

### 3.3 Hardware & Software Requirements
- **Client Device:** Smartphone or PC with microphone, GPS/location services, and modern browser (Chrome/Edge).
- **Runtime:** Node.js v20+ (tested on Node v26.13.0) with built-in `node:sqlite`.
- **Backend Stack:** Express.js, Multer (file/audio uploads), Nodemailer (SMTP), bcryptjs.
- **Frontend Stack:** HTML5, CSS3, Vanilla JavaScript, Web Speech API, MediaRecorder API, Geolocation API.

---

## CHAPTER 4: SYSTEM DESIGN

### 4.1 System Architecture
```mermaid
flowchart LR
    U[User Browser / Mobile UI] -->|"Voice (Web Speech API) + Audio (WebM) + GPS"| API[Express REST API]
    P[Police / Lawyer / Admin UI] -->|Role-Authenticated HTTPS/HTTP| API
    API --> AUTH[Session & Role Guard]
    API --> DB[(SQLite Database)]
    API --> FS[(Uploads: Audio & Evidence)]
    API --> NOTIF[Notification Dispatcher / SMTP]
    NOTIF --> CONTACTS[Emergency Contacts & Police]
```

### 4.2 Level-0 Data Flow Diagram (Context Diagram)
```mermaid
flowchart LR
    User((Citizen User)) -->|Voice/Manual SOS, Complaints, Contacts| Sys[She Protect Platform]
    Sys -->|SOS Status, Legal Guide, Complaint Updates| User
    Sys -->|Live SOS Alert, Map Link, Audio| Contacts((Emergency Contacts))
    Sys -->|Assigned Complaints & Active SOS| Police((Police Officer))
    Police -->|Investigation Updates| Sys
    User -->|Legal Consultation Request| Sys
    Sys -->|Client Request| Lawyer((Verified Lawyer))
    Lawyer -->|Acceptance & Legal Advice| Sys
```

### 4.3 Activity Diagram — Voice-Activated SOS Workflow
```mermaid
flowchart TD
    A([Start Emergency Mode]) --> B[Enable Voice Guard & Mic Recorder]
    B --> C{Trigger Phrase Detected or SOS Tapped?}
    C -->|No| B
    C -->|Yes| D[Stop & Package WebM Audio Recording]
    D --> E[Acquire GPS Coordinates & Map Link]
    E --> F[POST /api/sos to Express Server]
    F --> G[Save SOS Alert & Dispatch Notifications]
    G --> H[Continuous GPS Trail Updates every 15s]
    H --> I{User Marks Safe?}
    I -->|No| H
    I -->|Yes| J([Resolve SOS Alert])
```

### 4.4 Entity-Relationship (ER) Diagram
```mermaid
erDiagram
    USERS ||--o{ EMERGENCY_CONTACTS : has
    USERS ||--o{ COMPLAINTS : files
    USERS ||--o{ LEGAL_REQUESTS : requests
    USERS ||--o{ SOS_ALERTS : triggers
    SOS_ALERTS ||--o{ LOCATION_HISTORY : tracks
    SOS_ALERTS ||--o{ NOTIFICATION_LOGS : dispatches
```

---

## CHAPTER 5: IMPLEMENTATION

### 5.1 Module Architecture
- **`src/db.js`**: Initializes SQLite schema (`users`, `sessions`, `emergency_contacts`, `complaints`, `legal_requests`, `sos_alerts`, `location_history`, `notification_logs`) and seeds role accounts and verified lawyers.
- **`src/app.js`**: Implements REST API endpoints for authentication, profile & voice keywords, contacts CRUD, complaint filing with Multer evidence upload, legal assistance, SOS alerting, continuous GPS tracking, and Police/Lawyer/Admin portals.
- **`src/notifications.js`**: Formats emergency SOS messages with timestamp, GPS coordinates, Google Maps link, and WebM voice attachment, sending via SMTP when configured and logging all deliveries.
- **`src/legalGuide.js`**: Supplies Indian women's safety statutes and actionable step-by-step rights guides.
- **`public/` (`index.html`, `login.html`, `dashboard.html`, `css/styles.css`, `js/app.js`)**: Implements the landing page, split-screen multi-role login, user dashboard, dark tactical voice-activated SOS page, and Police/Lawyer/Admin views.

---

## CHAPTER 6: SYSTEM TESTING

### 6.1 Testing Methodologies
1. **Unit & Integration Testing:** Automated `node --test` suite (`tests/api.test.js`) verifying authentication guards, profile updates, contacts CRUD, voice SOS with `.webm` upload, live GPS trail updates, complaint updates, lawyer approvals, and admin logs.
2. **Manual UI & Browser Testing:** Verified responsive layouts, microphone audio recording, Web Speech API trigger detection, and role-based portal switching.

### 6.2 Test Case Table — She Protect (ProtectHer)
| Test ID | Test Scenario | Input / Action | Expected Result | Status |
| :--- | :--- | :--- | :--- | :--- |
| TC01 | User Login (Valid Credentials) | Enter valid user email, password, and role `user` | Redirects to User Dashboard | Pass |
| TC02 | Role Mismatch Guard | Log in with user credentials while selecting `admin` | HTTP 403 error message displayed | Pass |
| TC03 | Duplicate Registration Check | Register with existing email `user@protecther.local` | HTTP 409 conflict error returned | Pass |
| TC04 | Custom Voice Keywords Update | Save `help me, urgent sos` in Profile | Keywords persisted in database | Pass |
| TC05 | Emergency Contact CRUD | Add contact and delete contact | Contact stored, listed, and removed | Pass |
| TC06 | Voice-Activated SOS Trigger | Speak trigger phrase with WebM audio + GPS | SOS created, audio saved, contacts notified | Pass |
| TC07 | Continuous Location Tracking | Post updated coordinates while SOS is active | Location trail appended and map link updated | Pass |
| TC08 | Mark Safe (Resolve SOS) | Click Mark Myself Safe | SOS status updated to `Resolved` | Pass |
| TC09 | Complaint Submission | Submit complaint with category & GPS | Complaint saved and auto-assigned to Police | Pass |
| TC10 | Police Complaint Update | Police officer updates status to `In Review` | Citizen sees updated status and notes | Pass |
| TC11 | Lawyer Request Acceptance | Lawyer accepts pending user request | Status changes to `Accepted` with advice | Pass |
| TC12 | Admin Audit Overview | Admin opens overview console | Users and SOS notification logs displayed | Pass |

---

## CHAPTER 7: SNAPSHOTS
*(Matches UI views implemented in `public/index.html`, `public/login.html`, and `public/dashboard.html`: Home Page, Role-Based Sign In, Dashboard, User Profile, Emergency Contacts, Submit Safety Complaint, Legal Assistance Center, Dark Tactical Voice SOS Recorder, and SOS Alert Delivery Log.)*

---

## CHAPTER 8: CONCLUSION
The **She Protect (ProtectHer)** platform delivers a comprehensive, reliable, and accessible personal safety and legal support solution. By uniting hands-free voice activation, live WebM audio evidence capture, continuous GPS tracking, emergency contact alerts, complaint registration, and legal rights awareness in a single role-based web application, it bridges the critical gap between distress situations, rapid emergency response, and access to justice.

---

## CHAPTER 9: FUTURE ENHANCEMENT
- **Wearable Device Integration:** Smartwatch companion triggers for discreet one-press SOS activation.
- **Offline SMS Gateway:** Native GSM/SMS fallback via Twilio or mobile bridge when internet data is unavailable.
- **Multilingual Voice Recognition:** Regional language speech trigger support (Kannada, Hindi, Tamil, Telugu).
- **AI Distress Acoustic Detection:** On-device audio classification to detect screams or impact sounds automatically.

---

## CHAPTER 10: REFERENCES
1. Seymour, W., Zhan, X., Coté, M., & Such, J. (2023). *A systematic review of ethical concerns with voice assistants*. Proceedings of the 2023 AAAI/ACM Conference on AI, Ethics, and Society, pp. 131–145.
2. Patel, S., Shah, J., Patel, D., & Shah, H. (2025). *AuraSafe: A Voice-Activated Mobile Safety Application for Women*. International Journal of Engineering Development and Research (IJEDR), 13(4), pp. 225–231.
3. Imwinkelried, E. J. (2016). *Computer Source Code: A Source of the Growing Controversy Over the Reliability of Automated Forensic Techniques*. Law Review, 66(1).
4. Kumar, S. S., Navya, M., Nayak, C. S., Shetty, K., & Shetty, N. (2025). *Smart IoT System for Detecting Current Leakage in Electric Poles and Shock Prevention*. 6th International Conference on Electronics and Sustainable Communication Systems (ICESC), IEEE, pp. 1310–1315.
5. Ministry of Home Affairs / National Commission for Women (India). *Bharatiya Nagarik Suraksha Sanhita (BNSS) Zero FIR Guidelines, PWDVA 2005, and POSH Act 2013*.
