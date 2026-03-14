import { OcrBlock, YomitanLanguage } from '@/Manatan/types';
import { cleanPunctuation } from '@/Manatan/utils/api';
import { isNoSpaceLanguage } from '@/Manatan/utils/language';

const WINDOWS_TTS_LANG_MAP: Partial<Record<YomitanLanguage, string>> = {
    arabic: 'ar-SA',
    bulgarian: 'bg-BG',
    cantonese: 'zh-HK',
    chinese: 'zh-CN',
    czech: 'cs-CZ',
    danish: 'da-DK',
    dutch: 'nl-NL',
    english: 'en-US',
    estonian: 'et-EE',
    finnish: 'fi-FI',
    french: 'fr-FR',
    german: 'de-DE',
    greek: 'el-GR',
    hebrew: 'he-IL',
    hindi: 'hi-IN',
    hungarian: 'hu-HU',
    indonesian: 'id-ID',
    italian: 'it-IT',
    japanese: 'ja-JP',
    korean: 'ko-KR',
    norwegian: 'nb-NO',
    persian: 'fa-IR',
    polish: 'pl-PL',
    portuguese: 'pt-BR',
    romanian: 'ro-RO',
    russian: 'ru-RU',
    spanish: 'es-ES',
    swedish: 'sv-SE',
    tagalog: 'fil-PH',
    thai: 'th-TH',
    turkish: 'tr-TR',
    ukrainian: 'uk-UA',
    vietnamese: 'vi-VN',
};

const VERTICAL_LANGUAGES = new Set<YomitanLanguage>(['japanese', 'chinese', 'cantonese']);

export type MangaTtsSource = 'page' | 'hover' | null;

export interface MangaTtsPlaybackState {
    isSpeaking: boolean;
    source: MangaTtsSource;
    text: string;
}

interface MangaTtsSpeakOptions {
    text: string;
    language: YomitanLanguage;
    voiceURI?: string;
    rate?: number;
    source: Exclude<MangaTtsSource, null>;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
}

interface SpeechUtteranceOptions {
    language: YomitanLanguage;
    voiceURI?: string;
    rate?: number;
    voices?: SpeechSynthesisVoice[];
}

const IDLE_PLAYBACK_STATE: MangaTtsPlaybackState = {
    isSpeaking: false,
    source: null,
    text: '',
};

let playbackState: MangaTtsPlaybackState = IDLE_PLAYBACK_STATE;
let activeSessionId = 0;
const playbackListeners = new Set<(state: MangaTtsPlaybackState) => void>();

const emitPlaybackState = (nextState: MangaTtsPlaybackState) => {
    playbackState = nextState;
    playbackListeners.forEach((listener) => listener(nextState));
};

const isVerticalBlock = (block: OcrBlock, language: YomitanLanguage): boolean => {
    if (block.forcedOrientation) {
        return block.forcedOrientation === 'vertical';
    }

    if (!VERTICAL_LANGUAGES.has(language)) {
        return false;
    }

    return block.tightBoundingBox.height > block.tightBoundingBox.width;
};

const scoreSpeechVoice = (voice: SpeechSynthesisVoice, language: YomitanLanguage): number => {
    const preferredLang = getSpeechLanguageForYomitanLanguage(language).toLowerCase();
    const baseLang = preferredLang.split('-')[0];
    const lang = voice.lang.toLowerCase();
    const name = voice.name.toLowerCase();

    let score = 0;

    if (lang === preferredLang) {
        score += 100;
    } else if (lang.startsWith(`${baseLang}-`) || lang === baseLang) {
        score += 60;
    }

    if (name.includes('microsoft')) {
        score += 20;
    }
    if (name.includes('natural')) {
        score += 10;
    }
    if (voice.default) {
        score += 5;
    }

    return score;
};

const resolveSpeechVoice = (
    voices: SpeechSynthesisVoice[],
    language: YomitanLanguage,
    voiceURI?: string,
): SpeechSynthesisVoice | null => {
    if (voiceURI) {
        const selectedVoice = voices.find((voice) => voice.voiceURI === voiceURI);
        if (selectedVoice) {
            return selectedVoice;
        }
    }

    return pickSpeechVoice(voices, language);
};

export const isMangaTtsSupported = (): boolean => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        return false;
    }

    return /Windows/i.test(navigator.userAgent)
        && 'speechSynthesis' in window
        && typeof SpeechSynthesisUtterance !== 'undefined';
};

export const getSpeechLanguageForYomitanLanguage = (language: YomitanLanguage): string =>
    WINDOWS_TTS_LANG_MAP[language] ?? 'en-US';

export const clampMangaTtsRate = (rate: number): number => {
    if (!Number.isFinite(rate)) {
        return 1;
    }

    return Math.min(4, Math.max(0.5, rate));
};

export const getCurrentMangaTtsPlaybackState = (): MangaTtsPlaybackState => playbackState;

export const subscribeToMangaTtsPlayback = (
    listener: (state: MangaTtsPlaybackState) => void,
): (() => void) => {
    playbackListeners.add(listener);
    listener(playbackState);
    return () => {
        playbackListeners.delete(listener);
    };
};

export const waitForSpeechVoices = async (timeoutMs: number = 1500): Promise<SpeechSynthesisVoice[]> => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return [];
    }

    const existingVoices = window.speechSynthesis.getVoices();
    if (existingVoices.length) {
        return existingVoices;
    }

    return new Promise((resolve) => {
        let settled = false;

        const finish = (voices: SpeechSynthesisVoice[]) => {
            if (settled) {
                return;
            }

            settled = true;
            window.clearTimeout(timeoutId);
            window.speechSynthesis.removeEventListener('voiceschanged', handleVoicesChanged);
            resolve(voices);
        };

        const handleVoicesChanged = () => {
            const voices = window.speechSynthesis.getVoices();
            if (voices.length) {
                finish(voices);
            }
        };

        const timeoutId = window.setTimeout(() => {
            finish(window.speechSynthesis.getVoices());
        }, timeoutMs);

        window.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);
        handleVoicesChanged();
    });
};

export const pickSpeechVoice = (
    voices: SpeechSynthesisVoice[],
    language: YomitanLanguage,
): SpeechSynthesisVoice | null =>
    voices
        .map((voice) => ({ voice, score: scoreSpeechVoice(voice, language) }))
        .sort((a, b) => b.score - a.score)[0]?.voice ?? null;

export const sortSpeechVoices = (
    voices: SpeechSynthesisVoice[],
    language: YomitanLanguage,
): SpeechSynthesisVoice[] =>
    [...voices].sort((a, b) => {
        const scoreDiff = scoreSpeechVoice(b, language) - scoreSpeechVoice(a, language);
        if (scoreDiff !== 0) {
            return scoreDiff;
        }

        return a.name.localeCompare(b.name);
    });

export const getSpeechVoiceLabel = (voice: SpeechSynthesisVoice): string =>
    `${voice.name} (${voice.lang})${voice.default ? ' - default' : ''}`;

export const sortOcrBlocksForSpeech = (
    blocks: OcrBlock[],
    language: YomitanLanguage,
): OcrBlock[] => [...blocks].sort((a, b) => {
    const aVertical = isVerticalBlock(a, language);
    const bVertical = isVerticalBlock(b, language);
    const preferVertical = aVertical || bVertical;

    if (preferVertical) {
        const aRightEdge = a.tightBoundingBox.x + a.tightBoundingBox.width;
        const bRightEdge = b.tightBoundingBox.x + b.tightBoundingBox.width;
        if (Math.abs(aRightEdge - bRightEdge) > 0.04) {
            return bRightEdge - aRightEdge;
        }

        return a.tightBoundingBox.y - b.tightBoundingBox.y;
    }

    if (Math.abs(a.tightBoundingBox.y - b.tightBoundingBox.y) > 0.04) {
        return a.tightBoundingBox.y - b.tightBoundingBox.y;
    }

    return a.tightBoundingBox.x - b.tightBoundingBox.x;
});

export const normalizeSpeechText = (
    text: string,
    language: YomitanLanguage,
): string => {
    const preserveSpaces = !isNoSpaceLanguage(language);

    return cleanPunctuation(text, preserveSpaces)
        .replace(/[\u200B\u000b\f\r\n]+/g, preserveSpaces ? ' ' : '')
        .replace(/\s{2,}/g, ' ')
        .trim();
};

export const buildSpeechTextFromBlocks = (
    blocks: OcrBlock[],
    language: YomitanLanguage,
): string =>
    sortOcrBlocksForSpeech(blocks, language)
        .map((block) => normalizeSpeechText(block.text, language))
        .filter(Boolean)
        .join('\n\n');

export const createSpeechUtterance = (
    text: string,
    options: SpeechUtteranceOptions,
): SpeechSynthesisUtterance => {
    const utterance = new SpeechSynthesisUtterance(text);
    const preferredLang = getSpeechLanguageForYomitanLanguage(options.language);
    const voices = options.voices?.length
        ? options.voices
        : (typeof window !== 'undefined' && 'speechSynthesis' in window
            ? window.speechSynthesis.getVoices()
            : []);

    utterance.lang = preferredLang;
    utterance.rate = clampMangaTtsRate(options.rate ?? 1);
    utterance.volume = 1;

    const matchingVoice = resolveSpeechVoice(voices, options.language, options.voiceURI);
    if (matchingVoice) {
        utterance.voice = matchingVoice;
    }

    return utterance;
};

export const createPageSpeechUtterance = (
    text: string,
    language: YomitanLanguage,
    voices: SpeechSynthesisVoice[] = [],
    voiceURI?: string,
    rate?: number,
): SpeechSynthesisUtterance =>
    createSpeechUtterance(text, { language, voices, voiceURI, rate });

export const stopMangaTts = (): void => {
    activeSessionId += 1;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
    }

    emitPlaybackState(IDLE_PLAYBACK_STATE);
};

export const speakMangaTts = async ({
    text,
    language,
    voiceURI,
    rate,
    source,
    onStart,
    onEnd,
    onError,
}: MangaTtsSpeakOptions): Promise<boolean> => {
    if (!isMangaTtsSupported()) {
        return false;
    }

    const normalizedText = normalizeSpeechText(text, language);
    if (!normalizedText) {
        return false;
    }

    stopMangaTts();

    const sessionId = activeSessionId + 1;
    activeSessionId = sessionId;

    const voices = await waitForSpeechVoices();
    if (activeSessionId !== sessionId) {
        return false;
    }

    const utterance = createSpeechUtterance(normalizedText, {
        language,
        voiceURI,
        rate,
        voices,
    });

    utterance.onstart = () => {
        if (activeSessionId !== sessionId) {
            return;
        }

        emitPlaybackState({
            isSpeaking: true,
            source,
            text: normalizedText,
        });
        onStart?.();
    };

    utterance.onend = () => {
        if (activeSessionId !== sessionId) {
            return;
        }

        emitPlaybackState(IDLE_PLAYBACK_STATE);
        onEnd?.();
    };

    utterance.onerror = () => {
        if (activeSessionId !== sessionId) {
            return;
        }

        emitPlaybackState(IDLE_PLAYBACK_STATE);
        onError?.();
    };

    try {
        window.speechSynthesis.speak(utterance);
        return true;
    } catch (error) {
        if (activeSessionId === sessionId) {
            emitPlaybackState(IDLE_PLAYBACK_STATE);
        }
        onError?.();
        return false;
    }
};
