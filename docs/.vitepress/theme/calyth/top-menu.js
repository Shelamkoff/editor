/* Calyth Top Menu — reusable, framework-independent DOM adapter.
 * Source: Calyth UI Kit 96dada3. Rector supplies its search provider and theme control.
 */
let shortcutOwner = null;
const SVG = 'http://www.w3.org/2000/svg';
const paths = {
  search: ['circle', '11 11 7.5', 'path', 'm16.5 16.5 4.25 4.25'],
  chevron: ['path', 'm6 9 6 6 6-6'],
  menu: ['path', 'M4 7h16M4 12h16M4 17h16'],
  moon: ['path', 'M20.4 15.5A8.7 8.7 0 0 1 8.5 3.6 8.7 8.7 0 1 0 20.4 15.5Z'],
  sun: ['circle', '12 12 4', 'path', 'M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42M6.35 17.65l-1.42 1.42'],
  github: ['path', 'M9 19c-4.1 1.2-4.1-2.2-5.7-2.5M15 22v-3.2a3 3 0 0 0-.83-2.33c2.78-.31 5.7-1.37 5.7-6.18a4.8 4.8 0 0 0-1.28-3.33 4.5 4.5 0 0 0-.08-3.28s-1.04-.34-3.4 1.27a11.5 11.5 0 0 0-6.22 0C6.53 3.32 5.5 3.66 5.5 3.66a4.5 4.5 0 0 0-.08 3.28 4.8 4.8 0 0 0-1.28 3.33c0 4.79 2.92 5.87 5.7 6.18A3 3 0 0 0 9 18.78V22']
};
const node = (tag, className, text) => {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined && text !== null) result.textContent = String(text);
  return result;
};
const menuLabel = text => node('span', 'locus-top-menu__label', text);
const icon = name => {
  if (!Object.hasOwn(paths, name)) return null;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'locus-top-menu__icon' + (name === 'chevron' ? ' locus-top-menu__chevron' : ''));
  const data = paths[name];
  for (let i = 0; i < data.length; i += 2) {
    const shape = document.createElementNS(SVG, data[i]);
    shape.setAttribute(data[i] === 'circle' ? 'cx' : 'd', data[i] === 'circle' ? data[i + 1].split(' ')[0] : data[i + 1]);
    if (data[i] === 'circle') {
      shape.setAttribute('cy', data[i + 1].split(' ')[1]);
      shape.setAttribute('r', data[i + 1].split(' ')[2]);
    }
    svg.append(shape);
  }
  return svg;
};
const safeHref = value => {
  const href = typeof value === 'string' ? value.trim() : '';
  if (!href || /^\/\//.test(href) || /[\u0000-\u001f]/.test(href)) return null;
  if (/^(?:javascript|data|vbscript):/i.test(href)) return null;
  if (href[0] === '#' || (href[0] === '.' || href[0] === '/') && href[1] !== '/') return href;
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) return href;
  return null;
};
const copy = object => object && typeof object === 'object' ? object : {};
const asArray = value => Array.isArray(value) ? value : [];

export function mountCalythTopMenu(host, initialOptions) {
  if (!(host instanceof HTMLElement)) throw new TypeError('CalythTopMenu.mount requires an HTMLElement');
  if (host.__calythTopMenu) host.__calythTopMenu.destroy();
  const owner = new AbortController();
  const signal = owner.signal;
  let options = copy(initialOptions);
  let dialog = null, input = null, resultBox = null, trigger = null;
  let currentResults = [], active = 0, menus = [];
  let wasDestroyed = false;
  const listen = (target, type, callback) => target.addEventListener(type, callback, { signal });
  const closeMenus = except => menus.forEach(menu => { if (menu !== except) menu.open = false; });
  function makeLink(entry, className, closeAfter) {
    const href = safeHref(entry && entry.href);
    const label = entry && entry.label ? entry.label : 'Untitled';
    const el = href ? node('a', className, label) : node('button', className, label);
    if (href) {
      el.href = href;
      if (entry.external) { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      if (entry.active) el.setAttribute('aria-current', 'page');
    } else el.type = 'button';
    listen(el, 'click', event => {
      if (closeAfter) closeMenus();
      if (typeof entry.onSelect === 'function') {
        const accepted = entry.onSelect(entry, event);
        if (accepted === false) event.preventDefault();
      }
    });
    return el;
  }
  function makeAction(entry, mobile) {
    if (entry.type === 'element') return entry.createElement(mobile);
    if (entry.type === 'separator') return node('div', mobile ? 'locus-top-menu__mobile-separator' : 'locus-top-menu__separator');
    if (entry.type === 'menu') {
      if (mobile) {
        const grouped = asArray(entry.groups).some(group => group.label);
        const section = node(grouped ? 'details' : 'div', 'locus-top-menu__mobile-group');
        const label = entry.mobileLabel || entry.label || 'Menu';
        if (grouped) {
          const summary = node('summary', 'locus-top-menu__item');
          summary.append(menuLabel(label), icon('chevron'));
          if (entry.currentSection) summary.setAttribute('aria-current', 'true');
          section.append(summary);
        } else {
          section.append(node('div', 'locus-top-menu__mobile-group-title', label));
        }
        for (const group of asArray(entry.groups)) {
          if (group.label) section.append(node('span', 'locus-top-menu__mobile-group-title', group.label));
          for (const item of asArray(group.items)) section.append(makeLink(item, 'locus-top-menu__item', true));
        }
        return section;
      }
      const details = node('details', 'locus-top-menu__dropdown');
      const summary = node('summary', 'locus-top-menu__link');
      if (entry.currentSection) {
        summary.setAttribute('aria-current', 'true');
      }
      summary.append(menuLabel(entry.label || 'Menu'), icon('chevron'));
      const panel = node('div', 'locus-top-menu__panel');
      for (const group of asArray(entry.groups)) {
        const box = node('div', 'locus-top-menu__group');
        if (group.label) box.append(node('span', 'locus-top-menu__group-title', group.label));
        for (const item of asArray(group.items)) box.append(makeLink(item, 'locus-top-menu__item', true));
        panel.append(box);
      }
      details.append(summary, panel);
      menus.push(details);
      listen(details, 'toggle', () => { if (details.open) closeMenus(details); });
      return details;
    }
    if (entry.type === 'button') {
      const button = node('button', mobile ? 'locus-top-menu__item' : 'locus-top-menu__action' + (entry.icon ? ' locus-top-menu__icon-button' : ''));
      button.type = 'button';
      button.setAttribute('aria-label', entry.label || 'Action');
      if (entry.icon && !mobile) button.append(icon(entry.icon));
      else button.append(menuLabel(entry.label || 'Action'));
      listen(button, 'click', () => {
        if (typeof entry.onClick === 'function') entry.onClick(entry);
        if (mobile) closeMenus();
      });
      return button;
    }
    const link = makeLink(entry, mobile ? 'locus-top-menu__item' : 'locus-top-menu__link' + (entry.accent ? ' locus-top-menu__link--accent' : '') + (entry.icon ? ' locus-top-menu__icon-button' : ''), mobile);
    if (entry.icon && !mobile) {
      link.textContent = '';
      link.append(icon(entry.icon));
      link.setAttribute('aria-label', entry.label || 'Open link');
      link.title = entry.label || '';
    } else link.replaceChildren(menuLabel(link.textContent));
    return link;
  }
  function searchItems() {
    if (options.search && Array.isArray(options.search.items)) return options.search.items;
    return asArray(options.actions).flatMap(action => action.type === 'menu' ? asArray(action.groups).flatMap(group => asArray(group.items)) : action.type === 'link' ? [action] : []);
  }
  function renderSearch() {
    const term = input.value.trim().toLocaleLowerCase();
    currentResults = searchItems().filter(item => (String(item.label || '') + ' ' + String(item.keywords || '')).toLocaleLowerCase().includes(term)).filter(item => Boolean(safeHref(item.href)));
    resultBox.replaceChildren();
    active = 0;
    if (currentResults.length === 0) resultBox.append(node('div', 'locus-top-menu__search-empty', options.search?.emptyText || 'No results'));
    for (const entry of currentResults) {
      const link = makeLink(entry, 'locus-top-menu__search-result', false);
      listen(link, 'click', () => dialog.close());
      resultBox.append(link);
    }
    updateSelection();
  }
  function updateSelection() {
    [...resultBox.querySelectorAll('.locus-top-menu__search-result')].forEach((link, index) => {
      link.dataset.active = String(index === active);
    });
  }
  function openSearch() {
    if (wasDestroyed) return;
    closeMenus();
    if (options.search?.onOpen) {
      options.search.onOpen();
      return;
    }
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    input.value = '';
    renderSearch();
    input.focus();
  }
  function draw() {
    host.replaceChildren();
    host.classList.add('locus-top-menu');
    host.setAttribute('aria-label', options.ariaLabel || 'Top menu');
    menus = [];
    const bar = node('div', 'locus-top-menu__bar');
    const lead = node('div', 'locus-top-menu__lead');
    const brand = makeLink({label: options.brand?.label || 'Brand', href: options.brand?.href || '#'}, 'locus-top-menu__brand', false);
    if (options.brand?.logo) {
      const image = node('img');
      image.src = options.brand.logo;
      image.alt = options.brand.label;
      brand.replaceChildren(image);
    }
    if (options.brand?.dot) brand.append(node('span', 'locus-top-menu__brand-dot', '.'));
    lead.append(brand);
    if (options.search !== false) {
      trigger = node('button', 'locus-top-menu__search');
      trigger.type = 'button';
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-label', options.search?.label || 'Search');
      trigger.append(icon('search'));
      trigger.append(node('span', 'locus-top-menu__search-text', options.search?.placeholder || 'Search'));
      if (options.search?.shortcut) {
        trigger.setAttribute('aria-keyshortcuts', '/ Control+K Meta+K');
        trigger.append(node('kbd', 'locus-top-menu__shortcut', /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'));
      }
      lead.append(trigger);
      listen(trigger, 'click', openSearch);
    }
    bar.append(lead);
    const desktop = node('nav', 'locus-top-menu__actions');
    desktop.setAttribute('aria-label', options.navLabel || 'Primary navigation');
    asArray(options.actions).forEach(action => desktop.append(makeAction(action, false)));
    bar.append(desktop);
    const mobile = node('details', 'locus-top-menu__mobile');
    const mobileTrigger = node('summary', 'locus-top-menu__action locus-top-menu__icon-button');
    mobileTrigger.setAttribute('aria-label', options.mobileLabel || 'Open menu');
    mobileTrigger.append(icon('menu'));
    const mobilePanel = node('div', 'locus-top-menu__mobile-panel');
    asArray(options.actions).forEach(action => mobilePanel.append(makeAction(action, true)));
    mobile.append(mobileTrigger, mobilePanel);
    menus.push(mobile);
    listen(mobile, 'toggle', () => {
      if (mobile.open) closeMenus(mobile);
      else {
        for (const section of mobilePanel.querySelectorAll('details[open]')) section.open = false;
        mobilePanel.scrollTop = 0;
      }
    });
    bar.append(mobile);
    host.append(bar);
    if (options.search !== false && !options.search?.onOpen) {
      dialog = node('dialog', 'locus-top-menu__search-dialog');
      dialog.setAttribute('aria-label', options.search?.label || 'Search');
      const line = node('div', 'locus-top-menu__search-line');
      line.append(icon('search'));
      input = node('input');
      input.type = 'search';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = options.search?.placeholder || 'Search';
      line.append(input);
      const close = node('button', 'locus-top-menu__dismiss', 'Esc');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close search');
      line.append(close);
      resultBox = node('div', 'locus-top-menu__search-results');
      dialog.append(line, resultBox, node('div', 'locus-top-menu__search-footer', '↑ ↓ Navigate      Enter Open      Esc Close'));
      host.append(dialog);
      listen(close, 'click', () => dialog.close());
      listen(input, 'input', renderSearch);
      listen(input, 'keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dialog.close();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (currentResults.length) {
            active = (active + (event.key === 'ArrowDown' ? 1 : -1) + currentResults.length) % currentResults.length;
            updateSelection();
            resultBox.querySelectorAll('.locus-top-menu__search-result')[active]?.scrollIntoView({block:'nearest'});
          }
        } else if (event.key === 'Enter') {
          event.preventDefault();
          resultBox.querySelectorAll('.locus-top-menu__search-result')[active]?.click();
        }
      });
      listen(dialog, 'click', event => { if (event.target === dialog) dialog.close(); });
      listen(dialog, 'close', () => {
        if (host.contains(document.activeElement) || document.activeElement === document.body) trigger.focus({preventScroll:true});
      });
    }
  }
  let focusedGroup = null;
  const closeOutside = event => {
    closeMenus(menus.find(menu => menu.contains(event.target)));
    focusedGroup = host.contains(event.target)
      ? event.target.closest?.('.locus-top-menu__actions, .locus-top-menu__mobile')
      : null;
  };
  // The container query can hide a focused link before the resize callback runs.
  const layout = new ResizeObserver(() => {
    const mobile = host.querySelector('.locus-top-menu__mobile');
    if (!mobile) return;
    const compact = mobile.getClientRects().length > 0;
    for (const menu of menus) {
      if (menu.open && (menu === mobile) !== compact) menu.open = false;
    }
    if (!focusedGroup || focusedGroup.getClientRects().length) return;
    focusedGroup = null;
    const trigger = compact ? mobile.querySelector('summary') : host.querySelector('.locus-top-menu__actions summary, .locus-top-menu__actions a');
    trigger?.focus({ preventScroll: true });
  });
  layout.observe(host);
  listen(document, 'pointerdown', closeOutside);
  listen(document, 'focusin', closeOutside);
  listen(document, 'keydown', event => {
    if (event.key === 'Escape' && !dialog?.open) {
      const expanded = event.target.closest?.('details.locus-top-menu__mobile-group[open]') || menus.find(menu => menu.open);
      if (expanded) { event.preventDefault(); expanded.open = false; expanded.querySelector('summary')?.focus(); }
    }
    if (shortcutOwner === api && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    }
  });
  const api = {
    openSearch,
    setOptions(next) {
      if (wasDestroyed) return;
      options = copy(next);
      draw();
      if (shortcutOwner === api && !options.search?.shortcut) shortcutOwner = null;
      if (options.search?.shortcut) shortcutOwner = api;
    },
    destroy() {
      if (wasDestroyed) return;
      wasDestroyed = true;
      if (dialog?.open) dialog.close();
      layout.disconnect();
      owner.abort();
      host.replaceChildren();
      host.classList.remove('locus-top-menu');
      host.removeAttribute('aria-label');
      if (shortcutOwner === api) shortcutOwner = null;
      if (host.__calythTopMenu === api) delete host.__calythTopMenu;
    }
  };
  draw();
  if (options.search?.shortcut) shortcutOwner = api;
  host.__calythTopMenu = api;
  return api;
}
