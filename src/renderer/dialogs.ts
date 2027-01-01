import { h } from './dom.ts';
import type { ContextItem } from './timeline.ts';

const root = () => document.getElementById('overlay-root')!;

/** True while a modal is open, so global shortcuts stay out of the way. */
export function modalOpen(): boolean {
  return root().querySelector('.modal-backdrop') !== null;
}

export interface ModalHandle {
  close(): void;
  /** The dialog's title, for a dialog whose state changes (export: running, then done). */
  heading: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
}

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The elements inside `el` that Tab can reach, in order, leaving out hidden ones and tabs that are not open. */
export function focusables(el: HTMLElement): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.tabIndex >= 0 && x.getClientRects().length > 0);
}

export function firstFocusable(el: HTMLElement): HTMLElement | undefined {
  return focusables(el)[0];
}

let modalCount = 0;

export function openModal(
  title: string,
  opts: {
    wide?: boolean;
    className?: string;
    onClose?: () => void;
    dismissable?: boolean;
    /** Asked before Esc or a click beside the dialog closes it; resolve false to keep it open. */
    confirmClose?: () => boolean | Promise<boolean>;
  } = {},
): ModalHandle {
  const titleId = `modal-title-${++modalCount}`;
  const body = h('div', { class: 'modal-body' });
  const foot = h('div', { class: 'modal-foot' });
  const heading = h('h2', { id: titleId }, title);
  const modal = h('div', {
    class: ['modal', opts.wide && 'wide', opts.className].filter(Boolean).join(' '),
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  }, heading, body, foot);
  const backdrop = h('div', { class: 'modal-backdrop' }, modal);
  // Focus goes back where it was when the dialog closes, so keyboard users keep their place.
  const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const isTop = () => {
    const all = root().querySelectorAll('.modal-backdrop');
    return all[all.length - 1] === backdrop;
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    opts.onClose?.();
    if (opener?.isConnected && !modalOpenOver(opener)) opener.focus();
  };
  const dismiss = async () => {
    if (opts.confirmClose && !(await opts.confirmClose())) return;
    close();
  };
  const onKey = (e: KeyboardEvent) => {
    // Only the dialog on top answers keys; one opened over another leaves it alone.
    if (!isTop() || e.defaultPrevented) return;
    if (e.key === 'Escape' && opts.dismissable !== false) {
      e.preventDefault();
      e.stopPropagation();
      void dismiss();
    } else if (e.key === 'Tab') {
      // Tab stays inside the dialog.
      const list = focusables(modal);
      const active = document.activeElement;
      if (!list.length) {
        e.preventDefault();
        modal.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const inside = active instanceof Node && modal.contains(active);
      if (e.shiftKey && (!inside || active === first || active === modal)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  document.addEventListener('keydown', onKey, true);
  if (opts.dismissable !== false) {
    backdrop.addEventListener('pointerdown', (e) => {
      if (e.target === backdrop && isTop()) void dismiss();
    });
  }
  root().append(backdrop);
  // Whoever filled the dialog may already have focused something in it (a default button).
  queueMicrotask(() => {
    if (!closed && !modal.contains(document.activeElement)) (firstFocusable(body) ?? firstFocusable(foot) ?? modal).focus();
  });
  return { close, heading, body, foot };
}

/** True if `el` lies under a dialog that is still open. */
function modalOpenOver(el: HTMLElement): boolean {
  return !el.closest('.modal-backdrop') && modalOpen();
}

/** Asks a question with custom buttons. Resolves to the chosen value, or `cancelValue` on Escape. */
export function choose<T extends string>(
  title: string,
  message: string,
  buttons: { label: string; value: T; primary?: boolean; danger?: boolean; focus?: boolean }[],
  cancelValue: T,
): Promise<T> {
  // The button that starts with the focus: one marked `focus`, else the primary one.
  const marked = buttons.findIndex((b) => b.focus);
  const focused = marked >= 0 ? marked : buttons.findIndex((b) => b.primary);
  return new Promise((resolve) => {
    let result = cancelValue;
    const m = openModal(title, { onClose: () => resolve(result) });
    m.body.append(h('div', {}, message));
    for (const b of buttons) {
      const btn = h('button', {
        class: [b.primary ? 'primary' : '', b.danger ? 'danger' : ''].filter(Boolean).join(' '),
        onclick: () => {
          result = b.value;
          m.close();
        },
      }, b.label);
      m.foot.append(btn);
      if (buttons.indexOf(b) === focused) queueMicrotask(() => btn.focus());
    }
  });
}

/**
 * A small dialog under `anchor` that leaves the rest of the window usable. Esc, a click outside
 * it or a press on the anchor (whose click handler toggles it) closes it. Returns its close function.
 */
export function openPopover(anchor: HTMLElement, title: string, content: HTMLElement[], onClose: () => void): () => void {
  const el = h('div', { class: 'popover', role: 'dialog', 'aria-label': title, tabindex: '-1' }, h('h2', {}, title), ...content);
  const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const place = () => {
    const r = anchor.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${r.bottom + 6}px`;
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const hadFocus = el.contains(document.activeElement);
    el.remove();
    document.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('resize', place);
    anchor.setAttribute('aria-expanded', 'false');
    onClose();
    if (hadFocus && opener?.isConnected) opener.focus();
  };
  const onPointer = (e: PointerEvent) => {
    if (e.target instanceof Node && !el.contains(e.target) && !anchor.contains(e.target) && !modalOpen()) close();
  };
  el.addEventListener('keydown', (e) => {
    // These belong to the controls in here; the window's other shortcuts keep working.
    if (['Escape', 'Enter', ' ', 'Tab'].includes(e.key)) e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  document.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('resize', place);
  root().append(el);
  anchor.setAttribute('aria-expanded', 'true');
  place();
  return close;
}

let toastTimer = 0;
/** Shows a short message; `ms` keeps it up longer than usual. Screen readers read it out. */
export function toast(message: string, kind: 'info' | 'error' = 'info', ms?: number): void {
  root().querySelector('.toast')?.remove();
  const el = h('div', { class: `toast${kind === 'error' ? ' error' : ''}`, 'aria-hidden': 'true' }, message);
  root().append(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), ms ?? (kind === 'error' ? 6000 : 2500));
  announce(message, kind === 'error');
}

const liveRegions: Partial<Record<'polite' | 'assertive', HTMLElement>> = {};
let announceTimer = 0;

/**
 * Tells screen reader users what just happened ("File 3 marked, 0:41.8 to 0:51.8"). A later
 * call in the same moment replaces an earlier one, so only the most specific message is read.
 */
export function announce(message: string, urgent = false): void {
  const kind = urgent ? 'assertive' : 'polite';
  const region = liveRegions[kind] ??= document.body.appendChild(h('div', {
    class: 'sr-only',
    role: urgent ? 'alert' : 'status',
    'aria-live': kind,
    'aria-atomic': 'true',
  }));
  clearTimeout(announceTimer);
  for (const r of Object.values(liveRegions)) r.textContent = '';
  // Set after a pause, so the same message twice in a row is read twice.
  announceTimer = window.setTimeout(() => (region.textContent = message), 50);
}

export function showContextMenu(x: number, y: number, items: ContextItem[]): void {
  closeContextMenu();
  const menu = h('div', { class: 'ctx-menu', role: 'menu' });
  for (const item of items) {
    if (item.separator) {
      menu.append(h('hr', { role: 'separator' }));
      continue;
    }
    menu.append(h('button', {
      role: 'menuitem',
      disabled: item.disabled,
      onclick: () => {
        closeContextMenu();
        item.run?.();
      },
    }, h('span', {}, item.label), item.key ? h('span', { class: 'key' }, item.key) : null));
  }
  root().append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 4)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 4)}px`;
  setTimeout(() => {
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onEscape, true);
  });
}

function onOutside(e: PointerEvent): void {
  if (!(e.target instanceof Node) || !root().querySelector('.ctx-menu')?.contains(e.target)) closeContextMenu();
}

function onEscape(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    closeContextMenu();
  }
}

export function closeContextMenu(): void {
  root().querySelector('.ctx-menu')?.remove();
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onEscape, true);
}

/** Non-dismissable progress box used while a WAV is scanned. */
export function showLoading(title: string): { update(fraction: number): void; close(): void } {
  const fill = h('div');
  const pct = h('div', { class: 'form-note' }, '');
  const bar = h('div', { class: 'bar', role: 'progressbar', 'aria-label': title, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, fill);
  const backdrop = h('div', { class: 'modal-backdrop' },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, 'aria-busy': 'true' },
      h('div', { class: 'loading-box' }, h('div', {}, title), bar, pct)));
  root().append(backdrop);
  return {
    update(fraction) {
      const value = Math.round(fraction * 100);
      fill.style.width = `${value}%`;
      pct.textContent = `${value}%`;
      bar.setAttribute('aria-valuenow', String(value));
    },
    close: () => backdrop.remove(),
  };
}
