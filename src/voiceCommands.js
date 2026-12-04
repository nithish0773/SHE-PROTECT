export const DEFAULT_LEVEL1_COMMAND = 'HELP ME';
export const DEFAULT_LEVEL2_COMMAND = 'HELP ME POLICE';

const COMMON_SINGLE_WORDS = new Set([
  'help',
  'hello',
  'hi',
  'hey',
  'ok',
  'okay',
  'yes',
  'no',
  'please',
  'sorry',
  'stop',
  'wait',
  'come',
  'go',
  'call',
  'home',
  'mom',
  'dad',
  'police',
  'alert',
  'save'
]);

/**
 * Normalize a voice command or transcript for matching and validation.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeVoicePhrase(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function containsWholePhrase(haystack, needle) {
  if (!haystack || !needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(haystack);
}

/**
 * Validate custom Level 1 and Level 2 English voice commands.
 * Single-word commands are allowed with false-trigger warnings.
 *
 * @param {string} rawLevel1
 * @param {string} rawLevel2
 */
export function validateVoiceCommands(rawLevel1, rawLevel2) {
  const errors = [];
  const warnings = [];

  const n1 = normalizeVoicePhrase(rawLevel1);
  const n2 = normalizeVoicePhrase(rawLevel2);

  if (!n1) {
    errors.push('Level 1 personal emergency command cannot be empty.');
  }
  if (!n2) {
    errors.push('Level 2 police escalation command cannot be empty.');
  }

  const asciiCheck = /^[a-z0-9\s]+$/;
  if (n1 && !asciiCheck.test(n1)) {
    errors.push('Level 1 command must use supported English letters, numbers, and spaces.');
  }
  if (n2 && !asciiCheck.test(n2)) {
    errors.push('Level 2 command must use supported English letters, numbers, and spaces.');
  }

  if (n1 && (n1.length < 2 || n1.length > 50)) {
    errors.push('Level 1 command must be between 2 and 50 characters.');
  }
  if (n2 && (n2.length < 2 || n2.length > 50)) {
    errors.push('Level 2 command must be between 2 and 50 characters.');
  }

  const words1 = n1 ? n1.split(' ') : [];
  const words2 = n2 ? n2.split(' ') : [];
  if (words1.length > 6) {
    errors.push('Level 1 command should be 6 words or fewer for reliable recognition.');
  }
  if (words2.length > 6) {
    errors.push('Level 2 command should be 6 words or fewer for reliable recognition.');
  }

  if (n1 && n2 && n1 === n2) {
    errors.push('Level 1 and Level 2 commands must be different.');
  }

  // If Level 2 is a complete sub-phrase inside Level 1, Level 2 priority would steal Level 1 triggers
  if (n1 && n2 && n1 !== n2 && containsWholePhrase(n1, n2)) {
    errors.push('Level 2 command cannot be contained inside Level 1 command (Level 2 would override Level 1).');
  }

  const isSingleWordLevel1 = words1.length === 1;
  const isSingleWordLevel2 = words2.length === 1;

  if (isSingleWordLevel1) {
    warnings.push(
      `Level 1 "${n1.toUpperCase()}" is a single-word command and may trigger accidentally in normal speech. A distinctive 2+ word phrase is recommended.`
    );
  }
  if (isSingleWordLevel2) {
    warnings.push(
      `Level 2 "${n2.toUpperCase()}" is a single-word command and may trigger accidental police escalation. A 2+ word phrase is recommended.`
    );
  }
  if (n1 && COMMON_SINGLE_WORDS.has(n1)) {
    warnings.push(`"${n1.toUpperCase()}" is a very common everyday word with high false-trigger risk.`);
  }
  if (n2 && COMMON_SINGLE_WORDS.has(n2)) {
    warnings.push(`"${n2.toUpperCase()}" is a very common everyday word with high false-trigger risk.`);
  }

  if (n1 && n2 && n1 !== n2) {
    if (containsWholePhrase(n2, n1)) {
      warnings.push(
        `Phrase overlap: "${n1.toUpperCase()}" appears inside "${n2.toUpperCase()}". Level 2 will take priority when you speak the full Level 2 phrase.`
      );
    } else if (levenshtein(n1, n2) <= 2) {
      warnings.push('Level 1 and Level 2 commands sound very similar and could be confused by speech recognition.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    normalizedLevel1: n1.toUpperCase(),
    normalizedLevel2: n2.toUpperCase(),
    isSingleWordLevel1,
    isSingleWordLevel2,
    requiresSingleWordAck: isSingleWordLevel1 || isSingleWordLevel2
  };
}

/**
 * Classify a spoken voice transcript into Level 2 (Police Escalation) or Level 1 (Personal SOS).
 * Level 2 ALWAYS takes priority over Level 1.
 *
 * @param {string} transcript
 * @param {string | { level1Command?: string, level2Command?: string, customKeywords?: string }} [config]
 * @returns {{ matched: boolean, level: 1 | 2 | null, emergencyType: string, command: string, matchedPhrase: string }}
 */
export function classifyVoiceCommand(transcript = '', config = {}) {
  const normalized = normalizeVoicePhrase(transcript);
  if (!normalized) {
    return { matched: false, level: null, emergencyType: '', command: '', matchedPhrase: '' };
  }

  let level1Raw = DEFAULT_LEVEL1_COMMAND;
  let level2Raw = DEFAULT_LEVEL2_COMMAND;
  let customKeywords = '';

  if (typeof config === 'string') {
    customKeywords = config;
  } else if (config && typeof config === 'object') {
    if (config.level1Command) level1Raw = config.level1Command;
    if (config.level2Command) level2Raw = config.level2Command;
    if (config.customKeywords) customKeywords = config.customKeywords;
  }

  const level2Phrase = normalizeVoicePhrase(level2Raw) || normalizeVoicePhrase(DEFAULT_LEVEL2_COMMAND);
  const level1Phrase = normalizeVoicePhrase(level1Raw) || normalizeVoicePhrase(DEFAULT_LEVEL1_COMMAND);

  // Level 2 always has strictly higher priority than Level 1
  if (containsWholePhrase(normalized, level2Phrase)) {
    return {
      matched: true,
      level: 2,
      emergencyType: 'High-Risk Emergency',
      command: level2Phrase.toUpperCase(),
      matchedPhrase: level2Phrase
    };
  }

  const level1Candidates = new Set([level1Phrase]);
  for (const raw of String(customKeywords || '').split(',')) {
    const clean = normalizeVoicePhrase(raw);
    if (clean && clean !== level2Phrase) {
      level1Candidates.add(clean);
    }
  }

  for (const phrase of level1Candidates) {
    if (containsWholePhrase(normalized, phrase)) {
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
