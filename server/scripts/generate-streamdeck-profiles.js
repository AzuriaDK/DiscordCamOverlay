'use strict';

/**
 * Skriver færdige dashboards (.streamDeckProfile) til Stream Deck XL og +.
 * Formatet er version 3.0, som Stream Deck 7 selv eksporterer: en zip med
 * package.json og én <UUID>.sdProfile-mappe. Kræver Node.js 22.2+ (zlib.crc32).
 *
 * Kør `npm run deck:profiles` efter ændringer.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '../../streamdeck');
const plugin = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'dk.azuria.discordcam.sdPlugin/manifest.json'), 'utf8')
);

const key = (action, settings = {}) => ({ action, settings });
const people = (count) => Array.from({ length: count }, () => key('participant'));
const layout = (name) => key('layout', { layout: name });
const toggle = (setting) => key('toggle', { setting });
const filter = (id) => key('filter', { filter: id });
const dials = ['layout', 'featured', 'page', 'follow'].map((dial) => key('auto', { dial }));

/** Tasterne skrives række for række. En side pr. liste. */
const DASHBOARDS = [
  {
    file: 'Discord Cam - Stream Deck XL',
    name: 'Discord Cam',
    model: '20GAT9901',
    columns: 8,
    rows: 4,
    pages: [
      {
        keys: [
          ...people(16),
          ...['bottom-row', 'top-row', 'left-column', 'right-column'].map(layout),
          ...['block-left', 'block-right', 'sides', 'corners'].map(layout),
          layout('grid'),
          layout('spotlight'),
          key('follow'),
          key('approve-all'),
          toggle('showLabels'),
          toggle('showSpeakerFrame'),
          key('page'),
          key('panic')
        ]
      },
      {
        keys: [
          ...people(16),
          ...['devil', 'viking', 'knight', 'dog', 'cat', 'rabbit', 'crown', 'sunglasses'].map(filter),
          ...['santa', 'party', 'clown', 'pirate', 'unicorn'].map(filter),
          filter('random'),
          filter('none'),
          key('panic')
        ]
      },
      {
        keys: [
          ...people(16),
          ...['rainbow', 'laser', 'cry', 'hearts', 'fire', 'thug', 'warp-big-eyes', 'warp-alien'].map(filter),
          ...['warp-gigachad', 'paint-joker', 'paint-cyber', '3d-glasses', '3d-cyber-visor'].map(filter),
          filter('random'),
          filter('none'),
          key('panic')
        ]
      },
      {
        keys: [
          ...people(16),
          ...['toaster', 'potato', 'toast', 'banana', 'pizza', 'frog', 'duck', 'tv'].map((head) => filter(`head-${head}`)),
          ...['3d-raccoon', '3d-robot', '3d-frog', '3d-duck', '3d-cat'].map(filter),
          filter('random'),
          filter('none'),
          key('panic')
        ]
      }
    ]
  },
  {
    file: 'Discord Cam - Stream Deck Plus',
    name: 'Discord Cam',
    model: '20GBD9901',
    columns: 4,
    rows: 2,
    pages: [
      { keys: [...people(6), key('approve-all'), key('panic')], dials },
      {
        keys: [
          ...['bottom-row', 'right-column', 'block-right', 'grid', 'spotlight'].map(layout),
          toggle('showLabels'),
          toggle('showSpeakerFrame'),
          key('panic')
        ],
        dials
      },
      {
        keys: [...people(6), filter('none'), key('panic')],
        dials: [key('auto', { dial: 'filter' }), ...dials.slice(1)]
      }
    ]
  }
];

/** Udledt af indholdet, så en ny kørsel giver de samme filer. */
function uuid(seed) {
  const hex = crypto.createHash('sha256').update(`dk.azuria.discordcam:${seed}`).digest('hex').split('');
  hex[12] = '5';
  hex[16] = '89ab'[parseInt(hex[16], 16) % 4];
  const h = hex.join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

const KEY_STATE = {
  FontFamily: '',
  FontSize: 12,
  FontStyle: '',
  FontUnderline: false,
  OutlineThickness: 2,
  ShowTitle: false,
  TitleAlignment: 'bottom',
  TitleColor: '#ffffff'
};

function placed({ action, settings }, id, encoder) {
  const definition = plugin.Actions.find((a) => a.UUID === `${plugin.UUID}.${action}`);
  if (!definition) throw new Error(`Ukendt handling: ${action}`);
  return {
    ActionID: uuid(id),
    LinkedTitle: true,
    Name: definition.Name,
    Plugin: { Name: plugin.Name, UUID: plugin.UUID, Version: plugin.Version },
    Resources: null,
    Settings: settings,
    State: 0,
    States: encoder ? [{}] : [KEY_STATE],
    UUID: definition.UUID
  };
}

function files(board) {
  const root = `Profiles/${uuid(board.file).toUpperCase()}.sdProfile/`;
  const pages = board.pages.map((page, i) => ({ ...page, id: uuid(`${board.file}/side${i}`) }));
  const json = (value) => Buffer.from(JSON.stringify(value));
  const entries = [
    [
      'package.json',
      json({
        AppVersion: '7.1.0.0',
        FormatVersion: 1,
        OSType: 'Windows',
        OSVersion: '10.0.19045',
        DeviceModel: board.model,
        DeviceSettings: null,
        RequiredPlugins: [plugin.UUID]
      })
    ],
    ['Profiles/', null],
    [root, null],
    [
      `${root}manifest.json`,
      json({
        Device: { Model: board.model, UUID: '' },
        Name: board.name,
        Pages: { Current: pages[0].id, Default: pages[0].id, Pages: pages.map((p) => p.id) },
        Version: '3.0'
      })
    ],
    [`${root}Profiles/`, null]
  ];
  for (const page of pages) {
    if (page.keys.length !== board.columns * board.rows) throw new Error(`${board.file}: forkert antal taster`);
    const actions = (list, encoder) =>
      Object.fromEntries(
        list.map((k, i) => {
          const position = encoder ? `${i},0` : `${i % board.columns},${Math.floor(i / board.columns)}`;
          return [position, placed(k, `${page.id}/${encoder ? 'drej' : 'tast'}/${position}`, encoder)];
        })
      );
    const Controllers = [{ Actions: actions(page.keys, false), Type: 'Keypad' }];
    if (page.dials) Controllers.push({ Actions: actions(page.dials, true), Type: 'Encoder' });
    const dir = `${root}Profiles/${page.id.toUpperCase()}/`;
    entries.push([dir, null], [`${dir}manifest.json`, json({ Controllers, Icon: '', Name: '' })], [`${dir}Images/`, null]);
  }
  return entries;
}

/** Lille zip-skriver uden komprimering, så projektet ikke får en ekstra pakke. */
function zip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = content || Buffer.alloc(0);
    const nameBytes = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // version
    common.writeUInt16LE(0x0800, 2); // UTF-8-navne
    common.writeUInt16LE(0x21, 8); // dato: 1980-01-01
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);
    local.push(Buffer.from('PK\x03\x04', 'latin1'), common, nameBytes, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(content ? 0 : 0x10, 6); // mappe-attribut
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

if (require.main === module) {
  for (const board of DASHBOARDS) {
    const file = path.join(ROOT, `${board.file}.streamDeckProfile`);
    fs.writeFileSync(file, zip(files(board)));
    console.log(`Skrev ${path.relative(process.cwd(), file)}`);
  }
}

module.exports = { DASHBOARDS };
