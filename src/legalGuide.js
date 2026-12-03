/**
 * Curated Legal Rights & Emergency Guidance for Women Safety (India).
 * Provides actionable awareness content for the Legal Assistance Center.
 */
export const LEGAL_RIGHTS_GUIDE = [
  {
    id: 'zero-fir',
    title: 'Right to File a Zero FIR',
    statute: 'Section 173 BNSS (formerly Section 154 CrPC)',
    summary:
      'You can file an FIR at ANY police station regardless of where the incident occurred. Police cannot refuse to register an emergency complaint based on jurisdiction.',
    steps: [
      'Visit the nearest police station or submit an online/emergency complaint.',
      'Provide a clear description of the incident, time, and location.',
      'Obtain a free copy of the registered FIR for your records.'
    ]
  },
  {
    id: 'virtual-complaint',
    title: 'Right to Privacy & Woman Officer Recording',
    statute: 'Section 173(1) & 183 BNSS',
    summary:
      'Statements in cases of sexual assault or harassment must be recorded by a woman police officer in a private, safe setting without public exposure.',
    steps: [
      'Request a female officer or support counselor to be present.',
      'Your identity must be protected in official records and media.',
      'You may attach digital evidence such as audio recordings or screenshots.'
    ]
  },
  {
    id: 'stalking-harassment',
    title: 'Protection Against Stalking & Cyber Harassment',
    statute: 'Section 78 BNS (Stalking) & IT Act Section 66E / 67',
    summary:
      'Repeated physical following, unwanted digital contact, monitoring electronic communications, or non-consensual sharing of images are punishable offenses.',
    steps: [
      'Preserve call logs, messages, screenshots, and URLs without deleting them.',
      'Report immediately via Cyber Crime Helpline (1930) or cybercrime.gov.in.',
      'Request legal assistance for restraining or protection orders.'
    ]
  },
  {
    id: 'domestic-violence',
    title: 'Protection of Women from Domestic Violence',
    statute: 'PWDVA, 2005 (Protection, Residence & Maintenance Orders)',
    summary:
      'Covers physical, emotional, verbal, sexual, and economic abuse within a household. Victims can seek immediate protection orders and safe shelter.',
    steps: [
      'Contact Women Helpline 1091 or National Commission for Women (7827170170).',
      'Connect with a verified family law advocate for a DIR (Domestic Incident Report).',
      'Request urgent magistrate protection orders and medical aid if injured.'
    ]
  },
  {
    id: 'workplace-posh',
    title: 'Workplace Sexual Harassment Protection (POSH)',
    statute: 'POSH Act, 2013',
    summary:
      'Every organization with 10+ employees must maintain an Internal Complaints Committee (ICC) to address workplace harassment confidentially within 90 days.',
    steps: [
      'Document dates, witnesses, and communications related to the incident.',
      'Submit a written complaint to the ICC or Local Complaints Committee within 3 months.',
      'Request interim relief such as transfer or remote work during inquiry.'
    ]
  }
];

export const EMERGENCY_HELPLINES = [
  { name: 'National Emergency', number: '112', description: '24/7 Police, Fire & Ambulance' },
  { name: 'Women Helpline', number: '1091', description: '24/7 Dedicated Women Safety Support' },
  { name: 'Police Control Room', number: '100', description: 'Immediate Local Police Dispatch' },
  { name: 'Cyber Crime Helpline', number: '1930', description: 'Online Harassment & Fraud Reporting' },
  { name: 'Domestic Abuse Helpline', number: '181', description: '24/7 Crisis & Counseling Support' }
];
