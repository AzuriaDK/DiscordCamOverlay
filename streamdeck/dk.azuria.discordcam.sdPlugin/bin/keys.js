'use strict';

/** Tegner tasterne som SVG (144x144). Kun udseende – ingen logik. */

const LAYOUT_NAMES = {
  'bottom-row': 'Bundrække',
  'top-row': 'Toprække',
  'left-column': 'Venstre kolonne',
  'right-column': 'Højre kolonne',
  'block-left': 'Blok venstre',
  'block-right': 'Blok højre',
  sides: 'Begge sider',
  corners: 'Hjørner',
  grid: 'Gitter',
  spotlight: 'Fremhævet'
};

/** Miniature af hvert layout: [x, y, bredde, højde] på en 24x16-skærm. */
const LAYOUT_ICONS = {
  'bottom-row': [[3.5, 9.5, 4.5, 3.2], [9.75, 9.5, 4.5, 3.2], [16, 9.5, 4.5, 3.2]],
  'top-row': [[3.5, 3.3, 4.5, 3.2], [9.75, 3.3, 4.5, 3.2], [16, 3.3, 4.5, 3.2]],
  'left-column': [[3.2, 2.8, 4.8, 2.8], [3.2, 6.6, 4.8, 2.8], [3.2, 10.4, 4.8, 2.8]],
  'right-column': [[16, 2.8, 4.8, 2.8], [16, 6.6, 4.8, 2.8], [16, 10.4, 4.8, 2.8]],
  'block-left': [[3.2, 6.4, 4, 2.8], [8, 6.4, 4, 2.8], [3.2, 10.2, 4, 2.8], [8, 10.2, 4, 2.8]],
  'block-right': [[12, 6.4, 4, 2.8], [16.8, 6.4, 4, 2.8], [12, 10.2, 4, 2.8], [16.8, 10.2, 4, 2.8]],
  sides: [[3, 4, 4.8, 3.4], [3, 8.6, 4.8, 3.4], [16.2, 4, 4.8, 3.4], [16.2, 8.6, 4.8, 3.4]],
  corners: [[3, 2.8, 5, 3.2], [16, 2.8, 5, 3.2], [3, 10, 5, 3.2], [16, 10, 5, 3.2]],
  grid: [[4, 3.2, 7.2, 4.2], [12.8, 3.2, 7.2, 4.2], [4, 8.6, 7.2, 4.2], [12.8, 8.6, 7.2, 4.2]],
  spotlight: [[3, 3.6, 11.6, 8.8], [16.2, 2.8, 4.8, 2.8], [16.2, 6.6, 4.8, 2.8], [16.2, 10.4, 4.8, 2.8]]
};

/** Hvor filtrenes ankre sidder på et ansigt (100 enheder bredt, øjnene i 0,0). */
const FACE = { brow: [0, -37], eyes: [0, 0], nose: [0, 23], mouth: [0, 48], head: [0, 20] };

const C = {
  idle: '#1f2228',
  on: '#1c5c38',
  accent: '#3a43a8',
  danger: '#c0302c',
  text: '#ffffff',
  muted: '#9aa1ad',
  speaking: '#2ecc71',
  star: '#f5c542'
};

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Deler et navn i højst to linjer, der kan læses på en tast. */
function wrap(value, width = 9) {
  const lines = [''];
  for (const word of value.split(/\s+/)) {
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if ([...joined].length <= width || !lines.at(-1)) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  const short = lines.slice(0, 2);
  if (lines.length > 2) short[1] += '…';
  return short.map((line) => {
    const chars = [...line];
    return chars.length > width + 1 ? `${chars.slice(0, width).join('')}…` : line;
  });
}

function text(value, y, { size = 26, color = C.text, weight = 600 } = {}) {
  return `<text x="72" y="${y}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}">${escape(value)}</text>`;
}

function lines(value, center, options = {}) {
  const parts = wrap(value, options.width);
  // Skriften krymper, så den længste linje holder afstand til kanten.
  const longest = Math.max(...parts.map((line) => [...line].length));
  const size = Math.min(options.size || 26, Math.floor(215 / longest));
  const first = center - ((parts.length - 1) * size * 1.1) / 2;
  return parts.map((line, i) => text(line, first + i * size * 1.1, { ...options, size })).join('');
}

const key = (background, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144"><rect width="144" height="144" fill="${background}"/>${body}</svg>`;

/** Miniature af et filter på et neutralt ansigt. `y` og `size` placerer det på tasten. */
function face(filter, y, size) {
  const parts = (filter ? filter.parts : [])
    .map(({ anchor, body }, i) => {
      // Delene er selvstændige tegninger; id'er gøres unikke, når de samles i én.
      const unique = body
        .replace(/ id="(\w+)"/g, ` id="$1${i}"`)
        .replace(/url\(#(\w+)\)/g, `url(#$1${i})`);
      return `<g transform="translate(${FACE[anchor]})">${unique}</g>`;
    })
    .join('');
  return `<g transform="translate(72 ${y}) scale(${size})"><ellipse cx="0" cy="18" rx="48" ry="62" fill="#e9b991"/><g fill="#3a2a20"><circle cx="-20" r="5"/><circle cx="20" r="5"/></g><path d="M-16 46Q0 58 16 46" fill="none" stroke="#3a2a20" stroke-width="4" stroke-linecap="round"/>${parts}</g>`;
}

function filterKey(filter, active) {
  return key(
    active ? C.accent : C.idle,
    face(filter, 66, 0.44) + lines(filter.name, active ? 114 : 124, { size: 20, width: 12, color: active ? C.text : C.muted }) +
      (active ? text('Vælg person', 137, { size: 16, weight: 400 }) : '')
  );
}

const command = (label, hint, background = C.idle) =>
  key(background, lines(label, 66, { size: 24, width: 10 }) + text(hint, 124, { size: 18, color: C.muted, weight: 400 }));

function participant(p, armed, filterName) {
  if (!p) return key('#121417', '');
  const status = !p.online ? 'Afbrudt' : p.approved ? 'Vises' : 'Skjult';
  return key(
    armed ? C.accent : p.approved ? C.on : C.idle,
    (p.speaking
      ? `<rect x="5" y="5" width="134" height="134" rx="16" fill="none" stroke="${C.speaking}" stroke-width="8"/>`
      : '') +
      (p.featured ? text('★', 38, { size: 30, color: C.star }) : filterName ? text(filterName, 34, { size: 17, color: '#d9dcff' }) : p.slot ? text(`Slot ${p.slot}`, 34, { size: 19, color: C.muted }) : '') +
      lines(p.name, 82, { color: p.approved ? C.text : C.muted }) +
      text(status, 126, { size: 18, color: p.approved ? '#bfe8cf' : C.muted, weight: 400 })
  );
}

/** Felt til skærmstriben over en drejeknap (200x100). */
function dial(caption, value, { color = C.text, hint = '' } = {}) {
  const [line] = wrap(value, 14);
  const label = value.length > 15 ? line : value;
  const size = Math.min(30, Math.floor(300 / Math.max(1, [...label].length)));
  const row = (content, y, fontSize, fill, weight) =>
    `<text x="100" y="${y}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="${weight}" fill="${fill}">${escape(content)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="#121417"/>${row(caption, 26, 17, C.muted, 400)}${row(label, 61, size, color, 600)}${row(hint, 88, 15, C.muted, 400)}</svg>`;
}

function layout(name, active, caption) {
  const color = active ? C.text : C.muted;
  const rects = LAYOUT_ICONS[name]
    .map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.7" fill="${color}"/>`)
    .join('');
  return key(
    active ? C.accent : C.idle,
    `<g transform="translate(24 16) scale(4)"><rect x="1" y="1" width="22" height="14" rx="2" fill="none" stroke="${color}" stroke-opacity="0.5"/>${rects}</g>` +
      lines(LAYOUT_NAMES[name], caption ? 104 : 112, { size: 21, width: 10, color }) +
      (caption ? text(caption, 136, { size: 16, color, weight: 400 }) : '')
  );
}

const panic = (active) =>
  active
    ? key('#5a1a18', text('SKJULT', 66, { size: 30, weight: 700 }) + text('Tryk: vis igen', 100, { size: 19, weight: 400 }))
    : key(C.danger, text('PANIK', 72, { size: 38, weight: 700 }) + text('Skjul alle', 106, { size: 22, weight: 400 }));

const toggle = (label, on) =>
  key(
    on ? C.on : C.idle,
    lines(label, 62, { size: 24, width: 10, color: on ? C.text : C.muted }) +
      text(on ? 'Til' : 'Fra', 124, { size: 22, color: on ? '#bfe8cf' : C.muted, weight: 400 })
  );

const approveAll = (waiting) =>
  key(
    waiting ? C.accent : C.idle,
    lines('Godkend alle', 64, { width: 8, color: waiting ? C.text : C.muted }) +
      text(waiting ? `${waiting} venter` : 'Ingen venter', 124, { size: 19, color: waiting ? C.text : C.muted, weight: 400 })
  );

const page = (current, total) =>
  key(
    C.idle,
    text('Side', 58, { color: total > 1 ? C.text : C.muted }) +
      text(`${current + 1} / ${total}`, 100, { size: 34, color: total > 1 ? C.text : C.muted })
  );

const offline = () =>
  key('#121417', text('Serveren', 66, { size: 24, color: C.muted }) + text('er slukket', 96, { size: 24, color: C.muted }));

module.exports = { filterKey, command, LAYOUT_NAMES, C, dial, participant, layout, panic, toggle, approveAll, page, offline };
