/*
 * Taylor-Made Reading – service worker.
 *
 * Why we handle the click ourselves instead of using
 * sidePanel.setPanelBehavior({ openPanelOnActionClick: true }):
 * clicking the toolbar icon is the user gesture that grants the `activeTab`
 * permission for the current page. Chrome documents this grant for
 * `action.onClicked`, so we listen for that event, open the side panel
 * ourselves, and tell the panel that it may now work on this tab.
 *
 * The keyboard shortcut (`_execute_action`, Alt+Shift+R by default) fires the
 * same event, so it opens the panel and grants access in the same way.
 */

const AUTO_SCRIPT_ID = 'reading-toolbar-auto';

chrome.action.onClicked.addListener((tab) => {
  // sidePanel.open() must be called straight away, while Chrome still
  // treats this as a user gesture. Do not put an `await` before it.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
    console.warn('Taylor-Made Reading: could not open the side panel.', error);
  });

  // Tell an open panel that it may now work on this tab. If the panel is
  // only just opening, it checks the active tab itself when it loads.
  chrome.runtime
    .sendMessage({ type: 'access-granted', tabId: tab.id })
    .catch(() => {
      // No panel is listening yet – that is fine.
    });
});

/*
 * Right-click → "Read aloud with Taylor-Made Reading".
 * Choosing the menu item also grants `activeTab` for that page, so the panel
 * can read the selected words even if it wasn't open.
 */
const READ_MENU_ID = 'tmr-read-selection';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: READ_MENU_ID,
    title: 'Read aloud with Taylor-Made Reading',
    contexts: ['selection']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== READ_MENU_ID || !tab) return;
  // Open the panel first, while Chrome still counts this as the user's click.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  // A panel that is just opening picks this up when it starts.
  chrome.storage.session.set({ pendingRead: { tabId: tab.id, at: Date.now() } }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'read-selection', tabId: tab.id }).catch(() => {});
});

/*
 * Keep the optional "use on every website" content script in step with the
 * permission. If the student (or an admin) removes the site permission in
 * chrome://extensions, unregister the script so nothing runs without consent.
 */
chrome.permissions.onRemoved.addListener(async () => {
  const granted = await chrome.permissions.contains({
    origins: ['https://*/*', 'http://*/*']
  });
  if (granted) return;
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT_ID] });
  } catch {
    // Not registered – nothing to do.
  }
  const { prefs } = await chrome.storage.local.get('prefs');
  if (prefs && prefs.auto) {
    prefs.auto = false;
    await chrome.storage.local.set({ prefs });
  }
});
