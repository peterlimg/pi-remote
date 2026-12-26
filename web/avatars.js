import { sessionActivity, sessionCharacters, personalityKinds, validSessionIcon } from './protocol.js';
import { el } from './markdown.js';

const botStar = (x, y, r) => `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`;

const sessionKinds = {
  review: ['Review', '<rect x="4" y="7" width="24" height="21" rx="7"/>', [[11.5, 17], [20.5, 17]], ''],
  fix: ['Fix', '<circle cx="16" cy="19" r="11"/>', [[11.5, 19], [20.5, 19]],
    '<g class="bot-antenna"><path class="bot-stalk" d="M11 9 8 3.5"/><circle class="bot-body" cx="8" cy="3.5" r="2"/></g><g class="bot-antenna bot-right"><path class="bot-stalk" d="M21 9l3-5.5"/><circle class="bot-body" cx="24" cy="3.5" r="2"/></g>', '',
    '<path class="bot-spark" d="M4.5 1.5 3 0M5 5H3M27.5 1.5 29 0M27 5h2"/>'],
  research: ['Research', '<rect x="3" y="8" width="26" height="21" rx="10.5"/>', [[12, 18], [20, 18]], '', '', '<circle class="bot-scan" cx="16" cy="18" r="6"/>'],
  build: ['Build', '<rect x="4" y="11" width="24" height="18" rx="6"/>', [[11.5, 20], [20.5, 20]], '',
    '<path class="bot-accent" d="M7 12a9 8 0 0 1 18 0ZM4.5 11h23a1.5 1.5 0 0 1 0 3h-23a1.5 1.5 0 0 1 0-3Z"/>',
    '<g class="bot-hammer"><path class="bot-handle" d="M28 28 31 18"/><rect class="bot-accent" x="27" y="14" width="7.5" height="4.2" rx="1" transform="rotate(18 30.7 16)"/></g>'],
  idea: ['Idea', '<circle cx="16" cy="20" r="10"/>', [[12, 20], [20, 20]], '<path class="bot-stalk" d="M16 10V6.5"/><circle class="bot-bulb" cx="16" cy="4.5" r="3"/>', '',
    '<path class="bot-rays" d="M16-1.2v-1.6M11.3.6l-1.1-1.1M20.7.6l1.1-1.1M10 4.5H8.4M22 4.5h1.6"/>'],
  notes: ['Notes', '<rect x="5" y="8" width="22" height="20" rx="6"/>', [[11.5, 18], [20.5, 18]], '',
    '<ellipse class="bot-accent" cx="14" cy="8.5" rx="10" ry="3.6" transform="rotate(-8 14 8.5)"/><circle class="bot-accent" cx="10" cy="5.2" r="1.6"/>',
    '<path class="bot-scribble" d="M7 31.5q2-2.4 4 0t4 0 4 0 4 0"/><g class="bot-pencil"><path class="bot-pencil-body" d="m24 30 6.5-6.5 2 2L26 32l-2.6.6Z"/></g>'],
  test: ['Test', '<path d="M12 3h8a1 1 0 0 1 0 2h-1v6.5l7.6 12.6A3 3 0 0 1 24 28.5H8a3 3 0 0 1-2.6-4.4L13 11.5V5h-1a1 1 0 0 1 0-2Z"/>', [[13.5, 18, .85], [18.5, 18, .85]], '',
    '<path class="bot-accent" d="M6.6 22.5h18.8l1.2 2a2.6 2.6 0 0 1-2.3 3.9H7.7a2.6 2.6 0 0 1-2.3-3.9Z"/>',
    '<g class="bot-bubbles"><circle cx="15" cy="1.5" r="1.4"/><circle cx="17.8" cy="0" r="1"/><circle cx="16" cy="-2" r=".8"/></g>'],
  ship: ['Ship', '<path d="M16 3c5.5 3.2 8.5 8.5 8.5 14.5V24a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-6.5C7.5 11.5 10.5 6.2 16 3Z"/>', [[12.8, 16, .85], [19.2, 16, .85]],
    '<path class="bot-accent" d="M8.5 17 4 22.5V27l4.5-2.5ZM23.5 17l4.5 5.5V27l-4.5-2.5Z"/>', '',
    '<g class="bot-flame"><path class="bot-flame-out" d="M11.5 27h9c0 3.2-2.2 5.8-4.5 7-2.3-1.2-4.5-3.8-4.5-7Z"/><path class="bot-flame-in" d="M13.5 27h5c0 1.8-1.2 3.3-2.5 4-1.3-.7-2.5-2.2-2.5-4Z"/></g>'],
  tidy: ['Tidy', '<circle cx="16" cy="19" r="10.5"/>', [[12, 19], [20, 19]], '',
    `<path class="bot-accent" d="M8 14.5c1.5-5.5 6.5-8 11.5-6.5 2.4.7 4.2 2.3 5 4.4-4.6-1.8-10.4-1.4-16.5 2.1Z"/><path class="bot-star" d="${botStar(26, 7, 2.6)}"/>`,
    `<path class="bot-sparkle" d="${botStar(4.5, 9, 3)}"/><path class="bot-sparkle" d="${botStar(29, 15, 2.4)}"/><path class="bot-sparkle" d="${botStar(6, 27, 2)}"/>`],
  data: ['Data', '<path d="M6 8c0-1.9 4.5-3.5 10-3.5S26 6.1 26 8v16.5c0 1.9-4.5 3.5-10 3.5S6 26.4 6 24.5Z"/>', [[12.5, 21.5, .9], [19.5, 21.5, .9]], '',
    '<ellipse class="bot-accent" cx="16" cy="8" rx="10" ry="3.5"/><path class="bot-band" d="M6 14.5c0 2 4.5 3.6 10 3.6s10-1.6 10-3.6"/>',
    '<ellipse class="bot-spin" cx="16" cy="8" rx="6.5" ry="2"/>'],
  guard: ['Guard', '<path d="M16 3.5 26.5 7v8.5C26.5 22 22 26.5 16 28.5 10 26.5 5.5 22 5.5 15.5V7Z"/>', [[12, 15], [20, 15]], '',
    '<path class="bot-chevron" d="m12 21.5 4 2.5 4-2.5"/>',
    '<path class="bot-pulse" d="M16 3.5 26.5 7v8.5C26.5 22 22 26.5 16 28.5 10 26.5 5.5 22 5.5 15.5V7Z"/>'],
  chat: ['Chat', '<path d="M6 6h20a3.5 3.5 0 0 1 3.5 3.5v11A3.5 3.5 0 0 1 26 24H15l-6 5v-5H6a3.5 3.5 0 0 1-3.5-3.5v-11A3.5 3.5 0 0 1 6 6Z"/>', [[12, 13.5], [20, 13.5]], '', '',
    '<g class="bot-typing"><circle cx="12" cy="19.5" r="1.3"/><circle cx="16" cy="19.5" r="1.3"/><circle cx="20" cy="19.5" r="1.3"/></g>'],
  design: ['Design', '<rect x="5" y="9" width="22" height="19" rx="7"/>', [[11.5, 18.5], [20.5, 18.5]],
    '<g class="bot-swatches"><rect x="7" y="3.5" width="5" height="9" rx="2.5" fill="#ff6b9a"/><rect x="13.5" y="2" width="5" height="10" rx="2.5" fill="#ffd84d"/><rect x="20" y="3.5" width="5" height="9" rx="2.5" fill="#5fb3ff"/></g>'],
  ops: ['Ops', '<rect x="5" y="9" width="22" height="19" rx="7"/>', [[11.5, 18.5], [20.5, 18.5]], '<path class="bot-headset" d="M6 17v-3a10 10 0 0 1 20 0v3"/>',
    '<rect class="bot-accent" x="2.5" y="14.5" width="4.5" height="7" rx="2"/><rect class="bot-accent" x="25" y="14.5" width="4.5" height="7" rx="2"/><path class="bot-headset" d="M27 21.5c0 3.8-2.8 5.8-6.5 5.8"/><circle class="bot-accent" cx="20" cy="27.3" r="1.5"/>',
    '<g class="bot-gear"><circle class="bot-gear-teeth" cx="4" cy="4.5" r="2.6"/><circle class="bot-gear-hole" cx="4" cy="4.5" r="1"/></g>'],
  pip: ['Pip', '<rect x="5" y="9" width="22" height="20" rx="8"/>', [[12, 19], [20, 19]],
    '<g class="character-antenna"><path class="bot-stalk" d="M16 10V7l-5-3.5"/><circle class="bot-body" cx="11" cy="3.5" r="2"/></g>', '',
    '<path class="character-signal" d="M6 3H4M8 0 7-1M13 0l1-1"/>'],
  sprout: ['Sprout', '<rect x="4" y="10" width="24" height="19" rx="9"/>', [[12, 19], [20, 19]],
    '<path class="bot-stalk" d="M16 11V6"/><path class="bot-body character-leaf character-leaf-left" d="M16 7C10 7 7 4 8 1c5 0 8 2 8 6Z"/><path class="bot-accent character-leaf character-leaf-right" d="M16 8c0-5 3-7 8-7 0 4-3 7-8 7Z"/>', '',
    '<g class="character-seeds"><circle class="character-seed" cx="9" cy="5" r="1"/><circle class="character-seed" cx="23" cy="7" r=".8"/></g>'],
  bun: ['Bun', '<circle cx="16" cy="20" r="10"/>', [[12, 20], [20, 20]],
    '<g class="character-ear"><rect class="bot-body" x="8" y="2" width="5" height="13" rx="2.5"/></g><g class="character-ear character-ear-right"><rect class="bot-body" x="19" y="4" width="5" height="11" rx="2.5"/></g>'],
  mochi: ['Mochi', '<path d="M16 10C8 10 2 16 2 23c0 5 6 7 14 7s14-2 14-7c0-7-6-13-14-13Z"/>', [[11.5, 21], [20.5, 21]], ''],
  pebble: ['Pebble', '<path d="M12 5h6c3.5 0 5.5 2 7 5l3 9c1.5 5-1.5 10-7 10H10c-5 0-8-4-6.5-9l4-11C8.3 6.5 9.6 5 12 5Z"/>', [[12, 18.5], [20, 18.5]], '', '',
    '<g class="character-orbit"><circle cx="3" cy="13" r="1"/><circle cx="29" cy="21" r=".8"/></g>'],
  wisp: ['Wisp', '<path d="M16 5C22.6 5 26 10 26 17v7H6v-7C6 10 9.4 5 16 5Z"/>', [[12, 17.5], [20, 17.5]], '',
    '<path class="bot-body character-tail" d="M6 23h20v4Q24 31 21 27Q18 32 15 28Q12 32 9 28Q6 31 6 27Z"/>'],
  miso: ['Miso', '<rect x="5" y="10" width="22" height="19" rx="8"/>', [[12, 19], [20, 19]],
    '<path class="character-cat-tail" d="M24 26c10 1 8-10 3-7"/><g class="character-cat-ear"><path class="bot-body" d="M6 14 5 3Q7 1 13 10Z"/></g><g class="character-cat-ear character-cat-ear-right"><path class="bot-body" d="m19 10 6-8q3 1 1 12Z"/></g>'],
  puff: ['Puff', '<path d="M8 28C3 28 1 24 3 20C0 15 5 10 9 11C10 4 20 3 23 10C29 9 32 15 28 20C31 24 28 28 24 28Z"/>', [[12, 20], [20, 20]],
    '<g class="character-cloud-puff"><circle class="bot-body" cx="5" cy="20" r="4"/></g><g class="character-cloud-puff character-cloud-puff-right"><circle class="bot-body" cx="27" cy="21" r="3.5"/></g>'],
  moss: ['Moss', '<path d="M3 20Q2 9 8 8Q13 6 16 12Q19 6 24 8Q30 9 29 20Q32 30 16 30Q0 30 3 20Z"/>', [[10, 15.5], [22, 15.5]],
    '<g class="character-frog-foot"><ellipse class="bot-body" cx="6" cy="29.5" rx="4" ry="2"/></g><g class="character-frog-foot character-frog-foot-right"><ellipse class="bot-body" cx="26" cy="29.5" rx="4" ry="2"/></g>'],
  nim: ['Nim', '<ellipse cx="16" cy="19" rx="8" ry="10"/>', [[12.5, 18], [19.5, 18]],
    '<g class="character-wing"><path class="bot-accent" d="M10 18C2 10-1 13 2 21c-3 5 2 8 8 3Z"/></g><g class="character-wing character-wing-right"><path class="bot-accent" d="M22 18c8-8 11-5 8 3 3 5-2 8-8 3Z"/></g><path class="bot-stalk" d="m13 10-2-5m8 5 2-5"/>'],
  zig: ['Zig', '<path d="M16 5q2 0 4 4l8 15q2 5-3 5H7q-5 0-3-5l8-15q2-4 4-4Z"/>', [[12, 21], [20, 21]],
    '<g class="character-zig-foot"><rect class="bot-body" x="7" y="26" width="7" height="5" rx="2"/></g><g class="character-zig-foot character-zig-foot-right"><rect class="bot-body" x="18" y="26" width="7" height="5" rx="2"/></g>'],
  stella: ['Stella', '<path d="M14.3 3.9Q16 1 17.7 3.9l3.4 6.5 7.2 1Q31.5 12 29 14.5l-5.3 5.1 1.3 7.3Q25.6 30.5 22.5 29L16 25.6 9.5 29Q6.4 30.5 7 26.9l1.3-7.3L3 14.5Q.5 12 3.7 11.4l7.2-1Z"/>', [[12, 18], [20, 18]], '', '',
    '<g class="character-stardust"><path d="M3 2v4M1 4h4M29 26v4M27 28h4"/></g>'],
  luna: ['Luna', '<path d="M25 3C17 1 8 4 4 12C0 22 7 30 16 30C22 30 27 27 30 22C20 26 13 20 13 12C13 7 18 3 25 3Z"/>', [[7.5, 20, .9], [12.5, 21, .9]], '', '',
    '<path class="character-moon-mote" d="M25 7q0 4 4 4-4 0-4 4 0-4-4-4 4 0 4-4Z"/>'],
  sol: ['Sol', '<circle cx="16" cy="17" r="9"/>', [[12, 17], [20, 17]],
    '<g class="character-sun-rays"><path d="M16 2v3M16 29v3M1 17h3M28 17h3M5 6l2 2M25 26l2 2M5 28l2-2M25 8l2-2"/></g>'],
  orbit: ['Orbit', '<circle cx="16" cy="16" r="8.4"/>', [[13.4, 13.8, .75], [18.6, 13.8, .75]]],
  comet: ['Comet', '<circle cx="19" cy="14" r="9.5"/>', [[16, 13], [23, 13]],
    '<g class="character-comet-tail"><path class="bot-accent" d="M16 17Q8 18 3 29Q14 28 22 21Z"/><path class="bot-body" d="M13 14Q6 16 2 23Q10 23 18 19Z"/><path class="bot-body" d="M20 20Q15 28 9 31Q10 24 16 18Z"/></g>', '',
    '<path class="character-speed" d="M8 4 4 8M5 11l-3 3M28 22l-4 4"/>'],
  vega: ['Vega', '<path d="M16 2Q18 12 29 16Q18 19 16 30Q13 19 3 16Q13 13 16 2Z"/>', [[12.5, 16], [19.5, 16]], '', '',
    '<g class="character-vega-motes"><circle cx="4" cy="4" r="1.1"/><circle cx="28" cy="28" r=".8"/></g>'],
  general: ['Session', '<rect x="5" y="7" width="22" height="21" rx="8"/>', [[12, 17], [20, 17]], ''],
};

export function botSvg(kind, mood, size, unread = mood === 'unread') {
  const [, body, eyes, back, front = '', work = ''] = sessionKinds[kind];
  const face = eyes.map(([x, y, s = 1]) => mood === 'saved' ? `<path class="bot-line" d="M${x - 2.4 * s} ${y}h${4.8 * s}"/>`
    : mood === 'unread' ? `<path class="bot-line" d="M${x - 2.4 * s} ${y + 1}q${2.4 * s} -${3.6 * s} ${4.8 * s} 0"/>`
    : `<ellipse class="bot-eye" cx="${x}" cy="${y}" rx="${2.1 * s}" ry="${2.9 * s}"/><circle class="bot-shine" cx="${x + .7 * s}" cy="${y - 1.1 * s}" r="${.7 * s}"/>`).join('');
  const badge = mood === 'waiting' ? '<g class="bot-badge"><circle cx="27" cy="5" r="4.5"/><path d="M27 2.8v2.6M27 7.3v.1"/></g>'
    : unread ? '<g class="bot-badge"><circle cx="27" cy="5" r="4"/></g>' : '';
  const zz = mood === 'saved' ? '<g class="bot-zz"><text x="24" y="9">z</text><text x="24" y="9">z</text></g>' : '';
  if (kind === 'orbit') {
    const moving = mood === 'working';
    const rear = '<path class="orbit-disc" fill-rule="evenodd" d="M0 16a16 3.8 0 1 0 32 0a16 3.8 0 1 0-32 0ZM4.4 16a11.6 2.65 0 1 0 23.2 0a11.6 2.65 0 1 0-23.2 0Z"/>';
    const near = '<path class="orbit-disc" d="M0 16A16 3.8 0 0 0 32 16H27.6A11.6 2.65 0 0 1 4.4 16Z"/>';
    const layer = (disc, opacity) => `<g transform="rotate(-12 16 16)">${disc}${moving ? `<circle class="orbit-moon" cx="28.7" cy="17" r="2.2" opacity="${opacity}"/>` : ''}</g>`;
    const expression = moving ? eyes.map(([x, y]) => `<path class="bot-eye" d="M-1.9 0a1.9 2.7 0 1 0 3.8 0a1.9 2.7 0 1 0-3.8 0" transform="translate(${x} ${y}) scale(.82)"/>`).join('') : face;
    return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><g class="bot-figure orbit-c">${layer(rear, 0)}<g class="orbit-planet"><g class="bot-body">${body}</g>${expression}</g>${layer(near, 1)}</g>${badge}${zz}</svg>`;
  }
  return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><g class="bot-figure">${back}<g class="bot-body">${body}</g><g class="bot-eyes"><g class="bot-look">${face}</g></g>${front}${mood === 'working' ? work : ''}</g>${badge}${zz}</svg>`;
}

export function statusIcon(status) {
  const icon = el('span', undefined, 'session-icon');
  icon.dataset.status = status;
  if (status === 'working') icon.style.setProperty('--block-delay', `-${Date.now() % 900}ms`);
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = status === 'working'
    ? '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><rect x="3" y="0" width="4" height="4"/><rect x="9" y="0" width="4" height="4"/><rect x="9" y="6" width="4" height="4"/><rect x="9" y="12" width="4" height="4"/><rect x="3" y="12" width="4" height="4"/><rect x="3" y="6" width="4" height="4"/></svg>'
    : status === 'waiting'
    ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>'
    : '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="8"/></svg>';
  return icon;
}

function sessionSeed(id = '') {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index++) seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  return seed >>> 0;
}

function drawWorkingOrbit({ eyes, moons, body }, time, animate) {
  const beat = time * 2 * Math.PI / 3.2;
  const phase = animate ? beat + .72 * Math.sin(beat + .45) : .05 * Math.PI * 2;
  const tilt = animate ? -11 + 16 * Math.cos(beat) + 7 * Math.sin(2 * beat) : -12;
  const lean = animate ? 1.6 * Math.cos(beat + .32) : 0;
  const gaze = animate ? Math.cos(phase + .72) : 0;
  const smile = animate ? ((1 + Math.cos(phase - .24)) / 2) ** 3 : 0;
  body.setAttribute('transform', `rotate(${lean * 5} 16 16)`);
  const x = Math.cos(phase), depth = Math.sin(phase);
  for (const [i, moon] of moons.entries()) {
    moon.parentNode.setAttribute('transform', `rotate(${tilt} 16 16)`);
    moon.setAttribute('cx', 16 + 13.4 * x);
    moon.setAttribute('cy', 16 + 3.2 * depth);
    moon.setAttribute('opacity', Number((i === 1) === (depth >= 0)));
  }
  for (const [i, eye] of eyes.entries()) {
    eye.setAttribute('transform', `translate(${13.4 + 5.2 * i + .7 * gaze} ${13.8 + .35 * depth}) scale(.82)`);
    const halfWidth = 1.9 + .35 * smile, lowerCurve = 3.6 - 5.2 * smile;
    eye.setAttribute('d', `M${-halfWidth} 0C${-halfWidth} -3.6 ${halfWidth} -3.6 ${halfWidth} 0C${halfWidth} ${lowerCurve} ${-halfWidth} ${lowerCurve} ${-halfWidth} 0Z`);
  }
}

export function createAvatarController({ getAssistantId, getSelected, getSelectedItem, onSaved, saveShared }) {
  const $ = id => document.getElementById(id);
  let localIcons = new Map(), sharedIcons;

  function connectIcons(entries) {
    localIcons = new Map(JSON.parse(localStorage.getItem('pi-remote-session-icons') || '[]'));
    sharedIcons = entries && new Map(entries);
    if (getSelected()) renderChoice();
  }

  function importIcons(rows) {
    if (!sharedIcons) return;
    for (const { id } of rows) {
      const choice = localIcons.get(id);
      if (typeof choice?.icon !== 'string' || sharedIcons.has(id) || !validSessionIcon(choice)) continue;
      localIcons.delete(id);
      saveShared(id, choice, true);
    }
  }

  function applyIcon(id, choice) {
    (sharedIcons || localIcons).set(id, choice);
    if (id === getSelected()) renderChoice();
    onSaved();
  }

  const visibleOrbits = new Map(), orbitMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let orbitFrame = 0, botVisibilityQueued = false;

  function tickOrbits(now) {
    orbitFrame = 0;
    if (document.hidden || !visibleOrbits.size) return;
    for (const rig of visibleOrbits.values()) drawWorkingOrbit(rig, (now + rig.offset) / 1000, !orbitMotion.matches);
    if (!orbitMotion.matches) orbitFrame = requestAnimationFrame(tickOrbits);
  }
  function syncOrbits() {
    cancelAnimationFrame(orbitFrame);
    tickOrbits(performance.now());
  }
  orbitMotion.addEventListener('change', syncOrbits);

  const botObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      target.classList.toggle('in-view', isIntersecting);
      if (isIntersecting && target.dataset.kind === 'orbit' && target.dataset.mood === 'working' && target.isConnected) {
        visibleOrbits.set(target, { body: target.querySelector('.orbit-planet'), eyes: target.querySelectorAll('.bot-eye'),
          moons: target.querySelectorAll('.orbit-moon'), offset: Number(target.dataset.orbitOffset || 0) });
      } else visibleOrbits.delete(target);
    }
    syncOrbits();
  });

  function syncBotVisibility() {
    document.documentElement.classList.toggle('document-hidden', document.hidden);
    if (botVisibilityQueued) return;
    botVisibilityQueued = true;
    queueMicrotask(() => {
      botVisibilityQueued = false;
      botObserver.disconnect();
      visibleOrbits.clear(); syncOrbits();
      document.querySelectorAll('.bot, .session-state[data-status=working]').forEach(node => botObserver.observe(node));
    });
  }
  document.addEventListener('visibilitychange', syncBotVisibility);

  function sessionKind(item) {
    if (item.id === getAssistantId()) return { type: 'miso', label: 'Miso', id: item.id };
    const stored = (sharedIcons || localIcons).get(item.id);
    const choice = stored && stored.type !== 'none' && stored.type !== 'jelly'
      ? stored : { type: sessionCharacters[sessionSeed(item.id) % sessionCharacters.length] };
    if (choice.type === 'custom' && choice.icon) return { type: 'custom', emoji: choice.icon, label: `Session icon: ${choice.icon}` };
    if (Object.hasOwn(sessionKinds, choice.type)) return { type: choice.type, label: sessionKinds[choice.type][0], id: item.id };
  }

  function dressKind(node, kind, size, status, unread = false) {
    node.dataset.kind = kind.type;
    if (kind.emoji) node.textContent = kind.emoji;
    else {
      const mood = ['working', 'waiting'].includes(status) ? status : unread ? 'unread' : ['saved', 'disconnected'].includes(status) ? 'saved' : 'idle';
      node.classList.add('bot'); node.classList.toggle('personality-bot', personalityKinds.includes(kind.type)); node.dataset.mood = mood;
      const seed = sessionSeed(kind.id);
      node.style.setProperty('--bot-t', `-${performance.now() + seed % 6000}ms`);
      node.style.setProperty('--bot-blink', `-${(Date.now() + seed) % 6000}ms`);
      if (kind.type === 'orbit') node.dataset.orbitOffset = seed % 3200;
      node.innerHTML = botSvg(kind.type, mood, size, unread);
      syncBotVisibility();
    }
    if (kind.type === 'general') return node;
    node.removeAttribute('aria-hidden'); node.setAttribute('role', 'img'); node.setAttribute('aria-label', kind.label); node.title = kind.label;
    return node;
  }

  function showSessionKind(icon, item, size = 28) {
    const kind = sessionKind(item), unread = 'unread' in icon.dataset, status = sessionActivity(item);
    if (!kind || kind.emoji && (unread || !['idle', 'saved'].includes(status))) return icon;
    return dressKind(icon, kind, size, status, unread);
  }

  function headingKind(item) {
    const kind = item && sessionKind(item);
    if (!kind) return [];
    const status = sessionActivity(item);
    const icon = dressKind(el('span', undefined, 'heading-kind'), kind, 32, status === 'working' ? 'idle' : status);
    icon.dataset.status = status;
    return [icon];
  }

  function renderChoice() {
    const item = getSelectedItem(), kind = item && sessionKind(item);
    $('session-icon-current').textContent = kind?.emoji || (kind?.type === 'general' ? 'Default' : kind?.label || '');
    for (const button of $('session-kind-options').children) {
      const pressed = button.dataset.kind === kind?.type, mood = pressed ? 'working' : 'idle';
      button.hidden = !sessionCharacters.includes(button.dataset.kind) && !pressed;
      button.setAttribute('aria-pressed', String(pressed));
      button.firstElementChild.dataset.mood = mood; button.firstElementChild.innerHTML = botSvg(button.dataset.kind, mood, 44);
    }
    $('session-emoji-other').textContent = kind?.emoji ? `${kind.emoji}  Other emoji…` : 'Other emoji…';
    syncBotVisibility();
  }

  function saveIcon(type, icon = '') {
    const selected = getSelected();
    if (!selected) return;
    if (sharedIcons) return saveShared(selected, { type, icon });
    applyIcon(selected, { type, icon });
    localStorage.setItem('pi-remote-session-icons', JSON.stringify([...localIcons]));
  }

  for (const kind of new Set([...sessionCharacters, ...Object.keys(sessionKinds)])) {
    if (kind === 'general') continue;
    const button = el('button'), bot = el('span', undefined, 'bot');
    button.type = 'button'; button.dataset.kind = kind;
    bot.dataset.kind = kind; bot.classList.toggle('personality-bot', personalityKinds.includes(kind)); bot.setAttribute('aria-hidden', 'true');
    button.append(bot, el('span', sessionKinds[kind][0]));
    button.addEventListener('click', () => saveIcon(kind));
    $('session-kind-options').append(button);
  }
  $('session-icon-open').addEventListener('click', () => {
    document.querySelector('.session-info').open = false;
    $('session-emoji-form').hidden = true; $('session-emoji-other').setAttribute('aria-expanded', 'false');
    renderChoice();
    $('session-icon-picker').showModal(); $('session-icon-picker').focus();
  });
  $('session-icon-done').addEventListener('click', () => $('session-icon-picker').close());
  $('session-icon-picker').addEventListener('click', event => { if (event.target === $('session-icon-picker')) $('session-icon-picker').close(); });
  $('session-icon-picker').addEventListener('close', () => document.querySelector('.session-info summary').focus({ preventScroll: true }));
  $('session-emoji-other').addEventListener('click', () => {
    $('session-emoji-form').hidden = false; $('session-emoji-other').setAttribute('aria-expanded', 'true');
    $('session-custom-icon').value = (sharedIcons || localIcons).get(getSelected())?.icon || '';
    $('session-custom-icon').focus(); $('session-custom-icon').select();
  });
  visualViewport?.addEventListener('resize', () => { if (!$('session-emoji-form').hidden) $('session-emoji-form').scrollIntoView({ block: 'nearest' }); });
  $('session-emoji-form').addEventListener('submit', event => {
    event.preventDefault();
    const icon = [...new Intl.Segmenter().segment($('session-custom-icon').value.trim())][0]?.segment;
    if (!icon) return;
    saveIcon('custom', icon); $('session-icon-picker').close();
  });

  return { connectIcons, importIcons, applyIcon, sessionKind, dressKind, showSessionKind, headingKind, renderChoice, syncBotVisibility };
}
