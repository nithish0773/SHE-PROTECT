package com.protecther.sheprotect;

import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Pattern;

public class VoiceCommandClassifier {
    public static final class MatchResult {
        public final boolean matched;
        public final int level;
        public final String emergencyType;
        public final String command;
        public final String matchedPhrase;

        public MatchResult(boolean matched, int level, String emergencyType, String command, String matchedPhrase) {
            this.matched = matched;
            this.level = level;
            this.emergencyType = emergencyType;
            this.command = command;
            this.matchedPhrase = matchedPhrase;
        }
    }

    public static String normalizePhrase(String raw) {
        if (raw == null) return "";
        return raw
            .toLowerCase()
            .replaceAll("[^\\p{L}\\p{N}\\s]", " ")
            .replaceAll("\\s+", " ")
            .trim();
    }

    public static boolean containsWholePhrase(String normalizedText, String normalizedNeedle) {
        if (normalizedText == null || normalizedText.isEmpty() || normalizedNeedle == null || normalizedNeedle.isEmpty()) {
            return false;
        }
        String regex = "(^|\\s)" + Pattern.quote(normalizedNeedle) + "(\\s|$)";
        return Pattern.compile(regex).matcher(normalizedText).find();
    }

    public static MatchResult classify(String transcript, CommandConfigStore config) {
        String l1 = config != null ? config.getLevel1Command() : CommandConfigStore.DEFAULT_LEVEL1;
        String l2 = config != null ? config.getLevel2Command() : CommandConfigStore.DEFAULT_LEVEL2;
        String custom = config != null ? config.getCustomKeywords() : "";
        return classify(transcript, l1, l2, custom);
    }

    public static MatchResult classify(String transcript, String level1Command, String level2Command, String customKeywords) {
        String normalized = normalizePhrase(transcript);
        if (normalized.isEmpty()) {
            return new MatchResult(false, 0, "", "", "");
        }

        String l2Phrase = normalizePhrase(level2Command);
        if (l2Phrase.isEmpty()) {
            l2Phrase = normalizePhrase(CommandConfigStore.DEFAULT_LEVEL2);
        }

        String l1Phrase = normalizePhrase(level1Command);
        if (l1Phrase.isEmpty()) {
            l1Phrase = normalizePhrase(CommandConfigStore.DEFAULT_LEVEL1);
        }

        // Level 2 always takes strictly higher priority than Level 1
        if (containsWholePhrase(normalized, l2Phrase)) {
            return new MatchResult(true, 2, "High-Risk Emergency", l2Phrase.toUpperCase(), l2Phrase);
        }

        Set<String> level1Candidates = new LinkedHashSet<>();
        level1Candidates.add(l1Phrase);
        if (customKeywords != null && !customKeywords.trim().isEmpty()) {
            for (String raw : customKeywords.split(",")) {
                String clean = normalizePhrase(raw);
                if (!clean.isEmpty() && !clean.equals(l2Phrase)) {
                    level1Candidates.add(clean);
                }
            }
        }

        for (String phrase : level1Candidates) {
            if (containsWholePhrase(normalized, phrase)) {
                return new MatchResult(true, 1, "Normal Emergency", phrase.toUpperCase(), phrase);
            }
        }

        return new MatchResult(false, 0, "", "", "");
    }
}
