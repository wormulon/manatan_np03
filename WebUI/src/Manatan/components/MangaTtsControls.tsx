import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RecordVoiceOverOutlinedIcon from '@mui/icons-material/RecordVoiceOverOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import { useLocation } from 'react-router-dom';
import { useOCR } from '@/Manatan/context/OCRContext';
import {
    buildSpeechTextFromBlocks,
    clampMangaTtsRate,
    getCurrentMangaTtsPlaybackState,
    getSpeechVoiceLabel,
    isMangaTtsSupported,
    sortSpeechVoices,
    speakMangaTts,
    stopMangaTts,
    subscribeToMangaTtsPlayback,
    waitForSpeechVoices,
} from '@/Manatan/utils/mangaTts';
import { makeToast } from '@/base/utils/Toast';

type VisibleImageCandidate = {
    image: HTMLImageElement;
    visibleArea: number;
    top: number;
    left: number;
};

const getVisibleArea = (rect: DOMRect): number => {
    const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));

    return visibleWidth * visibleHeight;
};

const getBestVisibleImage = (
    images: HTMLImageElement[],
    activeImageSrc: string | null,
): HTMLImageElement | null => {
    if (!images.length) {
        return null;
    }

    const candidates: VisibleImageCandidate[] = images
        .filter((image) => image.isConnected && image.offsetParent !== null)
        .map((image) => {
            const rect = image.getBoundingClientRect();
            return {
                image,
                visibleArea: getVisibleArea(rect),
                top: rect.top,
                left: rect.left,
            };
        })
        .filter((candidate) => candidate.visibleArea > 0);

    if (!candidates.length) {
        return images.find((image) => image.src === activeImageSrc) ?? images[0] ?? null;
    }

    if (activeImageSrc) {
        const activeCandidate = candidates.find((candidate) => candidate.image.src === activeImageSrc);
        if (activeCandidate) {
            return activeCandidate.image;
        }
    }

    candidates.sort((a, b) => {
        if (Math.abs(b.visibleArea - a.visibleArea) > 500) {
            return b.visibleArea - a.visibleArea;
        }

        if (Math.abs(a.top - b.top) > 5) {
            return a.top - b.top;
        }

        return a.left - b.left;
    });

    return candidates[0]?.image ?? null;
};

const sharedCardStyle: React.CSSProperties = {
    borderRadius: 16,
    background: 'rgba(10, 14, 22, 0.92)',
    color: '#ffffff',
    boxShadow: '0 12px 30px rgba(0, 0, 0, 0.32)',
};

const sharedButtonStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    width: '100%',
    padding: '14px 18px',
    borderRadius: 18,
    border: '2px solid rgba(255, 255, 255, 0.18)',
    color: '#ffffff',
    cursor: 'pointer',
    fontWeight: 800,
    letterSpacing: '0.01em',
    boxShadow: '0 18px 36px rgba(0, 0, 0, 0.45)',
};

export const MangaTtsControls: React.FC<{ images: HTMLImageElement[] }> = ({ images }) => {
    const location = useLocation();
    const {
        activeImageSrc,
        ocrCache,
        ocrStatusMap,
        settings,
        setSettings,
    } = useOCR();

    const [viewportVersion, setViewportVersion] = useState(0);
    const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
    const [playbackState, setPlaybackState] = useState(getCurrentMangaTtsPlaybackState());

    const lastSpokenImageRef = useRef<string | null>(null);

    const isReaderRoute = /^\/manga\/\d+\/chapter\//.test(location.pathname);
    const isSupported = isMangaTtsSupported();
    const isPageReadEnabled = settings.mangaTtsEnabled;
    const isHoverReadEnabled = settings.mangaHoverTtsEnabled;
    const currentRate = clampMangaTtsRate(settings.mangaTtsRate);

    useEffect(() => subscribeToMangaTtsPlayback(setPlaybackState), []);

    useEffect(() => {
        if (!isReaderRoute) {
            return undefined;
        }

        let frame = 0;
        const queueViewportUpdate = () => {
            if (frame) {
                return;
            }

            frame = window.requestAnimationFrame(() => {
                frame = 0;
                setViewportVersion((prev) => prev + 1);
            });
        };

        window.addEventListener('scroll', queueViewportUpdate, { capture: true, passive: true });
        window.addEventListener('resize', queueViewportUpdate, { passive: true });

        return () => {
            window.removeEventListener('scroll', queueViewportUpdate, true);
            window.removeEventListener('resize', queueViewportUpdate);
            if (frame) {
                window.cancelAnimationFrame(frame);
            }
        };
    }, [isReaderRoute]);

    useEffect(() => {
        if (!isReaderRoute || !isSupported) {
            return undefined;
        }

        let isMounted = true;

        const syncVoices = (nextVoices: SpeechSynthesisVoice[]) => {
            if (isMounted) {
                setVoices(nextVoices);
            }
        };

        void waitForSpeechVoices().then(syncVoices);

        const handleVoicesChanged = () => {
            syncVoices(window.speechSynthesis.getVoices());
        };

        window.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);

        return () => {
            isMounted = false;
            window.speechSynthesis.removeEventListener('voiceschanged', handleVoicesChanged);
        };
    }, [isReaderRoute, isSupported]);

    useEffect(() => {
        if (!settings.mangaTtsVoiceURI || !voices.length) {
            return;
        }

        if (!voices.some((voice) => voice.voiceURI === settings.mangaTtsVoiceURI)) {
            setSettings((prev) => ({ ...prev, mangaTtsVoiceURI: '' }));
        }
    }, [settings.mangaTtsVoiceURI, setSettings, voices]);

    const stopSpeech = useCallback(() => {
        stopMangaTts();
    }, []);

    useEffect(() => () => stopSpeech(), [stopSpeech]);

    useEffect(() => {
        if (!isReaderRoute || !isSupported) {
            return undefined;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                stopSpeech();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [isReaderRoute, isSupported, stopSpeech]);

    useEffect(() => {
        if (isReaderRoute) {
            return;
        }

        lastSpokenImageRef.current = null;
        stopSpeech();
    }, [isReaderRoute, stopSpeech]);

    useEffect(() => {
        if (isPageReadEnabled) {
            return;
        }

        lastSpokenImageRef.current = null;
        if (playbackState.source === 'page') {
            stopSpeech();
        }
    }, [isPageReadEnabled, playbackState.source, stopSpeech]);

    const currentImage = useMemo(
        () => getBestVisibleImage(images, activeImageSrc),
        [activeImageSrc, images, viewportVersion],
    );

    const currentImageSrc = currentImage?.src ?? null;
    const currentBlocks = useMemo(
        () => (currentImageSrc ? ocrCache.get(currentImageSrc) ?? [] : []),
        [currentImageSrc, ocrCache],
    );
    const currentStatus = currentImageSrc
        ? (ocrCache.has(currentImageSrc) ? 'success' : (ocrStatusMap.get(currentImageSrc) ?? 'idle'))
        : 'idle';
    const speechText = useMemo(
        () => buildSpeechTextFromBlocks(currentBlocks, settings.yomitanLanguage),
        [currentBlocks, settings.yomitanLanguage],
    );
    const sortedVoices = useMemo(
        () => sortSpeechVoices(voices, settings.yomitanLanguage),
        [settings.yomitanLanguage, voices],
    );

    const speakCurrentPage = useCallback(async (pageText: string, imageSrc: string) => {
        const started = await speakMangaTts({
            text: pageText,
            language: settings.yomitanLanguage,
            voiceURI: settings.mangaTtsVoiceURI,
            rate: settings.mangaTtsRate,
            source: 'page',
            onError: () => {
                setSettings((prev) => ({ ...prev, mangaTtsEnabled: false }));
                makeToast('Reader TTS could not start.', 'error');
            },
        });

        if (!started) {
            return;
        }

        lastSpokenImageRef.current = imageSrc;
    }, [setSettings, settings.mangaTtsRate, settings.mangaTtsVoiceURI, settings.yomitanLanguage]);

    useEffect(() => {
        if (!isPageReadEnabled || !currentImageSrc || !speechText) {
            return;
        }

        if (lastSpokenImageRef.current === currentImageSrc) {
            return;
        }

        void speakCurrentPage(speechText, currentImageSrc);
    }, [currentImageSrc, isPageReadEnabled, speakCurrentPage, speechText]);

    const togglePageTts = useCallback(() => {
        if (!isPageReadEnabled) {
            if (!isSupported) {
                makeToast('Windows speech synthesis is not available in this browser.', 'warning');
                return;
            }

            lastSpokenImageRef.current = null;
            setSettings((prev) => ({ ...prev, mangaTtsEnabled: true }));
            return;
        }

        lastSpokenImageRef.current = null;
        if (playbackState.source === 'page') {
            stopSpeech();
        }
        setSettings((prev) => ({ ...prev, mangaTtsEnabled: false }));
    }, [isPageReadEnabled, isSupported, playbackState.source, setSettings, stopSpeech]);

    const toggleHoverTts = useCallback(() => {
        if (!isSupported) {
            makeToast('Windows speech synthesis is not available in this browser.', 'warning');
            return;
        }

        if (isHoverReadEnabled && playbackState.source === 'hover') {
            stopSpeech();
        }

        setSettings((prev) => ({ ...prev, mangaHoverTtsEnabled: !prev.mangaHoverTtsEnabled }));
    }, [isHoverReadEnabled, isSupported, playbackState.source, setSettings, stopSpeech]);

    const helperText = (() => {
        if (!currentImageSrc) {
            return 'Open a manga page to use reader TTS.';
        }

        if (playbackState.isSpeaking && playbackState.source === 'hover') {
            return 'Reading the hovered text box. Press Esc to stop.';
        }

        if (playbackState.isSpeaking && playbackState.source === 'page') {
            return 'Reading the visible page aloud. Press Esc to stop.';
        }

        if (currentStatus === 'loading' && isPageReadEnabled) {
            return 'OCR is loading. Page speech will start once this page is ready.';
        }

        if (currentStatus === 'error' && isPageReadEnabled) {
            return 'OCR failed on this page, so there is nothing to read yet.';
        }

        if (!speechText && isPageReadEnabled) {
            return 'No OCR text was found on the visible page.';
        }

        if (isHoverReadEnabled) {
            return 'Hover over a confirmed text box to hear it. Press Esc to stop speech.';
        }

        if (isPageReadEnabled) {
            return 'Page read-aloud is armed. Move pages to continue listening.';
        }

        return 'Choose a voice and speed, then read the whole page or hover individual boxes.';
    })();

    if (!isReaderRoute || !isSupported) {
        return null;
    }

    return createPortal(
        <div
            style={{
                position: 'fixed',
                right: 24,
                bottom: 24,
                zIndex: 10001,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 10,
                width: 'min(320px, calc(100vw - 32px))',
                pointerEvents: 'auto',
            }}
        >
            <div
                style={{
                    ...sharedCardStyle,
                    padding: '14px 14px 12px',
                }}
            >
                <label
                    htmlFor="manatan-manga-tts-voice"
                    style={{
                        display: 'block',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                        opacity: 0.8,
                        marginBottom: 6,
                    }}
                >
                    Voice
                </label>
                <select
                    id="manatan-manga-tts-voice"
                    value={settings.mangaTtsVoiceURI || '__auto__'}
                    onChange={(event) => {
                        const nextValue = event.target.value === '__auto__' ? '' : event.target.value;
                        setSettings((prev) => ({ ...prev, mangaTtsVoiceURI: nextValue }));
                    }}
                    style={{
                        width: '100%',
                        marginBottom: 12,
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: '1px solid rgba(15, 23, 42, 0.28)',
                        background: '#f8fafc',
                        color: '#0f172a',
                        fontSize: '0.95rem',
                        fontWeight: 700,
                        colorScheme: 'light',
                        boxShadow: 'inset 0 1px 1px rgba(255, 255, 255, 0.7)',
                    }}
                >
                    <option value="__auto__" style={{ background: '#f8fafc', color: '#0f172a' }}>
                        Auto (Recommended)
                    </option>
                    {sortedVoices.map((voice) => (
                        <option
                            key={voice.voiceURI}
                            value={voice.voiceURI}
                            style={{ background: '#f8fafc', color: '#0f172a' }}
                        >
                            {getSpeechVoiceLabel(voice)}
                        </option>
                    ))}
                </select>
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        marginBottom: 6,
                        fontSize: '0.9rem',
                        fontWeight: 600,
                    }}
                >
                    <span>Speed</span>
                    <span>{currentRate.toFixed(2)}x</span>
                </div>
                <input
                    type="range"
                    min="0.5"
                    max="4"
                    step="0.05"
                    value={currentRate}
                    onChange={(event) => {
                        const nextRate = clampMangaTtsRate(Number(event.target.value));
                        setSettings((prev) => ({ ...prev, mangaTtsRate: nextRate }));
                    }}
                    style={{
                        width: '100%',
                        accentColor: '#63a4ff',
                    }}
                />
            </div>

            <button
                type="button"
                onClick={togglePageTts}
                aria-pressed={isPageReadEnabled}
                style={{
                    ...sharedButtonStyle,
                    minHeight: 72,
                    background: isPageReadEnabled
                        ? 'linear-gradient(135deg, rgba(126, 31, 31, 0.98), rgba(180, 49, 49, 0.98))'
                        : 'linear-gradient(135deg, rgba(14, 28, 55, 0.98), rgba(31, 70, 133, 0.98))',
                    fontSize: '1.05rem',
                }}
            >
                {isPageReadEnabled ? <StopCircleOutlinedIcon fontSize="large" /> : <RecordVoiceOverOutlinedIcon fontSize="large" />}
                <span>{isPageReadEnabled ? 'Stop Reader TTS' : 'Read Page Aloud'}</span>
            </button>

            <button
                type="button"
                onClick={toggleHoverTts}
                aria-pressed={isHoverReadEnabled}
                style={{
                    ...sharedButtonStyle,
                    minHeight: 60,
                    background: isHoverReadEnabled
                        ? 'linear-gradient(135deg, rgba(18, 96, 77, 0.98), rgba(39, 149, 120, 0.98))'
                        : 'linear-gradient(135deg, rgba(46, 51, 61, 0.98), rgba(74, 81, 94, 0.98))',
                    fontSize: '0.98rem',
                }}
            >
                <span>{isHoverReadEnabled ? 'Disable Hover Box TTS' : 'Enable Hover Box TTS'}</span>
            </button>

            <div
                aria-live="polite"
                style={{
                    ...sharedCardStyle,
                    padding: '10px 12px',
                    color: 'rgba(255, 255, 255, 0.88)',
                    fontSize: '0.9rem',
                    lineHeight: 1.4,
                }}
            >
                {helperText}
            </div>
        </div>,
        document.body,
    );
};
