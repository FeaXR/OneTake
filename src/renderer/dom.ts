type Child = Node | string | null | undefined | false;
type Attrs = Record<string, unknown>;

/**
 * Tiny element builder. `class` sets className, `onxxx` adds listeners, `html` sets innerHTML
 * (used only for the static icon strings), everything else becomes a property or attribute.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'html') el.innerHTML = String(value);
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el) (el as unknown as Record<string, unknown>)[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

/**
 * A path for a .folder-path box. The box is right-to-left so a long path is cut at its start
 * and its end stays visible; the marks keep the slashes in place (otherwise "/home/x" shows
 * as "home/x/").
 */
export const pathText = (path: string): string => `\u200e${path}\u200e`;

export function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
}

/**
 * The setters below write only when the value differs. A view that is refreshed often (the
 * toolbar, every second while recording) must not rewrite what has not changed: replacing an
 * element's text, markup or title makes the browser close a tooltip that is open on it.
 */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent === text) return;
  // Change the text node itself when there is just one, rather than replacing it.
  const only = el.firstChild;
  if (only && only === el.lastChild && only.nodeType === Node.TEXT_NODE) only.nodeValue = text;
  else el.textContent = text;
}

export function setAttr(el: HTMLElement, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** Replaces the content with `html` (a trusted icon) unless it is the content that was set last. */
export function setHtml(el: HTMLElement, html: string, label = ''): void {
  const key = `${html}\0${label}`;
  if (el.dataset.content === key) return;
  el.dataset.content = key;
  el.innerHTML = html;
  if (label) el.append(label);
}

/**
 * A tooltip for text that changes while it is read, such as a time left. The browser's own
 * tooltip shows the title the element had when the pointer arrived and closes if it changes, so
 * this one works the text out when it appears, after `delay` ms of the pointer resting on the
 * element, and keeps it until the pointer leaves.
 */
export function hoverTip(el: HTMLElement, text: () => string, delay = 500): void {
  let timer = 0;
  let tip: HTMLElement | null = null;
  let watch = 0;
  const hide = () => {
    clearTimeout(timer);
    clearInterval(watch);
    tip?.remove();
    tip = null;
  };
  el.addEventListener('pointerenter', () => {
    hide();
    timer = window.setTimeout(() => {
      tip = h('div', { class: 'tip-pop', role: 'tooltip' }, text());
      document.body.append(tip);
      const r = el.getBoundingClientRect();
      const width = tip.offsetWidth;
      tip.style.left = `${Math.max(4, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 4))}px`;
      tip.style.top = `${r.bottom + 6}px`;
      // The element can go away (the recording stops) without the pointer leaving it.
      watch = window.setInterval(() => !el.offsetParent && hide(), 500);
    }, delay);
  });
  el.addEventListener('pointerleave', hide);
  el.addEventListener('pointerdown', hide);
}
