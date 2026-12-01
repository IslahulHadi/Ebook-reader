import { strToU8, zipSync, type Zippable } from 'fflate';

export interface FixtureChapter {
  id: string;
  title: string;
  body: string;
  /** Raw file content instead of the generated XHTML wrapper. */
  raw?: string;
}

export interface FixtureOptions {
  title?: string;
  author?: string;
  chapters: FixtureChapter[];
  version?: 2 | 3;
  extraFiles?: Record<string, Uint8Array | string>;
  encryptionXml?: string;
  manifestExtra?: string;
}

/** A tiny red PNG (1x1). */
export const PNG_1PX = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

function xhtml(title: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${title}</title><link rel="stylesheet" href="style.css"/></head>
<body>${body}</body>
</html>`;
}

export function buildEpub(opts: FixtureOptions): Uint8Array {
  const version = opts.version ?? 3;
  const title = opts.title ?? 'Test Book';
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
    'OEBPS/style.css': strToU8('body { background: red; }'),
    'OEBPS/images/cover.png': PNG_1PX,
  };
  if (opts.encryptionXml) files['META-INF/encryption.xml'] = strToU8(opts.encryptionXml);

  const manifest: string[] = [
    '<item id="css" href="style.css" media-type="text/css"/>',
    '<item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>',
  ];
  const spine: string[] = [];
  for (const ch of opts.chapters) {
    files[`OEBPS/${ch.id}.xhtml`] = strToU8(ch.raw ?? xhtml(ch.title, ch.body));
    manifest.push(`<item id="${ch.id}" href="${ch.id}.xhtml" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${ch.id}"/>`);
  }
  if (version === 3) {
    const lis = opts.chapters.map((c) => `<li><a href="${c.id}.xhtml">${c.title}</a></li>`).join('');
    files['OEBPS/nav.xhtml'] = strToU8(xhtml('Contents', `<nav epub:type="toc"><ol>${lis}</ol></nav>`));
    manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  } else {
    const points = opts.chapters
      .map((c, i) => `<navPoint id="np${i}" playOrder="${i + 1}"><navLabel><text>${c.title}</text></navLabel><content src="${c.id}.xhtml"/></navPoint>`)
      .join('');
    files['OEBPS/toc.ncx'] = strToU8(`<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${points}</navMap></ncx>`);
    manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  }
  if (opts.manifestExtra) manifest.push(opts.manifestExtra);
  for (const [name, content] of Object.entries(opts.extraFiles ?? {})) {
    files[name] = typeof content === 'string' ? strToU8(content) : content;
  }
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${version}.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">test-${title}</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${opts.author ?? 'Jane Writer'}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>${manifest.join('\n')}</manifest>
  <spine${version === 2 ? ' toc="ncx"' : ''}>${spine.join('')}</spine>
</package>`);
  return zipSync(files);
}

export const SAMPLE_CHAPTERS: FixtureChapter[] = [
  {
    id: 'ch1',
    title: 'Chapter One',
    body: `<h1>Chapter One</h1>
<p><span class="dropcap">T</span>he old man ran to the station. He did not want to give up.</p>
<p>Mr. Brown saw the leaves falling. She gave up on the idea<sup><a href="#fn1">1</a></sup> quickly.</p>
<p>The children were running in the park, and the dog ran after them.</p>
<p id="fn1">Footnote text here.</p>`,
  },
  {
    id: 'ch2',
    title: 'Chapter Two',
    body: `<h1>Chapter Two</h1><p>He decided to run again the next morning.</p><p><img src="images/cover.png" alt="pic"/></p>`,
  },
];

/** Book content that tries every trick to run code or reach the network. */
export const HOSTILE_BODY = `
<p onclick="window.__pwned = 1">Click text <img src="x" onerror="window.__pwned = 2"/></p>
<script>window.__pwned = 3</script>
<p><a href="javascript:window.__pwned=4">bad link</a> <a href="https://example.com/track">external</a></p>
<iframe src="https://example.com"></iframe>
<p style="background:url(https://example.com/bg.png)">styled</p>
<img src="https://example.com/remote.png"/>
<svg xmlns="http://www.w3.org/2000/svg"><script>window.__pwned = 5</script><foreignObject><p>x</p></foreignObject></svg>
<form action="https://example.com"><input name="q"/></form>
<object data="https://example.com/x.swf"></object>
<p>Safe sentence remains.</p>`;
