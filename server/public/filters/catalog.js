'use strict';

/**
 * Alle ansigtsfiltre. Eneste sted, de defineres: serveren bruger navnene, overlayet tegningerne,
 * og Stream Deck-pluginet bruger de samme dele til miniature-ikoner på tasterne.
 *
 * Mål: 100 enheder = ansigtets bredde (øre til øre). (0,0) er partens anker, y peger ned.
 *   brow   øverst i panden      eyes  midt mellem øjnene    nose  næsetippen
 *   mouth  midt på munden       head  midt i ansigtet
 * box = [x, y, bredde, højde] er tegningens udsnit.
 *   opens: true       vises kun, når munden åbnes
 *   previewOnly: true vises kun som tast-ikon på Stream Deck (overlayet bruger effect/warp/paint/model3d)
 *   src: '/...'       eksternt lokalt PNG/WebP/SVG-billede i stedet for inline SVG
 */
(() => {
  const part = (anchor, box, body, extra = {}) => ({ anchor, box, body, ...extra });
  const preview = (anchor, body) => ({ anchor, box: [-80, -80, 160, 160], body, previewOnly: true });
  const mirror = (body) => `${body}<g transform="scale(-1 1)">${body}</g>`;
  const gradient = (id, from, to, dir = 'x1="0" y1="0" x2="0" y2="1"') =>
    `<linearGradient id="${id}" ${dir}><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

  const FILTERS = [
    // --- Klassiske 2D SVG-filtre ------------------------------------------------
    {
      id: 'devil',
      name: 'Djævlehorn',
      group: 'Klassiske',
      parts: [
        part('brow', [-70, -75, 140, 85], `<defs>${gradient('g', '#ff5a3c', '#8e0f12')}</defs>${mirror(
          '<path d="M-20 2C-34-2-50 0-54 6-66-20-62-50-40-70-44-46-30-24-14-12Z" fill="url(#g)" stroke="#5e0a0c" stroke-width="2" stroke-linejoin="round"/><path d="M-55-12Q-42-20-27-14M-57-28Q-46-36-36-30M-53-44Q-46-50-41-46" fill="none" stroke="#5e0a0c" stroke-width="2" stroke-opacity=".6"/>'
        )}`)
      ]
    },
    {
      id: 'viking',
      name: 'Vikingehjelm',
      group: 'Klassiske',
      parts: [
        part('brow', [-120, -110, 240, 165], `<defs>${gradient('s', '#e3e8ee', '#77818d')}${gradient('b', '#e0b458', '#8a5f1d')}${gradient('h', '#fff6df', '#c9ac78')}</defs>${mirror(
          '<path d="M-56-24C-92-26-116-60-104-104-92-78-74-64-46-58Z" fill="url(#h)" stroke="#8a7346" stroke-width="2"/><path d="M-60-20-46-62-36-58-48-16Z" fill="url(#b)"/>'
        )}<path d="M-64 4C-66-56-36-84 0-84S66-56 64 4Z" fill="url(#s)" stroke="#4d5661" stroke-width="2"/><path d="M-7-84H7V2H-7Z" fill="url(#b)"/><path d="M-68-10Q0-26 68-10V8Q0-8-68 8Z" fill="url(#b)" stroke="#6b4813" stroke-width="2"/><g fill="#fff1c4" stroke="#6b4813"><circle cx="-52" cy="-3" r="3.4"/><circle cx="-28" cy="-8" r="3.4"/><circle cx="28" cy="-8" r="3.4"/><circle cx="52" cy="-3" r="3.4"/></g><path d="M-8-8H8L6 40 0 50-6 40Z" fill="url(#s)" stroke="#4d5661" stroke-width="2"/>`)
      ]
    },
    {
      id: 'knight',
      name: 'Ridderhjelm',
      group: 'Klassiske',
      parts: [
        part('brow', [-90, -150, 200, 280], `<defs>${gradient('s', '#eef2f6', '#6f7a86', 'x1="0" y1="0" x2="1" y2="1"')}${gradient('p', '#ff4d5a', '#8d0f24')}</defs><path d="M-4-84C-14-124 20-148 54-132 96-116 104-66 88-28 78-62 52-84 6-82Z" fill="url(#p)" stroke="#660a19" stroke-width="2"/><path fill-rule="evenodd" d="M-70 84V-6C-70-62-38-88 0-88S70-62 70-6V84L34 124H-34ZM-46 14V72L0 104 46 72V14Q0-2-46 14Z" fill="url(#s)" stroke="#454e58" stroke-width="2.5"/><path d="M-74 6C-66-46 66-46 74 6 40-14-40-14-74 6Z" fill="url(#s)" stroke="#454e58" stroke-width="2.5"/><path d="M-48-14Q0-32 48-14M-44-22Q0-39 44-22" fill="none" stroke="#2b3138" stroke-width="4" stroke-linecap="round"/><g fill="#d5a944" stroke="#6b4813"><circle cx="-68" cy="2" r="6"/><circle cx="68" cy="2" r="6"/></g><g fill="#2b3138"><circle cx="-58" cy="62" r="2.6"/><circle cx="-58" cy="74" r="2.6"/><circle cx="58" cy="62" r="2.6"/><circle cx="58" cy="74" r="2.6"/></g>`)
      ]
    },
    {
      id: 'dog',
      name: 'Hund',
      group: 'Klassiske',
      parts: [
        part('brow', [-100, -50, 200, 130], `<defs>${gradient('e', '#a9713f', '#6a3f1c')}</defs>${mirror(
          '<path d="M-26-16C-44-46-84-40-90 2-96 42-84 70-68 68-52 66-50 34-46 14-42 2-32-4-26-16Z" fill="url(#e)" stroke="#4a2a10" stroke-width="2"/><path d="M-46-22C-68-24-80-4-80 22-80 44-74 54-68 54-60 52-60 24-56 8-54-6-48-12-46-22Z" fill="#d9a47a" fill-opacity=".55"/>'
        )}`),
        part('mouth', [-20, -4, 40, 52], '<path d="M-14 0H14V24C14 48-14 48-14 24Z" fill="#ff7f96" stroke="#c24a63" stroke-width="2"/><path d="M0 4V32" stroke="#c24a63" stroke-width="2"/>', { opens: true }),
        part('nose', [-44, -22, 88, 54], '<path d="M0-6C-30-10-42 8-34 20-26 32-8 28 0 18 8 28 26 32 34 20 42 8 30-10 0-6Z" fill="#f3dfc6" stroke="#c9a67d" stroke-width="1.5"/><g fill="#7b5a3c"><circle cx="-22" cy="12" r="1.8"/><circle cx="-15" cy="17" r="1.8"/><circle cx="-26" cy="19" r="1.8"/><circle cx="22" cy="12" r="1.8"/><circle cx="15" cy="17" r="1.8"/><circle cx="26" cy="19" r="1.8"/></g><path d="M-16-10C-16-20 16-20 16-10 16 0 6 6 0 6S-16 0-16-10Z" fill="#2a2024"/><ellipse cx="-5" cy="-12" rx="5" ry="2.4" fill="#fff" fill-opacity=".6"/>')
      ]
    },
    {
      id: 'cat',
      name: 'Kat',
      group: 'Klassiske',
      parts: [
        part('brow', [-75, -65, 150, 80], `<defs>${gradient('e', '#4a4a55', '#24242c')}</defs>${mirror(
          '<path d="M-64 8C-68-24-62-48-54-58-40-50-22-34-14-18Z" fill="url(#e)" stroke="#15151a" stroke-width="2" stroke-linejoin="round"/><path d="M-56-4C-58-22-55-34-51-42-42-36-34-28-28-20Z" fill="#ff9fb4"/>'
        )}`),
        part('nose', [-90, -24, 180, 54], `<path d="M-9-7Q0-12 9-7 7 3 0 5-7 3-9-7Z" fill="#ff8ba4" stroke="#c4506c" stroke-width="1.5"/><path d="M0 5V11M0 11Q-7 18-14 13M0 11Q7 18 14 13" fill="none" stroke="#24242c" stroke-width="2.2" stroke-linecap="round"/><g stroke="#fff" stroke-width="2.6" stroke-linecap="round">${mirror('<path d="M-30 0-84-12M-31 7-86 8M-30 14-82 26" fill="none"/>')}</g>`)
      ]
    },
    {
      id: 'rabbit',
      name: 'Kanin',
      group: 'Klassiske',
      parts: [
        part('brow', [-60, -140, 120, 150], `<defs>${gradient('e', '#ffffff', '#d9d3dc')}</defs>${mirror(
          '<path d="M-12-4C-44-40-52-104-34-132-14-128-4-60-6-8Z" fill="url(#e)" stroke="#a9a0ae" stroke-width="2"/><path d="M-16-18C-36-50-40-96-32-116-20-108-13-60-14-20Z" fill="#ffb3c4"/>'
        )}`),
        part('nose', [-70, -16, 140, 44], `<path d="M-8-6Q0-10 8-6 6 3 0 4-6 3-8-6Z" fill="#ff8ba4"/><g stroke="#fff" stroke-width="2.2" stroke-linecap="round">${mirror('<path d="M-24 4-62-4M-24 10-62 14" fill="none"/>')}</g>`),
        part('mouth', [-14, -4, 28, 26], '<g fill="#fff" stroke="#b9b1bd" stroke-width="1.6"><path d="M-11 0H-.5V16Q-6 20-11 16Z"/><path d="M11 0H.5V16Q6 20 11 16Z"/></g>')
      ]
    },
    {
      id: 'crown',
      name: 'Krone',
      group: 'Klassiske',
      parts: [
        part('brow', [-65, -80, 130, 90], `<defs>${gradient('g', '#ffe27a', '#c98a12')}</defs><path d="M-54 4-60-52-32-28 0-70 32-28 60-52 54 4Q0-12-54 4Z" fill="url(#g)" stroke="#8a5a08" stroke-width="2.5" stroke-linejoin="round"/><path d="M-54 4Q0-12 54 4L53-8Q0-24-53-8Z" fill="#b9770b"/><g stroke="#fff" stroke-opacity=".7"><circle cx="0" cy="-26" r="7" fill="#e0314f"/><circle cx="-30" cy="-16" r="5" fill="#2f7fe0"/><circle cx="30" cy="-16" r="5" fill="#2f7fe0"/></g><g fill="#fff3bd"><circle cx="0" cy="-71" r="5"/><circle cx="-60" cy="-53" r="4.4"/><circle cx="60" cy="-53" r="4.4"/></g>`)
      ]
    },
    {
      id: 'sunglasses',
      name: 'Solbriller',
      group: 'Klassiske',
      parts: [
        part('eyes', [-60, -22, 120, 48], `<defs>${gradient('l', '#1a1c24', '#4a5370')}</defs>${mirror(
          '<path d="M-54-14C-40-18-16-18-6-12-4 4-10 20-28 21-46 22-54 8-54-14Z" fill="url(#l)" stroke="#0b0c10" stroke-width="3.5" stroke-linejoin="round"/>'
        )}<path d="M-8-9Q0-13 8-9" fill="none" stroke="#0b0c10" stroke-width="5"/><g fill="#fff" fill-opacity=".28"><path d="M-46-12H-34L-42 10-48 2Z"/><path d="M16-13H28L18 12 11 4Z"/></g>`)
      ]
    },
    {
      id: 'santa',
      name: 'Nissehue',
      group: 'Klassiske',
      parts: [
        part('brow', [-75, -110, 170, 130], `<defs>${gradient('r', '#f0343f', '#a60f1c')}</defs><path d="M-58-2C-50-66-6-108 40-92 74-80 86-44 80-14L62-20C60-44 50-52 40-50 54-34 58-18 58-2Z" fill="url(#r)" stroke="#7c0a14" stroke-width="2"/><path d="M40-50C26-62 10-60 0-50" fill="none" stroke="#7c0a14" stroke-width="2" stroke-opacity=".6"/><path d="M-66-8C-68-20-54-22-50-19-40-28-28-28-20-24-10-32 8-32 18-25 28-30 42-28 48-20 58-24 70-16 66-6 70 6 56 12 48 6 40 12 26 10 18 2 8 8-8 8-18 2-28 10-42 12-50 5-60 10-70 4-66-8Z" fill="#fff" stroke="#cfd6de" stroke-width="2"/><circle cx="72" cy="-6" r="13" fill="#fff" stroke="#cfd6de" stroke-width="2"/>`)
      ]
    },
    {
      id: 'party',
      name: 'Festhat',
      group: 'Klassiske',
      parts: [
        part('brow', [-45, -125, 90, 130], '<defs><clipPath id="c"><path d="M0-106-38-2Q0 8 38-2Z"/></clipPath></defs><g clip-path="url(#c)"><path d="M-50-120H50V20H-50Z" fill="#7a3ff2"/><path d="M-50-4 50-44V-26L-50 14ZM-50-44 50-84V-66L-50-26ZM-50-84 50-124V-106L-50-66Z" fill="#ffd23f"/><g fill="#38e0c0"><circle cx="-12" cy="-22" r="5"/><circle cx="14" cy="-14" r="5"/><circle cx="4" cy="-52" r="4"/></g></g><path d="M0-106-38-2Q0 8 38-2Z" fill="none" stroke="#4a1fa8" stroke-width="2"/><g fill="#ff4f8b"><circle cx="0" cy="-108" r="8"/><circle cx="-8" cy="-112" r="5"/><circle cx="8" cy="-112" r="5"/><circle cx="0" cy="-118" r="5"/></g>')
      ]
    },
    {
      id: 'clown',
      name: 'Klovn',
      group: 'Klassiske',
      parts: [
        part('brow', [-110, -60, 220, 130], mirror('<g stroke-opacity=".35" stroke="#000" stroke-width="1.5"><circle cx="-58" cy="-22" r="20" fill="#ff8a1f"/><circle cx="-80" cy="-2" r="22" fill="#ff5b2e"/><circle cx="-82" cy="28" r="20" fill="#ffb01f"/><circle cx="-70" cy="48" r="15" fill="#ff5b2e"/></g>')),
        part('nose', [-50, -20, 100, 40], '<g fill="#ff5c7a" fill-opacity=".45"><circle cx="-36" cy="6" r="12"/><circle cx="36" cy="6" r="12"/></g><circle r="15" fill="#e3122b" stroke="#96081a" stroke-width="2"/><ellipse cx="-5" cy="-6" rx="5" ry="3.4" fill="#fff" fill-opacity=".7"/>')
      ]
    },
    {
      id: 'gentleman',
      name: 'Gentleman',
      group: 'Klassiske',
      parts: [
        part('brow', [-75, -125, 150, 135], `<defs>${gradient('k', '#3a3d48', '#111217', 'x1="0" y1="0" x2="1" y2="0"')}</defs><path d="M-44-14-50-108Q0-122 50-108L44-14Z" fill="url(#k)" stroke="#07070a" stroke-width="2"/><path d="M-45-20Q0-32 45-20L46-38Q0-50-46-38Z" fill="#a3172e"/><ellipse cx="0" cy="-10" rx="70" ry="13" fill="url(#k)" stroke="#07070a" stroke-width="2"/>`),
        part('eyes', [8, -20, 60, 84], '<circle cx="31" cy="2" r="16" fill="#cfe8ff" fill-opacity=".2" stroke="#d8a93a" stroke-width="3.5"/><path d="M46 8C56 24 52 44 60 60" fill="none" stroke="#d8a93a" stroke-width="2" stroke-dasharray="3 2"/>'),
        part('nose', [-48, 4, 96, 32], mirror('<path d="M0 12C-12 6-26 12-32 18-38 22-44 18-42 10-50 26-34 34-20 28-10 26-4 22 0 18Z" fill="#33231a" stroke="#1a100a" stroke-width="1.5"/>'))
      ]
    },
    {
      id: 'pirate',
      name: 'Pirat',
      group: 'Klassiske',
      parts: [
        part('eyes', [-70, -50, 140, 70], '<path d="M-60-8 54-34" stroke="#15151a" stroke-width="4"/><path d="M-50-12Q-31-22-12-12-12 14-31 16-50 14-50-12Z" fill="#15151a" stroke="#000" stroke-width="2"/>'),
        part('brow', [-95, -90, 190, 105], `<defs>${gradient('k', '#34343f', '#101015')}</defs><path d="M-88 6C-80-28-54-34-46-58-30-88 30-88 46-58 54-34 80-28 88 6 50-16-50-16-88 6Z" fill="url(#k)" stroke="#000" stroke-width="2"/><path d="M-88 6C-50-16 50-16 88 6" fill="none" stroke="#e2b84a" stroke-width="5"/><g stroke="#f4efe2" stroke-width="5" stroke-linecap="round"><path d="M-18-24 18-48M18-24-18-48"/></g><path d="M-13-46C-13-64 13-64 13-46 13-38 8-36 8-30H-8C-8-36-13-38-13-46Z" fill="#f4efe2"/><g fill="#15151a"><circle cx="-5" cy="-46" r="3.4"/><circle cx="5" cy="-46" r="3.4"/><path d="M0-41-2-37H2Z"/></g>`)
      ]
    },
    {
      id: 'unicorn',
      name: 'Enhjørning',
      group: 'Klassiske',
      parts: [
        part('brow', [-70, -125, 140, 140], `<defs>${gradient('g', '#fff0a8', '#e2a13a')}</defs>${mirror(
          '<path d="M-56 0C-62-22-58-40-50-48-38-40-28-28-24-16Z" fill="#fff" stroke="#b9b1c6" stroke-width="2"/><path d="M-50-8C-52-22-50-30-47-35-40-30-36-24-33-18Z" fill="#ffb8d9"/>'
        )}<path d="M0-118-14-10Q0-4 14-10Z" fill="url(#g)" stroke="#a8701a" stroke-width="2" stroke-linejoin="round"/><path d="M-12-24 11-36M-10-44 8-54M-7-64 6-72M-5-82 4-88" stroke="#a8701a" stroke-width="2.5" stroke-linecap="round"/><g stroke="#fff" stroke-width="1.5"><circle cx="-34" cy="-4" r="9" fill="#ff7fb8"/><circle cx="-18" cy="-8" r="8" fill="#a98bff"/><circle cx="0" cy="-6" r="10" fill="#7fd8ff"/><circle cx="18" cy="-8" r="8" fill="#a98bff"/><circle cx="34" cy="-4" r="9" fill="#ff7fb8"/></g>`)
      ]
    },
    {
      id: 'halo',
      name: 'Glorie',
      group: 'Klassiske',
      parts: [
        part('brow', [-70, -85, 140, 60], '<ellipse cx="0" cy="-55" rx="48" ry="13" fill="none" stroke="#ffd84a" stroke-opacity=".3" stroke-width="20"/><ellipse cx="0" cy="-55" rx="48" ry="13" fill="none" stroke="#ffd84a" stroke-width="8"/><ellipse cx="0" cy="-56" rx="48" ry="13" fill="none" stroke="#fff8d0" stroke-width="3"/>')
      ]
    },
    {
      id: 'reindeer',
      name: 'Rensdyr',
      group: 'Klassiske',
      parts: [
        part('brow', [-90, -115, 180, 125], mirror('<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M-22-4C-32-34-58-44-60-104M-44-44C-62-46-76-56-80-76M-57-74C-48-80-42-90-42-100" stroke="#4f2f14" stroke-width="13"/><path d="M-22-4C-32-34-58-44-60-104M-44-44C-62-46-76-56-80-76M-57-74C-48-80-42-90-42-100" stroke="#9a6431" stroke-width="8.5"/></g><path d="M-44 6C-70-8-84 0-88 6-76 20-58 20-44 14Z" fill="#9a6431" stroke="#4f2f14" stroke-width="2"/>')),
        part('nose', [-26, -24, 52, 48], '<circle r="22" fill="#ff2a2a" fill-opacity=".25"/><circle r="14" fill="#e8182a" stroke="#99091a" stroke-width="2"/><ellipse cx="-4" cy="-6" rx="5" ry="3" fill="#fff" fill-opacity=".75"/>')
      ]
    },
    {
      id: 'astronaut',
      name: 'Rumhjelm',
      group: 'Klassiske',
      parts: [
        part('head', [-120, -120, 240, 240], `<defs>${gradient('w', '#ffffff', '#aab4c0')}<radialGradient id="v" cx=".35" cy=".25" r=".9"><stop offset="0" stop-color="#d9f1ff" stop-opacity=".38"/><stop offset=".55" stop-color="#7cc0ff" stop-opacity=".1"/><stop offset="1" stop-color="#1d3e78" stop-opacity=".4"/></radialGradient></defs><path fill-rule="evenodd" d="M0-114C66-114 108-68 108-6 108 60 70 106 0 106S-108 60-108-6C-108-68-66-114 0-114ZM0-92C-54-92-84-54-84-4-84 46-56 82 0 82S84 46 84-4C84-54 54-92 0-92Z" fill="url(#w)" stroke="#6c7682" stroke-width="2.5"/><path d="M0-92C54-92 84-54 84-4 84 46 56 82 0 82S-84 46-84-4C-84-54-54-92 0-92Z" fill="url(#v)" stroke="#8a95a3" stroke-width="3"/><path d="M-66-34C-58-62-36-78-14-80" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="7" stroke-linecap="round"/><g stroke="#6c7682" stroke-width="2"><rect x="-116" y="-22" width="18" height="38" rx="6" fill="#e2572b"/><rect x="98" y="-22" width="18" height="38" rx="6" fill="#e2572b"/></g>`)
      ]
    },

    // --- Animerede 2D-effekter -----------------------------------------
    {
      id: 'rainbow',
      name: 'Regnbue-bræk',
      group: 'Animerede',
      effect: 'rainbow',
      parts: [
        preview('mouth', '<g><rect x="-18" y="0" width="6" height="54" fill="#ff2e55"/><rect x="-12" y="0" width="6" height="54" fill="#ff8c24"/><rect x="-6" y="0" width="6" height="54" fill="#ffe135"/><rect x="0" y="0" width="6" height="54" fill="#2ee068"/><rect x="6" y="0" width="6" height="54" fill="#22a6ff"/><rect x="12" y="0" width="6" height="54" fill="#9c4dff"/></g>')
      ]
    },
    {
      id: 'laser',
      name: 'Laserøjne',
      group: 'Animerede',
      effect: 'laser',
      parts: [
        preview('eyes', '<g><path d="M-20 0L-50 85M20 0L50 85" stroke="#ff2038" stroke-width="11" stroke-linecap="round"/><path d="M-20 0L-50 85M20 0L50 85" stroke="#fff5e0" stroke-width="3.5" stroke-linecap="round"/><circle cx="-20" cy="0" r="10" fill="#ff3b30"/><circle cx="20" cy="0" r="10" fill="#ff3b30"/></g>')
      ]
    },
    {
      id: 'cry',
      name: 'Grædefilter',
      group: 'Animerede',
      effect: 'cry',
      parts: [
        preview('eyes', '<g fill="#78d4ff" fill-opacity=".85"><path d="M-27 4H-13V62Q-20 72-27 62Z"/><path d="M13 4H27V62Q20 72 13 62Z"/></g>')
      ]
    },
    {
      id: 'hearts',
      name: 'Hjertekrans',
      group: 'Animerede',
      effect: 'hearts',
      parts: [
        preview('brow', '<g fill="#ff3b7a"><circle cx="-36" cy="-24" r="11"/><circle cx="0" cy="-34" r="13"/><circle cx="36" cy="-24" r="11"/></g>')
      ]
    },
    {
      id: 'fire',
      name: 'Ildøjne',
      group: 'Animerede',
      effect: 'fire',
      parts: [
        preview('eyes', mirror('<path d="M-20 8C-32 4-32-16-20-34-8-16-8 4-20 8Z" fill="#ff6a14"/><path d="M-20 4C-26 2-26-10-20-22-14-10-14 2-20 4Z" fill="#fff099"/>'))
      ]
    },
    {
      id: 'thug',
      name: 'Thug Life',
      group: 'Animerede',
      effect: 'thug',
      parts: [
        preview('eyes', '<path d="M-54-12H54V0H46V10H12V0H-12V10H-46V0H-54Z" fill="#0d0e12"/><g fill="#fff"><rect x="-40" y="-7" width="7" height="6"/><rect x="-31" y="-1" width="7" height="6"/><rect x="18" y="-7" width="7" height="6"/><rect x="27" y="-1" width="7" height="6"/></g>')
      ]
    },
    {
      id: 'anime',
      name: 'Anime',
      group: 'Animerede',
      effect: 'anime',
      parts: [
        preview('eyes', '<g fill="#ff72a6" fill-opacity=".55"><circle cx="-32" cy="22" r="12"/><circle cx="32" cy="22" r="12"/></g><g fill="#fff"><circle cx="-23" cy="-3" r="6"/><circle cx="17" cy="-3" r="6"/></g>')
      ]
    },

    // --- WebGL-ansigtsforvrængning (Liquify / Warp) -----------------------------
    {
      id: 'warp-big-eyes',
      name: 'Store øjne',
      group: 'Forvrængning',
      warp: 'big-eyes',
      parts: [
        preview('eyes', mirror('<circle cx="-22" cy="0" r="17" fill="#fff" stroke="#222" stroke-width="2.5"/><circle cx="-22" cy="0" r="9" fill="#2a3548"/><circle cx="-25" cy="-4" r="3.5" fill="#fff"/>'))
      ]
    },
    {
      id: 'warp-alien',
      name: 'Rumvæsen',
      group: 'Forvrængning',
      warp: 'alien',
      parts: [
        preview('head', '<ellipse cx="0" cy="-6" rx="46" ry="56" fill="#68d67a" fill-opacity=".65"/>'),
        preview('eyes', '<ellipse cx="-22" cy="2" rx="16" ry="10" transform="rotate(20 -22 2)" fill="#070a0d"/><ellipse cx="22" cy="2" rx="16" ry="10" transform="rotate(-20 22 2)" fill="#070a0d"/>')
      ]
    },
    {
      id: 'warp-gigachad',
      name: 'Gigachad',
      group: 'Forvrængning',
      warp: 'gigachad',
      parts: [
        preview('mouth', '<path d="M-36-10L-28 24H28L36-10L24 14H-24Z" fill="#6a707c" stroke="#23262c" stroke-width="2.5"/>')
      ]
    },
    {
      id: 'warp-tiny-face',
      name: 'Lille ansigt',
      group: 'Forvrængning',
      warp: 'tiny-face',
      parts: [
        preview('nose', '<circle cx="-9" cy="-8" r="3.5" fill="#2a2020"/><circle cx="9" cy="-8" r="3.5" fill="#2a2020"/><path d="M-7 6Q0 12 7 6" fill="none" stroke="#2a2020" stroke-width="2.5" stroke-linecap="round"/>')
      ]
    },
    {
      id: 'warp-big-head',
      name: 'Stort hoved',
      group: 'Forvrængning',
      warp: 'big-head',
      parts: [
        preview('head', '<circle cx="0" cy="-2" r="58" fill="none" stroke="#ffba42" stroke-width="5" stroke-dasharray="9 6"/>')
      ]
    },
    {
      id: 'warp-swirl',
      name: 'Hvirvel',
      group: 'Forvrængning',
      warp: 'swirl',
      parts: [
        preview('nose', '<path d="M0 0C8-8 18 4 8 14C-6 26-26 10-16-12C-4-32 28-24 30 4" fill="none" stroke="#8a5cff" stroke-width="5" stroke-linecap="round"/>')
      ]
    },

    // --- Ansigtsmaling & Makeup på 478-punkts mesh ------------------------------
    {
      id: 'paint-joker',
      name: 'Joker',
      group: 'Ansigtsmaling',
      paint: 'joker',
      parts: [
        preview('eyes', mirror('<polygon points="-22,-18 -36,0 -22,20 -8,0" fill="#1e80a5" fill-opacity=".85"/>')),
        preview('mouth', '<path d="M-36-8Q0 18 36-8" fill="none" stroke="#cf142b" stroke-width="8" stroke-linecap="round"/>')
      ]
    },
    {
      id: 'paint-skull',
      name: 'Skelet',
      group: 'Ansigtsmaling',
      paint: 'skull',
      parts: [
        preview('eyes', mirror('<circle cx="-21" cy="0" r="14" fill="#15151a" stroke="#78dcff" stroke-width="2.5"/>')),
        preview('mouth', '<path d="M-28 0H28M-18-8V8M-6-9V9M6-9V9M18-8V8" stroke="#15151a" stroke-width="3.5" stroke-linecap="round"/>')
      ]
    },
    {
      id: 'paint-cyber',
      name: 'Cyberpunk',
      group: 'Ansigtsmaling',
      paint: 'cyber',
      parts: [
        preview('eyes', '<circle cx="-21" cy="0" r="11" fill="none" stroke="#00f6ff" stroke-width="3.5"/><circle cx="21" cy="0" r="11" fill="none" stroke="#ff2ec8" stroke-width="3.5"/>'),
        preview('nose', '<path d="M0-24V10M-38 8L-20 18M38 8L20 18" stroke="#00f6ff" stroke-width="3" stroke-linecap="round"/>')
      ]
    },
    {
      id: 'paint-glam',
      name: 'Glam Makeup',
      group: 'Ansigtsmaling',
      paint: 'glam',
      parts: [
        preview('eyes', mirror('<path d="M-36-4Q-22-14-10-4" fill="none" stroke="#16121a" stroke-width="4" stroke-linecap="round"/>')),
        preview('mouth', '<path d="M-18 0Q0-10 18 0Q0 14-18 0Z" fill="#cc2656"/>')
      ]
    },

    // --- 3D-filtre (Three.js + importerede GLTF-modeller) -----------------------
    {
      id: '3d-glasses',
      name: '3D Thug-briller',
      group: '3D-filtre',
      model3d: '3d-glasses',
      parts: [
        preview('eyes', '<rect x="-54" y="-14" width="44" height="26" rx="4" fill="#191c24" stroke="#64d2ff" stroke-width="3"/><rect x="10" y="-14" width="44" height="26" rx="4" fill="#191c24" stroke="#64d2ff" stroke-width="3"/><path d="M-10-2H10" stroke="#64d2ff" stroke-width="4"/>')
      ]
    },
    {
      id: '3d-clownhat',
      name: '3D Klovnehat',
      group: '3D-filtre',
      model3d: '3d-clownhat',
      parts: [
        preview('brow', '<path d="M-52 2L-36-52L0-30L36-52L52 2Z" fill="#ff4252" stroke="#ffd23f" stroke-width="3"/><circle cx="-36" cy="-54" r="7" fill="#ffd23f"/><circle cx="36" cy="-54" r="7" fill="#32d4a4"/>')
      ]
    },
    {
      id: '3d-crown',
      name: '3D Guldkrone',
      group: '3D-filtre',
      model3d: '3d-crown',
      parts: [
        preview('brow', `<defs>${gradient('g3', '#ffe885', '#b8760b')}</defs><path d="M-50 4L-56-48L-26-22L0-64L26-22L56-48L50 4Z" fill="url(#g3)" stroke="#7a4c05" stroke-width="2.5"/><circle cx="0" cy="-18" r="7" fill="#e81e4a"/>`)
      ]
    },
    {
      id: '3d-cyber-visor',
      name: '3D Cyber-visir',
      group: '3D-filtre',
      model3d: '3d-cyber-visor',
      parts: [
        preview('eyes', '<rect x="-58" y="-18" width="116" height="36" rx="14" fill="#0fd8f0" fill-opacity=".75" stroke="#ff2ec8" stroke-width="4"/>')
      ]
    },
    {
      id: '3d-horns',
      name: '3D Djævlehorn',
      group: '3D-filtre',
      model3d: '3d-horns',
      parts: [
        preview('brow', mirror('<path d="M-18 2C-36-6-52-24-44-68C-34-46-24-28-10-12Z" fill="#c91622" stroke="#420408" stroke-width="2.5"/>'))
      ]
    },

    // --- Talende hoveder (objekt/dyr med brugerens rigtige øjne og mund) --------
    {
      id: 'head-toaster',
      name: 'Toasterhead',
      group: 'Talende hoveder',
      cutout: 'toaster',
      parts: [
        preview('head', '<rect x="-34" y="-82" width="26" height="32" rx="6" fill="#e7b56b" stroke="#8f4f1c" stroke-width="3"/><rect x="8" y="-82" width="26" height="32" rx="6" fill="#e7b56b" stroke="#8f4f1c" stroke-width="3"/><rect x="-58" y="-56" width="116" height="108" rx="18" fill="#d4dde8" stroke="#4e5866" stroke-width="4"/><rect x="58" y="-20" width="14" height="12" rx="4" fill="#e63946"/><circle cx="38" cy="36" r="5" fill="#ff3344"/>')
      ]
    },
    {
      id: 'head-potato',
      name: 'Kartoffel',
      group: 'Talende hoveder',
      cutout: 'potato',
      parts: [
        preview('head', '<ellipse cx="0" cy="0" rx="54" ry="70" fill="#be8c46" stroke="#5c3c14" stroke-width="4"/><circle cx="-24" cy="-34" r="5" fill="#7a5220"/><circle cx="28" cy="36" r="5" fill="#7a5220"/>')
      ]
    },
    {
      id: 'head-toast',
      name: 'Ristet brød',
      group: 'Talende hoveder',
      cutout: 'toast',
      parts: [
        preview('head', '<path d="M-50 64L-46-24C-64-62-22-78 0-68C22-78 64-62 46-24L50 64Z" fill="#e5b363" stroke="#8f4f1c" stroke-width="6"/><rect x="-8" y="-50" width="24" height="18" rx="4" fill="#ffe96b"/>')
      ]
    },
    {
      id: 'head-banana',
      name: 'Banan',
      group: 'Talende hoveder',
      cutout: 'banana',
      parts: [
        preview('head', '<path d="M-14-76C42-56 58 6 38 72C20 84-28 56-34-12C-36-46-28-72-14-76Z" fill="#ffd426" stroke="#8f6200" stroke-width="4"/>')
      ]
    },
    {
      id: 'head-pizza',
      name: 'Pizza-slice',
      group: 'Talende hoveder',
      cutout: 'pizza',
      parts: [
        preview('head', '<path d="M-64-48Q0-74 64-48L0 78Z" fill="#ffd24c" stroke="#b36b18" stroke-width="5"/><circle cx="-22" cy="-24" r="9" fill="#c8242b"/><circle cx="22" cy="-20" r="9" fill="#c8242b"/><circle cx="0" cy="38" r="8" fill="#c8242b"/>')
      ]
    },
    {
      id: 'head-frog',
      name: 'Talende frø',
      group: 'Talende hoveder',
      cutout: 'frog',
      parts: [
        preview('head', '<circle cx="-30" cy="-42" r="22" fill="#4fc947" stroke="#1b5218" stroke-width="3.5"/><circle cx="30" cy="-42" r="22" fill="#4fc947" stroke="#1b5218" stroke-width="3.5"/><ellipse cx="0" cy="6" rx="60" ry="48" fill="#4fc947" stroke="#1b5218" stroke-width="3.5"/><ellipse cx="0" cy="28" rx="40" ry="20" fill="#ccf598"/>')
      ]
    },
    {
      id: 'head-duck',
      name: 'Talende and',
      group: 'Talende hoveder',
      cutout: 'duck',
      parts: [
        preview('head', '<circle cx="0" cy="0" r="58" fill="#ffd424" stroke="#b37e00" stroke-width="4"/><ellipse cx="0" cy="26" rx="32" ry="16" fill="#ff7b1c" stroke="#b54900" stroke-width="3"/>')
      ]
    },
    {
      id: 'head-tv',
      name: 'Retro-TV',
      group: 'Talende hoveder',
      cutout: 'tv',
      parts: [
        preview('head', '<path d="M-8-56L-36-88M8-56L36-88" stroke="#b6c0ce" stroke-width="4" stroke-linecap="round"/><rect x="-66" y="-56" width="132" height="110" rx="14" fill="#6b3e1f" stroke="#2e180a" stroke-width="4"/><rect x="-54" y="-44" width="88" height="86" rx="10" fill="#1b3a2e" stroke="#323842" stroke-width="3"/>')
      ]
    },

    // --- Fulde 3D-dyr & karakterer med levende mimik (52 ARKit-blendshapes) -----
    {
      id: '3d-raccoon',
      name: '3D Vaskebjørn',
      group: '3D-dyr & figurer',
      model3d: '3d-raccoon',
      parts: [
        preview('head', '<circle cx="-38" cy="-46" r="18" fill="#7c828c" stroke="#222" stroke-width="3"/><circle cx="38" cy="-46" r="18" fill="#7c828c" stroke="#222" stroke-width="3"/><ellipse cx="0" cy="0" rx="58" ry="52" fill="#9da3ad" stroke="#222" stroke-width="3"/><path d="M-50-12H50V14H-50Z" fill="#23262e" rx="12"/><ellipse cx="0" cy="22" rx="18" ry="12" fill="#eef1f5"/><circle cx="0" cy="18" r="7" fill="#111"/>')
      ]
    },
    {
      id: '3d-robot',
      name: '3D Robot',
      group: '3D-dyr & figurer',
      model3d: '3d-robot',
      parts: [
        preview('head', '<line x1="0" y1="-58" x2="0" y2="-82" stroke="#9aa5b5" stroke-width="5"/><circle cx="0" cy="-84" r="8" fill="#ff3b30"/><rect x="-54" y="-58" width="108" height="114" rx="12" fill="#b9c4d4" stroke="#36404d" stroke-width="4"/><rect x="-42" y="-42" width="84" height="80" rx="8" fill="#1e2430"/><circle cx="-20" cy="-14" r="10" fill="#00f6ff"/><circle cx="20" cy="-14" r="10" fill="#00f6ff"/><rect x="-26" y="14" width="52" height="10" rx="4" fill="#38ff8c"/>')
      ]
    },
    {
      id: '3d-frog',
      name: '3D Frø',
      group: '3D-dyr & figurer',
      model3d: '3d-frog',
      parts: [
        preview('head', '<circle cx="-28" cy="-44" r="18" fill="#4fc947" stroke="#1b5218" stroke-width="3"/><circle cx="28" cy="-44" r="18" fill="#4fc947" stroke="#1b5218" stroke-width="3"/><circle cx="-28" cy="-44" r="11" fill="#fff"/><circle cx="28" cy="-44" r="11" fill="#fff"/><circle cx="-28" cy="-44" r="5" fill="#111"/><circle cx="28" cy="-44" r="5" fill="#111"/><ellipse cx="0" cy="8" rx="58" ry="44" fill="#4fc947" stroke="#1b5218" stroke-width="3"/>')
      ]
    },
    {
      id: '3d-duck',
      name: '3D And',
      group: '3D-dyr & figurer',
      model3d: '3d-duck',
      parts: [
        preview('head', '<circle cx="0" cy="-2" r="54" fill="#ffd524" stroke="#b37e00" stroke-width="3.5"/><circle cx="-20" cy="-14" r="8" fill="#111"/><circle cx="20" cy="-14" r="8" fill="#111"/><ellipse cx="0" cy="18" rx="28" ry="13" fill="#ff6e1a" stroke="#993b00" stroke-width="3"/>')
      ]
    },
    {
      id: '3d-cat',
      name: '3D Kat',
      group: '3D-dyr & figurer',
      model3d: '3d-cat',
      parts: [
        preview('head', '<polygon points="-46,-28 -36,-78 -8,-44" fill="#f49d4b" stroke="#8a4d12" stroke-width="3"/><polygon points="46,-28 36,-78 8,-44" fill="#f49d4b" stroke="#8a4d12" stroke-width="3"/><circle cx="0" cy="2" r="52" fill="#f49d4b" stroke="#8a4d12" stroke-width="3"/><circle cx="-20" cy="-8" r="10" fill="#26d86c"/><circle cx="20" cy="-8" r="10" fill="#26d86c"/><polygon points="-8,8 8,8 0,18" fill="#ff8ea8"/>')
      ]
    }
  ];

  if (typeof module !== 'undefined') module.exports = { FILTERS };
  else (globalThis.DWO = globalThis.DWO || {}).FILTERS = FILTERS;
})();
