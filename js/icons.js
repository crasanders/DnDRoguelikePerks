(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatGold(amount, currency) {
    return `${Number(amount || 0).toLocaleString()} ${currency || 'gp'}`;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function slugify(str) {
    return (
      String(str || 'upgrade')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'upgrade'
    );
  }

  ST.Util = {
    escapeHtml,
    formatGold,
    clone,
    slugify,
  };

  // ---- Icon Renderer (Lucide CDN, emojis, and direct image URLs) ----
  const iconCache = new Map();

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

  function renderLucide(nameOrSlug, px) {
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
      el.setAttribute('aria-hidden', 'true');
      return el.outerHTML;
    } catch (_) {
      return null;
    }
  }

  function renderGlyph(text, px) {
    return `<span aria-hidden="true" style="font-size:${Math.round(
      px * 0.92
    )}px;line-height:1;display:inline-flex;align-items:center;justify-content:center;width:${px}px;height:${px}px;">${escapeHtml(
      text
    )}</span>`;
  }

  function renderFallback(px) {
    return renderLucide('sparkles', px) || renderGlyph('✦', px);
  }

  function renderIcon(icon, size) {
    const px = size || 20;
    const trimmed = String(icon || '').trim();
    const hasLucide = Boolean(global.lucide && global.lucide.icons);
    const cacheKey = `${hasLucide ? '1' : '0'}:${px}:${trimmed}`;
    if (iconCache.has(cacheKey)) return iconCache.get(cacheKey);

    let html;

    if (!trimmed) {
      html = renderFallback(px);
    } else {
      // 1. Pasted Lucide webpage URL (e.g. https://lucide.dev/icons/circle-arrow-right)
      const lucideSlug = extractLucideSlug(trimmed);
      if (lucideSlug) {
        html = renderLucide(lucideSlug, px) || renderFallback(px);
      } else if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) {
        // 2. Direct image URL or data URI
        html = `<img src="${escapeHtml(
          trimmed
        )}" alt="" aria-hidden="true" width="${px}" height="${px}" style="width:${px}px;height:${px}px;object-fit:cover;border-radius:4px;" />`;
      } else if (/^[a-z0-9-]+$/i.test(trimmed)) {
        // 3. Lucide icon name (fall back cleanly instead of overflowing raw ASCII text)
        html =
          renderLucide(trimmed, px) ||
          (trimmed.length <= 2 ? renderGlyph(trimmed, px) : renderFallback(px));
      } else {
        // 4. Emoji or short glyph
        html = renderGlyph(trimmed, px);
      }
    }

    if (iconCache.size > 400) iconCache.clear();
    iconCache.set(cacheKey, html);
    return html;
  }

  ST.Icons = {
    render: renderIcon,
    extractLucideSlug,
  };
})(window);
