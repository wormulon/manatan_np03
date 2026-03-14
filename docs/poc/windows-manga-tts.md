# Windows Manga TTS POC

## Goal

Turn Manatan's existing manga OCR into a Windows-first read-aloud flow for visually impaired users.

Test target for this POC:

- Brave Browser
- Windows 10

The smallest useful proof of concept is:

- keep the current OCR pipeline
- add one large reader-side button to enable speech
- use the most basic Windows-compatible TTS path available

## Current Functionality Review

Manatan already has most of the hard parts needed for manga read-aloud:

1. `WebUI/src/App.tsx`
   - Wraps the app in `OCRProvider`
   - Mounts `OCRManager` globally

2. `WebUI/src/Manatan/OCRManager.tsx`
   - Detects manga reader images with `useMangaObserver`
   - Renders one `ImageOverlay` per reader image
   - Hosts Manatan reader-side UI like settings and dialogs

3. `WebUI/src/Manatan/components/ImageOverlay.tsx`
   - Fetches OCR from `/api/ocr/ocr`
   - Stores OCR results in `ocrCache`
   - Tracks OCR loading and error state per image

4. `WebUI/src/Manatan/components/TextBox.tsx`
   - Renders OCR blocks over manga pages
   - Already normalizes OCR text for display and copy workflows

5. `WebUI/src/Manatan/context/OCRContext.tsx`
   - Holds OCR cache, active page state, and persisted settings

## Recommendation

For the MVP, do not add a new Rust backend or Windows-native speech service yet.

Use the browser `speechSynthesis` API from the WebUI instead.

Why this is the lowest-cost path:

- It reuses the OCR that already exists.
- It uses the default Windows voice without shipping a new TTS engine.
- It keeps the proof of concept entirely in the reader UI.
- It is enough to validate whether "OCR + one fat TTS button" is actually useful before deeper platform work.

## Minimal Viable Changes

### 1. Add a reader-side speech helper

Create a small frontend utility that:

- checks whether speech synthesis is available
- maps the OCR language to a speech language like `ja-JP` or `en-US`
- converts OCR blocks into a single speakable page string
- picks a Windows voice if the browser exposes one

Suggested file:

- `WebUI/src/Manatan/utils/mangaTts.ts`

### 2. Add a large button in the manga reader

Create a floating control that appears only in the manga reader and:

- shows a large "read aloud" button
- toggles speech on and off
- speaks the OCR for the current visible manga page
- continues to the next visible page while enabled
- changes to a stop button while speech is active

Suggested file:

- `WebUI/src/Manatan/components/MangaTtsControls.tsx`

### 3. Mount the control from the existing OCR manager

`OCRManager` is already the right integration point because it owns:

- the observed reader images
- the OCR overlay lifecycle
- the reader-specific Manatan UI

Suggested file to modify:

- `WebUI/src/Manatan/OCRManager.tsx`

### 4. Leave Rust alone for the POC

No backend, packaging, or launcher changes are required for the first proof of concept.

That means:

- no new crate
- no Windows COM / SAPI integration
- no installer changes
- no IPC between Rust and the WebUI

## MVP Behavior

When the user opens a manga chapter:

1. OCR continues to load exactly as it does today.
2. A large floating TTS button appears.
3. When pressed, the app reads OCR text for the visible page aloud.
4. If the user changes pages while TTS is enabled, the next visible page is read.
5. Pressing the button again stops speech immediately.

## Acceptance Criteria

- The feature works in the Windows manga reader without changing the OCR backend.
- The button is large enough to be easy to target.
- Current page OCR can be read aloud with one click.
- TTS stops immediately when toggled off.
- If OCR is still loading, the UI stays enabled and reads once data is ready.

## Risks And Follow-Up Work

### Known POC limitations

- OCR block order is only heuristic at page level, so bubble order may not always sound natural.
- Web Speech voices vary by browser and Windows install.
- Chromium browsers like Brave can load voices asynchronously, so the implementation should wait for voices before the first utterance.
- Some browsers may require the first speech action to come from a user click.
- This POC reads recognized text, not image descriptions or scene context.

### Likely next steps after validation

- Persist the TTS toggle and speech rate in `OCRContext`
- Add a voice picker
- Add replay-current-page and previous-page controls
- Add a keyboard shortcut
- Improve reading order heuristics for manga bubbles
- Consider Windows-native SAPI if browser voices are not reliable enough

## Implementation Start

Phase 1 implementation can begin entirely in the WebUI with:

- `WebUI/src/Manatan/utils/mangaTts.ts`
- `WebUI/src/Manatan/components/MangaTtsControls.tsx`
- `WebUI/src/Manatan/OCRManager.tsx`
