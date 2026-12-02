/*
 * Taylor-Made Reading – the list of fonts, shared by the side panel and the
 * page script so they always agree.
 *
 * - `files`: font files inside this extension. They are loaded into the page
 *   with the FontFace API (from bytes, not a URL), so a website's security
 *   rules can't block them. Nothing is downloaded from the internet.
 * - `optional: true`: free fonts that aren't included yet. Put the files in the
 *   `fonts` folder with exactly these names and they appear automatically.
 *   See README → "Adding Lexend, Atkinson Hyperlegible and OpenDyslexic".
 * - `fallback`: fonts already on the computer to use if a file is missing.
 */
globalThis.RT_FONTS = [
  {
    id: 'lexend',
    label: 'Lexend',
    optional: true,
    files: [['fonts/Lexend-Regular.ttf', 400], ['fonts/Lexend-Bold.ttf', 700]],
    fallback: 'Lexend, Verdana, sans-serif'
  },
  {
    id: 'atkinson',
    label: 'Atkinson Hyperlegible',
    optional: true,
    files: [['fonts/AtkinsonHyperlegible-Regular.ttf', 400], ['fonts/AtkinsonHyperlegible-Bold.ttf', 700]],
    fallback: '"Atkinson Hyperlegible", Verdana, sans-serif'
  },
  {
    id: 'opendyslexic',
    label: 'OpenDyslexic',
    optional: true,
    files: [['fonts/OpenDyslexic-Regular.otf', 400], ['fonts/OpenDyslexic-Bold.otf', 700]],
    fallback: 'OpenDyslexic, "Comic Sans MS", sans-serif'
  },
  {
    id: 'comic',
    label: 'Comic',
    files: [['fonts/ComicRelief-Regular.woff', 400], ['fonts/ComicRelief-Bold.woff', 700]],
    fallback: '"Comic Sans MS", "Comic Neue", "Chalkboard SE", sans-serif'
  },
  {
    id: 'opensans',
    label: 'Open Sans',
    files: [['fonts/OpenSans-Regular.woff', 400], ['fonts/OpenSans-Bold.woff', 700]],
    fallback: '"Open Sans", Arial, sans-serif'
  },
  {
    id: 'sourcesans',
    label: 'Source Sans',
    files: [['fonts/SourceSans3-Regular.woff', 400], ['fonts/SourceSans3-Bold.woff', 700]],
    fallback: '"Source Sans 3", "Source Sans Pro", Arial, sans-serif'
  },
  { id: 'arial', label: 'Arial', fallback: 'Arial, Arimo, "Liberation Sans", Helvetica, sans-serif' },
  { id: 'verdana', label: 'Verdana', fallback: 'Verdana, "DejaVu Sans", "Noto Sans", Tahoma, sans-serif' },
  { id: 'tahoma', label: 'Tahoma', fallback: 'Tahoma, Verdana, "DejaVu Sans", sans-serif' },
  { id: 'trebuchet', label: 'Trebuchet', fallback: '"Trebuchet MS", "Lucida Grande", "DejaVu Sans", sans-serif' },
  { id: 'century', label: 'Century Gothic', fallback: '"Century Gothic", "URW Gothic", "Avant Garde", Verdana, sans-serif' },
  { id: 'georgia', label: 'Georgia', fallback: 'Georgia, Tinos, "Times New Roman", serif' }
];

// The four "key" fonts are the first four of these that are available.
globalThis.RT_KEY_FONTS = ['lexend', 'atkinson', 'opendyslexic', 'comic', 'opensans', 'verdana', 'arial'];

// CSS font-family value for a font, used by both the panel and the page.
globalThis.RT_fontStack = (font) => (font.files ? `"RT-${font.id}", ${font.fallback}` : font.fallback);
