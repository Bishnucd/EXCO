/**
 * Strict allowlist HTML sanitizer for Markdown output before dangerouslySetInnerHTML.
 * Strips dangerous/media elements, CSS/class injection vectors, event handlers, and remote image beacons.
 */

const STRIP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'video',
  'audio',
  'source',
  'track',
  'form',
  'textarea',
  'select',
  'option',
  'button',
  'noscript',
  'template',
]);

const ALLOWED_TAGS = new Set([
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'dd',
  'del',
  'details',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const ALLOWED_ATTRS = new Set(['href', 'src', 'alt', 'title', 'rel', 'target', 'colspan', 'rowspan', 'align']);

function isSafeHref(raw: string): boolean {
  const trimmed = raw.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!trimmed) return false;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true;
  return trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('mailto:');
}

function isSafeImageSrc(raw: string): boolean {
  const trimmed = raw.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  // Block remote http(s):// image beacons and data:image/svg+xml
  return /^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(trimmed);
}

function sanitizeAttrsString(tag: string, rawAttrs: string): string {
  const kept: string[] = [];
  const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(rawAttrs)) !== null) {
    const attrName = m[1].toLowerCase();
    const attrVal = m[2] ?? m[3] ?? m[4] ?? '';
    if (!ALLOWED_ATTRS.has(attrName)) continue;
    if (attrName === 'href' && !isSafeHref(attrVal)) continue;
    if (attrName === 'src' && (tag !== 'img' || !isSafeImageSrc(attrVal))) continue;
    if (attrName === 'rel' || attrName === 'target') continue;
    const escaped = attrVal.replace(/"/g, '&quot;');
    kept.push(`${attrName}="${escaped}"`);
  }
  if (tag === 'a') {
    kept.push('rel="noopener noreferrer"');
  }
  return kept.length > 0 ? ` ${kept.join(' ')}` : '';
}

export function sanitizeHtml(dirtyHtml: string): string {
  if (!dirtyHtml) return '';
  if (typeof DOMParser === 'undefined') {
    const stripBlocks = Array.from(STRIP_WITH_CONTENT_TAGS).join('|');
    let cleaned = dirtyHtml
      .replace(new RegExp(`<(${stripBlocks})\\b[\\s\\S]*?<\\/\\1>`, 'gi'), '')
      .replace(new RegExp(`<(${stripBlocks})\\b[^>]*\\/?>`, 'gi'), '');

    cleaned = cleaned.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, rawTag: string, rawAttrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return '';
      if (full.startsWith('</')) return `</${tag}>`;
      const attrs = sanitizeAttrsString(tag, rawAttrs || '');
      const selfClosing = /\/\s*>$/.test(full) ? ' /' : '';
      return `<${tag}${attrs}${selfClosing}>`;
    });
    return cleaned;
  }

  const doc = new DOMParser().parseFromString(dirtyHtml, 'text/html');
  const walk = (node: Element) => {
    const children = Array.from(node.children);
    for (const child of children) {
      const tag = child.tagName.toLowerCase();
      if (STRIP_WITH_CONTENT_TAGS.has(tag)) {
        child.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        // Unwrap non-allowed benign container tags while still sanitizing their children
        walk(child);
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        continue;
      }

      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        if (!ALLOWED_ATTRS.has(name)) {
          child.removeAttribute(attr.name);
          continue;
        }
        if (name === 'href' && !isSafeHref(attr.value)) {
          child.removeAttribute(attr.name);
        } else if (name === 'src' && (tag !== 'img' || !isSafeImageSrc(attr.value))) {
          child.removeAttribute(attr.name);
        }
      }

      if (tag === 'a') {
        child.setAttribute('rel', 'noopener noreferrer');
      }

      walk(child);
    }
  };

  walk(doc.body);
  return doc.body.innerHTML;
}
