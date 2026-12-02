# Taylor-Made Reading for Word (version 1.0)

© Mr Taylor

A Word add-in that opens the Taylor-Made Reading tools in a panel beside the document, with the same design as the Chrome extension. It works in desktop Word on Windows and Mac, and in Word on the web. Desktop Word also gets the letter-spacing option, which Word on the web doesn't allow.

| Tool | What it does |
|---|---|
| **Text size** | A− / A+ from 80% to 250%. Headings stay bigger than body text. |
| **Spacing** | Space between lines (Original / Wider / Widest). Space between letters is available in desktop Word only. |
| **Font** | Original, Arial, Verdana or Comic Sans. |
| **Highlight** | Highlights selected words or the current paragraph in yellow, green, blue or pink, using normal Word highlighting. **Clear highlights** clears the selected words. With nothing selected, a second press clears the whole document. |
| **Read aloud** | Reads the selected words, the current paragraph, or from the cursor to the end. Each word is marked in the document as it is read. Choice of speed and voice; Pause and Stop. |
| **Reset document** | Puts size, spacing and font back to how they were, even after closing and reopening the document. Highlights are kept. |
| **My settings** | Remembers your choices on this computer and offers them on the next document. |

The panel also reminds students where Word's own tools are: Immersive Reader (page colours, line focus), Focus mode, and the screenshot shortcut.

---

## Setting it up

A Word add-in is a small website that Word shows in a panel. So there are two steps: **put the files online**, then **tell Word where they are** using `manifest.xml`.

### Step 1 – Put the files online (free, with GitHub Pages)

1. Create a free account at **github.com** (or use your school's).
2. Click **+** → **New repository**. Name it `taylor-made-reading-word`, make it **Public**, and click **Create repository**.
3. Click **uploading an existing file**. Select **all the files** inside the `taylor-made-reading-word` folder (Ctrl+A, or Cmd+A on a Mac) and drag them into the box. There are 14 files and no folders. Then click **Commit changes**.
4. Go to **Settings** → **Pages**. Under *Branch*, choose **main** and **/(root)**, then click **Save**.
5. After a minute or two, the page shows your address, for example:
   `https://yourname.github.io/taylor-made-reading-word/`
   Check it works by opening `https://yourname.github.io/taylor-made-reading-word/support.html`.

Any web host that uses **https** will work. Only these files are hosted. Nothing is ever sent to the host by the add-in.

### Step 2 – Put your address into the manifest

1. Open `manifest.xml` in Notepad (Windows) or TextEdit (Mac, choose *Format → Make Plain Text*).
2. Use **Replace All** to change
   `https://YOUR-SITE.example`
   to your address without the final slash, for example
   `https://yourname.github.io/taylor-made-reading-word`
   It appears 11 times.
3. Save the file. Keep this edited copy: it's the file you give to Word or your IT team. You can also upload it to GitHub again.

### Step 3 – Try it yourself in Word on the web

1. Open a document at **office.com** (sign in with your school account).
2. On the **Home** tab, open **Add-ins**, then choose **More Add-ins** (or **Advanced**). Go to **My Add-ins** and choose **Upload My Add-in**.
3. Choose your edited `manifest.xml`.
4. A **Taylor-Made Reading** button appears on the **Home** tab. Click it to open the panel.

If **Upload My Add-in** is missing, your school has turned it off. Go to Step 4.

### Step 4 – Install it for students (your IT admin)

Your Microsoft 365 admin can install it for chosen students or the whole school:

1. In the Microsoft 365 admin center, go to **Settings → Integrated apps**.
2. Choose **Upload custom apps** (or **Deploy add-in**) and upload your edited `manifest.xml`.
3. Choose who gets it.

It then appears on the Home tab of Word for those users, on Windows, Mac and the web. Changes can take up to a day to show.

### Using it in desktop Word (Windows and Mac)

The add-in is the same in desktop Word. Only the way you install it differs:

- **For students:** use Step 4. An add-in your admin installs appears on the **Home** tab of desktop Word as well as on the web, so nothing needs installing on each computer.
- **To try it yourself on Windows:**
  1. Put your edited `manifest.xml` in a folder and share it (right-click the folder → **Properties** → **Sharing** → **Share**). Note its network path, e.g. `\\YOUR-PC\addins`.
  2. In Word, go to **File → Options → Trust Center → Trust Center Settings → Trusted Add-in Catalogs**.
  3. Paste the path into **Catalog Url**, click **Add catalog**, tick **Show in Menu**, then click **OK**.
  4. Restart Word. Go to **Home → Add-ins** (or **Insert → My Add-ins**), open **Shared Folder** and choose **Taylor-Made Reading**.
- **To try it yourself on a Mac:**
  1. In Finder, press **Cmd+Shift+G** and go to `~/Library/Containers/com.microsoft.Word/Data/Documents/wef`. Create the `wef` folder if it isn't there.
  2. Copy your edited `manifest.xml` into it.
  3. Restart Word, open a document, and choose **Home → Add-ins → Taylor-Made Reading**.

Desktop Word still loads the panel from your web address, so the computer needs an internet connection.

### Updating it later

Upload changed files to the same GitHub repository. Word picks up the new version automatically. You only need to upload the manifest again if `manifest.xml` itself changes.

---

## How it works

```
taylor-made-reading-word/
├── manifest.xml      Tells Word the add-in's name, ribbon button and web address
├── taskpane.html     The panel (same design as the Chrome extension)
├── taskpane.css      Styles: calm, high contrast, large targets, light and dark
├── taskpane.js       All the logic (commented)
├── commands.html     Needed by Word for the ribbon button
├── support.html      Help and privacy page (linked from the manifest)
├── icon-16.png … icon-128.png   Ribbon icons (glasses-and-beard logo)
└── logo.svg          The logo
```

- **Reversible changes.** In Word, changes go into the document itself, unlike a webpage. So the first time anything is changed, the add-in records each paragraph's original font size, font, line spacing, space after and letter spacing. Every change is worked out from those originals, so changes never pile up, and Reset writes them back.
- **Where the record lives.** The record is stored inside the document as an add-in setting, so Reset works after closing and reopening. It holds only numbers and a short fingerprint of each paragraph, not the words. It is removed on Reset.
- **Mixed formatting.** Paragraphs with mixed sizes or fonts (for example one bigger word) are recorded word by word.
- **New paragraphs.** Paragraphs typed after a change are recognised and handled correctly.
- **Read aloud** speaks in the panel using the computer's installed voices (`localService` voices only). Online voices are left out, so document text is never sent anywhere. Words are marked with Word's temporary highlight, which doesn't change the document (needs Microsoft 365 / Word 2024 or later). In older versions, each word is selected instead.
- **Settings.** Preferences are saved in the panel's local storage on this computer. Nothing is collected or sent.
- **Microsoft's Office library.** `taskpane.html` loads `office.js` from Microsoft's own address. Every Word add-in has to do this; it is how the panel talks to Word. It's the only outside script, and our code sends no data anywhere.

---

## Limits and known gaps

- **These are real changes to the document.** If a student saves, the new look is saved too, which can be useful for printing. Reset puts it back. Word's Undo (Ctrl+Z) also works.
- **Read-only documents** (for example a teacher's shared file opened in view mode) can't be changed. The panel says so; students should choose **Edit Document** or save their own copy.
- **No page colours or line focus.** Word doesn't let add-ins change the page colour, so the panel points to **View → Immersive Reader**, which also has line focus.
- **No focus mode or screenshots.** Word has its own **View → Focus**, and the panel shows the screenshot keyboard shortcuts.
- **Letter spacing** is only available in desktop Word (Windows and Mac). The option is hidden on the web.
- **Very long documents**: Read aloud reads up to about 6,000 words at a time. Formatting changes on documents of hundreds of pages may take a few seconds.
- **Tables, text boxes, headers and footers**: Size, spacing and font apply to the main body text, including tables. Text boxes, headers and footers are left alone.
- **Highlights are real Word highlights.** They are saved with the document and can be printed. Reset doesn't remove them, because students may want to keep them.
- **Voices**: if a computer has no installed voices, the panel says so and suggests Word's own **Review → Read Aloud**.
- **Needs** Microsoft 365 (Word on Windows, Mac or the web), or Word 2019, 2021 or 2024. Boxed Word 2016 is too old: it only supports the most basic add-in features, so the add-in won't appear there.

---

## Privacy

No accounts, analytics or tracking. No document text, file names or student information are collected, stored or sent. Settings stay on the student's computer. The formatting record inside the document holds only numbers and fingerprints.
