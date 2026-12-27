// Notify.js - non-blocking toasts and in-page confirmations.
// The queue helper is DOM-free so it can be unit-tested with `node --test`.
// All DOM access happens inside the exported browser functions, on call.

const DEFAULT_DURATION = 3000;
const EXIT_MS = 160;
const KINDS = new Set(['info', 'success', 'error']);
export const MAX_TOASTS = 3;

export function createToastQueue(capacity = MAX_TOASTS) {
    const limit = Number.isFinite(capacity) && capacity >= 1 ? Math.floor(capacity) : MAX_TOASTS;
    let nextId = 1;
    const entries = [];

    return {
        add(message, kind, ms) {
            const entry = { id: nextId++, message, kind, ms };
            entries.push(entry);
            return { entry, evicted: entries.length > limit ? entries.shift() : null };
        },
        remove(id) {
            const index = entries.findIndex((entry) => entry.id === id);
            return index === -1 ? null : entries.splice(index, 1)[0];
        },
        clear() {
            return entries.splice(0, entries.length);
        },
        get size() {
            return entries.length;
        },
    };
}

const queue = createToastQueue();
const timers = new Map();
let pendingConfirm = null;

function ensureToastContainer() {
    let container = document.getElementById('toasts');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toasts';
        container.setAttribute('role', 'status');
        container.setAttribute('aria-live', 'polite');
        document.body.appendChild(container);
    }
    return container;
}

export function dismissToast(id) {
    // Evicted toasts have already been shifted out of the queue by queue.add();
    // remove() is harmless there, but we must still clear their timer and node.
    queue.remove(id);
    const node = document.getElementById(`toast-${id}`);
    const timer = timers.get(id);
    if (timer !== undefined) {
        clearTimeout(timer);
        timers.delete(id);
    }
    if (!node) return;
    // Short CSS exit only; the DOM node is removed on a bounded timer, never
    // by animationend, so dismissal cannot be delayed by a dropped animation.
    node.classList.add('toast-leaving');
    const exitTimer = setTimeout(() => {
        node.remove();
        timers.delete(id);
    }, EXIT_MS);
    timers.set(id, exitTimer);
}

export function toast(message, kind = 'info', ms = DEFAULT_DURATION) {
    const safeKind = KINDS.has(kind) ? kind : 'info';
    const duration = Number.isFinite(ms) ? Math.max(0, ms) : DEFAULT_DURATION;
    const container = ensureToastContainer();
    const { entry, evicted } = queue.add(message, safeKind, duration);
    if (evicted) dismissToast(evicted.id);

    const node = document.createElement('div');
    node.id = `toast-${entry.id}`;
    node.className = `toast toast-${entry.kind}`;
    node.textContent = entry.message;
    container.appendChild(node);
    timers.set(
        entry.id,
        setTimeout(() => dismissToast(entry.id), duration)
    );
    return entry.id;
}

export function confirmAction({
    title = 'Please confirm',
    message = '',
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
} = {}) {
    return new Promise((resolve) => {
        // A second request while a modal is open defaults to "no" rather than
        // stacking two dialogs over the same game state.
        if (pendingConfirm) {
            resolve(false);
            return;
        }

        let modal = document.getElementById('confirm-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'confirm-modal';
            modal.className = 'confirm-overlay';
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'true');
            modal.setAttribute('aria-labelledby', 'confirm-title');
            modal.setAttribute('aria-describedby', 'confirm-message');
            modal.innerHTML = `
                <div class="modal-content confirm-content">
                    <h2 id="confirm-title"></h2>
                    <p id="confirm-message"></p>
                    <div class="confirm-actions">
                        <button type="button" id="confirm-cancel"></button>
                        <button type="button" id="confirm-ok"></button>
                    </div>
                </div>`;
            document.body.appendChild(modal);
        }

        modal.querySelector('#confirm-title').textContent = title;
        modal.querySelector('#confirm-message').textContent = message;
        const okButton = modal.querySelector('#confirm-ok');
        const cancelButton = modal.querySelector('#confirm-cancel');
        okButton.textContent = confirmLabel;
        cancelButton.textContent = cancelLabel;

        const previousFocus = document.activeElement;
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                finish(false);
            }
        };
        const onOk = () => finish(true);
        const onCancel = () => finish(false);

        function finish(value) {
            if (pendingConfirm !== finish) return;
            pendingConfirm = null;
            document.removeEventListener('keydown', onKeyDown);
            okButton.removeEventListener('click', onOk);
            cancelButton.removeEventListener('click', onCancel);
            modal.style.display = 'none';
            if (previousFocus && typeof previousFocus.focus === 'function') {
                previousFocus.focus();
            }
            resolve(value);
        }

        pendingConfirm = finish;
        modal.style.display = 'flex';
        okButton.addEventListener('click', onOk);
        cancelButton.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKeyDown);
        okButton.focus();
    });
}
