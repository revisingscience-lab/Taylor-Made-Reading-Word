/*
 * Taylor-Made Reading – page script.
 *
 * This file is injected into the current page (only when the student uses the
 * toolbar, or on every page if they have turned on "Use on every website").
 * It does nothing on its own: it exposes a small API on
 * `window.__readingToolbar` that the side panel calls.
 *
 * Design rules
 * ------------
 * 1. Reversible. We never edit the page's own inline styles or remove page
 *    content. Every change is either
 *      - a rule in ONE <style> element that we own, or
 *      - a `data-rt-*` attribute we add to a page element (recorded in a Set),
 *      - a CSS Custom Highlight (no DOM changes at all).
 *    Reset removes all three, which puts the page back as it was.
 *    (Screenshot mode briefly adds an overlay element, removed straight after.)
 * 2. Private. Nothing here sends page text anywhere. The only data that
 *    leaves this script is a small status object for the side panel, plus –
 *    only when the student presses a Read aloud button – the words to be read,
 *    which the panel speaks with a voice installed on this computer.
 * 3. Winning the cascade. Page styles can be very specific. Our rules use
 *    `:not(#rt-never)`, which matches every element (no element has that id)
 *    but adds the weight of an ID selector, so our `!important` rules beat most
 *    page rules without touching the page's own CSS.
 */
(() => {
  'use strict';

  // If the script is injected twice into the same page, keep the first copy.
  if (window.__readingToolbar) return;

  const VERSION = '1.4.0';
  const STYLE_ID = 'reading-toolbar-style';
  const B = ':not(#rt-never)'; // specificity boost, see note 3 above
  const B2 = B + B; // double boost, for rules that must win over our own rules

  const ATTR = {
    fontSize: 'data-rt-fs',
    lineHeight: 'data-rt-lh',
    hidden: 'data-rt-hidden',
    focusMain: 'data-rt-focus-main',
    focusTitle: 'data-rt-focus-title',
    focusPath: 'data-rt-focus-path',
    focusRoot: 'data-rt-focus',
    bodyUnlock: 'data-rt-unlock',
    paragraph: 'data-rt-para',
    clickRead: 'data-rt-click-read'
  };

  // ---------------------------------------------------------------------------
  // Options. The side panel sends keys only; the CSS values live here.
  // ---------------------------------------------------------------------------
  const DEFAULTS = Object.freeze({
    textScale: 1,
    lineSpacing: 'original',
    letterSpacing: 'original',
    font: 'original',
    theme: 'original',
    customBg: '#FDF6E3', // used when theme is 'custom'
    customFg: '#1F1F1F',
    tint: 'off',
    tintColour: '#FFE58A', // used when tint is 'custom'
    tintStrength: 'medium',
    ruler: 'off',
    rulerSize: 'medium',
    focus: false,
    clickToRead: false
  });
  // Settings that change the page on their own (the others only add detail,
  // e.g. which colour a custom theme uses).
  const MAIN_KEYS = ['textScale', 'lineSpacing', 'letterSpacing', 'font', 'theme', 'tint', 'ruler', 'focus', 'clickToRead'];

  const LINE_SPACING = {
    wider: { line: 1.8, paragraph: '1.2em' },
    widest: { line: 2.3, paragraph: '1.6em' }
  };

  const LETTER_SPACING = {
    wider: { letter: '0.05em', word: '0.12em' },
    widest: { letter: '0.1em', word: '0.24em' }
  };

  // Fonts come from shared/fonts.js (injected just before this file).
  const FONTS = {};
  for (const font of globalThis.RT_FONTS || []) FONTS[font.id] = font;
  const fontStack = (font) => (font.files ? `"RT-${font.id}", ${font.fallback}` : font.fallback);

  const THEMES = {
    cream: { bg: '#FBF5E6', fg: '#1F1F1F', link: '#1A4E8A', border: '#D9CFB8' },
    blue: { bg: '#E6F0FA', fg: '#14233A', link: '#0B4F9C', border: '#B9CCE0' },
    green: { bg: '#E8F3E6', fg: '#17301A', link: '#1B5585', border: '#BBD3B6' },
    peach: { bg: '#FCEBDD', fg: '#2B1D14', link: '#174E86', border: '#E2C6AE' },
    dark: { bg: '#1F2328', fg: '#ECEAE6', link: '#8EC5FF', border: '#3A4048' }
  };

  // Coloured overlays (like a reading overlay sheet), laid over the whole page.
  const TINTS = {
    yellow: '#FFE58A',
    blue: '#A9D4FF',
    green: '#B9EBB0',
    pink: '#FFC2DD',
    peach: '#FFCFA6',
    grey: '#BDBDBD'
  };
  const TINT_STRENGTH = { light: 0.18, medium: 0.32, strong: 0.48 };

  // Reading ruler height (px at 100% text size).
  const RULER_SIZES = { small: 34, medium: 58, large: 96 };

  const HIGHLIGHT_COLOURS = {
    yellow: '#FFE873',
    green: '#BDF0B3',
    blue: '#BFE1FF',
    pink: '#FFD1E8'
  };

  const MIN_SCALE = 0.5;
  const MAX_SCALE = 3;
  const MAX_TEXT_NODES = 15000; // keeps very large pages responsive

  // Elements an icon font is likely to use. We leave their font alone so icons
  // do not turn into letters when the student picks a new font.
  const FONT_EXCLUDE = [
    'i:empty', 'code', 'code *', 'pre', 'pre *', 'kbd', 'samp', 'tt', 'var',
    'svg', 'svg *', 'math', 'math *',
    '[class*="icon" i]', '[class*="fa-"]', '.fa', '.fas', '.far', '.fab', '.fal',
    '[class*="material-symbols"]', '[class*="material-icons"]', '[class*="glyph" i]',
    '[aria-hidden="true"]'
  ].join(', ');

  // Media keeps its own colours when a page colour theme is chosen.
  const THEME_EXCLUDE = [
    'img', 'picture', 'video', 'canvas', 'svg', 'svg *', 'iframe', 'object', 'embed',
    `[${ATTR.paragraph}]`, `[${ATTR.paragraph}] *`
  ].join(', ');

  // ---------------------------------------------------------------------------
  // State – everything we change is recorded here so it can be undone.
  // ---------------------------------------------------------------------------
  let settings = { ...DEFAULTS };
  let styleEl = null;
  const scaledEls = new Set(); // elements given data-rt-fs / data-rt-lh
  const fontSizeKeys = new Set(); // distinct sizes in use (tenths of a px)
  const lineHeightKeys = new Set();
  const focusEls = new Set(); // elements given a focus-mode attribute
  const paragraphEls = new Set(); // elements given data-rt-para
  const highlightEntries = new Map(); // id -> { kind, range | el, colour }
  let nextHighlightId = 1;
  const loadedFonts = new Map(); // font id -> FontFace[] added to the page
  let tintEl = null; // coloured overlay element (removed on Reset)
  let rulerEl = null; // reading ruler element (removed on Reset)
  let rulerParts = null;
  let rulerY = null;
  let clickedBlock = null; // paragraph clicked in "click to read" mode
  let focusMain = null;
  let focusFound = false;
  let lastPointerTarget = null;
  let observer = null;
  let refreshTimer = null;
  const pendingAdded = new Set();

  // CSS Custom Highlight API: highlights text without changing the DOM, so
  // clearing them can never break the page's own scripts.
  const highlightSupported = typeof Highlight === 'function' && !!(window.CSS && CSS.highlights);
  const highlights = {};

  // Remember the last place the student clicked, for "Highlight this paragraph".
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target && !event.target.nodeName.startsWith('READING-TOOLBAR-')) lastPointerTarget = event.target;
    },
    { capture: true, passive: true }
  );

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const HEX = /^#[0-9a-f]{6}$/i;

  function sanitise(input) {
    const s = { ...DEFAULTS, ...(input || {}) };
    const scale = Number(s.textScale);
    s.textScale = Number.isFinite(scale) ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)) : 1;
    if (!(s.lineSpacing in LINE_SPACING)) s.lineSpacing = 'original';
    if (!(s.letterSpacing in LETTER_SPACING)) s.letterSpacing = 'original';
    if (!(s.font in FONTS)) s.font = 'original';
    if (!(s.theme in THEMES) && s.theme !== 'custom') s.theme = 'original';
    if (!HEX.test(s.customBg)) s.customBg = DEFAULTS.customBg;
    if (!HEX.test(s.customFg)) s.customFg = DEFAULTS.customFg;
    if (!(s.tint in TINTS) && s.tint !== 'custom') s.tint = 'off';
    if (!HEX.test(s.tintColour)) s.tintColour = DEFAULTS.tintColour;
    if (!(s.tintStrength in TINT_STRENGTH)) s.tintStrength = 'medium';
    if (!['off', 'line', 'window'].includes(s.ruler)) s.ruler = 'off';
    if (!(s.rulerSize in RULER_SIZES)) s.rulerSize = 'medium';
    s.focus = Boolean(s.focus);
    s.clickToRead = Boolean(s.clickToRead);
    return s;
  }

  function isDefault(s) {
    return MAIN_KEYS.every((key) => s[key] === DEFAULTS[key]);
  }

  // Relative brightness (0 dark – 1 light), used to pick link colours.
  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function currentTheme() {
    if (settings.theme === 'custom') {
      const dark = luminance(settings.customBg) < 0.3;
      return {
        bg: settings.customBg,
        fg: settings.customFg,
        link: dark ? '#9CCBFF' : '#0B4F9C',
        border: `${settings.customFg}55`
      };
    }
    return THEMES[settings.theme] || null;
  }

  function ensureStyle() {
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
    }
    if (!styleEl.isConnected) {
      (document.head || document.documentElement).appendChild(styleEl);
    }
    return styleEl;
  }

  function mark(el, attr, value = '') {
    el.setAttribute(attr, value);
  }

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  // ---------------------------------------------------------------------------
  // Stylesheet – rebuilt from the current settings every time they change.
  // ---------------------------------------------------------------------------
  function buildCss() {
    const css = [];

    // Text size: one rule per distinct size in use (usually fewer than 40).
    for (const key of fontSizeKeys) {
      css.push(`[${ATTR.fontSize}="${key}"]${B}{font-size:${key / 10}px!important}`);
    }
    // Pages that set line-height in px would overlap when text gets bigger, so
    // we scale those too – but only if the student hasn't picked a spacing.
    if (settings.lineSpacing === 'original') {
      for (const key of lineHeightKeys) {
        css.push(`[${ATTR.lineHeight}="${key}"]${B}{line-height:${key / 10}px!important}`);
      }
    }

    const line = LINE_SPACING[settings.lineSpacing];
    if (line) {
      css.push(`html body *${B}:not(svg, svg *){line-height:${line.line}!important}`);
      css.push(`html body :is(p, li, dd, blockquote)${B}{margin-bottom:${line.paragraph}!important}`);
    }

    const letter = LETTER_SPACING[settings.letterSpacing];
    if (letter) {
      css.push(
        `html body *${B}:not(svg, svg *){letter-spacing:${letter.letter}!important;word-spacing:${letter.word}!important}`
      );
    }

    const font = FONTS[settings.font];
    if (font) {
      css.push(`html body *${B}:not(${FONT_EXCLUDE}){font-family:${fontStack(font)}!important}`);
    }

    const theme = currentTheme();
    if (theme) {
      css.push(
        `html${B}, html${B} body${B}{background-color:${theme.bg}!important;color:${theme.fg}!important}`,
        `html body *${B}:not(${THEME_EXCLUDE}){background-color:${theme.bg}!important;color:${theme.fg}!important;border-color:${theme.border}!important;text-shadow:none!important}`,
        `html body a${B2}, html body a${B} *${B}{color:${theme.link}!important;text-decoration-line:underline!important}`,
        `html body ::placeholder{color:${theme.fg}!important;opacity:.7!important}`
      );
    }

    // Focus mode. Hidden elements stay in the page; they are just not shown.
    css.push(
      `[${ATTR.hidden}]${B2}{display:none!important}`,
      `html[${ATTR.focusRoot}]${B}, html[${ATTR.focusRoot}] body${B}{overflow:auto!important}`,
      `html[${ATTR.focusRoot}] body[${ATTR.bodyUnlock}]${B}{position:static!important;top:auto!important}`,
      // Containers around the article become simple full-width blocks so the
      // article is not squeezed into a column that used to hold a sidebar.
      `[${ATTR.focusPath}]${B}{display:block!important;float:none!important;position:static!important;width:auto!important;min-width:0!important;max-width:none!important;margin-left:0!important;margin-right:0!important;left:auto!important;right:auto!important;transform:none!important}`,
      `[${ATTR.focusMain}]${B}{display:block!important;float:none!important;position:static!important;box-sizing:border-box!important;width:auto!important;max-width:min(100%, ${readingWidth()}px)!important;margin:0 auto!important;padding:24px 20px 64px!important;transform:none!important}`,
      `[${ATTR.focusTitle}]${B}{display:block!important;float:none!important;position:static!important;box-sizing:border-box!important;width:auto!important;max-width:min(100%, ${readingWidth()}px)!important;margin:0 auto!important;padding:32px 20px 0!important;transform:none!important}`,
      `[${ATTR.focusMain}] :is(img, video, figure)${B}{max-width:100%!important;height:auto!important}`
    );

    // Highlights.
    for (const [name, colour] of Object.entries(HIGHLIGHT_COLOURS)) {
      css.push(`::highlight(rt-${name}){background-color:${colour};color:#111}`);
      css.push(
        `[${ATTR.paragraph}="${name}"]${B2}{background-color:${colour}!important;color:#111!important;box-shadow:0 0 0 6px ${colour}!important;border-radius:4px!important}`
      );
    }
    // Read aloud: the sentence is underlined and the current word is boxed.
    css.push(
      '::highlight(rt-speaking-sentence){text-decoration-line:underline;text-decoration-thickness:3px;text-decoration-color:#2f6fd0}',
      '::highlight(rt-speaking-word){background-color:#24579e;color:#ffffff}'
    );
    // Click to read: show which paragraph a click will read.
    css.push(
      `html[${ATTR.clickRead}] body :is(${BLOCK_SELECTOR})${B}:hover{outline:2px dashed #2f6fd0!important;outline-offset:3px!important;cursor:pointer!important}`
    );
    css.push(
      `[${ATTR.paragraph}]${B} *${B}{color:#111!important;background-color:transparent!important}`,
      `[${ATTR.paragraph}] a${B2}{text-decoration-line:underline!important}`
    );

    return css.join('\n');
  }

  // Comfortable line length for focus mode, growing with the text size.
  function readingWidth() {
    return Math.round(760 * Math.max(1, settings.textScale));
  }

  function renderStyle() {
    ensureStyle().textContent = buildCss();
  }

  // ---------------------------------------------------------------------------
  // 1. Text size
  // ---------------------------------------------------------------------------
  function clearTextScale() {
    for (const el of scaledEls) {
      el.removeAttribute(ATTR.fontSize);
      el.removeAttribute(ATTR.lineHeight);
    }
    scaledEls.clear();
    fontSizeKeys.clear();
    lineHeightKeys.clear();
  }

  // Elements that directly contain visible text, plus form controls.
  function collectTextElements() {
    const found = new Set();
    if (!document.body) return found;
    const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION']);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || skip.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (parent.closest('svg')) return NodeFilter.FILTER_REJECT; // charts use their own units
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let count = 0;
    while (walker.nextNode() && count < MAX_TEXT_NODES) {
      found.add(walker.currentNode.parentElement);
      count += 1;
    }
    document.body.querySelectorAll('input, textarea, select, button').forEach((el) => found.add(el));
    return found;
  }

  /*
   * How text scaling works (and why it never "compounds"):
   * - We switch our own stylesheet off for a moment, so we read the page's
   *   ORIGINAL computed font sizes, then switch it back on.
   * - Each element that holds text gets an absolute size = original × scale.
   *   Because every value is absolute, nested elements are never scaled twice.
   * - All reads happen before all writes, in one go, so the page does not
   *   flicker and the browser only recalculates styles twice.
   */
  function applyTextScale() {
    clearTextScale();
    if (settings.textScale === 1) return;

    const scale = settings.textScale;
    const elements = collectTextElements();

    const sheet = ensureStyle().sheet;
    if (sheet) sheet.disabled = true;
    const reads = [];
    for (const el of elements) {
      const cs = getComputedStyle(el);
      reads.push([el, parseFloat(cs.fontSize), cs.lineHeight]);
    }
    if (sheet) sheet.disabled = false;

    for (const [el, size, lineHeight] of reads) {
      if (!size) continue; // font-size: 0 is often an icon trick – leave it
      const key = Math.round(size * scale * 10);
      el.setAttribute(ATTR.fontSize, String(key));
      fontSizeKeys.add(key);
      if (lineHeight.endsWith('px')) {
        const lhKey = Math.round(parseFloat(lineHeight) * scale * 10);
        el.setAttribute(ATTR.lineHeight, String(lhKey));
        lineHeightKeys.add(lhKey);
      }
      scaledEls.add(el);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Focus mode
  // ---------------------------------------------------------------------------
  // Class or id words that usually mean "not the article".
  const OUTER_CLUTTER = /(^|[\s_-])(ads?|adv|advert|adverts|advertisement|advertising|sponsor|sponsored|promo|promoted|banner|share|sharing|social|newsletter|subscribe|subscription|related|recommended|recommendations|outbrain|taboola|cookie|cookies|consent|gdpr|popup|pop-up|modal|overlay|sidebar|widget|comments)([\s_-]|$)/i;
  // Inside the article we are more careful (no "banner"/"overlay"/"widget",
  // which are often used for article images).
  const INNER_CLUTTER = /(^|[\s_-])(ads?|adv|advert|adverts|advertisement|advertising|sponsor|sponsored|promo|promoted|share|sharing|social|newsletter|subscribe|subscription|related|recommended|recommendations|outbrain|taboola|cookie|consent|popup|pop-up|modal|sidebar|comments)([\s_-]|$)/i;
  const INVISIBLE_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'BASE']);

  function nameOf(el) {
    const cls = typeof el.className === 'string' ? el.className : el.getAttribute('class') || '';
    return `${cls} ${el.id || ''}`;
  }

  function paragraphText(el) {
    let total = 0;
    el.querySelectorAll('p, pre, blockquote').forEach((p) => {
      total += p.textContent.trim().length;
    });
    return total;
  }

  function hasVisibleH1(el) {
    return [...el.querySelectorAll('h1')].some(isVisible);
  }

  /*
   * Find the main readable part of the page:
   * 1. the <article> with the most paragraph text (if it holds most of it),
   * 2. otherwise <main> / role="main",
   * 3. otherwise score paragraphs and pick the container that holds most text.
   */
  function findMainContent() {
    const body = document.body;
    if (!body) return null;
    const pageText = paragraphText(body);
    if (pageText < 200) return null;

    let best = null;

    const articles = [...body.querySelectorAll('article')].filter(isVisible);
    if (articles.length) {
      const scored = articles.map((a) => [a, paragraphText(a)]).sort((x, y) => y[1] - x[1]);
      if (scored[0][1] >= 400 && scored[0][1] >= pageText * 0.5) best = scored[0][0];
    }

    if (!best) {
      const mains = [...body.querySelectorAll('main, [role="main"]')].filter(isVisible);
      const main = mains.find((m) => paragraphText(m) >= 400);
      if (main) best = main;
    }

    if (!best) {
      const scores = new Map();
      body.querySelectorAll('p, pre, blockquote').forEach((p) => {
        const len = p.textContent.trim().length;
        if (len < 40 || !p.parentElement) return;
        const parent = p.parentElement;
        scores.set(parent, (scores.get(parent) || 0) + len);
        const grand = parent.parentElement;
        if (grand && grand !== body) scores.set(grand, (scores.get(grand) || 0) + len / 2);
      });
      let top = null;
      let topScore = 0;
      for (const [el, score] of scores) {
        if (score > topScore && isVisible(el)) {
          top = el;
          topScore = score;
        }
      }
      if (top && topScore >= 300) {
        // If the article continues in sibling blocks, widen to their parent.
        let own = paragraphText(top);
        while (top.parentElement && top.parentElement !== body) {
          const parentText = paragraphText(top.parentElement);
          if (parentText - own > own * 0.25) {
            top = top.parentElement;
            own = parentText;
          } else {
            break;
          }
        }
        best = top;
      }
    }

    return best;
  }

  /*
   * Many sites put the page title (h1) outside the article. Return the title
   * block to keep visible alongside the article, or null if the article
   * already contains it. Where the h1 shares a small wrapper with a byline,
   * keep the wrapper; where it sits in a big header with menus, keep just h1.
   */
  function findTitle(main) {
    if (hasVisibleH1(main)) return null;
    const h1 = [...document.body.querySelectorAll('h1')].find(isVisible);
    if (!h1 || h1.contains(main)) return null;
    const parent = h1.parentElement;
    if (
      parent && parent !== document.body && !parent.contains(main) &&
      !parent.querySelector('nav, [role="navigation"], ul, form') &&
      parent.textContent.trim().length < 600
    ) {
      return parent;
    }
    return h1;
  }

  function hideEl(el) {
    if (INVISIBLE_TAGS.has(el.tagName) || el === styleEl) return;
    mark(el, ATTR.hidden);
    focusEls.add(el);
  }

  function looksLikeClutter(el, pattern) {
    const tag = el.tagName;
    if (tag === 'NAV' || tag === 'ASIDE' || tag === 'DIALOG') return true;
    const role = el.getAttribute('role');
    if (role && /^(navigation|complementary|dialog|alertdialog|banner|contentinfo|search)$/.test(role)) return true;
    if (el.getAttribute('aria-modal') === 'true') return true;
    if (tag === 'IFRAME') {
      const src = `${el.src || ''} ${nameOf(el)} ${el.name || ''}`;
      return /doubleclick|googlesyndication|adservice|amazon-adsystem|(^|\W)ads?(\W|$)|advert/i.test(src);
    }
    if (tag === 'INS' && /adsbygoogle/.test(nameOf(el))) return true;
    if (pattern.test(nameOf(el))) return true;
    const label = el.getAttribute('aria-label') || '';
    return /advert|sponsor/i.test(label);
  }

  function hideInsideMain(main) {
    const mainText = Math.max(1, main.textContent.length);
    const all = main.querySelectorAll('*');
    const limit = Math.min(all.length, 6000);
    for (let i = 0; i < limit; i += 1) {
      const el = all[i];
      if (el.closest(`[${ATTR.hidden}]`)) continue; // already hidden via a parent
      let clutter = looksLikeClutter(el, INNER_CLUTTER);
      if (!clutter && el.children.length < 50) {
        // Pop-ups pinned to the screen inside the article.
        clutter = getComputedStyle(el).position === 'fixed';
      }
      if (!clutter) continue;
      // Safety: never hide something that holds the title or a big share of
      // the article's text.
      if (el.querySelector('h1') || el.textContent.length > mainText * 0.3) continue;
      hideEl(el);
    }
  }

  function enableFocus() {
    disableFocus();
    const root = document.documentElement;
    const body = document.body;
    if (!body) return;
    mark(root, ATTR.focusRoot);
    focusEls.add(root);
    if (getComputedStyle(body).position === 'fixed') {
      // Some pop-ups "lock" scrolling this way; undo it while focus mode is on.
      mark(body, ATTR.bodyUnlock);
      focusEls.add(body);
    }

    const main = findMainContent();
    focusFound = Boolean(main);

    if (main) {
      focusMain = main;
      mark(main, ATTR.focusMain);
      focusEls.add(main);
      const title = findTitle(main);
      if (title) {
        mark(title, ATTR.focusTitle);
        focusEls.add(title);
      }
      // "Keepers" are the article and its title. Everything on the way from
      // each keeper up to <body> stays; everything beside that path is hidden.
      const keepers = title ? [main, title] : [main];
      const keep = new Set();
      for (const keeper of keepers) {
        for (let el = keeper; el && el !== body && el !== root; el = el.parentElement) keep.add(el);
      }
      for (const el of keep) {
        if (keepers.includes(el)) continue;
        mark(el, ATTR.focusPath);
        focusEls.add(el);
        for (const child of el.children) if (!keep.has(child)) hideEl(child);
      }
      for (const child of body.children) if (!keep.has(child)) hideEl(child);
      hideInsideMain(main);
    } else {
      // No clear article (e.g. a home page or a search page). Only hide
      // things that are almost certainly in the way.
      for (const el of body.querySelectorAll('*')) {
        if (el.closest(`[${ATTR.hidden}]`)) continue;
        if (isPopUp(el)) hideEl(el);
      }
    }
  }

  // Pop-ups, cookie banners and pinned adverts.
  function isPopUp(el) {
    if (INVISIBLE_TAGS.has(el.tagName)) return false;
    const role = el.getAttribute('role');
    if (role === 'dialog' || role === 'alertdialog' || el.getAttribute('aria-modal') === 'true') return true;
    if (/(^|[\s_-])(ads?|advert|advertisement|sponsored|cookie|cookies|consent|gdpr|popup|pop-up|modal|newsletter)([\s_-]|$)/i.test(nameOf(el))) {
      return true;
    }
    if (el.tagName === 'INS' && /adsbygoogle/.test(nameOf(el))) return true;
    const pos = getComputedStyle(el).position;
    return pos === 'fixed' || pos === 'sticky';
  }

  function disableFocus() {
    for (const el of focusEls) {
      el.removeAttribute(ATTR.hidden);
      el.removeAttribute(ATTR.focusMain);
      el.removeAttribute(ATTR.focusTitle);
      el.removeAttribute(ATTR.focusPath);
      el.removeAttribute(ATTR.focusRoot);
      el.removeAttribute(ATTR.bodyUnlock);
    }
    focusEls.clear();
    focusMain = null;
    focusFound = false;
  }

  // Content that appears later (pop-ups, lazy adverts) while focus mode is on.
  function refreshFocus(added) {
    if (focusMain && !focusMain.isConnected) {
      // The site replaced its content (common on app-like sites). Start again.
      enableFocus();
      return;
    }
    for (const el of added) {
      if (!el.isConnected || el.nodeType !== 1 || el.hasAttribute(ATTR.hidden)) continue;
      if (focusMain) {
        if (el.contains(focusMain)) continue;
        if (focusMain.contains(el)) {
          if (looksLikeClutter(el, INNER_CLUTTER) && !el.querySelector('h1') &&
              el.textContent.length < focusMain.textContent.length * 0.3) {
            hideEl(el);
          }
          continue;
        }
        // Outside the article: hide pop-ups and clutter, leave anything else.
        if (isPopUp(el) || looksLikeClutter(el, OUTER_CLUTTER)) hideEl(el);
      } else if (isPopUp(el)) {
        hideEl(el);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Keeping up with pages that change after loading
  // ---------------------------------------------------------------------------
  function updateObserver() {
    const needed = settings.textScale !== 1 || settings.focus;
    if (needed && !observer) {
      observer = new MutationObserver(onMutations);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    } else if (!needed && observer) {
      observer.disconnect();
      observer = null;
      clearTimeout(refreshTimer);
      refreshTimer = null;
      pendingAdded.clear();
    }
  }

  function onMutations(mutations) {
    let relevant = false;
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node === styleEl || (node.nodeName && node.nodeName.startsWith('READING-TOOLBAR-'))) continue;
        if (node.nodeType === 1) {
          relevant = true;
          if (pendingAdded.size < 500) pendingAdded.add(node);
        } else if (node.nodeType === 3 && node.nodeValue.trim()) {
          relevant = true;
        }
      }
    }
    // Some sites rebuild <head>; put our stylesheet back if it was removed.
    if (styleEl && !styleEl.isConnected) renderStyle();
    if (!relevant || refreshTimer) return;
    // Throttle: at most one refresh every 800 ms, however busy the page is.
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      const added = [...pendingAdded];
      pendingAdded.clear();
      if (settings.textScale !== 1) {
        applyTextScale();
        renderStyle();
      }
      if (settings.focus) refreshFocus(added);
      if (observer) observer.takeRecords(); // ignore our own changes
    }, 800);
  }

  // ---------------------------------------------------------------------------
  // 6. Highlighting
  // ---------------------------------------------------------------------------
  function highlightFor(colour) {
    if (!highlights[colour]) {
      highlights[colour] = new Highlight();
      CSS.highlights.set(`rt-${colour}`, highlights[colour]);
    }
    return highlights[colour];
  }

  function highlightSelection(colour) {
    if (!(colour in HIGHLIGHT_COLOURS)) colour = 'yellow';
    if (!highlightSupported) return { ok: false, reason: 'unsupported' };
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return { ok: false, reason: 'no-selection' };
    }
    ensureStyle();
    if (!styleEl.textContent) renderStyle();
    let added = 0;
    for (let i = 0; i < selection.rangeCount; i += 1) {
      const range = selection.getRangeAt(i);
      if (!range.toString().trim()) continue;
      // Remove the same text from other colours so the newest colour shows.
      for (const hl of Object.values(highlights)) {
        for (const r of [...hl]) {
          if (r.compareBoundaryPoints(Range.START_TO_START, range) === 0 &&
              r.compareBoundaryPoints(Range.END_TO_END, range) === 0) {
            hl.delete(r);
            for (const [id, entry] of highlightEntries) if (entry.range === r) highlightEntries.delete(id);
          }
        }
      }
      const copy = range.cloneRange();
      highlightFor(colour).add(copy);
      highlightEntries.set(nextHighlightId++, { kind: 'range', range: copy, colour });
      added += 1;
    }
    selection.removeAllRanges(); // so the student sees the highlight colour
    return added ? { ok: true } : { ok: false, reason: 'no-selection' };
  }

  const BLOCK_SELECTOR =
    'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, td, th, pre, figcaption, summary, caption, label';

  function blockFor(node) {
    let el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !document.body || !document.body.contains(el) || el === document.body) return null;
    let block = el.closest(BLOCK_SELECTOR);
    if (!block) {
      // No paragraph tag: use the nearest block-level element.
      while (el && el !== document.body) {
        const display = getComputedStyle(el).display;
        if (!display.startsWith('inline') && display !== 'contents') {
          block = el;
          break;
        }
        el = el.parentElement;
      }
    }
    if (!block || block === document.body) return null;
    const textLength = block.textContent.trim().length;
    // Too empty, or so big it is a whole section rather than a paragraph.
    if (textLength === 0 || textLength > 4000) return null;
    return block;
  }

  // The paragraph the student is "on": where they clicked or selected, or
  // failing that the text nearest the top-middle of the screen.
  function currentParagraph() {
    const selection = window.getSelection();
    if (selection && selection.anchorNode) {
      const block = blockFor(selection.anchorNode);
      if (block) return block;
    }
    if (lastPointerTarget && lastPointerTarget.isConnected) {
      const block = blockFor(lastPointerTarget);
      if (block) return block;
    }
    const x = window.innerWidth / 2;
    for (const fraction of [0.35, 0.45, 0.25, 0.55, 0.65]) {
      const block = blockFor(document.elementFromPoint(x, window.innerHeight * fraction));
      if (block) return block;
    }
    return null;
  }

  function highlightParagraph(colour) {
    if (!(colour in HIGHLIGHT_COLOURS)) colour = 'yellow';
    const block = currentParagraph();
    if (!block) return { ok: false, reason: 'no-paragraph' };
    ensureStyle();
    if (!styleEl.textContent) renderStyle();
    for (const [id, entry] of highlightEntries) if (entry.el === block) highlightEntries.delete(id);
    if (block.getAttribute(ATTR.paragraph) === colour) {
      // Pressing again on the same paragraph turns it off.
      block.removeAttribute(ATTR.paragraph);
      paragraphEls.delete(block);
      return { ok: true, removed: true };
    }
    mark(block, ATTR.paragraph, colour);
    paragraphEls.add(block);
    highlightEntries.set(nextHighlightId++, { kind: 'para', el: block, colour });
    return { ok: true };
  }

  function clearHighlights() {
    for (const [colour, hl] of Object.entries(highlights)) {
      hl.clear();
      CSS.highlights.delete(`rt-${colour}`);
      delete highlights[colour];
    }
    for (const el of paragraphEls) el.removeAttribute(ATTR.paragraph);
    paragraphEls.clear();
    highlightEntries.clear();
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // 6b. My highlights – a list the student can copy or save
  // ---------------------------------------------------------------------------
  function entryStart(entry) {
    const range = document.createRange();
    if (entry.kind === 'range') range.setStart(entry.range.startContainer, entry.range.startOffset);
    else range.setStartBefore(entry.el);
    return range;
  }

  function liveEntries() {
    const list = [];
    for (const [id, entry] of highlightEntries) {
      const node = entry.kind === 'range' ? entry.range.startContainer : entry.el;
      if (!node || !node.isConnected || (entry.kind === 'range' && entry.range.collapsed)) {
        highlightEntries.delete(id);
        continue;
      }
      list.push([id, entry]);
    }
    // Page order, top to bottom.
    list.sort((a, b) => entryStart(a[1]).compareBoundaryPoints(Range.START_TO_START, entryStart(b[1])));
    return list;
  }

  function listHighlights() {
    return {
      ok: true,
      title: document.title,
      url: location.href,
      items: liveEntries().map(([id, entry]) => ({
        id,
        colour: entry.colour,
        text: (entry.kind === 'range' ? entry.range.toString() : entry.el.innerText || entry.el.textContent)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 2000)
      })).filter((item) => item.text)
    };
  }

  function removeHighlight(id) {
    const entry = highlightEntries.get(id);
    if (!entry) return { ok: false };
    if (entry.kind === 'range') {
      for (const hl of Object.values(highlights)) hl.delete(entry.range);
    } else {
      entry.el.removeAttribute(ATTR.paragraph);
      paragraphEls.delete(entry.el);
    }
    highlightEntries.delete(id);
    return { ok: true };
  }

  function showHighlight(id) {
    const entry = highlightEntries.get(id);
    if (!entry) return { ok: false };
    const el = entry.kind === 'range' ? entry.range.startContainer.parentElement : entry.el;
    if (el) el.scrollIntoView({ block: 'center' });
    return { ok: true };
  }

  function hasHighlights() {
    return paragraphEls.size > 0 || Object.values(highlights).some((hl) => hl.size > 0);
  }

  // ---------------------------------------------------------------------------
  // 8. Read aloud – collecting the words, and showing which word is being read
  // ---------------------------------------------------------------------------
  // The side panel does the speaking (with voices on this computer only). This
  // part works out WHAT to read, and marks each word on the page as it is read.
  // The text goes only to the side panel; it is not stored anywhere.
  const MAX_SPEECH_CHARS = 20000;
  let speechSegments = []; // [{ node, nodeStart, textStart, length }]
  const speakingWord = highlightSupported ? new Highlight() : null;
  const speakingSentence = highlightSupported ? new Highlight() : null;
  if (speakingWord) {
    speakingWord.priority = 20; // shows on top of the student's own highlights
    speakingSentence.priority = 10;
  }

  // Ranges to read, in page order.
  function rangesToRead(kind) {
    if (kind === 'selection') {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return [];
      const ranges = [];
      for (let i = 0; i < selection.rangeCount; i += 1) ranges.push(selection.getRangeAt(i).cloneRange());
      return ranges;
    }
    if (kind === 'clicked') {
      if (!clickedBlock || !clickedBlock.isConnected) return [];
      const range = document.createRange();
      range.selectNodeContents(clickedBlock);
      return [range];
    }
    if (kind === 'paragraph') {
      const block = currentParagraph();
      if (!block) return [];
      const range = document.createRange();
      range.selectNodeContents(block);
      return [range];
    }
    if (kind === 'highlights') {
      const ranges = [];
      for (const hl of Object.values(highlights)) for (const r of hl) if (!r.collapsed) ranges.push(r);
      for (const el of paragraphEls) {
        if (!el.isConnected) continue;
        const range = document.createRange();
        range.selectNodeContents(el);
        ranges.push(range);
      }
      ranges.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b));
      // Drop ranges that sit inside an earlier one, so nothing is read twice.
      const result = [];
      for (const range of ranges) {
        const last = result[result.length - 1];
        if (last && last.compareBoundaryPoints(Range.END_TO_END, range) >= 0) continue;
        result.push(range);
      }
      return result;
    }
    return [];
  }

  function textNodesIn(range) {
    const root = range.commonAncestorContainer;
    if (root.nodeType === 3) return [root];
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  /*
   * Build one string to read, plus a map from each part of that string back to
   * the text node it came from. Whitespace is turned into plain spaces one for
   * one, so positions in the string still match positions in the page.
   */
  function prepareSpeech(kind) {
    clearSpoken();
    speechSegments = [];
    const ranges = rangesToRead(kind);
    if (!ranges.length) return { ok: false, reason: kind === 'highlights' ? 'no-highlights' : `no-${kind}` };

    const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
    const shown = new Map();
    const isShown = (el) => {
      if (!shown.has(el)) shown.set(el, el.checkVisibility ? el.checkVisibility() : isVisible(el));
      return shown.get(el);
    };
    let text = '';
    let lastBlock = null;

    outer: for (const range of ranges) {
      for (const node of textNodesIn(range)) {
        const parent = node.parentElement;
        if (!parent || skip.has(parent.tagName) || !isShown(parent)) continue;
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.length;
        if (end <= start) continue;
        const raw = node.nodeValue.slice(start, end);
        if (!raw.trim()) {
          if (text && !text.endsWith(' ')) text += ' ';
          continue;
        }
        // A new heading or paragraph: add a full stop and a line break so the
        // voice pauses instead of running the two together.
        const block = parent.closest(BLOCK_SELECTOR) || parent.closest('div, section, article, main') || parent;
        if (text && block !== lastBlock) text += /[.!?:;]\s*$/.test(text) ? '\n' : '.\n';
        lastBlock = block;
        speechSegments.push({ node, nodeStart: start, textStart: text.length, length: end - start });
        text += raw.replace(/\s/g, ' ');
        if (text.length >= MAX_SPEECH_CHARS) break outer;
      }
    }
    if (!text.trim()) return { ok: false, reason: kind === 'highlights' ? 'no-highlights' : `no-${kind}` };
    return { ok: true, text, truncated: text.length >= MAX_SPEECH_CHARS };
  }

  // Turn a [start, end) slice of the spoken string back into a page Range.
  function rangeForText(start, end) {
    const segs = speechSegments;
    const first = segs.find((s) => start < s.textStart + s.length && end > s.textStart);
    if (!first) return null;
    let last = first;
    for (const s of segs) {
      if (s.textStart >= end) break;
      if (s.textStart + s.length > start) last = s;
    }
    if (!first.node.isConnected || !last.node.isConnected) return null;
    const range = document.createRange();
    range.setStart(first.node, first.nodeStart + Math.max(0, start - first.textStart));
    range.setEnd(last.node, last.nodeStart + Math.min(last.length, end - last.textStart));
    return range;
  }

  function markSpoken(target, start, end) {
    if (!speakingWord) return;
    ensureStyle();
    if (!styleEl.textContent) renderStyle();
    const range = rangeForText(start, end);
    target.clear();
    if (!range) return;
    target.add(range);
    CSS.highlights.set(target === speakingWord ? 'rt-speaking-word' : 'rt-speaking-sentence', target);
    if (target === speakingWord || !speakingWord.size) {
      // Keep the word being read on screen.
      const rect = range.getBoundingClientRect();
      if (rect.height && (rect.top < 0 || rect.bottom > window.innerHeight)) {
        range.startContainer.parentElement.scrollIntoView({ block: 'center' });
      }
    }
  }

  function clearSpoken() {
    if (!speakingWord) return;
    speakingWord.clear();
    speakingSentence.clear();
    CSS.highlights.delete('rt-speaking-word');
    CSS.highlights.delete('rt-speaking-sentence');
  }

  // The panel opens a connection while it reads. If the panel is closed or the
  // reading stops, the connection drops and the marks are removed.
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onConnect) {
    chrome.runtime.onConnect.addListener((port) => {
      if (port.name !== 'rt-speech') return;
      port.onMessage.addListener((msg) => {
        if (!msg) return;
        if (msg.type === 'sentence') {
          speakingWord.clear();
          markSpoken(speakingSentence, msg.start, msg.end);
        } else if (msg.type === 'word') {
          markSpoken(speakingWord, msg.start, msg.end);
        }
      });
      port.onDisconnect.addListener(clearSpoken);
    });
  }

  // ---------------------------------------------------------------------------
  // 9. Screenshot – choosing an area of the screen
  // ---------------------------------------------------------------------------
  // The side panel takes the picture (chrome.tabs.captureVisibleTab). This part
  // only shows a temporary overlay so the student can drag out a rectangle,
  // then removes it before the picture is taken.
  const OVERLAY_TAG = 'reading-toolbar-overlay';
  let areaPicker = null;

  function selectArea() {
    cancelArea();
    return new Promise((resolve) => {
      const host = document.createElement(OVERLAY_TAG);
      // `all: initial` stops page styles (and our own page colours) reaching it.
      host.setAttribute(
        'style',
        'all: initial !important; display: block !important; position: fixed !important; inset: 0 !important; ' +
          'z-index: 2147483647 !important; cursor: crosshair !important; touch-action: none !important;'
      );
      host.tabIndex = -1;
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `
        <style>
          .shade { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.35); }
          .box { position: fixed; display: none; border: 3px solid #fff; outline: 2px solid #24579e;
                 box-shadow: 0 0 0 100vmax rgba(15, 23, 42, 0.45); }
          .tip { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); max-width: 90vw;
                 background: #1b2330; color: #fff; font: 600 16px/1.4 system-ui, sans-serif;
                 padding: 10px 16px; border-radius: 10px; pointer-events: none; text-align: center; }
        </style>
        <div class="shade"></div>
        <div class="box"></div>
        <div class="tip" role="status">Drag to choose an area. Press Enter for the whole screen or Esc to cancel.</div>`;
      const shade = root.querySelector('.shade');
      const box = root.querySelector('.box');
      const tip = root.querySelector('.tip');
      let startX = 0;
      let startY = 0;
      let rect = null;
      let dragging = false;

      const draw = () => {
        box.style.left = `${rect.x}px`;
        box.style.top = `${rect.y}px`;
        box.style.width = `${rect.width}px`;
        box.style.height = `${rect.height}px`;
      };
      const onDown = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        dragging = true;
        startX = event.clientX;
        startY = event.clientY;
        rect = { x: startX, y: startY, width: 0, height: 0 };
        host.setPointerCapture(event.pointerId);
        shade.style.display = 'none';
        tip.style.display = 'none';
        box.style.display = 'block';
        draw();
      };
      const onMove = (event) => {
        if (!dragging) return;
        rect = {
          x: Math.min(startX, event.clientX),
          y: Math.min(startY, event.clientY),
          width: Math.abs(event.clientX - startX),
          height: Math.abs(event.clientY - startY)
        };
        draw();
      };
      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        if (!rect || rect.width < 8 || rect.height < 8) {
          // Too small to be on purpose: let them try again.
          box.style.display = 'none';
          shade.style.display = '';
          tip.style.display = '';
          return;
        }
        finish({ ok: true, rect });
      };
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish({ ok: false, reason: 'cancelled' });
        } else if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          finish({ ok: true, rect: null });
        }
      };

      function finish(result) {
        host.removeEventListener('pointerdown', onDown);
        host.removeEventListener('pointermove', onMove);
        host.removeEventListener('pointerup', onUp);
        window.removeEventListener('keydown', onKey, true);
        host.remove();
        areaPicker = null;
        // Give the browser time to repaint without the overlay before the
        // panel takes the picture.
        setTimeout(() => {
          resolve({ ...result, viewport: { width: window.innerWidth, height: window.innerHeight } });
        }, 120);
      }

      host.addEventListener('pointerdown', onDown);
      host.addEventListener('pointermove', onMove);
      host.addEventListener('pointerup', onUp);
      window.addEventListener('keydown', onKey, true);
      document.documentElement.appendChild(host);
      host.focus({ preventScroll: true });
      areaPicker = { finish };
    });
  }

  function cancelArea() {
    if (areaPicker) areaPicker.finish({ ok: false, reason: 'cancelled' });
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // 10. Reading fonts
  // ---------------------------------------------------------------------------
  /*
   * Font files inside the extension are read as bytes and added with the
   * FontFace API. Because no URL is loaded by the page, a website's security
   * rules (Content Security Policy) can't block them. A missing optional font
   * file is simply skipped, and the fallback fonts are used.
   */
  async function loadFont(id) {
    const font = FONTS[id];
    if (!font || !font.files || loadedFonts.has(id)) return;
    loadedFonts.set(id, []);
    for (const [path, weight] of font.files) {
      try {
        const response = await fetch(chrome.runtime.getURL(path));
        if (!response.ok) continue;
        const face = new FontFace(`RT-${id}`, await response.arrayBuffer(), { weight: String(weight) });
        await face.load();
        document.fonts.add(face);
        loadedFonts.get(id).push(face);
      } catch {
        // File not added yet (optional fonts) – the fallback fonts are used.
      }
    }
  }

  function unloadFonts() {
    for (const faces of loadedFonts.values()) for (const face of faces) document.fonts.delete(face);
    loadedFonts.clear();
  }

  // ---------------------------------------------------------------------------
  // 11. Overlays: colour tint and reading ruler
  // ---------------------------------------------------------------------------
  // Both are single elements placed over the page with `pointer-events: none`,
  // so clicks and scrolling go straight through. `all: initial` keeps page
  // styles (and our own page colours) off them. Reset removes them.
  function makeOverlay(tag, zIndex) {
    const el = document.createElement(tag);
    el.setAttribute(
      'style',
      `all: initial !important; display: block !important; position: fixed !important; inset: 0 !important; ` +
        `pointer-events: none !important; z-index: ${zIndex} !important;`
    );
    el.setAttribute('aria-hidden', 'true');
    document.documentElement.appendChild(el);
    return el;
  }

  function updateTint() {
    if (settings.tint === 'off') {
      if (tintEl) tintEl.remove();
      tintEl = null;
      return;
    }
    if (!tintEl || !tintEl.isConnected) tintEl = makeOverlay('reading-toolbar-tint', 2147483645);
    const colour = settings.tint === 'custom' ? settings.tintColour : TINTS[settings.tint];
    tintEl.style.setProperty('background-color', colour, 'important');
    tintEl.style.setProperty('opacity', String(TINT_STRENGTH[settings.tintStrength]), 'important');
    tintEl.style.setProperty('mix-blend-mode', 'multiply', 'important');
  }

  function rulerHeight() {
    return Math.round(RULER_SIZES[settings.rulerSize] * Math.max(1, settings.textScale));
  }

  function positionRuler() {
    if (!rulerParts) return;
    const height = rulerHeight();
    if (rulerY === null) rulerY = Math.round(window.innerHeight * 0.4);
    const top = Math.max(0, Math.min(window.innerHeight - height, rulerY - height / 2));
    rulerParts.band.style.top = `${top}px`;
    rulerParts.band.style.height = `${height}px`;
    rulerParts.above.style.height = `${top}px`;
    rulerParts.below.style.top = `${top + height}px`;
  }

  let rulerFrame = 0;
  function onRulerMove(event) {
    rulerY = event.clientY;
    if (!rulerFrame) {
      rulerFrame = requestAnimationFrame(() => {
        rulerFrame = 0;
        positionRuler();
      });
    }
  }

  function updateRuler() {
    if (settings.ruler === 'off') {
      if (rulerEl) {
        rulerEl.remove();
        document.removeEventListener('pointermove', onRulerMove, true);
        window.removeEventListener('resize', positionRuler);
      }
      rulerEl = null;
      rulerParts = null;
      return;
    }
    if (!rulerEl || !rulerEl.isConnected) {
      rulerEl = makeOverlay('reading-toolbar-ruler', 2147483646);
      const root = rulerEl.attachShadow({ mode: 'closed' });
      root.innerHTML = `
        <style>
          div { position: fixed; left: 0; right: 0; }
          .above { top: 0; }
          .below { bottom: 0; }
          .shade { background: rgba(15, 23, 42, 0.55); }
          .band { box-sizing: border-box; }
          .line .band { background: rgba(255, 214, 51, 0.28); border-top: 3px solid rgba(36, 87, 158, 0.75);
                        border-bottom: 3px solid rgba(36, 87, 158, 0.75); }
          .line .shade { display: none; }
        </style>
        <section class="wrap"><div class="shade above"></div><div class="band"></div><div class="shade below"></div></section>`;
      rulerParts = {
        wrap: root.querySelector('.wrap'),
        band: root.querySelector('.band'),
        above: root.querySelector('.above'),
        below: root.querySelector('.below')
      };
      document.addEventListener('pointermove', onRulerMove, { capture: true, passive: true });
      window.addEventListener('resize', positionRuler);
    }
    rulerParts.wrap.className = `wrap ${settings.ruler}`;
    positionRuler();
  }

  // ---------------------------------------------------------------------------
  // 12. Click to read
  // ---------------------------------------------------------------------------
  // When on, clicking a paragraph asks the panel to read it aloud. Links,
  // buttons and form fields still work as normal.
  function onClickToRead(event) {
    if (!settings.clickToRead || event.button !== 0) return;
    if (event.target.closest && event.target.closest('a, button, input, textarea, select, label, summary, [contenteditable], [role="button"]')) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return; // the student is selecting text
    const block = blockFor(event.target);
    if (!block) return;
    clickedBlock = block;
    try {
      chrome.runtime.sendMessage({ type: 'click-read' });
    } catch {
      // The extension was reloaded; nothing to do.
    }
  }

  function updateClickToRead() {
    const root = document.documentElement;
    if (settings.clickToRead) {
      root.setAttribute(ATTR.clickRead, '');
      document.addEventListener('click', onClickToRead, true);
    } else {
      root.removeAttribute(ATTR.clickRead);
      document.removeEventListener('click', onClickToRead, true);
      clickedBlock = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Public API used by the side panel
  // ---------------------------------------------------------------------------
  function getState() {
    return {
      ok: true,
      version: VERSION,
      settings: { ...settings },
      changed: !isDefault(settings) || hasHighlights(),
      hasHighlights: hasHighlights(),
      focusFound,
      isPdf: document.contentType === 'application/pdf',
      highlightSupported
    };
  }

  function apply(next) {
    const incoming = sanitise(next);
    const previous = settings;
    settings = incoming;

    if (isDefault(settings) && !hasHighlights()) {
      reset();
      return getState();
    }

    const sizeChanged = previous.textScale !== settings.textScale;
    if (sizeChanged) applyTextScale();
    if (previous.focus !== settings.focus) {
      if (settings.focus) enableFocus();
      else disableFocus();
    }
    if (FONTS[settings.font]) loadFont(settings.font);
    renderStyle();
    updateTint();
    updateRuler();
    updateClickToRead();
    updateObserver();
    if (observer) observer.takeRecords(); // ignore our own changes
    return getState();
  }

  function reset() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    clearTimeout(refreshTimer);
    refreshTimer = null;
    pendingAdded.clear();
    disableFocus();
    clearTextScale();
    clearHighlights();
    clearSpoken();
    cancelArea();
    settings = { ...DEFAULTS };
    updateTint();
    updateRuler();
    updateClickToRead();
    unloadFonts();
    if (styleEl) styleEl.remove();
    styleEl = null;
    settings = { ...DEFAULTS };
    return getState();
  }

  window.__readingToolbar = Object.freeze({
    version: VERSION,
    apply,
    getState,
    highlightSelection,
    highlightParagraph,
    clearHighlights: () => {
      clearHighlights();
      return getState();
    },
    reset,
    prepareSpeech,
    clearSpoken: () => {
      clearSpoken();
      return { ok: true };
    },
    selectArea,
    cancelArea,
    listHighlights,
    removeHighlight,
    showHighlight
  });
})();
