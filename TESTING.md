# Manual test checklist – Taylor-Made Reading for Word

Use a test document with:
- a heading
- a few paragraphs, one with a single bigger or different-font word
- a table
- some text you have highlighted yourself

Try it in Word on the web first, then in desktop Word on Windows or Mac (see "Using it in desktop Word" in the README).

## Setup
- [ ] `https://…/support.html` opens in a browser (the files are online).
- [ ] The manifest uploads without errors. A **Taylor-Made Reading** button with the glasses-and-beard icon appears on the **Home** tab.
- [ ] Clicking it opens the panel on the right, showing the logo and "© Mr Taylor" at the bottom.
- [ ] In desktop Word, the same button appears and the panel works the same way. **Space between letters** is shown there.

## Text size, spacing and font
- [ ] **A+** makes all text bigger in steps. Headings stay bigger than body text. The % updates.
- [ ] **A−** makes it smaller. The buttons stop at 80% and 250%.
- [ ] The paragraph with one bigger word keeps that word bigger.
- [ ] **Space between lines**: Wider is 1.5 lines and Widest is double, with more space between paragraphs.
- [ ] **Space between letters** (desktop Word only): Wider and Widest. On the web this option is not shown.
- [ ] **Font**: Arial, Verdana and Comic Sans change all the text.
- [ ] Combining settings works, e.g. 150% + Widest + Verdana.
- [ ] Type a new paragraph, then press A+. The new paragraph grows the same way as the rest.

## Reset
- [ ] Press **Reset document**. Every size, font and spacing goes back exactly as it was, including the mixed paragraph and the table. Your own highlights are still there.
- [ ] Change some settings, save and close the document, open it again and open the panel. The panel shows the settings in use, and **Reset document** still puts everything back.
- [ ] Ctrl+Z (Undo) also undoes a change.

## Highlight
- [ ] With nothing selected, **Highlight selected words** shows a helpful message.
- [ ] Select some words, choose a colour and press it. The words are highlighted in that colour.
- [ ] Click in a paragraph and press **Highlight this paragraph**. Pressing it again removes the highlight.
- [ ] With words selected, **Clear highlights** clears just those.
- [ ] With nothing selected, the first press of **Clear highlights** asks you to press again, and the second press clears all highlights.

## Read aloud
- [ ] The **Voice** list shows voices from this computer (no online "Google" or "Natural" voices).
- [ ] **Read selected words**, **Read this paragraph** and **Read from here to the end** each read the right text.
- [ ] Each word is marked in the document as it is read (on older Word, each word is selected instead), and the document scrolls to keep up.
- [ ] **Pause / Resume** and **Stop** in the footer work. Stop removes the mark.
- [ ] **Slower / Faster** change the speed.

## My settings
- [ ] With **Remember my settings** on, change some settings, then open the panel in a different document. It asks "Use your saved settings?" and the document isn't changed until you choose **Yes, use them**.
- [ ] Turning **Remember my settings** off clears what was saved.

## Edge cases
- [ ] Opening a read-only or view-only document and pressing A+ shows a clear "can't be changed" message.
- [ ] Opening `taskpane.html` directly in a browser (not in Word) shows "Open this from Word".
- [ ] Keyboard: Tab reaches every control with a visible focus ring. Arrow keys move between choices, and Space/Enter press buttons.
- [ ] Screen reader (Narrator, NVDA or VoiceOver): buttons, groups and switches are announced clearly, and status messages are read out.
