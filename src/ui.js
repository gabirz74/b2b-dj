'use strict';

// Componentes de interfaz con animación: desplegables, paneles, avisos, selector segmentado y pantalla de inicio.
const B2BUI = (() => {
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function icon(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'i');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${id}`);
    svg.append(use);
    return svg;
  }

  function mountLogos() {
    const template = document.getElementById('logoTemplate');
    for (const holder of document.querySelectorAll('[data-logo]')) holder.append(template.content.cloneNode(true));
  }

  // ---------- Desplegable que sustituye a <select> (el <select> sigue siendo la fuente de verdad) ----------

  function enhanceSelect(select) {
    const root = document.createElement('div');
    root.className = 'select';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'select-button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    const label = document.createElement('span');
    label.className = 'select-label';
    button.append(label, icon('i-chevron'));
    const list = document.createElement('ul');
    list.className = 'select-list';
    list.id = `${select.id}-list`;
    list.tabIndex = -1;
    list.setAttribute('role', 'listbox');
    button.setAttribute('aria-controls', list.id);
    root.append(button, list);
    select.hidden = true;
    select.after(root);

    const caption = document.querySelector(`label[for="${select.id}"]`);
    if (caption) {
      caption.id ||= `${select.id}-caption`;
      button.setAttribute('aria-labelledby', caption.id);
      caption.addEventListener('click', () => button.focus());
    }

    let active = -1;
    const items = () => [...list.children];

    function highlight(index) {
      active = Math.max(0, Math.min(index, items().length - 1));
      items().forEach((li, i) => li.classList.toggle('active', i === active));
      const current = items()[active];
      if (current) {
        list.setAttribute('aria-activedescendant', current.id);
        current.scrollIntoView({ block: 'nearest' });
      }
    }

    function sync() {
      list.replaceChildren(...[...select.options].map((option, i) => {
        const li = document.createElement('li');
        li.id = `${select.id}-option-${i}`;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', String(option.selected));
        li.textContent = option.text;
        li.addEventListener('click', () => choose(i));
        li.addEventListener('mousemove', () => highlight(i));
        return li;
      }));
      const current = select.selectedOptions[0];
      label.textContent = current?.text || '';
      label.classList.toggle('placeholder', !current?.value);
    }

    function open() {
      if (root.classList.contains('open')) return;
      root.classList.add('open');
      button.setAttribute('aria-expanded', 'true');
      highlight(Math.max(0, select.selectedIndex));
      list.focus({ preventScroll: true });
    }

    function close(refocus = true) {
      if (!root.classList.contains('open')) return;
      root.classList.remove('open');
      button.setAttribute('aria-expanded', 'false');
      if (refocus) button.focus();
    }

    function choose(index) {
      select.selectedIndex = index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      close();
    }

    button.addEventListener('click', () => (root.classList.contains('open') ? close() : open()));
    button.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); open(); }
    });
    list.addEventListener('keydown', (e) => {
      const keys = {
        ArrowDown: () => highlight(active + 1),
        ArrowUp: () => highlight(active - 1),
        Home: () => highlight(0),
        End: () => highlight(items().length - 1),
        Enter: () => choose(active),
        ' ': () => choose(active),
        Escape: () => close(),
        Tab: () => close(false),
      };
      if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
    });
    list.addEventListener('blur', () => setTimeout(() => close(false), 120));
    select.addEventListener('change', sync);
    select.addEventListener('b2b-sync', sync);
    sync();
  }

  // ---------- Paneles laterales ----------

  function createPanel(panel, { modal, onOpen, onClose }) {
    const scrim = document.getElementById('scrim');
    const app = document.getElementById('app');
    let opener = null;

    const isOpen = () => panel.classList.contains('open');

    function open(from) {
      if (isOpen()) return;
      opener = from || document.activeElement;
      panel.inert = false;
      panel.setAttribute('aria-hidden', 'false');
      panel.classList.add('open');
      if (modal) {
        app.inert = true;
        scrim.classList.add('show');
      }
      panel.querySelector('input:not([disabled]), button')?.focus({ preventScroll: true });
      onOpen?.();
    }

    function close() {
      if (!isOpen()) return;
      panel.classList.remove('open');
      panel.setAttribute('aria-hidden', 'true');
      panel.inert = true;
      if (modal) {
        app.inert = false;
        scrim.classList.remove('show');
      }
      opener?.focus?.({ preventScroll: true });
      onClose?.();
    }

    panel.querySelector('[data-close]').addEventListener('click', close);
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    if (modal) scrim.addEventListener('click', close);
    return { open, close, isOpen };
  }

  // ---------- Selector segmentado con piloto que se desliza ----------

  function segmented(root, onChange) {
    const radios = [...root.querySelectorAll('input[type="radio"]')];
    const place = () => {
      const index = Math.max(0, radios.findIndex((r) => r.checked));
      root.style.setProperty('--seg-index', index);
      root.style.setProperty('--seg-count', radios.length);
    };
    radios.forEach((r) => r.addEventListener('change', () => { place(); onChange(r.value); }));
    place();
    return { set(value) { radios.forEach((r) => { r.checked = r.value === value; }); place(); } };
  }

  // ---------- Barras deslizantes con relleno ----------

  function paintRange(input) {
    const fill = () => {
      const span = Number(input.max) - Number(input.min);
      input.style.setProperty('--fill', `${((Number(input.value) - Number(input.min)) / span) * 100}%`);
    };
    input.addEventListener('input', fill);
    input.addEventListener('b2b-fill', fill);
    fill();
    return fill;
  }

  // ---------- Avisos ----------

  function toast(text, { kind = 'info', duration = 5000, action } = {}) {
    const box = document.getElementById('toasts');
    const item = document.createElement('div');
    item.className = `toast ${kind}`;
    const message = document.createElement('span');
    message.textContent = text;
    item.append(message);

    const remove = () => {
      item.classList.add('leaving');
      setTimeout(() => item.remove(), reduced() ? 0 : 320);
    };
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', () => { action.run(); remove(); });
      item.append(button);
    }
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'toast-x';
    dismiss.setAttribute('aria-label', 'Cerrar el aviso');
    dismiss.append(icon('i-x'));
    dismiss.addEventListener('click', remove);
    item.append(dismiss);

    while (box.children.length >= 3) box.firstElementChild.remove();
    box.append(item);
    requestAnimationFrame(() => item.classList.add('in'));
    if (duration) setTimeout(remove, duration);
    return remove;
  }

  // ---------- Pantalla de inicio ----------

  async function splash({ skip }) {
    const el = document.getElementById('splash');
    if (skip) {
      el.remove();
      return;
    }
    let finished = false;
    const finish = () => { finished = true; };
    addEventListener('keydown', finish, { once: true });
    el.addEventListener('click', finish, { once: true });
    el.classList.add('play');
    const total = reduced() ? 400 : 2300;
    for (let t = 0; t < total && !finished; t += 50) await wait(50);
    el.classList.add('leaving');
    await wait(reduced() ? 0 : 550);
    el.remove();
  }

  // ---------- Recorte de foto: se mueve y se acerca dentro de un círculo ----------

  const CROP = { canvas: 320, margin: 16, output: 160 };
  CROP.box = CROP.canvas - CROP.margin * 2; // lado del cuadrado que contiene el círculo

  function cropPhoto(img) {
    const root = document.getElementById('cropper');
    const frame = document.getElementById('cropFrame');
    const canvas = document.getElementById('cropCanvas');
    const zoomInput = document.getElementById('cropZoom');
    const g = canvas.getContext('2d');
    const cover = CROP.box / Math.min(img.naturalWidth, img.naturalHeight);
    let zoom = 1;
    let x = 0;
    let y = 0;

    const scale = () => cover * zoom;
    const clamp = () => {
      x = Math.min(CROP.margin, Math.max(CROP.margin + CROP.box - img.naturalWidth * scale(), x));
      y = Math.min(CROP.margin, Math.max(CROP.margin + CROP.box - img.naturalHeight * scale(), y));
    };
    const draw = () => {
      g.setTransform(canvas.width / CROP.canvas, 0, 0, canvas.height / CROP.canvas, 0, 0);
      g.fillStyle = '#0c0d11';
      g.fillRect(0, 0, CROP.canvas, CROP.canvas);
      g.drawImage(img, x, y, img.naturalWidth * scale(), img.naturalHeight * scale());
    };
    const center = CROP.margin + CROP.box / 2;
    const setZoom = (value) => {
      const imgX = (center - x) / scale();
      const imgY = (center - y) / scale();
      zoom = Math.min(4, Math.max(1, value));
      x = center - imgX * scale();
      y = center - imgY * scale();
      clamp();
      zoomInput.value = String(Math.round(zoom * 100));
      zoomInput.dispatchEvent(new Event('b2b-fill'));
      document.getElementById('cropZoomValue').textContent = `${Math.round(zoom * 100)} %`;
      draw();
    };

    // Empieza centrada.
    x = center - (img.naturalWidth * cover) / 2;
    y = center - (img.naturalHeight * cover) / 2;
    clamp();
    zoomInput.value = '100';
    zoomInput.dispatchEvent(new Event('b2b-fill'));
    document.getElementById('cropZoomValue').textContent = '100 %';
    draw();

    // Todo lo demás de la página queda inactivo mientras se recorta.
    const others = [...document.body.children].filter((el) => el !== root && el.tagName !== 'SCRIPT' && el.tagName !== 'TEMPLATE');
    const before = new Map(others.map((el) => [el, el.inert]));
    const opener = document.activeElement;
    others.forEach((el) => { el.inert = true; });
    root.inert = false;
    root.setAttribute('aria-hidden', 'false');
    root.classList.add('show');
    frame.focus({ preventScroll: true });

    return new Promise((resolve) => {
      const listeners = [];
      const on = (target, type, handler, options) => { target.addEventListener(type, handler, options); listeners.push(() => target.removeEventListener(type, handler, options)); };

      const finish = (result) => {
        listeners.forEach((off) => off());
        root.classList.remove('show');
        root.setAttribute('aria-hidden', 'true');
        root.inert = true;
        before.forEach((state, el) => { el.inert = state; });
        opener?.focus?.({ preventScroll: true });
        resolve(result);
      };

      const save = () => {
        const out = document.createElement('canvas');
        out.width = CROP.output;
        out.height = CROP.output;
        const side = CROP.box / scale();
        out.getContext('2d').drawImage(img, (CROP.margin - x) / scale(), (CROP.margin - y) / scale(), side, side, 0, 0, CROP.output, CROP.output);
        finish(out.toDataURL('image/jpeg', 0.85));
      };

      let drag = null;
      on(frame, 'pointerdown', (e) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; frame.setPointerCapture(e.pointerId); });
      on(frame, 'pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const ratio = CROP.canvas / frame.getBoundingClientRect().width;
        x += (e.clientX - drag.x) * ratio;
        y += (e.clientY - drag.y) * ratio;
        drag.x = e.clientX;
        drag.y = e.clientY;
        clamp();
        draw();
      });
      on(frame, 'pointerup', () => { drag = null; });
      on(frame, 'pointercancel', () => { drag = null; });
      on(frame, 'wheel', (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
      on(frame, 'keydown', (e) => {
        const step = e.shiftKey ? 32 : 8;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (moves[e.key]) {
          e.preventDefault();
          x += moves[e.key][0];
          y += moves[e.key][1];
          clamp();
          draw();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          save();
        }
      });
      on(zoomInput, 'input', () => setZoom(Number(zoomInput.value) / 100));
      on(document.getElementById('cropSave'), 'click', save);
      on(document.getElementById('cropCancel'), 'click', () => finish(''));
      on(root, 'keydown', (e) => { if (e.key === 'Escape') finish(''); });
    });
  }

  return { cropPhoto, icon, mountLogos, enhanceSelect, createPanel, segmented, paintRange, toast, splash, wait };
})();
