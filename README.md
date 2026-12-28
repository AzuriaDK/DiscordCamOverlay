# Discord Web til OBS

Viser deltagernes webcams fra et Discord Web-opkald som rene video-overlays i OBS Studio. Alt kører lokalt. Der bruges ingen bot, ingen token og ingen lyd.

## Windows-appen (anbefales)

Alt er samlet i ét program: server, Discord, kontrolpanel og opsætning af OBS og Stream Deck. Du behøver hverken Node.js, Chrome eller extensionen.

1. Hent `Discord-Cam-Overlay-Setup-….exe` under [Releases](https://github.com/AzuriaDK/DiscordCamOverlay/releases), og installér. Windows advarer, fordi programmet ikke er signeret.
2. Luk et eventuelt gammelt `start.bat`-vindue først; begge bruger port 3030.
3. Log ind på Discord i appen, gå ind i opkaldet, vælg **gittervisning**, og tryk **Start capture**.
4. Installér OBS-scener og Stream Deck-plugin under fanen **Opsætning**.

Appen har sine egne indstillinger. Vil du have dine gemte godkendelser og slots med, så luk appen, og kopiér `server/config.json` til dens datamappe (**Opsætning → åbn config** viser, hvor den ligger).

**Flyt og skalér i OBS:** Højreklik på overlay-kilden → *Interager*. Træk i kameraerne for at flytte dem og i hjørnerne for at skalere. Gemmes pr. layout.

Byg selv en ny installationsfil på Windows: `cd desktop`, `npm install`, `npm run build`. Resultatet ligger i `desktop/dist`.

## Uden appen: server og browser-extension

Kræver Node.js 18+, Chrome/Edge/Brave 116+ og OBS Studio 30+.

## Kom i gang

1. **Start serveren.** Windows: dobbeltklik på `start.bat`. macOS/Linux: kør `./start.sh`. Lad vinduet stå åbent.
2. **Åbn panelet:** <http://127.0.0.1:3030/panel.html>. Det kan også ligge i OBS via *Docks → Custom Browser Docks*.
3. **Importér scenerne i OBS:** *Scene Collection → Import* og vælg `obs/discord-web-overlay-scenes.json`. Skift derefter til samlingen `Discord Web Overlay`.
4. **Test uden Discord:** Tryk **Start testkameraer** i panelet, og godkend dem. De skal nu kunne ses i OBS.
5. **Installér extensionen:** Åbn `chrome://extensions`, slå *Developer mode* til, tryk *Load unpacked*, og vælg mappen `extension`.
6. **Gå live:** Gå ind i opkaldet på discord.com. Åbn extensionens popup, og tryk **Start capture**. Godkend deltagerne i panelet, og giv dem eventuelt en fast slot.

Fortæl deltagerne, at deres kamera vises i din stream eller optagelse, før du godkender dem.

## Hold kameraerne i gang bag andre vinduer (Windows)

Discord sætter video på pause, når siden er skjult. `start-discord.bat` åbner Chrome med indstillinger, der holder siden aktiv, selv om andre vinduer dækker den. Den bruger sin egen Chrome-profil, så første gang skal du logge ind på Discord og installere extensionen dér. Vinduet må gerne være dækket, men ikke minimeret, og Discord skal være den valgte fane.

## Stream Deck

Pluginet gør det samme som panelet, så panelet ikke behøver at være åbent. Serveren skal stadig køre. Kræver Stream Deck-appen 7.1 eller nyere.

1. Dobbeltklik på `streamdeck/dk.azuria.discordcam.streamDeckPlugin`, og bekræft installationen.
2. Dobbeltklik på dit dashboard i samme mappe: `Discord Cam - Stream Deck XL.streamDeckProfile` eller `Discord Cam - Stream Deck Plus.streamDeckProfile`. Det kommer ind som en ny profil, så dine egne profiler ikke ændres.
3. Vælg profilen **Discord Cam** øverst i Stream Deck-appen.

**Byg selv:** Træk **Discord Cam Overlay → Auto** ind på en tast, og kopiér den til alle de andre. Så fordeler pluginet selv rollerne:

På **Stream Deck +** trækker du også Auto ned på de fire drejeknapper.

| Model | Auto-tasterne bliver til |
|---|---|
| **XL** (32) | 16 deltagere, alle 10 layouts, Følg taleren, Godkend alle, navneskilte, taler-ramme, side og PANIK |
| **+** (8 taster) | 6 deltagere, Godkend alle og PANIK |
| **+** (drejeknapper) | Layout, Fremhæv deltager, bladr i deltagere og Følg taleren |
| Andre modeller | Deltagere først, derefter så mange funktioner, der er plads til. PANIK er altid sidst |

- **Kort tryk** på en deltager viser eller skjuler. **Langt tryk** fremhæver.
- Grøn tast = vises. Grøn ramme = taler. Stjerne = fremhævet.
- Alle funktioner findes også som enkelte taster, hvis du selv vil bestemme placeringen.
- Bruger serveren en anden adresse, så ret **Server** i tastens indstillinger.

## Ansigtsfiltre

Vælg et filter på det enkelte deltagerkort i panelet, eller brug **Filter på alle** (også *Tilfældige* og *Fjern alle*). Filtre gemmes ikke mellem streams. De er delt op i tegnede, animerede, forvrængning, ansigtsmaling, 3D, talende hoveder og 3D-dyr.

**Egne hoveder:** Læg et PNG- eller WebP-billede med gennemsigtig baggrund i `server/public/filters/custom`, og genstart serveren. Det dukker op under *Egne hoveder* i panelet med personens rigtige øjne og mund klippet ind. I appen ligger mappen i installationsmappen under `resources\server\public\filters\custom`. Gem en kopi af billederne, for de kan forsvinde, når appen opdateres.

På Stream Deck: Tryk på et filter, og tryk så på en eller flere deltagere. Samme filter igen fjerner det. Langt tryk på filteret giver det til alle.

Ansigterne findes lokalt i OBS. Intet billede sendes ud af computeren. Hvert ansigt med filter koster CPU, så brug færre ad gangen, hvis billedet hakker. Filteret kræver, at ansigtet er nogenlunde synligt forfra.

## Overlay-URL'er

| URL | Viser |
|---|---|
| `/overlay.html?mode=grid` | Alle godkendte i det valgte layout |
| `/overlay.html?mode=slots` | 6–16 faste pladser. Tilføj `&count=12` for at låse antallet |
| `/overlay.html?slot=1` til `?slot=16` | Én plads i fuld størrelse |

Tilføj `&labels=0` eller `&border=0` for at skjule navneskilt eller taler-ramme på netop den kilde.

## Fejlfinding

| Problem | Prøv |
|---|---|
| Popup viser "Ingen Discord-fane fundet" | Vent et par sekunder; åbne faner kobles på automatisk. Hjælper det ikke, så genindlæs Discord-fanen. |
| En deltager mangler | Se årsagen i popup'ens liste. Er listen tom, så åbn selve opkaldsvisningen i Discord. |
| Godkendt, men intet billede | Tillad OBS og browseren i firewallen, og slå VPN fra. Computeren skal være på et netværk (Wi-Fi eller kabel). |
| Testkameraer fra browseren ses ikke i OBS | Åbn panelet som dock i OBS, og start testkameraerne derfra. |
| Kameraerne stopper efter ca. et halvt minut | Discord-vinduet er skjult. Start Discord med `start-discord.bat`, og minimér ikke vinduet. |
| Port 3030 er optaget | Luk det andet servervindue, eller ret `port` i `server/config.json`. |

## Debug-log

Slå loggen til eller fra under **Debug-log** i panelet, og vælg, hvor mange dage den gemmes (1–90). Ændringer virker med det samme. Filerne ligger i `server/logs`, og den seneste kan hentes direkte fra panelet. Loggen indeholder deltagernes navne, så del den kun med nogen, du stoler på.

Tjek af projektet: `cd server && npm run check`.

Vil du bidrage med kode? Se [CONTRIBUTING.md](CONTRIBUTING.md).

## Flyt Discord Web til en separat PC

Eksemplet lader serveren og OBS blive på streaming-PC'en med IP `192.168.1.50`.

1. **Ret `host`** til `"192.168.1.50"` i `server/config.json`, og genstart serveren. Den svarer derefter ikke længere på `127.0.0.1`.
2. **Opdatér OBS-filen:** Kør `npm run obs` i `server`, og importér scenerne igen. Alternativt kan du rette URL'en i hver browser source.
3. **På Discord-PC'en:** Installér extensionen, skriv `http://192.168.1.50:3030` som Server-URL i popup'en, og accepter Chromes tilladelse.
4. **Firewall på streaming-PC'en:** Tillad Node.js på TCP-port 3030 og OBS på UDP, begge kun på private netværk.

Serveren har ingen adgangskode og bruger ukrypteret HTTP til signalering. Alle på netværket kan åbne panelet, så brug kun et netværk, du stoler på.

## Krediteringer

- 3D-briller: ["Thug Life | Cool glasses | Stylise goggles"](https://sketchfab.com/3d-models/thug-life-cool-glasses-stylise-goggles-75945f055a8c47098fa8aa4b6a698b07) af [MR EXPERT](https://sketchfab.com/Rahul.Kumar5), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
- Klovnehat: ["Clown Hat"](https://sketchfab.com/3d-models/clown-hat-0f5ef2e6205c4b438c593a979a3ccdae) af [PatelDev](https://sketchfab.com/PatelDev), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
- 3D-vaskebjørn: Google MediaPipe, Apache 2.0 (licensen ligger ved modellen)
- Ansigtsmåling: [MediaPipe](https://github.com/google-ai-edge/mediapipe) af Google, Apache 2.0
- 3D-visning: [three.js](https://github.com/mrdoob/three.js), MIT
