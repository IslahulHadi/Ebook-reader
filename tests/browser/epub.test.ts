import { describe, expect, it } from 'vitest';
import { Archive, EpubError } from '../../src/epub/archive';
import { parsePackage } from '../../src/epub/package';
import { loadChapter } from '../../src/epub/chapter';
import { buildEpub, HOSTILE_BODY, SAMPLE_CHAPTERS } from '../fixtures/buildEpub';

describe('EPUB package', () => {
  it('reads metadata, spine, nav TOC and cover (EPUB 3)', () => {
    const pkg = parsePackage(new Archive(buildEpub({ title: 'My Book', chapters: SAMPLE_CHAPTERS })));
    expect(pkg.title).toBe('My Book');
    expect(pkg.author).toBe('Jane Writer');
    expect(pkg.spine.map((s) => s.href)).toEqual(['OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml']);
    expect(pkg.toc.map((t) => t.label)).toEqual(['Chapter One', 'Chapter Two']);
    expect(pkg.coverPath).toBe('OEBPS/images/cover.png');
  });

  it('reads the NCX table of contents (EPUB 2)', () => {
    const pkg = parsePackage(new Archive(buildEpub({ version: 2, chapters: SAMPLE_CHAPTERS })));
    expect(pkg.toc.map((t) => [t.label, t.href])).toEqual([
      ['Chapter One', 'OEBPS/ch1.xhtml'],
      ['Chapter Two', 'OEBPS/ch2.xhtml'],
    ]);
  });

  it('rejects DRM but accepts font obfuscation', () => {
    const drm = `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></enc:EncryptedData></encryption>`;
    expect(() => parsePackage(new Archive(buildEpub({ chapters: SAMPLE_CHAPTERS, encryptionXml: drm })))).toThrow(/DRM/);
    const fonts = drm.replace('http://www.w3.org/2001/04/xmlenc#aes128-cbc', 'http://www.idpf.org/2008/embedding');
    expect(() => parsePackage(new Archive(buildEpub({ chapters: SAMPLE_CHAPTERS, encryptionXml: fonts })))).not.toThrow();
  });

  it('rejects files that are not zips', () => {
    expect(() => new Archive(new TextEncoder().encode('hello'))).toThrow(EpubError);
  });

  it('falls back to the HTML parser for broken XHTML', () => {
    const archive = new Archive(
      buildEpub({ chapters: [{ id: 'bad', title: 'Bad', body: '', raw: '<html><body><p>Unclosed <b>tag<p>Next &nbsp; para</body></html>' }] }),
    );
    const pkg = parsePackage(archive);
    const { fragment } = loadChapter(archive, pkg.spine[0].href);
    expect(fragment.textContent).toContain('Unclosed');
    expect(fragment.textContent).toContain('Next');
  });
});

describe('chapter sanitising', () => {
  it('removes scripts, handlers, styles, frames, forms, SVG and remote resources', () => {
    (window as unknown as { __pwned?: number }).__pwned = undefined;
    const archive = new Archive(buildEpub({ chapters: [{ id: 'x', title: 'X', body: HOSTILE_BODY }] }));
    const { fragment, blobUrls } = loadChapter(archive, 'OEBPS/x.xhtml');
    const host = document.createElement('div');
    host.append(fragment);
    document.body.append(host);

    expect(host.querySelector('script, iframe, form, input, object, svg, style, [style], [onclick], [onerror], [href], [id], [class]')).toBeNull();
    // Remote and missing images are dropped entirely.
    expect(host.querySelectorAll('img').length).toBe(0);
    expect(blobUrls).toEqual([]);
    expect(host.querySelector('[data-ext]')?.getAttribute('data-ext')).toBe('https://example.com/track');
    expect(host.innerHTML).not.toContain('javascript:');
    expect(host.textContent).toContain('Safe sentence remains.');
    (host.querySelector('p') as HTMLElement).click();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    host.remove();
  });

  it('turns images into blob URLs and links into data attributes', () => {
    const archive = new Archive(buildEpub({ chapters: SAMPLE_CHAPTERS }));
    const ch1 = loadChapter(archive, 'OEBPS/ch1.xhtml');
    expect(ch1.fragment.querySelector('[data-href]')?.getAttribute('data-href')).toBe('OEBPS/ch1.xhtml#fn1');
    expect(ch1.fragment.querySelector('[data-eid="fn1"]')).not.toBeNull();
    const ch2 = loadChapter(archive, 'OEBPS/ch2.xhtml');
    const img = ch2.fragment.querySelector('img')!;
    expect(img.getAttribute('src')).toMatch(/^blob:/);
    expect(ch2.blobUrls).toHaveLength(1);
    ch2.blobUrls.forEach((u) => URL.revokeObjectURL(u));
  });
});
