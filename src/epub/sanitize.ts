import DOMPurify from 'dompurify';

/**
 * Book content is untrusted. Only plain text structure survives: no scripts, styles, forms,
 * frames, SVG, event handlers, ids, classes, hrefs or srcs. Links and images are carried in
 * data-* attributes that the reader turns back into behaviour itself.
 */
const ALLOWED_TAGS = [
  'p', 'div', 'span', 'section', 'article', 'aside', 'header', 'footer', 'main', 'center',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'hr', 'br',
  'em', 'strong', 'i', 'b', 'u', 's', 'sub', 'sup', 'small', 'big', 'mark', 'abbr', 'cite', 'q', 'dfn', 'kbd', 'var', 'samp', 'time',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'figure', 'figcaption', 'img', 'a', 'ruby', 'rt', 'rp',
];

const ALLOWED_ATTR = ['data-href', 'data-ext', 'data-eid', 'data-img', 'alt', 'title', 'colspan', 'rowspan', 'lang', 'dir'];

export function sanitizeBody(body: Element): DocumentFragment {
  // Copy the body's children into a <div> of an inert document (no scripts run, nothing loads):
  // DOMPurify cannot sanitise a <body> element itself, and XHTML nodes must become HTML nodes.
  const inert = document.implementation.createHTMLDocument('');
  const wrapper = inert.createElement('div');
  for (const child of Array.from(body.childNodes)) wrapper.append(inert.importNode(child, true));
  const fragment = sanitizeNode(wrapper);
  // Unwrap: return the sanitised children, not the helper <div>.
  const out = document.createDocumentFragment();
  const root = fragment.firstElementChild;
  if (root && root.localName === 'div' && fragment.childNodes.length === 1) out.append(...Array.from(root.childNodes));
  else out.append(fragment);
  return out;
}

function sanitizeNode(node: Element): DocumentFragment {
  return DOMPurify.sanitize(node, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    KEEP_CONTENT: true,
    // Dropped together with their contents.
    FORBID_CONTENTS: ['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'video', 'audio', 'canvas', 'title', 'head', 'form', 'select', 'textarea', 'button'],
    RETURN_DOM_FRAGMENT: true,
  });
}
