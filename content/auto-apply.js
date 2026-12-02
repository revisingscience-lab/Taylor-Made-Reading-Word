/*
 * Taylor-Made Reading – automatic mode.
 *
 * Only runs if the student turned on "Use my settings on every website" and
 * allowed Chrome's site permission. It is registered at that moment with
 * chrome.scripting.registerContentScripts (see sidepanel.js) and is removed
 * again when the option is turned off.
 *
 * It applies the saved look (size, spacing, font, colours, overlay, ruler).
 * Focus mode and click-to-read are not applied automatically.
 */
(async () => {
  'use strict';
  const reader = window.__readingToolbar;
  if (!reader) return;

  const usable = (prefs) => prefs && prefs.remember && prefs.auto && prefs.settings;

  const { prefs } = await chrome.storage.local.get('prefs');
  // Focus mode and click-to-read are only switched on from the panel.
  if (usable(prefs)) reader.apply({ ...prefs.settings, focus: false, clickToRead: false });

  // Keep open pages in step when the student changes a setting elsewhere.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.prefs) return;
    const next = changes.prefs.newValue;
    if (!usable(next)) return;
    const { focus, clickToRead } = reader.getState().settings; // leave these as they are
    reader.apply({ ...next.settings, focus, clickToRead });
  });
})();
