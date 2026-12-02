/*
 * Taylor-Made Reading for Word – task pane.
 * © Mr Taylor
 *
 * How it works
 * ------------
 * Unlike a webpage, changes in Word are made to the document itself. To make
 * them reversible, the first time a student changes anything we record each
 * paragraph's ORIGINAL size, font, line spacing, space after and letter
 * spacing. Every change is then worked out from those originals (never piled
 * on top of earlier changes), and Reset writes the originals back.
 *
 * The record is saved inside the document (Office document settings), so
 * Reset still works after the document is closed and opened again. It holds
 * formatting numbers and a short fingerprint of each paragraph's text – not
 * the text itself.
 *
 * Read aloud uses voices installed on this computer only (Web Speech API,
 * `localService` voices), so document text is never sent online.
 */
'use strict';

// -----------------------------------------------------------------------------
// Options
// -----------------------------------------------------------------------------
const DEFAULT_SETTINGS = Object.freeze({
  textScale: 1,
  lineSpacing: 'original',
  letterSpacing: 'original',
  font: 'original'
});

const DEFAULT_PREFS = Object.freeze({
  remember: true,
  settings: { ...DEFAULT_SETTINGS },
  highlightColour: 'yellow',
  readingRate: 1,
  voiceURI: ''
});

const SIZE_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];

// Word's API gives line spacing in points, where 12 = single spacing.
const LINE_SPACING = {
  wider: { lineSpacing: 18, spaceAfter: 10 }, // 1.5 lines
  widest: { lineSpacing: 24, spaceAfter: 16 } // double
};

// Letter spacing in points (desktop Word only).
const LETTER_SPACING = { wider: 1, widest: 2 };

const FONTS = { arial: 'Arial', verdana: 'Verdana', comic: 'Comic Sans MS' };

// Word's own highlighter colours, so highlights look the same on every device.
const HIGHLIGHTS = { yellow: '#FFFF00', green: '#00FF00', blue: '#00FFFF', pink: '#FF00FF' };

const DOC_KEY = 'taylorMadeReading'; // document setting holding settings + record
const PREFS_KEY = 'taylorMadeReading.prefs'; // this computer only
const WORD_MARKS = [' ', '\t'];
const MAX_WORDS = 6000;

// -----------------------------------------------------------------------------
// Page elements
// -----------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const ui = {
  docControls: $('doc-controls'),
  sizeDown: $('size-down'),
  sizeUp: $('size-up'),
  sizeValue: $('size-value'),
  letterGroup: $('letter-group'),
  hlSelection: $('hl-selection'),
  hlParagraph: $('hl-paragraph'),
  hlClear: $('hl-clear'),
  readSelection: $('read-selection'),
  readParagraph: $('read-paragraph'),
  readFromHere: $('read-from-here'),
  readingBar: $('reading-bar'),
  readPause: $('read-pause'),
  readStop: $('read-stop'),
  voice: $('voice'),
  remember: $('remember'),
  reset: $('reset'),
  status: $('status'),
  notice: $('page-notice'),
  noticeTitle: $('notice-title'),
  noticeText: $('notice-text'),
  savedBanner: $('saved-banner'),
  savedUse: $('saved-use'),
  savedDismiss: $('saved-dismiss')
};

let prefs = clone(DEFAULT_PREFS);
let settings = { ...DEFAULT_SETTINGS };
let queue = Promise.resolve(); // document changes run one at a time, in order
let statusTimer = null;
let clearAllArmed = false;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sameSettings(a, b) {
  return Object.keys(DEFAULT_SETTINGS).every((key) => a[key] === b[key]);
}

// What this copy of Word supports.
const supports = {
  letterSpacing: () => Office.context.requirements.isSetSupported('WordApiDesktop', '1.3'),
  markWords: () => Office.context.requirements.isSetSupported('WordApi', '1.8')
};

// -----------------------------------------------------------------------------
// Saving: preferences on this computer, record inside the document
// -----------------------------------------------------------------------------
function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    prefs = { ...clone(DEFAULT_PREFS), ...saved, settings: { ...DEFAULT_SETTINGS, ...(saved.settings || {}) } };
  } catch {
    prefs = clone(DEFAULT_PREFS);
  }
}

function savePrefs() {
  const toSave = prefs.remember
    ? { ...prefs, settings: { ...settings } }
    : { ...clone(DEFAULT_PREFS), remember: false }; // keep nothing else
  prefs.settings = toSave.settings;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(toSave));
  } catch {
    // Storage blocked (some school policies): settings just won't be remembered.
  }
}

function readDocState() {
  const state = Office.context.document.settings.get(DOC_KEY);
  return state && state.v === 1 ? state : null;
}

function writeDocState(state) {
  const store = Office.context.document.settings;
  if (state) store.set(DOC_KEY, state);
  else store.remove(DOC_KEY);
  return new Promise((resolve) => store.saveAsync(() => resolve()));
}

// Short fingerprint of a paragraph's text, to recognise it again later.
function fingerprint(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const roundHalf = (n) => Math.round(n * 2) / 2; // Word uses half-point sizes

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v !== null && v !== undefined) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  let bestCount = 0;
  for (const [v, c] of counts) if (c > bestCount) [best, bestCount] = [v, c];
  return best;
}

// -----------------------------------------------------------------------------
// Changing the document
// -----------------------------------------------------------------------------
/*
 * Match the saved record to the paragraphs in the document now.
 * - Same number of paragraphs: match one to one.
 * - Otherwise: match by text fingerprint. Paragraphs we have never seen (for
 *   example typed after the change) are recorded now; any size they have was
 *   inherited from the changed text, so we divide by the current scale.
 */
function alignRecord(saved, items, previous, canSpace) {
  const scale = previous.textScale || 1;
  const fresh = (p) => {
    const entry = {
      h: fingerprint(p.text),
      s: p.font.size ? p.font.size / scale : null,
      n: previous.font === 'original' ? p.font.name : null,
      ls: previous.lineSpacing === 'original' ? p.lineSpacing : null,
      sa: previous.lineSpacing === 'original' ? p.spaceAfter : null,
      cs: canSpace && previous.letterSpacing === 'original' ? p.font.spacing : null
    };
    // Mixed sizes or fonts in one paragraph: record each word separately.
    if (entry.s === null || (previous.font === 'original' && entry.n === null)) entry.needRuns = true;
    return entry;
  };

  let record;
  if (!saved || !saved.length) {
    record = items.map(fresh);
  } else if (saved.length === items.length) {
    record = saved.map((entry) => ({ ...entry }));
  } else {
    const byText = new Map();
    for (const entry of saved) {
      if (!byText.has(entry.h)) byText.set(entry.h, []);
      byText.get(entry.h).push(entry);
    }
    record = items.map((p) => {
      const match = byText.get(fingerprint(p.text));
      return match && match.length ? { ...match.shift() } : fresh(p);
    });
  }

  // Fill gaps (e.g. new paragraphs while a different font was on) with the
  // most common original values in the document.
  const common = {
    n: mostCommon(record.map((e) => e.n)),
    ls: mostCommon(record.map((e) => e.ls)),
    sa: mostCommon(record.map((e) => e.sa)),
    cs: mostCommon(record.map((e) => e.cs))
  };
  for (const entry of record) {
    for (const key of ['n', 'ls', 'sa', 'cs']) {
      if ((entry[key] === null || entry[key] === undefined) && !(key === 'n' && entry.r)) entry[key] = common[key];
    }
  }
  return record;
}

async function applyToDocument(target) {
  const canSpace = supports.letterSpacing();
  await Word.run(async (context) => {
    const paragraphs = context.document.body.paragraphs;
    const fields = ['text', 'lineSpacing', 'spaceAfter', 'font/name', 'font/size'];
    if (canSpace) fields.push('font/spacing');
    paragraphs.load(fields.map((f) => `items/${f}`).join(','));
    await context.sync();

    const state = readDocState();
    const previous = state ? state.settings : DEFAULT_SETTINGS;
    const items = paragraphs.items;
    const record = alignRecord(state && state.record, items, previous, canSpace);

    // First look: record word-by-word details for mixed paragraphs.
    const toRecord = [];
    record.forEach((entry, i) => {
      if (!entry.needRuns) return;
      const words = items[i].getTextRanges(WORD_MARKS, false);
      words.load('items/font/name,items/font/size');
      toRecord.push([entry, words]);
    });
    if (toRecord.length) await context.sync();
    const scaleBefore = previous.textScale || 1;
    for (const [entry, words] of toRecord) {
      entry.r = words.items.map((w) => [
        w.font.size ? w.font.size / scaleBefore : null,
        previous.font === 'original' ? w.font.name : null
      ]);
      if (entry.s === null) entry.s = mostCommon(entry.r.map((r) => r[0]));
      delete entry.needRuns;
    }

    // Apply the new look, worked out from the originals.
    const scale = target.textScale;
    const fontName = FONTS[target.font] || null;
    const line = LINE_SPACING[target.lineSpacing];
    const wordLevel = [];
    items.forEach((p, i) => {
      const o = record[i];
      if (o.r) {
        const words = p.getTextRanges(WORD_MARKS, false);
        words.load('items');
        wordLevel.push([o, words, p]);
      } else {
        if (o.s) p.font.size = roundHalf(o.s * scale);
        if (fontName) p.font.name = fontName;
        else if (o.n) p.font.name = o.n;
      }
      if (line) {
        p.lineSpacing = line.lineSpacing;
        p.spaceAfter = line.spaceAfter;
      } else {
        if (o.ls) p.lineSpacing = o.ls;
        if (o.sa !== null && o.sa !== undefined) p.spaceAfter = o.sa;
      }
      if (canSpace) {
        const spacing = LETTER_SPACING[target.letterSpacing];
        if (spacing !== undefined) p.font.spacing = spacing;
        else if (o.cs !== null && o.cs !== undefined) p.font.spacing = o.cs;
      }
    });
    if (wordLevel.length) await context.sync();
    for (const [o, words, p] of wordLevel) {
      if (words.items.length === o.r.length) {
        words.items.forEach((w, k) => {
          const [size, name] = o.r[k];
          if (size) w.font.size = roundHalf(size * scale);
          if (fontName) w.font.name = fontName;
          else if (name) w.font.name = name;
        });
      } else {
        // The paragraph's words have changed since we recorded them.
        if (o.s) p.font.size = roundHalf(o.s * scale);
        if (fontName) p.font.name = fontName;
      }
    }
    await context.sync();

    const backToOriginal = sameSettings(target, DEFAULT_SETTINGS);
    await writeDocState(backToOriginal ? null : { v: 1, settings: { ...target }, record });
  });
}

// Queue document changes so quick clicks are applied in order.
function enqueue(task) {
  queue = queue.then(task).catch((error) => {
    console.warn('Taylor-Made Reading:', error);
    say(friendlyError(error));
  });
  return queue;
}

function friendlyError(error) {
  const code = error && (error.code || (error.debugInfo && error.debugInfo.code));
  if (code === 'AccessDenied' || /read-only|readonly|protected/i.test(String(error && error.message))) {
    return 'This document can’t be changed. It may be read-only: choose Edit Document or save your own copy first.';
  }
  return 'Something went wrong. Try again, or click in the document first.';
}

function update(changes, message) {
  settings = { ...settings, ...changes };
  render();
  enqueue(async () => {
    await applyToDocument(settings);
    ui.savedBanner.hidden = true;
    if (prefs.remember) savePrefs();
    if (message) say(message);
  });
}

function changeSize(direction) {
  const index = nearestStep(settings.textScale) + direction;
  if (index < 0 || index >= SIZE_STEPS.length) return;
  update({ textScale: SIZE_STEPS[index] });
}

function resetDocument() {
  stopReading();
  settings = { ...DEFAULT_SETTINGS };
  render();
  enqueue(async () => {
    await applyToDocument(settings);
    if (prefs.remember) savePrefs();
    say('The document’s size, spacing and font are back to how they were. Highlights are kept.');
  });
}

// -----------------------------------------------------------------------------
// Highlighting (normal Word highlighting, so it is saved and can be printed)
// -----------------------------------------------------------------------------
function highlightSelection() {
  enqueue(() => Word.run(async (context) => {
    const selection = context.document.getSelection();
    selection.load('text');
    await context.sync();
    if (!selection.text.trim()) {
      say('First select some words in the document, then press Highlight selected words.');
      return;
    }
    selection.font.highlightColor = HIGHLIGHTS[prefs.highlightColour];
    await context.sync();
    say('Highlighted.');
  }));
}

function highlightParagraph() {
  enqueue(() => Word.run(async (context) => {
    const paragraph = context.document.getSelection().paragraphs.getFirst();
    paragraph.load('text,font/highlightColor');
    await context.sync();
    if (!paragraph.text.trim()) {
      say('Click in a paragraph with some words in it, then press Highlight this paragraph.');
      return;
    }
    const colour = HIGHLIGHTS[prefs.highlightColour];
    const current = (paragraph.font.highlightColor || '').toUpperCase();
    if (current === colour) {
      paragraph.font.highlightColor = null; // pressing again removes it
      await context.sync();
      say('Paragraph highlight removed.');
    } else {
      paragraph.font.highlightColor = colour;
      await context.sync();
      say('Paragraph highlighted.');
    }
  }));
}

function clearHighlights() {
  enqueue(() => Word.run(async (context) => {
    const selection = context.document.getSelection();
    selection.load('text');
    await context.sync();
    if (selection.text.trim()) {
      selection.font.highlightColor = null;
      await context.sync();
      clearAllArmed = false;
      say('Highlights cleared from the selected words.');
      return;
    }
    // Clearing a whole document could remove a teacher's highlights too, so
    // ask for a second press.
    if (!clearAllArmed) {
      clearAllArmed = true;
      say('Nothing is selected. Press Clear highlights again to clear every highlight in this document.');
      setTimeout(() => { clearAllArmed = false; }, 8000);
      return;
    }
    clearAllArmed = false;
    context.document.body.font.highlightColor = null;
    await context.sync();
    say('All highlights cleared from this document.');
  }));
}

// -----------------------------------------------------------------------------
// Read aloud
// -----------------------------------------------------------------------------
/*
 * 1. Ask Word for the words to read, as separate ranges (kept "tracked" so we
 *    can point at them later).
 * 2. Speak the text sentence by sentence with an on-device voice.
 * 3. When the voice reports a word, mark that word in Word: a temporary
 *    highlight that does not change the document (Word 2023+ / Microsoft 365),
 *    or by selecting the word in older versions.
 */
const reading = {
  state: 'idle', words: [], chunks: [], index: 0, token: 0,
  marked: null, busy: false, pending: null, lastParagraph: -1, lastRequested: -1
};

const READ_MESSAGES = {
  'no-selection': 'First select some words in the document, then press Read selected words.',
  nothing: 'There are no words to read here. Click in some text first.'
};

async function prepareSpeech(kind) {
  return Word.run(async (context) => {
    const selection = context.document.getSelection();
    selection.load('text');
    await context.sync();

    let parts = [];
    if (kind === 'selection') {
      if (!selection.text.trim()) return { ok: false, reason: 'no-selection' };
      const paragraphs = selection.paragraphs;
      paragraphs.load('items');
      await context.sync();
      parts = paragraphs.items.map((p) => p.getRange('Whole').intersectWithOrNullObject(selection));
    } else {
      const first = selection.paragraphs.getFirst();
      if (kind === 'paragraph') {
        parts = [first.getRange('Whole')];
      } else {
        const rest = first.getRange('Start').expandTo(context.document.body.getRange('End'));
        const paragraphs = rest.paragraphs;
        paragraphs.load('items');
        await context.sync();
        parts = paragraphs.items.slice(0, 500).map((p) => p.getRange('Whole'));
      }
    }
    parts.forEach((part) => part.load('isNullObject'));
    await context.sync();

    const wordLists = parts.filter((part) => !part.isNullObject).map((part) => {
      const words = part.getTextRanges(WORD_MARKS, true);
      words.load('items/text');
      return words;
    });
    await context.sync();

    let text = '';
    const words = [];
    wordLists.forEach((list, paragraphIndex) => {
      const items = list.items.filter((w) => w.text.trim());
      if (!items.length || words.length >= MAX_WORDS) return;
      // A new paragraph: add a full stop and a break so the voice pauses.
      if (text) text += /[.!?:;]\s*$/.test(text) ? '\n' : '.\n';
      for (const w of items) {
        if (words.length >= MAX_WORDS) break;
        if (text && !/\s$/.test(text)) text += ' ';
        const start = text.length;
        text += w.text.replace(/\s/g, ' ');
        context.trackedObjects.add(w);
        words.push({ start, end: text.length, range: w, paragraph: paragraphIndex });
      }
    });
    await context.sync();
    if (!words.length) return { ok: false, reason: kind === 'selection' ? 'no-selection' : 'nothing' };
    return { ok: true, text, words, truncated: words.length >= MAX_WORDS };
  });
}

function localVoices() {
  return speechSynthesis.getVoices().filter((voice) => voice.localService);
}

function fillVoices() {
  // British English voices first, then other English voices, then the rest.
  const score = (voice) => {
    const l = voice.lang.toLowerCase().replace('_', '-');
    if (l === 'en-gb') return 2;
    return l.startsWith('en') ? 1 : 0;
  };
  const voices = localVoices().sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  ui.voice.replaceChildren();
  if (!voices.length) {
    ui.voice.append(new Option('No voices found on this computer', ''));
    ui.voice.disabled = true;
    return;
  }
  ui.voice.disabled = false;
  for (const voice of voices) ui.voice.append(new Option(`${voice.name} (${voice.lang})`, voice.voiceURI));
  const saved = voices.find((voice) => voice.voiceURI === prefs.voiceURI);
  ui.voice.value = (saved || voices[0]).voiceURI;
}

function chosenVoice() {
  const voices = localVoices();
  return voices.find((voice) => voice.voiceURI === ui.voice.value) || voices[0] || null;
}

function splitIntoChunks(text) {
  const chunks = [];
  const sentence = /[^.!?\n]*[.!?\n]+|[^.!?\n]+$/g;
  let match;
  while ((match = sentence.exec(text))) {
    let start = match.index;
    let piece = match[0];
    while (piece.length > 220) {
      let cut = piece.lastIndexOf(' ', 220);
      if (cut < 80) cut = 220;
      if (piece.slice(0, cut).trim()) chunks.push({ start, text: piece.slice(0, cut) });
      start += cut;
      piece = piece.slice(cut);
    }
    if (piece.trim()) chunks.push({ start, text: piece });
  }
  return chunks;
}

// Which word starts at (or just before) this position in the text?
function wordAt(offset) {
  const words = reading.words;
  let lo = 0;
  let hi = words.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= offset) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function markWord(index) {
  // Ignore repeats (the voice can report the first word twice).
  if (index < 0 || index === reading.lastRequested) return;
  reading.lastRequested = index;
  reading.pending = index;
  if (!reading.busy) pumpMarks();
}

// Only one mark is sent to Word at a time; if words come faster than Word can
// keep up (e.g. Word on the web), it skips straight to the latest word.
async function pumpMarks() {
  reading.busy = true;
  const canMark = supports.markWords();
  while (reading.pending !== null && reading.state !== 'idle') {
    const index = reading.pending;
    reading.pending = null;
    const word = reading.words[index];
    if (!word) continue;
    try {
      await Word.run(word.range, async (context) => {
        if (canMark) {
          if (reading.marked) reading.marked.range.removeHighlight();
          word.range.highlight();
          // Scroll along: move the cursor to the start of each new paragraph.
          if (word.paragraph !== reading.lastParagraph) word.range.select('Start');
        } else {
          word.range.select('Select');
        }
        await context.sync();
      });
      reading.marked = word;
      reading.lastParagraph = word.paragraph;
    } catch {
      // The document changed under us; carry on reading without marks.
    }
  }
  reading.busy = false;
}

async function clearMarks() {
  const { words, marked } = reading;
  reading.marked = null;
  reading.lastParagraph = -1;
  if (!words.length) return;
  try {
    await Word.run(words[0].range, async (context) => {
      if (marked && supports.markWords()) marked.range.removeHighlight();
      for (const w of words) context.trackedObjects.remove(w.range);
      await context.sync();
    });
  } catch {
    // Nothing to tidy up.
  }
}

function showReadingBar(show) {
  ui.readingBar.hidden = !show;
  ui.readPause.textContent = 'Pause';
}

async function startReading(kind) {
  stopReading();
  const voice = chosenVoice();
  if (!voice) {
    say('No reading voice is installed on this computer. A teacher or IT technician can add one in the computer’s speech settings. You can also use Word’s own Read Aloud on the Review tab.');
    return;
  }
  let result;
  try {
    result = await prepareSpeech(kind);
  } catch (error) {
    say(friendlyError(error));
    return;
  }
  if (!result.ok) {
    say(READ_MESSAGES[result.reason]);
    return;
  }
  const token = ++reading.token;
  Object.assign(reading, {
    state: 'speaking',
    words: result.words,
    chunks: splitIntoChunks(result.text),
    index: 0,
    marked: null,
    pending: null,
    lastParagraph: -1,
    lastRequested: -1
  });
  showReadingBar(true);
  say(result.truncated ? 'This is a lot of text, so only the first part will be read.' : 'Reading aloud.');
  speakNext(token);
}

function speakNext(token) {
  if (token !== reading.token) return;
  if (reading.index >= reading.chunks.length) {
    stopReading();
    say('Finished reading.');
    return;
  }
  const chunk = reading.chunks[reading.index];
  const utterance = new SpeechSynthesisUtterance(chunk.text);
  const voice = chosenVoice();
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = Number(prefs.readingRate) || 1;
  utterance.onstart = () => {
    if (token === reading.token) markWord(wordAt(chunk.start + (chunk.text.length - chunk.text.trimStart().length)));
  };
  utterance.onboundary = (event) => {
    if (token !== reading.token || (event.name && event.name !== 'word')) return;
    markWord(wordAt(chunk.start + event.charIndex));
  };
  utterance.onend = () => {
    if (token !== reading.token) return;
    reading.index += 1;
    speakNext(token);
  };
  utterance.onerror = (event) => {
    if (token !== reading.token || event.error === 'interrupted' || event.error === 'canceled') return;
    stopReading();
    say('Reading stopped because the voice had a problem. Try choosing another voice.');
  };
  speechSynthesis.speak(utterance);
}

function stopReading() {
  const wasReading = reading.state !== 'idle';
  reading.token += 1;
  reading.state = 'idle';
  reading.pending = null;
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  showReadingBar(false);
  if (wasReading) clearMarks().then(() => { reading.words = []; });
  return wasReading;
}

function togglePause() {
  if (reading.state === 'speaking') {
    speechSynthesis.pause();
    reading.state = 'paused';
    ui.readPause.textContent = 'Resume';
    say('Paused.');
  } else if (reading.state === 'paused') {
    speechSynthesis.resume();
    reading.state = 'speaking';
    ui.readPause.textContent = 'Pause';
  }
}

// -----------------------------------------------------------------------------
// Showing the settings
// -----------------------------------------------------------------------------
function nearestStep(scale) {
  let best = 0;
  SIZE_STEPS.forEach((step, i) => {
    if (Math.abs(step - scale) < Math.abs(SIZE_STEPS[best] - scale)) best = i;
  });
  return best;
}

function render() {
  const index = nearestStep(settings.textScale);
  ui.sizeValue.textContent = `${Math.round(settings.textScale * 100)}%`;
  ui.sizeDown.disabled = index === 0;
  ui.sizeUp.disabled = index === SIZE_STEPS.length - 1;
  for (const name of ['lineSpacing', 'letterSpacing', 'font']) {
    const input = document.querySelector(`input[name="${name}"][value="${settings[name]}"]`);
    if (input) input.checked = true;
  }
  const pen = document.querySelector(`input[name="highlightColour"][value="${prefs.highlightColour}"]`);
  if (pen) pen.checked = true;
  const rate = document.querySelector(`input[name="readingRate"][value="${prefs.readingRate}"]`);
  if (rate) rate.checked = true;
  ui.remember.checked = prefs.remember;
}

function say(message) {
  clearTimeout(statusTimer);
  ui.status.textContent = '';
  setTimeout(() => {
    ui.status.textContent = message;
  }, 50);
  statusTimer = setTimeout(() => {
    ui.status.textContent = '';
  }, 8000);
}

function showNotice(title, text) {
  ui.noticeTitle.textContent = title;
  ui.noticeText.textContent = text;
  ui.notice.hidden = false;
  ui.docControls.disabled = true;
  ui.reset.disabled = true;
}

// -----------------------------------------------------------------------------
// Start up
// -----------------------------------------------------------------------------
function bindEvents() {
  ui.sizeDown.addEventListener('click', () => changeSize(-1));
  ui.sizeUp.addEventListener('click', () => changeSize(1));
  for (const name of ['lineSpacing', 'letterSpacing', 'font']) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked) update({ [name]: input.value });
      });
    });
  }
  document.querySelectorAll('input[name="highlightColour"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      prefs.highlightColour = input.value;
      if (prefs.remember) savePrefs();
    });
  });
  document.querySelectorAll('input[name="readingRate"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      prefs.readingRate = Number(input.value);
      if (prefs.remember) savePrefs();
    });
  });
  ui.voice.addEventListener('change', () => {
    prefs.voiceURI = ui.voice.value;
    if (prefs.remember) savePrefs();
  });
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.addEventListener('voiceschanged', fillVoices);

  ui.hlSelection.addEventListener('click', highlightSelection);
  ui.hlParagraph.addEventListener('click', highlightParagraph);
  ui.hlClear.addEventListener('click', clearHighlights);
  ui.readSelection.addEventListener('click', () => startReading('selection'));
  ui.readParagraph.addEventListener('click', () => startReading('paragraph'));
  ui.readFromHere.addEventListener('click', () => startReading('fromHere'));
  ui.readPause.addEventListener('click', togglePause);
  ui.readStop.addEventListener('click', () => {
    stopReading();
    say('Stopped reading.');
  });
  ui.reset.addEventListener('click', resetDocument);
  ui.remember.addEventListener('change', () => {
    prefs.remember = ui.remember.checked;
    savePrefs();
    say(prefs.remember
      ? 'Your settings will be remembered on this computer.'
      : 'Your settings won’t be saved. Saved settings have been cleared.');
  });
  ui.savedUse.addEventListener('click', () => {
    ui.savedBanner.hidden = true;
    update({ ...prefs.settings }, 'Your saved settings are now used in this document.');
  });
  ui.savedDismiss.addEventListener('click', () => {
    ui.savedBanner.hidden = true;
  });
}

function start(info) {
  bindEvents();
  loadPrefs();
  render();

  if (!info || info.host !== Office.HostType.Word) {
    showNotice('Open this from Word', 'Taylor-Made Reading works inside Microsoft Word. Open a document, go to the Home tab and choose Taylor-Made Reading.');
    return;
  }
  if (!Office.context.requirements.isSetSupported('WordApi', '1.3')) {
    showNotice('This version of Word is too old', 'Taylor-Made Reading needs Microsoft 365, Word 2019 or later, or Word on the web.');
    return;
  }

  ui.docControls.disabled = false;
  ui.reset.disabled = false;
  ui.letterGroup.hidden = !supports.letterSpacing();
  if (typeof speechSynthesis !== 'undefined') fillVoices();

  // Show the settings already used in this document, if any.
  const state = readDocState();
  if (state) {
    settings = { ...DEFAULT_SETTINGS, ...state.settings };
  } else if (prefs.remember && !sameSettings(prefs.settings, DEFAULT_SETTINGS)) {
    ui.savedBanner.hidden = false; // offer, but don't change the document unasked
  }
  render();
}

Office.onReady(start);
