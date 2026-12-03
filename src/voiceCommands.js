/**
 * Classify a spoken voice transcript into Level 2 (High-Risk) or Level 1 (Normal) SOS commands.
 * Level 2 ("HELP ME POLICE") always takes priority over Level 1 ("HELP ME" and custom phrases).
 *
 * @param {string} transcript
 * @param {string} [customKeywords]
 * @returns {{ matched: boolean, level: 1 | 2 | null, emergencyType: string, command: string, matchedPhrase: string }}
 */
export function classifyVoiceCommand(transcript = '', customKeywords = '') {
  const normalized = String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return { matched: false, level: null, emergencyType: '', command: '', matchedPhrase: '' };
  }

  // Level 2: High-Risk Emergency ("HELP ME POLICE") has strictly higher priority than Level 1
  if (/(^|\s)help me police(\s|$)/.test(normalized)) {
    return {
      matched: true,
      level: 2,
      emergencyType: 'High-Risk Emergency',
      command: 'HELP ME POLICE',
      matchedPhrase: 'help me police'
    };
  }

  const level1Phrases = new Set(['help me']);
  for (const raw of String(customKeywords || '').split(',')) {
    const clean = raw
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean && clean !== 'help me police') {
      level1Phrases.add(clean);
    }
  }

  for (const phrase of level1Phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|\\s)${escaped}(\\s|$)`);
    if (regex.test(normalized)) {
      return {
        matched: true,
        level: 1,
        emergencyType: 'Normal Emergency',
        command: phrase.toUpperCase(),
        matchedPhrase: phrase
      };
    }
  }

  return { matched: false, level: null, emergencyType: '', command: '', matchedPhrase: '' };
}
