// EDITH's chalkboard: writes text and draws free-hand SVG paths stroke by stroke.
const NS = 'http://www.w3.org/2000/svg';
const COLORS = { w: '#f3f1e7', y: '#ffd76a', v: '#c4bbff', b: '#9cc4ff', g: '#8ff0c8', p: '#ffb3c7' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function createBoard(svg) {
  let items = [];
  let skipping = false;
  let queue = Promise.resolve();
  let uid = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  svg.innerHTML = `<defs><filter id="edith-chalk" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.6"/></filter></defs><g class="edith-board-layer" filter="url(#edith-chalk)"></g>`;
  const layer = svg.querySelector('.edith-board-layer');

  function clear() {
    for (const el of layer.children) el.classList.add('is-erasing');
    const old = [...layer.children];
    setTimeout(() => old.forEach(el => el.remove()), 350);
    items = [];
  }

  async function animate(el, prop, from, to, ms) {
    if (skipping || reduce) { el.style[prop] = to; return; }
    el.style[prop] = from;
    el.getBoundingClientRect();
    el.style.transition = `${prop === 'width' ? 'width' : 'stroke-dashoffset'} ${ms}ms linear`;
    el.style[prop] = to;
    const start = performance.now();
    while (performance.now() - start < ms && !skipping) await sleep(30);
    el.style.transition = 'none';
    el.style[prop] = to;
  }

  async function drawText(op) {
    const id = `edith-clip-${++uid}`;
    const g = document.createElementNS(NS, 'g');
    const clip = document.createElementNS(NS, 'clipPath');
    clip.id = id;
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', op.x - 4); rect.setAttribute('y', op.y - op.s * 1.1);
    rect.setAttribute('height', op.s * 1.5); rect.setAttribute('width', 0);
    clip.appendChild(rect);
    const text = document.createElementNS(NS, 'text');
    text.setAttribute('x', op.x); text.setAttribute('y', op.y);
    text.setAttribute('font-size', op.s); text.setAttribute('fill', COLORS[op.c] || COLORS.w);
    text.setAttribute('class', 'edith-chalk-text');
    text.setAttribute('clip-path', `url(#${id})`);
    text.textContent = op.v;
    g.append(clip, text);
    layer.appendChild(g);
    const width = Math.min(1000 - op.x, text.getComputedTextLength() + 12);
    rect.style.width = '0px';
    await animate(rect, 'width', '0px', `${width}px`, Math.max(350, op.v.length * 55));
    items.push({ kind: 'text', v: op.v, bottom: op.y + op.s * 0.3 });
  }

  async function drawPath(op) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', op.d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', COLORS[op.c] || COLORS.w);
    path.setAttribute('stroke-width', op.w);
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    layer.appendChild(path);
    let len = 0;
    try { len = path.getTotalLength(); } catch {}
    if (len > 0) {
      path.style.strokeDasharray = `${len}`;
      await animate(path, 'strokeDashoffset', `${len}`, '0', Math.max(250, Math.min(2600, len * 2.4)));
    }
    let bottom = 0;
    try { const b = path.getBBox(); bottom = b.y + b.height; } catch {}
    items.push({ kind: 'path', bottom });
  }

  function run(ops) {
    queue = queue.then(async () => {
      skipping = false;
      for (const op of ops || []) {
        if (op.t === 'clear') { clear(); await sleep(skipping ? 0 : 380); continue; }
        if (op.t === 'text') await drawText(op);
        else if (op.t === 'path') await drawPath(op);
        if (!skipping) await sleep(120);
      }
    }).catch(() => {});
    return queue;
  }

  return {
    draw: run,
    // Finish whatever is being drawn at once (when the student interrupts).
    skip() { skipping = true; },
    clear() { skipping = true; queue = queue.then(() => { skipping = false; clear(); }); },
    summary() { return items.filter(i => i.kind === 'text').map(i => i.v).slice(-30).concat(items.some(i => i.kind === 'path') ? [`${items.filter(i => i.kind === 'path').length} ta chizma`] : []); },
    cursorY() { return Math.round(items.reduce((m, i) => Math.max(m, i.bottom || 0), 0)); }
  };
}
