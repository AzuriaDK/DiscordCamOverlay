# Discord Web til OBS: projektbeskrivelse

Lokal, selv-hostet prototype. En Chromium-extension finder webcams i et Discord Web-opkald og sender dem som ren video til transparente overlays i OBS Studio. Alt kører på samme maskine på `127.0.0.1:3030`.

## Ufravigelige regler

1. Brug konsekvent `127.0.0.1`, ikke `localhost`. Det undgår problemer med IPv4/IPv6.
2. Kun video: `track.clone()` fra `video.srcObject`. Send **aldrig** lyd-tracks.
3. Ingen direkte WebSocket eller `fetch` i `content.js`. Alt går via `background.js`, som ikke er underlagt Discords `connect-src`-CSP.
4. Ingen Discord-tokens, bots, uofficielle API-kald eller hashede CSS-klassenavne.
5. Intet tungt build-step: vanilla HTML/CSS/JS + Node.js/Express/ws.
6. Ingen eksterne STUN/TURN-servere: altid `{ iceServers: [] }`.
7. **UI-agenten må ikke ændre** WebRTC-signalering, `server.js`, `background.js`, `content.js` eller `manifest.json`. Det omfatter også `server/lib/`, `rtc-sender.js`, `rtc-viewer.js`, `ws-client.js`, `mock-source.js` og `tick-worker.js`.

`npm run validate` kontrollerer flere af reglerne automatisk.

## Dataflow

```
Discord Web-fane                         Node-server :3030              OBS / browser
┌───────────────────────┐               ┌──────────────────┐          ┌──────────────┐
│ content.js            │  port         │ deltagerregister │   WS     │ overlay.html │
│  <video> → clone()    ├──────────┐    │ godkendelse/slot ├──────────┤ rtc-viewer   │
│  rtc-sender.js        │          │    │ signalering      │          └──────▲───────┘
└──────────┬────────────┘    background │ config.json      │   WS     ┌──────┴───────┐
           │                    .js ─WS─┤                  ├──────────┤ panel.html   │
           │                            └──────────────────┘          │ (+ mock)     │
           └───────────────── WebRTC-video, direkte ─────────────────►└──────────────┘
```

Videoen passerer aldrig serveren. Der oprettes én `RTCPeerConnection` pr. (overlay, deltager), og kun når deltageren er godkendt til netop det overlay.

## Filer

| Fil | Ansvar | UI-agent |
|---|---|---|
| `start-discord.bat` | Starter Chrome, så et dækket Discord-vindue ikke sættes på pause | Nej |
| `desktop/src/main.js` | Windows-appen (Electron): vinduer, faner, tray, opsætning | Nej |
| `desktop/src/discord-bridge.js`, `preload-discord.js` | Erstatter `background.js` i appen og kører `extension/content.js` uændret | Nej |
| `desktop/src/server-runner.js` | Starter og stopper `server/server.js` | Nej |
| `desktop/src/setup.*`, `topbar.*` | Appens egne sider | **Ja** (kun HTML/CSS) |
| `server/server.js` | HTTP, adgangskontrol, register, synlighed, signalering | Nej |
| `server/lib/config.js` | Indlæser, validerer og gemmer `config.json` | Nej |
| `server/lib/logger.js` | Debug-log til disk med retention | Nej |
| `server/config.example.json` | Skabelon; kopieres til `config.json` ved første start | Nej |
| `server/public/overlay.html` / `.css` | Overlayets markup og udseende | **Ja** |
| `server/public/overlay.js` | Overlayets DOM-tilstande | Nej |
| `server/public/panel.html` / `.css` | Panelets markup og udseende | **Ja** |
| `server/public/panel.js` | Panelets DOM-logik | Nej |
| `server/public/rtc-viewer.js` | Modtager video, overvåger frames, genopretter | Nej |
| `server/public/rtc-sender.js` | Sender video. **Identisk kopi** i `extension/` | Nej |
| `server/public/ws-client.js` | WebSocket med genforbindelse | Nej |
| `server/public/mock-source.js`, `tick-worker.js` | 4–16 syntetiske testkameraer | Nej |
| `server/public/filters/catalog.js` | Alle filtre: navne og SVG-tegninger. **Identisk kopi** i Stream Deck-pluginet | **Ja** (kopiér til pluginet) |
| `server/public/filters/face-filters.js`, `face-worker.js` | Ansigtsmåling og tegning | Nej |
| `server/public/filters/effects-2d.js`, `webgl-effects.js`, `cutout-heads.js`, `three-filters.js` | Animerede effekter, forvrængning og maling, talende hoveder, 3D-filtre | Nej |
| `server/public/filters/models/` | 3D-modeller med licens (krediteres i README) | Nej |
| `server/public/filters/custom/` | Brugerens egne billeder; ikke i Git. `allFilters()` i `server.js` giver dem id'et `custom:<filnavn>` | Nej |
| `server/public/vendor/face_landmarker.task` | Googles ansigtsmodel (MediaPipe, Apache 2.0) | Nej |
| `server/scripts/validate.js`, `smoke.js` | Tjek og smoke-test | Nej |
| `server/scripts/generate-obs.js` | Skriver OBS-filen ud fra `config.json` | Nej |
| `extension/manifest.json` | Manifest V3 | Nej |
| `extension/background.js` | Service worker; ejer WebSocket-forbindelserne | Nej |
| `extension/content.js` | Finder videoer, navne og taler-status | Nej |
| `extension/popup.html` / `.css` | Popup'ens markup og udseende | **Ja** |
| `extension/popup.js` | Popup'ens DOM-logik | Nej |
| `streamdeck/dk.azuria.discordcam.sdPlugin/` | Stream Deck-plugin: `bin/plugin.js` (roller og tryk), `bin/keys.js` (udseende), `bin/protocol.js` (forbindelser), `ui/` (indstillinger) | Kun `keys.js` |
| `streamdeck/*.streamDeckPlugin` | Pakket plugin til installation; genereret | Nej |
| `obs/discord-web-overlay-scenes.json` | Genereret Scene Collection; redigér generatoren i stedet | Nej |

## Kontrakt for styling

HTML må omstruktureres, så længe alle `id`, `data-*`, `<template>` og `<script>` bevares.

**Overlay**

| Sted | Attribut/klasse | Betydning |
|---|---|---|
| `body` | `data-mode="grid\|slots\|slot"` | Visningstype fra URL'en |
| `body` | `data-layout` | Valgt preset: `bottom-row`, `top-row`, `left-column`, `right-column`, `block-left`, `block-right`, `sides`, `corners`, `grid`, `spotlight` |
| `body` | `data-labels="0\|1"`, `data-border="0\|1"` | Navneskilt og taler-ramme. URL-parametre vinder over panelet |
| `body` | `data-connection="online\|offline"`, `data-panic="0\|1"` | Driftstilstand |
| `#stage` | `data-count`, `data-size="few\|some\|many"`, `--cols`, `--rows` | Antal felter og beregnet gitter |
| `.tile` | `.is-empty` | Ingen deltager på pladsen |
| `.tile` | `.is-connecting` | Deltager tildelt, men ingen video endnu |
| `.tile` | `.is-visible` | Video vises |
| `.tile` | `.is-speaking` | Taler lige nu |
| `.tile` | `.is-leaving` | Fjernes om 250 ms; `srcObject` er allerede nulstillet |
| `.tile` | `data-index`, `--index`, `data-side`, `data-corner`, `data-slot`, `data-participant-id`, `data-source`, `data-kind` | Placering og identitet |

- Sortér med `order: var(--index)`. Flyttede `<video>`-noder blinker sort.
- En udtoning på `.is-leaving` må højst vare 250 ms (`LEAVE_MS` i `overlay.js`).
- `slots` viser 6, 8, 12 eller 16 pladser efter det højeste tildelte slotnummer (`&count=N` låser antallet). `spotlight` viser nr. 1 stort.
- I `spotlight` er den fremhævede nr. 1, ellers laveste slot. "Følg taleren" styres af `followSpeaker()` i `server.js`. Gælder `mode=grid`.
- Nyt preset: tilføj navnet i `LAYOUTS` (`server/lib/config.js`), felter i bredden/højden i `geometry()` (`overlay.js`), en radioknap i `panel.html` og reglerne i `overlay.css`.

**Panel:** `body[data-connection][data-panic]`, `.participant[data-source][data-kind][data-approved][data-online].is-speaking`, `.url[data-overlay][data-clients]`, `aria-pressed` på `#panic-button` og `#mock-button`.

**Popup:** `body[data-connection][data-capturing]`, `.debug__item[data-status="sending|waiting|paused|filtered"][data-kind].is-speaking`, `aria-pressed` på `#capture-button`.

## WebSocket-protokol

Første besked er altid `{ type: "hello", role }`. Roller: `sender`, `overlay`, `panel`, `deck` og `probe`. `deck` (Stream Deck) har samme rettigheder som `panel`.

| Fra | Besked | Indhold |
|---|---|---|
| sender | `participants` | Fuldt snapshot: `id, identity, name, hasName, kind, width, height, speaking` |
| sender | `offer`, `ice-candidate` | `overlayId, participantId, epoch` + `sdp` / `candidate` |
| sender | `visibility` | `hidden`: siden er skjult, og Discord stopper snart video |
| sender | `bye` | Fjern mine deltagere med det samme |
| overlay | `answer`, `ice-candidate` | `participantId, epoch` + `sdp` / `candidate` |
| overlay | `request-stream` | Forbindelsen er død; serveren hæver `epoch` |
| panel | `set-approved`, `set-slot` | `id` + `approved` / `slot` |
| panel | `set-setting`, `panic`, `forget-offline` | `name, value` / `active` / – |
| overlay | `heights` | Felternes højde pr. deltager; sendes videre som `height` i `subscriptions`, så video skaleres ned |
| panel | `approve-all` | Godkend alle, der er her nu |
| panel | `set-filter` | `id` eller `"all"`, `filter`: filter-id, `"random"` eller `null` |
| panel | `set-featured` | `id` eller `null`: vis personen stort (skifter til `spotlight`) |
| panel | `set-logging` | `level` og/eller `retentionDays` |
| sender, overlay, panel | `log` | `level, event, data` til debug-loggen |
| server | `state` | Til overlay (kun synlige deltagere) og panel (alt) |
| server | `subscriptions` | Til sender: hvilke (overlay, deltager) der skal være forbundet |

`subscriptions` og `state` er fulde ønskelister, som modtageren afstemmer sig efter. `epoch` nummererer forbindelsesforsøg, så forsinkede beskeder fra et gammelt forsøg ignoreres.

## Designvalg

- **Synlighed afgøres ét sted:** `visibleFor()` i `server.js`. PANIK giver en tom liste; overlays rydder straks, og afsenderen lukker forbindelserne. PANIK gemmes og overlever en genstart.
- **Nye deltagere er skjult**, til de godkendes, medmindre Auto-godkend er slået til.
- **Godkendelse og slot følger brugernavnet** (`identity`; ellers visningsnavnet) og gemmes i `config.json`. Dubletter af et navn, navneskift og genbrugte tracks kræver ny godkendelse. Mock og deltagere uden navn gemmes ikke.
- **En slot har én ejer.** Vælges en optaget slot, bliver den tidligere ejer "Ikke tildelt".
- **Adgangskontrol:** Serveren tjekker `Host` og `Origin`, fordi enhver hjemmeside ellers kunne forbinde til `127.0.0.1` og hente videoen. Der er ingen adgangskode, så brug kun et netværk, du stoler på.
- **Service worker-genstart:** Serveren beholder en afsender i 5 sekunder, og WebRTC-forbindelserne ligger i `content.js`, så billedet fortsætter.
- **Opdateringer slår igennem af sig selv:** Serveren sender et aftryk af `public/` (`build`) i `welcome`. Er det ændret efter en genstart, genindlæser overlays og panel sig selv.
- **Mistet server:** Overlays rydder efter 3 sekunder, fordi PANIK ikke virker uden server.
- **Åbne Discord-faner kobles på automatisk**, når extensionen installeres, genindlæses, eller popup'en åbnes. Et igangværende opkald skal ikke genindlæses.

## Debug-log

`server/logs/overlay-ÅÅÅÅ-MM-DD.log` har én JSON-linje pr. hændelse (`t` er UTC). Server, extension, overlay og panel skriver i samme fil, så forløbet kan læses i rækkefølge. `source` viser, hvem der skrev.

| `logging` i `config.json` | Standard | Betydning |
|---|---|---|
| `level` | `debug` | `off`, `info` (vigtige hændelser) eller `debug` (også signalering og målinger) |
| `retentionDays` | `7` | 1–90. Ældre filer slettes ved start, hver time og ved ændring |
| `maxTotalMb` | `100` | Overskrides den, slettes de ældste filer først; den nyeste beholdes altid |

- Niveau og dage kan ændres i panelet uden genstart. `maxTotalMb` ændres kun i filen, mens serveren er stoppet.
- Log aldrig SDP, IP-adresser, tokens eller videoindhold. Mappen er i `.gitignore`, fordi loggen indeholder deltagernavne.
- Gode indgange ved fejlsøgning: `videoer-på-siden` (hvad blev fundet eller filtreret fra), `overlay-viser`, `video-vises`, `ny-forbindelse-ønsket` (med årsag) og `måling-sender`/`måling-overlay` hvert 30. sekund.

## Skjult Discord-vindue

Discord stopper alle videotracks, når `document.hidden` bliver sand (set i loggen 2026-12-27). Vi ændrer ikke på siden for at skjule det for Discord; i stedet holder `start-discord.bat` vinduet synligt for Chrome, og panelet advarer.

## Stream Deck-plugin

- Ingen npm-pakker: Stream Deck kører pluginet i sin egen Node.js 24, som har `WebSocket` indbygget.
- Auto-tasternes roller bestemmes i `autoRoles()` ud fra antal og model; drejeknapperne på Stream Deck + har `DIAL_ROLES`. Rækkefølgen er læseretningen på enheden.
- En deltager beholder sin tast, til vedkommende har forladt opkaldet, og pladsen skal bruges til en ny (`assignCells()`).
- Færdige dashboards laves af `server/scripts/generate-streamdeck-profiles.js` (`npm run deck:profiles`). Tasterne dér har faste handlinger, ikke `auto`.
- `npm run smoke:deck` tester mod en simuleret Stream Deck. Pak efter ændringer: `npx @elgato/cli pack streamdeck/dk.azuria.discordcam.sdPlugin -o streamdeck -f`. Hæv `Version` i manifestet først.

## Ansigtsfiltre

- Filtre tegnes i overlayet, på en `<canvas>` oven på videoen. Extensionen og videostrømmen er ikke berørt.
- `@mediapipe/tasks-vision` er **låst til 0.10.21**. Nyere udgaver sender brugsdata til Google. Serverens Content-Security-Policy spærrer desuden for alle eksterne kald fra siderne; fjern den ikke. `blob:` i `connect-src` er lokalt og nødvendigt for teksturer i `.glb`-modeller.
- Målingen kører i 1–3 workers med indlagt pause, så den ikke tager CPU fra streamen. Tegningen glider mellem målingerne.
- `effect`, `warp`, `paint`, `cutout` og `model3d` i kataloget vælger, hvilken motor der tegner; `parts` er da kun ikonet. three.js hentes lokalt fra `/vendor/three`, og først når et 3D-filter bruges.
- Nyt filter: tilføj det i `catalog.js` (målene står øverst), kopiér filen til `streamdeck/dk.azuria.discordcam.sdPlugin/bin/`, og pak pluginet igen.

## Windows-appen

- `desktop/` genbruger `server/`, `extension/content.js` og `rtc-sender.js` direkte. Ret dem ét sted; appen får ændringen ved næste build.
- Config og log ligger i appens brugermappe, ikke i `server/`.
- **Hold Electron opdateret.** Appen er en browser, der er logget ind på Discord, så en forældet udgave har kendte sikkerhedshuller. `package.json` bruger 45.8.2.
- `content.js` beholder en kilde, så længe tracket er levende, selv om Discord kortvarigt fjerner `<video>`.
- Slås Auto-godkend til, godkendes alle, der er til stede. Personer, der er skjult manuelt, forbliver kun skjult, til serveren genstartes.

## Skift til LAN-IP

Ret `host` i `server/config.json`. Den styrer både lytte-adressen og alle viste URL'er. Se README for de følgetrin, der ligger uden for serveren.

## Når Discord ændrer sit design

Alle gæt om siden ligger i afsnittet "Heuristikker" i `content.js`: navn, skærmdeling, eget kamera og taler-ramme. Popup'ens liste viser, hvorfor en video er filtreret fra.
