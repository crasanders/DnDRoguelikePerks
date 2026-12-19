(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function escapeAttr(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function extractLucideSlug(input) {
    const trimmed = String(input || '').trim();
    const urlMatch = trimmed.match(
      /^https?:\/\/(?:www\.)?lucide\.dev\/icons\/([a-z0-9-]+)(?:[/?#].*)?$/i
    );
    return urlMatch ? urlMatch[1].toLowerCase() : null;
  }

  function toLucidePascal(name) {
    return String(name || '')
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .replace(/(^|[-_\s]+)([a-z0-9])/gi, (_, _sep, ch) => ch.toUpperCase());
  }

  function renderLucide(nameOrSlug, px, className) {
    if (!global.lucide || !global.lucide.icons || typeof global.lucide.createElement !== 'function') {
      return null;
    }
    const pascal = toLucidePascal(nameOrSlug);
    const def = global.lucide.icons[pascal] || global.lucide.icons[nameOrSlug];
    if (!def) return null;
    try {
      const el = global.lucide.createElement(def);
      el.setAttribute('width', String(px));
      el.setAttribute('height', String(px));
      el.setAttribute('stroke-width', '1.85');
      if (className) el.setAttribute('class', className);
      return el.outerHTML;
    } catch (_) {
      return null;
    }
  }

  function renderGlyph(text, px, className) {
    const cls = className ? ` class="${escapeAttr(className)}"` : '';
    return `<span${cls} style="font-size:${Math.round(
      px * 0.92
    )}px;line-height:1;display:inline-flex;align-items:center;justify-content:center;width:${px}px;height:${px}px;">${escapeAttr(
      text
    )}</span>`;
  }

  function renderIcon(icon, size, className) {
    const px = size || 20;
    const trimmed = String(icon || '').trim();

    if (!trimmed) {
      return renderLucide('sparkles', px, className) || renderGlyph('✦', px, className);
    }

    // 1. Pasted Lucide webpage URL (e.g. https://lucide.dev/icons/circle-arrow-right)
    const lucideSlug = extractLucideSlug(trimmed);
    if (lucideSlug) {
      const html = renderLucide(lucideSlug, px, className);
      if (html) return html;
    }

    // 2. Direct image URL or data URI
    if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) {
      const cls = className ? ` class="${escapeAttr(className)}"` : '';
      return `<img src="${escapeAttr(
        trimmed
      )}" alt="" width="${px}" height="${px}" style="width:${px}px;height:${px}px;object-fit:cover;border-radius:4px;"${cls} />`;
    }

    // 3. Lucide icon name (kebab-case or PascalCase)
    if (/^[a-z0-9-]+$/i.test(trimmed)) {
      const html = renderLucide(trimmed, px, className);
      if (html) return html;
    }

    // 4. Emoji or short text glyph
    return renderGlyph(trimmed, px, className);
  }

  ST.Icons = {
    render: renderIcon,
    extractLucideSlug,
  };
})(window);
