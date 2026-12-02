/*
 * Taylor-Made Reading – side panel.
 * © Mr Taylor
 *
 * The panel holds the student's settings and sends them to the page with
 * chrome.scripting.executeScript. The page script (shared/fonts.js +
 * content/reader.js) is injected on demand the first time it is needed.
 *
 * Access to the page comes from:
 *  - `activeTab`: granted when the student clicks the toolbar icon, presses
 *    the shortcut, or uses the right-click "Read aloud" item on that page.
 *  - optional site access: only if the student turns on "Use them on every
 *    website" and accepts Chrome's permission prompt.
 *
 * Sections of this file:
 *   Settings and preferences · Talking to the page · Page access notices ·
 *   Folding sections and My tools · Fonts · Showing settings · Changing settings ·
 *   Highlights and My highlights · Read aloud · Screenshot · Every website · Start up
 */
'use strict';

// -----------------------------------------------------------------------------
// Settings and preferences
// -----------------------------------------------------------------------------
const DEFAULT_SETTINGS = Object.freeze({
  textScale: 1,
  lineSpacing: 'original',
  letterSpacing: 'original',
  font: 'original',
  theme: 'original',
  customBg: '#fdf6e3',
  customFg: '#1f1f1f',
  tint: 'off',
  tintColour: '#ffe58a',
  tintStrength: 'medium',
  ruler: 'off',
  rulerSize: 'medium',
  focus: false,
  clickToRead: false
});

// Settings that change the page by themselves (must match content/reader.js).
const MAIN_KEYS = ['textScale', 'lineSpacing', 'letterSpacing', 'font', 'theme', 'tint', 'ruler', 'focus', 'clickToRead'];

// Radio groups that map straight onto a setting.
const SETTING_RADIOS = ['lineSpacing', 'letterSpacing', 'font', 'theme', 'tint', 'tintStrength', 'ruler', 'rulerSize'];

const DEFAULT_PREFS = Object.freeze({
  remember: true,
  auto: false,
  settings: { ...DEFAULT_SETTINGS },
  highlightColour: 'yellow',
  readingRate: 1,
  voiceName: '',
  // Layout choices (kept even when "Remember my settings" is off).
  view: 'all',
  myTools: [],
  folded: []
});

const SIZE_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];
const SITE_ORIGINS = ['https://*/*', 'http://*/*'];
const AUTO_SCRIPT_ID = 'reading-toolbar-auto';
const PAGE_SCRIPTS = ['shared/fonts.js', 'content/reader.js'];

// Speech engine. chrome.tts works even when the panel didn't get the click
// (click-to-read, right-click), unlike the web speech API.
// `__ttsForTests` lets the automated tests supply a pretend voice.
const tts = globalThis.__ttsForTests || chrome.tts;

const $ = (id) => document.getElementById(id);
const ui = {
  pageControls: $('page-controls'),
  myToolsEmpty: $('my-tools-empty'),
  sizeDown: $('size-down'),
  sizeUp: $('size-up'),
  sizeValue: $('size-value'),
  fontKey: $('font-key'),
  fontMoreToggle: $('font-more-toggle'),
  fontMore: $('font-more'),
  fontMoreChosen: $('font-more-chosen'),
  customColours: $('custom-colours'),
  customBg: $('custom-bg'),
  customFg: $('custom-fg'),
  sampleCustom: $('sample-custom'),
  contrastNote: $('contrast-note'),
  tintCustom: $('tint-custom'),
  tintColour: $('tint-colour'),
  tintCustomDot: $('tint-custom-dot'),
  tintStrengthGroup: $('tint-strength-group'),
  rulerSizeGroup: $('ruler-size-group'),
  focus: $('focus'),
  clickRead: $('click-read'),
  hlSelection: $('hl-selection'),
  hlParagraph: $('hl-paragraph'),
  hlClear: $('hl-clear'),
  notesList: $('notes-list'),
  notesEmpty: $('notes-empty'),
  notesActions: $('notes-actions'),
  notesCopy: $('notes-copy'),
  notesSave: $('notes-save'),
  readSelection: $('read-selection'),
  readParagraph: $('read-paragraph'),
  readHighlights: $('read-highlights'),
  readingBar: $('reading-bar'),
  readPause: $('read-pause'),
  readStop: $('read-stop'),
  voiceKey: $('voice-key'),
  voiceMoreToggle: $('voice-more-toggle'),
  voiceMore: $('voice-more'),
  voiceMoreChosen: $('voice-more-chosen'),
  shotScreen: $('shot-screen'),
  shotArea: $('shot-area'),
  shotCancel: $('shot-cancel'),
  shotResult: $('shot-result'),
  shotPreview: $('shot-preview'),
  shotSave: $('shot-save'),
  shotCopy: $('shot-copy'),
  shotClose: $('shot-close'),
  remember: $('remember'),
  auto: $('auto'),
  autoRow: $('auto-row'),
  reset: $('reset'),
  status: $('status'),
  notice: $('page-notice'),
  noticeTitle: $('notice-title'),
  noticeText: $('notice-text'),
  noticeTip: $('notice-tip'),
  noticeRetry: $('notice-retry')
};

let prefs = structuredClone(DEFAULT_PREFS);
let settings = { ...DEFAULT_SETTINGS };
let windowId = null;
let tabId = null;
let pageReady = false;
let connectToken = 0;
let queue = Promise.resolve(); // runs page actions one at a time, in order
let statusTimer = null;
let lastNotes = { items: [], title: '', url: '' };

function isDefault(s) {
  return MAIN_KEYS.every((key) => s[key] === DEFAULT_SETTINGS[key]);
}

async function loadPrefs() {
  const stored = await chrome.storage.local.get('prefs');
  const saved = stored.prefs || {};
  prefs = {
    ...structuredClone(DEFAULT_PREFS),
    ...saved,
    settings: { ...DEFAULT_SETTINGS, ...(saved.settings || {}), focus: false, clickToRead: false }
  };
}

async function savePrefs() {
  const toSave = { ...prefs };
  // When "Remember" is off we keep nothing except on/off and layout choices.
  toSave.settings = prefs.remember ? { ...settings, focus: false } : { ...DEFAULT_SETTINGS };
  if (!prefs.remember) {
    toSave.highlightColour = DEFAULT_PREFS.highlightColour;
    toSave.readingRate = DEFAULT_PREFS.readingRate;
    toSave.voiceName = DEFAULT_PREFS.voiceName;
  }
  prefs.settings = toSave.settings;
  await chrome.storage.local.set({ prefs: toSave });
}

// Layout choices are saved straight away, whatever "Remember" is set to.
function saveLayout() {
  chrome.storage.local.get('prefs').then(({ prefs: stored }) => {
    const next = { ...(stored || structuredClone(DEFAULT_PREFS)), view: prefs.view, myTools: prefs.myTools, folded: prefs.folded };
    return chrome.storage.local.set({ prefs: next });
  }).catch(() => {});
}

// -----------------------------------------------------------------------------
// Talking to the page
// -----------------------------------------------------------------------------

// Runs inside the page. Must not use anything from this file.
function callReader(method, args) {
  const reader = window.__readingToolbar;
  if (!reader) return { __missing: true };
  return reader[method](...args);
}

async function callPage(method, ...args) {
  const target = { tabId };
  const run = async () => {
    const [result] = await chrome.scripting.executeScript({ target, func: callReader, args: [method, args] });
    return result ? result.result : undefined;
  };
  let result = await run();
  if (result && result.__missing) {
    await chrome.scripting.executeScript({ target, files: PAGE_SCRIPTS });
    result = await run();
  }
  return result;
}

// Queue page actions so quick repeated clicks are applied in order.
function enqueue(task) {
  queue = queue.then(task).catch((error) => {
    console.warn('Taylor-Made Reading:', error);
    // The page probably changed (navigated or closed). Check it again.
    if (tabId !== null) connect(tabId);
  });
  return queue;
}

// -----------------------------------------------------------------------------
// Page access notices
// -----------------------------------------------------------------------------
const RESTRICTED_SCHEMES = [
  'chrome:', 'chrome-extension:', 'chrome-untrusted:', 'chrome-search:', 'devtools:',
  'edge:', 'about:', 'view-source:', 'data:', 'javascript:', 'blob:', 'filesystem:'
];

function classifyUrl(url) {
  if (!url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (RESTRICTED_SCHEMES.includes(parsed.protocol)) return 'restricted';
  if (parsed.hostname === 'chromewebstore.google.com') return 'restricted';
  if (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return 'restricted';
  return null;
}

function classifyError(error, url) {
  const message = String((error && error.message) || error || '');
  if (/chrome:\/\/|chrome-extension:\/\/|extensions gallery|cannot be scripted|webstore/i.test(message)) {
    return 'restricted';
  }
  if ((url && url.startsWith('file:')) || /file:\/\//i.test(message)) return 'file';
  // Without access Chrome does not tell us the address of the tab.
  if (!url) return 'no-access';
  if (/error page/i.test(message)) return 'unavailable';
  if (/No tab with id|Frame with ID|frame was removed|document.*not.*available|tab was closed/i.test(message)) {
    return 'loading';
  }
  return 'unavailable';
}

const NOTICES = {
  'no-access': {
    title: 'Ready when you are',
    text: 'To use the toolbar on this page, click the Taylor-Made Reading icon in Chrome’s toolbar. You can also press Alt+Shift+R.',
    tip: 'Want it to work without clicking each time? Turn on “Use them on every website” in My settings.'
  },
  restricted: {
    title: 'This page can’t be changed',
    text: 'Chrome protects some pages, such as the New Tab page, Settings and the Chrome Web Store. Open a website to use the toolbar.'
  },
  file: {
    title: 'Files on this computer',
    text: 'To use the toolbar on a saved file, go to chrome://extensions, choose Details under Taylor-Made Reading and turn on “Allow access to file URLs”.'
  },
  pdf: {
    title: 'PDF files',
    text: 'PDFs open in Chrome’s own viewer, which extensions can’t change. You could try Chrome’s Reading mode: open Chrome’s menu (⋮), then More tools, then Reading mode.'
  },
  loading: {
    title: 'Still loading',
    text: 'This page hasn’t finished loading yet. Wait a moment, then press Try again.',
    retry: true
  },
  unavailable: {
    title: 'The toolbar can’t work on this page',
    text: 'This might be an error page, or the page might still be loading. Try reloading the page, then press Try again.',
    retry: true
  }
};

// Disable or enable every tool's controls (fold and star buttons stay usable).
function setControlsEnabled(enabled) {
  ui.pageControls.querySelectorAll('.body-set').forEach((set) => {
    set.disabled = !enabled;
  });
  ui.pageControls.classList.toggle('is-disabled', !enabled);
  ui.reset.disabled = !enabled;
}

function showNotice(kind) {
  const notice = NOTICES[kind] || NOTICES.unavailable;
  pageReady = false;
  setControlsEnabled(false);
  ui.noticeTitle.textContent = notice.title;
  ui.noticeText.textContent = notice.text;
  const showTip = Boolean(notice.tip) && !prefs.auto;
  ui.noticeTip.hidden = !showTip;
  ui.noticeTip.textContent = showTip ? notice.tip : '';
  ui.noticeRetry.hidden = !notice.retry;
  ui.notice.hidden = false;
  renderNotes({ items: [] });
}

function hideNotice() {
  pageReady = true;
  ui.notice.hidden = true;
  setControlsEnabled(true);
}

/*
 * Connect the panel to a tab: find out whether we can change it, and if so
 * show the settings that are on the page (or apply the saved ones).
 * `connectToken` makes sure an older, slower check can't overwrite a newer one.
 * Resolves to true when the page is ready to use.
 */
async function connect(id) {
  const token = ++connectToken;
  // Moving to another tab stops reading aloud on the old one.
  if (reading.state !== 'idle' && id !== reading.tabId) stopReading();
  tabId = id;
  let tab;
  try {
    tab = await chrome.tabs.get(id);
  } catch {
    return false;
  }
  if (token !== connectToken) return false;

  const url = tab.url || tab.pendingUrl || '';
  const blocked = classifyUrl(url);
  if (blocked) {
    showNotice(blocked);
    return false;
  }

  let state;
  try {
    state = await callPage('getState');
  } catch (error) {
    if (token === connectToken) showNotice(classifyError(error, url));
    return false;
  }
  if (token !== connectToken) return false;
  if (!state || !state.ok) {
    showNotice('unavailable');
    return false;
  }
  if (state.isPdf) {
    showNotice('pdf');
    return false;
  }

  hideNotice();
  if (state.changed) {
    // The page already has changes (made earlier, or by automatic mode).
    settings = { ...DEFAULT_SETTINGS, ...state.settings };
  } else if (prefs.remember && !isDefault(prefs.settings)) {
    settings = { ...DEFAULT_SETTINGS, ...prefs.settings, focus: false, clickToRead: false };
    render();
    await enqueue(() => callPage('apply', settings));
  } else {
    settings = { ...DEFAULT_SETTINGS };
  }
  render();
  refreshNotes();
  return token === connectToken;
}

// -----------------------------------------------------------------------------
// Folding sections and My tools
// -----------------------------------------------------------------------------
/*
 * Each `.tool` card starts as <h2 class="card-title"> + <div class="card-body">.
 * Here the heading becomes a button that folds the card (aria-expanded), a
 * star button is added (aria-pressed) for My tools, and the body's controls
 * are wrapped in a fieldset so they can be disabled together.
 */
const cards = new Map(); // tool id -> { card, fold, star, body, title }

function setupCards() {
  document.querySelectorAll('.tool').forEach((card) => {
    const id = card.dataset.tool;
    const h2 = card.querySelector('.card-title');
    const body = card.querySelector('.card-body');
    const title = h2.textContent.trim();
    body.id = `${id}-body`;

    if (card.closest('#page-controls')) {
      const set = document.createElement('fieldset');
      set.className = 'bare body-set';
      while (body.firstChild) set.appendChild(body.firstChild);
      body.appendChild(set);
    }

    const head = document.createElement('div');
    head.className = 'card-head';
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'fold';
    fold.setAttribute('aria-controls', body.id);
    fold.innerHTML = '<span class="fold-text"></span><span class="chev" aria-hidden="true"></span>';
    fold.querySelector('.fold-text').textContent = title;
    h2.textContent = '';
    h2.appendChild(fold);
    card.insertBefore(head, body);
    head.appendChild(h2);
    fold.addEventListener('click', () => toggleFold(id));

    let star = null;
    if (!card.hasAttribute('data-no-star')) {
      star = document.createElement('button');
      star.type = 'button';
      star.className = 'star';
      star.addEventListener('click', () => toggleStar(id));
      head.appendChild(star);
    }
    cards.set(id, { card, fold, star, body, title });
  });
}

function toggleFold(id) {
  const folded = new Set(prefs.folded);
  if (folded.has(id)) folded.delete(id);
  else folded.add(id);
  prefs.folded = [...folded];
  renderCards();
  saveLayout();
}

function toggleStar(id) {
  const mine = new Set(prefs.myTools);
  const { title } = cards.get(id);
  if (mine.has(id)) {
    mine.delete(id);
    say(`${title} removed from My tools.`);
  } else {
    mine.add(id);
    say(`${title} added to My tools.`);
  }
  // Keep My tools in the same order as the panel.
  prefs.myTools = [...cards.keys()].filter((key) => mine.has(key));
  renderCards();
  saveLayout();
  // In My tools view, an unstarred card disappears: keep focus somewhere sensible.
  if (prefs.view === 'mine' && !mine.has(id)) document.querySelector('input[name="view"][value="mine"]').focus();
}

function renderCards() {
  const mine = new Set(prefs.myTools);
  const onlyMine = prefs.view === 'mine';
  for (const [id, { card, fold, star, body, title }] of cards) {
    const folded = prefs.folded.includes(id);
    fold.setAttribute('aria-expanded', String(!folded));
    body.hidden = folded;
    card.classList.toggle('is-folded', folded);
    if (star) {
      const starred = mine.has(id);
      star.setAttribute('aria-pressed', String(starred));
      star.setAttribute('aria-label', starred ? `Remove ${title} from My tools` : `Add ${title} to My tools`);
      star.textContent = starred ? '★' : '☆';
    }
    card.hidden = onlyMine && !mine.has(id);
  }
  ui.myToolsEmpty.hidden = !(onlyMine && mine.size === 0);
  const view = document.querySelector(`input[name="view"][value="${prefs.view}"]`);
  if (view) view.checked = true;
}

// -----------------------------------------------------------------------------
// Fonts: four key fonts, then "More fonts"
// -----------------------------------------------------------------------------
const fontsById = new Map(RT_FONTS.map((font) => [font.id, font]));
let availableFonts = [];

// Is the font file in the extension? (Optional fonts may not have been added.)
async function hasFile(path) {
  try {
    const response = await fetch(chrome.runtime.getURL(path), { method: 'HEAD' });
    return response.ok;
  } catch {
    return false;
  }
}

async function buildFonts() {
  // Let the panel show each font in itself.
  const faces = [];
  for (const font of RT_FONTS) {
    if (!font.files) continue;
    for (const [path, weight] of font.files) {
      faces.push(`@font-face{font-family:"RT-${font.id}";src:url("../${path}");font-weight:${weight};font-display:swap}`);
    }
  }
  const style = document.createElement('style');
  style.textContent = faces.join('\n');
  document.head.appendChild(style);

  const checks = await Promise.all(RT_FONTS.map(async (font) => (font.optional ? hasFile(font.files[0][0]) : true)));
  availableFonts = RT_FONTS.filter((_, i) => checks[i]);
  const keyIds = RT_KEY_FONTS.filter((id) => availableFonts.some((font) => font.id === id)).slice(0, 4);
  const moreFonts = availableFonts.filter((font) => !keyIds.includes(font.id));

  const tile = (font) => {
    const label = document.createElement('label');
    label.className = 'tile';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'font';
    input.value = font ? font.id : 'original';
    const span = document.createElement('span');
    span.textContent = font ? font.label : 'Original';
    if (font) span.style.fontFamily = RT_fontStack(font);
    label.append(input, span);
    return label;
  };

  const original = tile(null);
  original.classList.add('wide');
  ui.fontKey.replaceChildren(original, ...keyIds.map((id) => tile(fontsById.get(id))));
  ui.fontMore.replaceChildren(...moreFonts.map((font) => {
    const row = tile(font);
    row.className = 'more-item';
    return row;
  }));
  ui.fontMoreToggle.hidden = moreFonts.length === 0;
}

function setMore(toggle, list, open) {
  toggle.setAttribute('aria-expanded', String(open));
  list.hidden = !open;
}

// -----------------------------------------------------------------------------
// Showing the current settings in the panel
// -----------------------------------------------------------------------------
function contrastRatio(a, b) {
  const lum = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function render() {
  const index = nearestStep(settings.textScale);
  ui.sizeValue.textContent = `${Math.round(settings.textScale * 100)}%`;
  ui.sizeDown.disabled = index === 0;
  ui.sizeUp.disabled = index === SIZE_STEPS.length - 1;

  for (const name of SETTING_RADIOS) {
    const input = document.querySelector(`input[name="${name}"][value="${settings[name]}"]`);
    if (input) input.checked = true;
  }

  // Font chosen from "More fonts": show its name on the button.
  const moreChosen = ui.fontMore.querySelector('input:checked');
  ui.fontMoreChosen.textContent = moreChosen ? `· ${fontsById.get(moreChosen.value).label}` : '';

  // Own page colours
  const custom = settings.theme === 'custom';
  ui.customColours.hidden = !custom;
  ui.customBg.value = settings.customBg;
  ui.customFg.value = settings.customFg;
  ui.sampleCustom.style.background = settings.customBg;
  ui.sampleCustom.style.color = settings.customFg;
  if (custom) {
    const ratio = contrastRatio(settings.customBg, settings.customFg);
    ui.contrastNote.textContent = ratio < 4.5
      ? 'These colours may be hard to read. Try a darker text colour or a lighter background.'
      : 'These colours are easy to read. ✓';
    ui.contrastNote.classList.toggle('warn', ratio < 4.5);
  }

  // Overlay
  ui.tintCustom.hidden = settings.tint !== 'custom';
  ui.tintColour.value = settings.tintColour;
  ui.tintCustomDot.style.background = settings.tintColour;
  ui.tintStrengthGroup.hidden = settings.tint === 'off';

  // Ruler
  ui.rulerSizeGroup.hidden = settings.ruler === 'off';

  ui.focus.checked = settings.focus;
  ui.clickRead.checked = settings.clickToRead;

  const pen = document.querySelector(`input[name="highlightColour"][value="${prefs.highlightColour}"]`);
  if (pen) pen.checked = true;
  const rate = document.querySelector(`input[name="readingRate"][value="${prefs.readingRate}"]`);
  if (rate) rate.checked = true;
  renderVoiceChoice();

  ui.remember.checked = prefs.remember;
  ui.auto.checked = prefs.remember && prefs.auto;
  ui.auto.disabled = !prefs.remember;
  ui.autoRow.classList.toggle('is-disabled', !prefs.remember);
}

function nearestStep(scale) {
  let best = 0;
  SIZE_STEPS.forEach((step, i) => {
    if (Math.abs(step - scale) < Math.abs(SIZE_STEPS[best] - scale)) best = i;
  });
  return best;
}

function say(message) {
  clearTimeout(statusTimer);
  // Clearing first makes screen readers announce the same message again.
  ui.status.textContent = '';
  setTimeout(() => {
    ui.status.textContent = message;
  }, 50);
  statusTimer = setTimeout(() => {
    ui.status.textContent = '';
  }, 7000);
}

// -----------------------------------------------------------------------------
// Changing settings
// -----------------------------------------------------------------------------
function update(changes, message) {
  if (!pageReady) return;
  const before = settings;
  settings = { ...settings, ...changes };
  render();
  enqueue(async () => {
    const state = await callPage('apply', settings);
    if (settings.focus && !before.focus && state) {
      say(state.focusFound
        ? 'Focus mode is on. Turn it off any time.'
        : 'No main article found here, so only pop-ups and adverts are hidden.');
    } else if (!settings.focus && before.focus) {
      say('Focus mode is off. Everything is showing again.');
    } else if (message) {
      say(message);
    }
    if (prefs.remember) await savePrefs();
  });
}

function changeSize(direction) {
  const index = nearestStep(settings.textScale) + direction;
  if (index < 0 || index >= SIZE_STEPS.length) return;
  update({ textScale: SIZE_STEPS[index] });
}

// Colour pickers send many changes while dragging: apply at most every 150 ms.
let pickTimer = null;
function updateSoon(changes) {
  settings = { ...settings, ...changes };
  render();
  clearTimeout(pickTimer);
  pickTimer = setTimeout(() => update({}), 150);
}

function resetPage() {
  if (!pageReady) return;
  if (reading.state !== 'idle') stopReading();
  settings = { ...DEFAULT_SETTINGS };
  render();
  enqueue(async () => {
    await callPage('reset');
    if (prefs.remember) await savePrefs();
    refreshNotes();
    say('The page is back to how it looked at the start.');
  });
}

// -----------------------------------------------------------------------------
// Highlights and My highlights
// -----------------------------------------------------------------------------
function highlight(method) {
  if (!pageReady) return;
  enqueue(async () => {
    const result = await callPage(method, prefs.highlightColour);
    if (!result) return;
    if (result.ok) {
      if (method === 'highlightSelection') say('Highlighted. It has been added to My highlights.');
      else say(result.removed ? 'Paragraph highlight removed.' : 'Paragraph highlighted. It has been added to My highlights.');
    } else if (result.reason === 'no-selection') {
      say('First select some words on the page, then press Highlight selected words.');
    } else if (result.reason === 'no-paragraph') {
      say('Click on a paragraph in the page first, then press Highlight this paragraph.');
    } else {
      say('Highlighting isn’t available on this page.');
    }
    await refreshNotes();
  });
}

async function refreshNotes() {
  if (!pageReady) return;
  try {
    renderNotes(await callPage('listHighlights'));
  } catch {
    renderNotes({ items: [] });
  }
}

const COLOUR_NAMES = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' };

function renderNotes(notes) {
  lastNotes = notes && notes.items ? notes : { items: [], title: '', url: '' };
  const items = lastNotes.items;
  ui.notesEmpty.hidden = items.length > 0;
  ui.notesActions.hidden = items.length === 0;
  ui.notesList.replaceChildren(...items.map((item, i) => {
    const li = document.createElement('li');
    li.className = 'note';
    const dot = document.createElement('i');
    dot.className = `dot dot-${item.colour}`;
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('p');
    text.className = 'note-text';
    text.textContent = item.text;
    const actions = document.createElement('div');
    actions.className = 'note-actions';
    const show = document.createElement('button');
    show.type = 'button';
    show.className = 'mini';
    show.textContent = 'Show';
    show.setAttribute('aria-label', `Show highlight ${i + 1} on the page`);
    show.addEventListener('click', () => enqueue(() => callPage('showHighlight', item.id)));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'mini';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove highlight ${i + 1} (${COLOUR_NAMES[item.colour] || ''})`);
    remove.addEventListener('click', () => enqueue(async () => {
      await callPage('removeHighlight', item.id);
      say('Highlight removed.');
      await refreshNotes();
      ui.notesList.querySelector('button') ? ui.notesList.querySelector('button').focus() : ui.hlSelection.focus();
    }));
    actions.append(show, remove);
    li.append(dot, text, actions);
    return li;
  }));
}

function notesAsText() {
  const { title, url, items } = lastNotes;
  const lines = [`My highlights – ${title || 'web page'}`, url, ''];
  items.forEach((item) => lines.push(`• ${item.text}`, ''));
  return lines.join('\n').trim() + '\n';
}

async function copyNotes() {
  try {
    await navigator.clipboard.writeText(notesAsText());
    say('Highlights copied. You can paste them into your notes.');
  } catch {
    say('Copying didn’t work here. Use Save as a file instead.');
  }
}

function saveNotes() {
  const slug = (lastNotes.title || 'page').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page';
  const blob = new Blob([notesAsText()], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `highlights-${slug}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  say('Highlights saved. The file will be in your Downloads folder.');
}

// -----------------------------------------------------------------------------
// Read aloud
// -----------------------------------------------------------------------------
/*
 * Speaking uses chrome.tts with ONLY voices installed on this computer
 * (`remote: false`). Online voices send text to a server, so they are left out.
 * The text is spoken a sentence at a time; while speaking, the panel keeps a
 * connection ("port") open to the page and sends the position of each sentence
 * and word so the page can mark them.
 */
const reading = { state: 'idle', chunks: [], index: 0, port: null, tabId: null, token: 0 };
let voices = [];

const READ_MESSAGES = {
  'no-selection': 'First select some words on the page, then press Read selected words.',
  'no-paragraph': 'Click on a paragraph in the page first, then press Read this paragraph.',
  'no-highlights': 'There are no highlights on this page yet. Highlight something first.',
  'no-clicked': 'Click on a paragraph to hear it.'
};

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(['en-GB'], { type: 'language' });
  } catch {
    return null;
  }
})();

// "Microsoft Hazel - English (United Kingdom)" → "Hazel"
function shortVoiceName(name) {
  return name
    .replace(/^(Microsoft|Google|Apple|Chrome OS)\s+/i, '')
    .replace(/\s+Online\s*\(Natural\)/i, '')
    .split(/\s[-–]\s/)[0]
    .trim() || name;
}

function languageLabel(lang) {
  if (!lang) return '';
  lang = lang.replace('_', '-'); // some computers write en_GB
  try {
    return (languageNames && languageNames.of(lang)) || lang;
  } catch {
    return lang;
  }
}

async function buildVoices() {
  let all = [];
  try {
    all = await tts.getVoices();
  } catch {
    all = [];
  }
  // British English voices always come first, so they fill the four main
  // choices. If a computer has fewer than four, other English voices fill
  // the gaps. Everything else goes under "More voices".
  const score = (voice) => {
    const l = (voice.lang || '').toLowerCase().replace('_', '-');
    if (l === 'en-gb') return 3;
    if (l.startsWith('en')) return 1;
    return 0;
  };
  voices = all
    .filter((voice) => !voice.remote && voice.voiceName)
    .sort((a, b) => score(b) - score(a) || a.voiceName.localeCompare(b.voiceName));

  const option = (voice, className) => {
    const label = document.createElement('label');
    label.className = className;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'voice';
    input.value = voice.voiceName;
    const span = document.createElement('span');
    const name = document.createElement('b');
    name.textContent = shortVoiceName(voice.voiceName);
    const detail = document.createElement('small');
    detail.textContent = languageLabel(voice.lang);
    span.append(name, detail);
    label.append(input, span);
    return label;
  };

  if (!voices.length) {
    const none = document.createElement('p');
    none.className = 'hint';
    none.textContent = 'No reading voices were found on this computer. A teacher or IT technician can add one in the computer’s speech settings.';
    ui.voiceKey.replaceChildren(none);
    ui.voiceMoreToggle.hidden = true;
    ui.voiceMore.replaceChildren();
    return;
  }
  ui.voiceKey.replaceChildren(...voices.slice(0, 4).map((voice) => option(voice, 'voice-tile')));
  ui.voiceMore.replaceChildren(...voices.slice(4).map((voice) => option(voice, 'more-item voice-row')));
  ui.voiceMoreToggle.hidden = voices.length <= 4;
  if (!voices.some((voice) => voice.voiceName === prefs.voiceName)) prefs.voiceName = voices[0].voiceName;
  renderVoiceChoice();
}

function renderVoiceChoice() {
  const input = [...document.querySelectorAll('input[name="voice"]')].find((el) => el.value === prefs.voiceName);
  if (input) input.checked = true;
  const inMore = input && ui.voiceMore.contains(input);
  ui.voiceMoreChosen.textContent = inMore ? `· ${shortVoiceName(prefs.voiceName)}` : '';
}

function chosenVoice() {
  return voices.find((voice) => voice.voiceName === prefs.voiceName) || voices[0] || null;
}

// Short sample so students can hear a voice before choosing it.
function playSample(voice) {
  if (reading.state !== 'idle' || !voice) return;
  tts.speak('Hello. This is how I sound.', {
    voiceName: voice.voiceName,
    lang: voice.lang,
    rate: Number(prefs.readingRate) || 1,
    enqueue: false
  });
}

// Split into sentences (max ~220 characters), remembering where each starts.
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

function postToPage(message) {
  if (!reading.port) return;
  try {
    reading.port.postMessage(message);
  } catch {
    reading.port = null;
  }
}

function showReadingBar(show) {
  ui.readingBar.hidden = !show;
  ui.readPause.textContent = 'Pause';
}

async function startReading(kind) {
  if (!pageReady) return;
  stopReading();
  const voice = chosenVoice();
  if (!voice) {
    say('No reading voice is installed on this computer. A teacher or IT technician can add one in the computer’s speech settings.');
    return;
  }
  let result;
  try {
    result = await callPage('prepareSpeech', kind);
  } catch {
    if (tabId !== null) connect(tabId);
    return;
  }
  if (!result || !result.ok) {
    say(READ_MESSAGES[result && result.reason] || 'There’s nothing to read here.');
    return;
  }

  const token = ++reading.token;
  reading.chunks = splitIntoChunks(result.text);
  reading.index = 0;
  reading.tabId = tabId;
  reading.state = 'speaking';
  try {
    reading.port = chrome.tabs.connect(tabId, { name: 'rt-speech', frameId: 0 });
    // The page went away (closed or navigated): stop reading.
    reading.port.onDisconnect.addListener(() => {
      if (token !== reading.token) return;
      reading.port = null;
      stopReading();
    });
  } catch {
    reading.port = null; // still read aloud, just without marking words
  }
  showReadingBar(true);
  say(result.truncated ? 'This is a lot of text, so only the first part will be read.' : 'Reading aloud.');
  speakNext(token);
}

function wordLengthAt(text, index) {
  const match = /^[^\s]+/.exec(text.slice(index));
  return match ? match[0].length : 0;
}

function speakNext(token) {
  if (token !== reading.token) return;
  if (reading.index >= reading.chunks.length) {
    stopReading();
    say('Finished reading.');
    return;
  }
  const chunk = reading.chunks[reading.index];
  const voice = chosenVoice();
  tts.speak(chunk.text, {
    voiceName: voice ? voice.voiceName : undefined,
    lang: voice ? voice.lang : undefined,
    rate: Number(prefs.readingRate) || 1,
    enqueue: false,
    onEvent: (event) => {
      if (token !== reading.token) return;
      if (event.type === 'start') {
        postToPage({ type: 'sentence', start: chunk.start, end: chunk.start + chunk.text.length });
      } else if (event.type === 'word') {
        // Not every voice reports words; if not, the sentence stays underlined.
        const length = event.length || wordLengthAt(chunk.text, event.charIndex);
        if (!length) return;
        const start = chunk.start + event.charIndex;
        postToPage({ type: 'word', start, end: start + length });
      } else if (event.type === 'end') {
        reading.index += 1;
        speakNext(token);
      } else if (event.type === 'error') {
        stopReading();
        say('Reading stopped because the voice had a problem. Try choosing another voice.');
      }
    }
  });
}

function stopReading() {
  const wasReading = reading.state !== 'idle';
  reading.token += 1;
  reading.state = 'idle';
  if (wasReading) tts.stop();
  if (reading.port) {
    try {
      reading.port.disconnect(); // the page removes its word marks
    } catch {
      // Already gone.
    }
    reading.port = null;
  }
  showReadingBar(false);
}

function togglePause() {
  if (reading.state === 'speaking') {
    tts.pause();
    reading.state = 'paused';
    ui.readPause.textContent = 'Resume';
    say('Paused.');
  } else if (reading.state === 'paused') {
    tts.resume();
    reading.state = 'speaking';
    ui.readPause.textContent = 'Pause';
  }
}

// Right-click "Read aloud": read the selection on that tab.
async function readFromMenu(id) {
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab || tab.windowId !== windowId) return;
  const ready = tabId === id && pageReady ? true : await connect(id);
  if (ready) startReading('selection');
}

async function checkPendingRead() {
  const { pendingRead } = await chrome.storage.session.get('pendingRead').catch(() => ({}));
  if (!pendingRead) return;
  await chrome.storage.session.remove('pendingRead').catch(() => {});
  if (Date.now() - pendingRead.at < 15000) readFromMenu(pendingRead.tabId);
}

// -----------------------------------------------------------------------------
// Screenshot
// -----------------------------------------------------------------------------
/*
 * chrome.tabs.captureVisibleTab takes a picture of what the student can see.
 * It works with the same `activeTab` access as everything else. For "Choose an
 * area" the page shows an overlay, the student drags a rectangle, the overlay
 * is removed and the picture is taken and cropped here. Pictures are only kept
 * in memory until the preview is closed; saving uses a normal browser download.
 */
const shot = { url: null, blob: null, picking: false };

function setPicking(on) {
  shot.picking = on;
  ui.shotScreen.disabled = on;
  ui.shotArea.disabled = on;
  ui.shotCancel.hidden = !on;
}

async function takeScreenshot(chooseArea) {
  if (!pageReady || shot.picking) return;
  let rect = null;
  let viewport = null;
  if (chooseArea) {
    setPicking(true);
    say('Drag over the part of the page you want. Press Esc to cancel.');
    let result = null;
    try {
      result = await callPage('selectArea');
    } catch {
      result = null;
    }
    setPicking(false);
    if (!result || !result.ok) {
      say(result && result.reason === 'cancelled' ? 'Screenshot cancelled.' : 'The screenshot didn’t work on this page.');
      if (!result) ui.shotArea.focus();
      return;
    }
    rect = result.rect; // null means "whole screen" (Enter was pressed)
    viewport = result.viewport;
  }

  let dataUrl;
  try {
    // Use the window of the page we are connected to (normally this window).
    const { windowId: pageWindow } = await chrome.tabs.get(tabId);
    dataUrl = await chrome.tabs.captureVisibleTab(pageWindow, { format: 'png' });
  } catch (error) {
    say(/permission|activeTab|all_urls/i.test(String(error && error.message))
      ? 'To take a screenshot here, click the Taylor-Made Reading icon first.'
      : 'The screenshot didn’t work on this page.');
    return;
  }
  showShot(await cropImage(dataUrl, rect, viewport));
}

async function cropImage(dataUrl, rect, viewport) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (rect && viewport) {
    // The picture is in device pixels; the rectangle is in page (CSS) pixels.
    const scaleX = img.naturalWidth / viewport.width;
    const scaleY = img.naturalHeight / viewport.height;
    sx = Math.max(0, Math.round(rect.x * scaleX));
    sy = Math.max(0, Math.round(rect.y * scaleY));
    sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(rect.width * scaleX)));
    sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(rect.height * scaleY)));
  }
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

function showShot(blob) {
  closeShot(false);
  shot.blob = blob;
  shot.url = URL.createObjectURL(blob);
  ui.shotPreview.src = shot.url;
  ui.shotResult.hidden = false;
  ui.shotSave.focus();
  say('Picture taken. You can save it or copy it.');
}

function closeShot(moveFocus = true) {
  if (shot.url) URL.revokeObjectURL(shot.url);
  shot.url = null;
  shot.blob = null;
  ui.shotPreview.removeAttribute('src');
  ui.shotResult.hidden = true;
  if (moveFocus) ui.shotScreen.focus();
}

function saveShot() {
  if (!shot.url) return;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `screenshot-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.png`;
  const link = document.createElement('a');
  link.href = shot.url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  say('Picture saved. It will be in your Downloads folder.');
}

async function copyShot() {
  if (!shot.blob) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': shot.blob })]);
    say('Picture copied. You can paste it into your work.');
  } catch {
    say('Copying didn’t work here. Use Save picture instead.');
  }
}

// -----------------------------------------------------------------------------
// "Use them on every website" – optional site access
// -----------------------------------------------------------------------------
async function registerAutoScript() {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [AUTO_SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT_ID] });
  await chrome.scripting.registerContentScripts([{
    id: AUTO_SCRIPT_ID,
    matches: SITE_ORIGINS,
    js: [...PAGE_SCRIPTS, 'content/auto-apply.js'],
    runAt: 'document_end',
    allFrames: false,
    persistAcrossSessions: true
  }]);
}

async function unregisterAutoScript() {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT_ID] });
  } catch {
    // Not registered.
  }
}

async function turnAutoOff() {
  prefs.auto = false;
  await unregisterAutoScript();
  try {
    await chrome.permissions.remove({ origins: SITE_ORIGINS });
  } catch {
    // Already removed.
  }
}

function onAutoChange() {
  if (ui.auto.checked) {
    // permissions.request must be the first thing we do, while Chrome still
    // counts this as the student's click.
    chrome.permissions.request({ origins: SITE_ORIGINS }).then(async (granted) => {
      if (!granted) {
        ui.auto.checked = false;
        say('No problem. Click the toolbar icon on each page instead.');
        return;
      }
      prefs.auto = true;
      await registerAutoScript();
      await savePrefs();
      ui.noticeTip.hidden = true;
      say('Your settings will now be used on websites as they open.');
      if (tabId !== null) connect(tabId);
    }).catch(() => {
      ui.auto.checked = false;
      say('Chrome didn’t allow this. You can still click the toolbar icon on each page.');
    });
  } else {
    turnAutoOff().then(savePrefs).then(() => {
      say('Websites will open as normal. Click the toolbar icon when you need it.');
    });
  }
}

async function onRememberChange() {
  prefs.remember = ui.remember.checked;
  if (!prefs.remember && prefs.auto) await turnAutoOff();
  await savePrefs();
  render();
  say(prefs.remember
    ? 'Your settings will be remembered on this computer.'
    : 'Your settings won’t be saved. Saved settings have been cleared.');
}

// If site access was removed in chrome://extensions, turn the option off.
// (Re-registering also picks up a newer list of page scripts after an update.)
async function checkAutoPermission() {
  if (!prefs.auto) return;
  const granted = await chrome.permissions.contains({ origins: SITE_ORIGINS });
  if (granted) {
    await registerAutoScript();
  } else {
    await turnAutoOff();
    await savePrefs();
  }
}

// -----------------------------------------------------------------------------
// Start up
// -----------------------------------------------------------------------------
function bindEvents() {
  ui.sizeDown.addEventListener('click', () => changeSize(-1));
  ui.sizeUp.addEventListener('click', () => changeSize(1));

  // One listener for every radio group (including ones built later).
  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'radio' || !input.checked) return;
    if (SETTING_RADIOS.includes(input.name)) {
      update({ [input.name]: input.value });
    } else if (input.name === 'view') {
      prefs.view = input.value;
      renderCards();
      saveLayout();
    } else if (input.name === 'highlightColour') {
      prefs.highlightColour = input.value;
      if (prefs.remember) savePrefs();
    } else if (input.name === 'readingRate') {
      prefs.readingRate = Number(input.value);
      if (prefs.remember) savePrefs();
    } else if (input.name === 'voice') {
      prefs.voiceName = input.value;
      renderVoiceChoice();
      playSample(chosenVoice());
      if (prefs.remember) savePrefs();
    }
  });

  ui.fontMoreToggle.addEventListener('click', () => {
    setMore(ui.fontMoreToggle, ui.fontMore, ui.fontMore.hidden);
  });
  ui.voiceMoreToggle.addEventListener('click', () => {
    setMore(ui.voiceMoreToggle, ui.voiceMore, ui.voiceMore.hidden);
  });

  ui.customBg.addEventListener('input', () => updateSoon({ customBg: ui.customBg.value }));
  ui.customFg.addEventListener('input', () => updateSoon({ customFg: ui.customFg.value }));
  ui.tintColour.addEventListener('input', () => updateSoon({ tintColour: ui.tintColour.value }));

  ui.focus.addEventListener('change', () => update({ focus: ui.focus.checked }));
  ui.clickRead.addEventListener('change', () => update(
    { clickToRead: ui.clickRead.checked },
    ui.clickRead.checked
      ? 'Click to read is on. Click a paragraph on the page to hear it.'
      : 'Click to read is off.'
  ));

  ui.hlSelection.addEventListener('click', () => highlight('highlightSelection'));
  ui.hlParagraph.addEventListener('click', () => highlight('highlightParagraph'));
  ui.hlClear.addEventListener('click', () => {
    if (!pageReady) return;
    enqueue(async () => {
      await callPage('clearHighlights');
      await refreshNotes();
      say('Highlights cleared.');
    });
  });
  ui.notesCopy.addEventListener('click', copyNotes);
  ui.notesSave.addEventListener('click', saveNotes);
  ui.reset.addEventListener('click', resetPage);

  ui.readSelection.addEventListener('click', () => startReading('selection'));
  ui.readParagraph.addEventListener('click', () => startReading('paragraph'));
  ui.readHighlights.addEventListener('click', () => startReading('highlights'));
  ui.readPause.addEventListener('click', togglePause);
  ui.readStop.addEventListener('click', () => {
    stopReading();
    say('Stopped reading.');
  });
  if (chrome.tts && chrome.tts.onVoicesChanged) chrome.tts.onVoicesChanged.addListener(buildVoices);

  ui.shotScreen.addEventListener('click', () => takeScreenshot(false));
  ui.shotArea.addEventListener('click', () => takeScreenshot(true));
  ui.shotCancel.addEventListener('click', () => {
    if (tabId !== null) callPage('cancelArea').catch(() => {});
  });
  ui.shotSave.addEventListener('click', saveShot);
  ui.shotCopy.addEventListener('click', copyShot);
  ui.shotClose.addEventListener('click', () => closeShot(true));
  // Esc in the panel also cancels choosing an area.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && shot.picking && tabId !== null) callPage('cancelArea').catch(() => {});
  });

  ui.remember.addEventListener('change', onRememberChange);
  ui.auto.addEventListener('change', onAutoChange);
  ui.noticeRetry.addEventListener('click', () => {
    if (tabId !== null) connect(tabId);
  });

  // Follow the student as they switch tabs or load new pages in this window.
  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId === windowId) connect(info.tabId);
  });
  chrome.tabs.onUpdated.addListener((id, info) => {
    if (id === tabId && info.status === 'complete') connect(id);
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!message) return;
    if (message.type === 'access-granted' && message.tabId !== undefined) {
      // The toolbar icon was clicked again: we now have access to that tab.
      chrome.tabs.get(message.tabId).then((tab) => {
        if (tab.windowId === windowId) connect(tab.id);
      }).catch(() => {});
    } else if (message.type === 'read-selection' && message.tabId !== undefined) {
      chrome.storage.session.remove('pendingRead').catch(() => {});
      readFromMenu(message.tabId);
    } else if (message.type === 'click-read' && sender.tab && sender.tab.id === tabId) {
      startReading('clicked');
    }
  });
}

async function init() {
  setupCards();
  bindEvents();
  await loadPrefs();
  await checkAutoPermission();
  await buildFonts();
  await buildVoices();
  renderCards();
  render();
  const currentWindow = await chrome.windows.getCurrent();
  windowId = currentWindow.id;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) await connect(tab.id);
  checkPendingRead();
}

init();
