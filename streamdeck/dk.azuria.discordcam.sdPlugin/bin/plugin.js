'use strict';

/**
 * Stream Deck-plugin til Discord Web-overlayet.
 *
 * Pluginet er blot endnu et panel: samme beskeder som panel.js, så panelet ikke
 * behøver at være åbent. "Auto"-taster får selv en rolle efter deres placering.
 */

const { StreamDeck, OverlayServer } = require('./protocol');
const keys = require('./keys');
const { FILTERS } = require('./catalog');

const PREFIX = 'dk.azuria.discordcam.';
const LONG_PRESS_MS = 500;
const ARMED_MS = 15000;
const TOGGLES = {
  followSpeaker: 'Følg taleren',
  autoApprove: 'Auto godkend',
  showLabels: 'Navne skilte',
  showSpeakerFrame: 'Taler ramme'
};

const visible = new Map(); // context -> { context, kind, device, row, column, settings }
const images = new Map(); // context -> sidst sendte billede
const holds = new Map(); // context -> timer for langt tryk
const pages = new Map(); // gruppe -> aktuel side
let cells = []; // Deltagernes faste pladser: { ident, id|null }
let state = null;
/** Valgt filter, der venter på et tryk på en deltager. Slukker selv, så man ikke rammer forkert senere. */
let armed = null;
let armedTimer = null;
let dialFilter = 0;

const server = new OverlayServer((next) => {
  state = next;
  if (next) assignCells();
  render();
});
const deck = new StreamDeck(process.argv, onEvent);

// --- Faste pladser --------------------------------------------------------------

/**
 * En person beholder sin tast, så længe vedkommende er med – ellers kunne man ramme
 * forkert, fordi en anden forlod opkaldet. En forladt plads genbruges først, når
 * der ikke er flere ubrugte.
 */
function assignCells() {
  const live = new Map();
  for (const p of state.participants) {
    let ident = `${p.source}:${p.kind}:${p.name.toLowerCase()}`;
    while (live.has(ident)) ident += '#';
    live.set(ident, p.id);
  }
  if (!live.size) {
    cells = [];
    return;
  }
  for (const cell of cells) {
    cell.id = live.get(cell.ident) || null;
    live.delete(cell.ident);
  }
  const perPage = Math.max(1, ...groups().map((g) => g.people.length));
  for (const [ident, id] of live) {
    const free = cells.length % perPage ? null : cells.find((c) => !c.id);
    if (free) Object.assign(free, { ident, id });
    else cells.push({ ident, id });
  }
  while (cells.length && !cells.at(-1).id) cells.pop();
}

function arm(filter) {
  clearTimeout(armedTimer);
  armed = filter;
  if (filter) armedTimer = setTimeout(() => arm(null), ARMED_MS);
  render();
  return true;
}

/** Sætter det valgte filter på en person; samme filter igen fjerner det. */
function applyArmed(p) {
  const filter = p.filter === armed ? null : armed;
  arm(armed); // Forlæng, så flere kan få det i træk.
  return server.send({ type: 'set-filter', id: p.id, filter });
}

// --- Roller -----------------------------------------------------------------------

const readingOrder = (a, b) => a.row - b.row || a.column - b.column;

const role = (name, settings = {}) => ({ role: name, settings });

/** Drejeknapperne på Stream Deck +, fra venstre. */
const DIAL_ROLES = ['layout', 'featured', 'page', 'follow'];
const DIAL_CHOICES = [...DIAL_ROLES, 'filter'];

/**
 * Auto-taster: deltagere først, funktioner sidst. Fordelingen afhænger af, hvor
 * mange auto-taster der er, og om enheden har drejeknapper til resten:
 *   XL (32):     16 deltagere, alle 10 layouts og 6 funktioner
 *   + (8 + 4):   6 deltagere, Godkend alle og PANIK; resten på drejeknapperne
 *   Klassisk 15: 10 deltagere og 5 funktioner
 */
function autoRoles(count, dials) {
  if (count < 3) return [];
  if (dials) return count >= 8 ? [role('approve-all'), role('panic')] : [role('panic')];
  if (count >= 32) {
    return [
      ...state.layouts.map((layout) => role('layout', { layout })),
      role('follow'),
      role('approve-all'),
      role('toggle', { setting: 'showLabels' }),
      role('toggle', { setting: 'showSpeakerFrame' }),
      role('page'),
      role('panic')
    ];
  }
  const tail = [role('panic')];
  if (count >= 6) tail.unshift(role('page'));
  if (count >= 9) tail.unshift(role('layout'));
  if (count >= 12) tail.unshift(role('approve-all'), role('follow'));
  return tail;
}

/** Samler tasterne pr. enhed, så hver Stream Deck får sin egen side og rækkefølge. */
function groups() {
  const result = [];
  for (const device of new Set([...visible.values()].map((k) => k.device))) {
    const on = (kind) =>
      [...visible.values()]
        .filter((k) => k.device === device && k.kind === kind && !k.dial)
        .sort(readingOrder);
    const dials = [...visible.values()].filter((k) => k.device === device && k.dial).sort(readingOrder);
    const auto = on('auto');
    const tail = autoRoles(auto.length, dials.length > 0);
    const split = auto.length - tail.length;
    const extras = auto
      .slice(split)
      .map((k, i) => ({ key: { ...k, settings: tail[i].settings }, role: tail[i].role }));
    for (const kind of ['layout', 'panic', 'follow', 'approve-all', 'page', 'toggle', 'filter']) {
      extras.push(...on(kind).map((k) => ({ key: k, role: kind })));
    }
    result.push({ device, people: [...auto.slice(0, split), ...on('participant')], extras, dials });
  }
  return result;
}

function pageOf(group) {
  const size = group.people.length;
  const total = size ? Math.max(1, Math.ceil(cells.length / size)) : 1;
  return { size, total, current: Math.min(pages.get(group.device) || 0, total - 1) };
}

/** Uden valg får flere layout-taster hvert sit layout; en enkelt skifter til det næste. */
function layoutFor(key, group) {
  if (state.layouts.includes(key.settings.layout)) return key.settings.layout;
  if (key.settings.layout === 'next') return null;
  const own = group.extras.filter((e) => e.key.kind === 'layout' && !e.key.settings.layout);
  if (key.kind !== 'layout' || own.length < 2) return null;
  return state.layouts[own.findIndex((e) => e.key === key) % state.layouts.length];
}

/** Oversætter en drejeknap til { image, rotate(trin), press }. */
function describeDial(key, group, index) {
  const { settings, participants, layouts } = state;
  const chosen = DIAL_CHOICES.includes(key.settings.dial) ? key.settings.dial : null;
  const wrapAround = (i, length) => ((i % length) + length) % length;
  const follow = (value) => server.send({ type: 'set-setting', name: 'followSpeaker', value });

  switch (chosen || DIAL_ROLES[index % DIAL_ROLES.length]) {
    case 'layout': {
      const move = (ticks) =>
        server.send({
          type: 'set-setting',
          name: 'layout',
          value: layouts[wrapAround(layouts.indexOf(settings.layout) + ticks, layouts.length)]
        });
      return {
        image: keys.dial('Layout', keys.LAYOUT_NAMES[settings.layout], { hint: 'Drej for at skifte' }),
        rotate: move,
        press: () => move(1)
      };
    }
    case 'featured': {
      // Samme rækkefølge som tasterne, så man kan regne ud, hvem der kommer næst.
      const order = cells
        .map((c) => participants.find((p) => p.id === c.id))
        .filter((p) => p && p.approved);
      const at = order.findIndex((p) => p.featured);
      return {
        image: keys.dial('Fremhævet', at < 0 ? 'Ingen' : order[at].name, {
          color: at < 0 ? keys.C.muted : keys.C.star,
          hint: at < 0 ? 'Drej for at vælge' : 'Tryk: fjern'
        }),
        rotate: (ticks) => {
          if (!order.length) return false;
          const start = at < 0 ? (ticks > 0 ? -1 : 0) : at;
          return server.send({ type: 'set-featured', id: order[wrapAround(start + ticks, order.length)].id });
        },
        press: () => server.send({ type: 'set-featured', id: null })
      };
    }
    case 'filter': {
      const filter = FILTERS[dialFilter];
      const active = armed === filter.id;
      return {
        image: keys.dial('Filter', filter.name, {
          color: active ? '#8f98ff' : keys.C.text,
          hint: active ? 'Vælg en person' : 'Tryk: brug'
        }),
        rotate: (ticks) => {
          dialFilter = wrapAround(dialFilter + ticks, FILTERS.length);
          return arm(armed ? FILTERS[dialFilter].id : null);
        },
        press: () => arm(active ? null : filter.id)
      };
    }
    case 'page': {
      const { current, total } = pageOf(group);
      const go = (page) => {
        pages.set(group.device, page);
        render();
        return true;
      };
      return {
        image: keys.dial('Deltagere, side', `${current + 1} / ${total}`, { hint: total > 1 ? 'Drej for at bladre' : '' }),
        rotate: (ticks) => go(wrapAround(current + ticks, total)),
        press: () => go(0)
      };
    }
    default:
      return {
        image: keys.dial('Følg taleren', settings.followSpeaker ? 'Til' : 'Fra', {
          color: settings.followSpeaker ? keys.C.speaking : keys.C.muted,
          hint: 'Tryk: til/fra'
        }),
        rotate: (ticks) => follow(ticks > 0),
        press: () => follow(!settings.followSpeaker)
      };
  }
}

/** Oversætter en tast til { image, press, hold }. Eneste sted, der kender rollerne. */
function describe(key, kind, group, index) {
  const { settings, participants, layouts } = state;
  const send = (message) => () => server.send(message);
  switch (kind) {
    case 'participant': {
      const { size, current } = pageOf(group);
      const cell = cells[current * size + index];
      const p = cell && participants.find((x) => x.id === cell.id);
      const worn = p && FILTERS.find((f) => f.id === p.filter);
      const dressing = Boolean(armed && p && p.kind === 'camera');
      return {
        image: keys.participant(p, dressing, worn && worn.name),
        press: dressing ? () => applyArmed(p) : p && send({ type: 'set-approved', id: p.id, approved: !p.approved }),
        hold: p && send({ type: 'set-featured', id: p.featured ? null : p.id })
      };
    }
    case 'layout': {
      const fixed = layoutFor(key, group);
      if (fixed) {
        return {
          image: keys.layout(fixed, settings.layout === fixed),
          press: send({ type: 'set-setting', name: 'layout', value: fixed })
        };
      }
      const next = layouts[(layouts.indexOf(settings.layout) + 1) % layouts.length];
      return {
        image: keys.layout(settings.layout, true, 'Tryk: næste'),
        press: send({ type: 'set-setting', name: 'layout', value: next })
      };
    }
    case 'filter': {
      const chosen = key.settings.filter;
      const all = (filter) => send({ type: 'set-filter', id: 'all', filter });
      if (chosen === 'none') return { image: keys.command('Fjern filtre', 'Alle'), press: all(null) };
      if (chosen === 'random') return { image: keys.command('Tilfældige filtre', 'Alle'), press: all('random') };
      const own = group.extras.filter((e) => e.key.kind === 'filter' && !e.key.settings.filter);
      const filter =
        FILTERS.find((f) => f.id === chosen) ||
        FILTERS[Math.max(0, own.findIndex((e) => e.key === key)) % FILTERS.length];
      return {
        image: keys.filterKey(filter, armed === filter.id),
        press: () => arm(armed === filter.id ? null : filter.id),
        hold: all(filter.id)
      };
    }
    case 'panic':
      return { image: keys.panic(settings.panic), press: send({ type: 'panic', active: !settings.panic }) };
    case 'approve-all':
      return {
        image: keys.approveAll(participants.filter((p) => !p.approved).length),
        press: send({ type: 'approve-all' })
      };
    case 'page': {
      const { current, total } = pageOf(group);
      return {
        image: keys.page(current, total),
        press: () => {
          pages.set(group.device, (current + 1) % total);
          render();
          return true;
        }
      };
    }
    default: {
      const chosen = key.settings.setting;
      const name = kind === 'toggle' && Object.hasOwn(TOGGLES, chosen || '') ? chosen : 'followSpeaker';
      return {
        image: keys.toggle(TOGGLES[name], settings[name]),
        press: send({ type: 'set-setting', name, value: !settings[name] })
      };
    }
  }
}

function describeAll() {
  const result = new Map();
  for (const group of groups()) {
    group.people.forEach((key, i) => result.set(key.context, describe(key, 'participant', group, i)));
    for (const extra of group.extras) result.set(extra.key.context, describe(extra.key, extra.role, group, 0));
    group.dials.forEach((key, i) => result.set(key.context, describeDial(key, group, i)));
  }
  return result;
}

function render() {
  const described = state ? describeAll() : null;
  for (const [context, { dial }] of visible) {
    const off = () => (dial ? keys.dial('Discord Cam', 'Slukket', { color: keys.C.muted }) : keys.offline());
    const image = described ? described.get(context).image : off();
    if (images.get(context) === image) continue;
    images.set(context, image);
    if (dial) deck.setDial(context, image);
    else deck.setImage(context, image);
  }
}

// --- Hændelser fra Stream Deck ------------------------------------------------------

function act(context, gesture, ticks) {
  const target = state && visible.has(context) ? describeAll().get(context) : null;
  const run = target && target[gesture];
  if (!run || !run(ticks)) deck.send('showAlert', context);
  else if (gesture === 'hold') deck.send('showOk', context);
}

function onEvent({ event, action, context, device, payload = {} }) {
  switch (event) {
    case 'willAppear':
      if (payload.isInMultiAction) return; // Uden placering giver auto-roller ikke mening.
      visible.set(context, {
        context,
        device,
        kind: action.slice(PREFIX.length),
        dial: payload.controller === 'Encoder',
        row: payload.coordinates.row,
        column: payload.coordinates.column,
        settings: payload.settings || {}
      });
      images.delete(context);
      return render();
    case 'willDisappear':
      clearTimeout(holds.get(context));
      holds.delete(context);
      visible.delete(context);
      images.delete(context);
      return render();
    case 'didReceiveSettings':
      if (visible.has(context)) visible.get(context).settings = payload.settings || {};
      return render();
    case 'didReceiveGlobalSettings':
      return server.setUrl(payload.settings && payload.settings.serverUrl);
    case 'dialRotate':
      return act(context, 'rotate', payload.ticks);
    case 'dialDown':
    case 'touchTap':
      return act(context, 'press');
    case 'keyDown':
      // Et langt tryk udløses, mens tasten er nede, så man kan mærke det virker.
      return holds.set(
        context,
        setTimeout(() => {
          holds.set(context, null);
          const target = state && describeAll().get(context);
          act(context, target && target.hold ? 'hold' : 'press');
        }, LONG_PRESS_MS)
      );
    case 'keyUp': {
      const timer = holds.get(context);
      holds.delete(context);
      if (!timer) return undefined; // Langt tryk er allerede udført.
      clearTimeout(timer);
      return act(context, 'press');
    }
    default:
      return undefined;
  }
}
