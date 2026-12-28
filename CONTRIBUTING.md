# Sådan sender du ændringer til projektet

Du skal ikke længere sende en `.exe` eller zip. Læg kildekoden op på GitHub i din egen branch, og opret en pull request. Så kan AzuriaDK se præcis, hvad der er ændret, og godkende det.

Kort fortalt: **hent nyeste → ny branch → ret → test → push → pull request**.

## Første gang

1. Opret en konto på [github.com](https://github.com), og send dit brugernavn til AzuriaDK.
2. AzuriaDK inviterer dig under **Settings → Collaborators → Add people**. Acceptér invitationen i din mail.
3. Installér [Git](https://git-scm.com/downloads) og [Node.js](https://nodejs.org) (LTS-udgaven).
4. Åbn en terminal dér, hvor projektet skal ligge, og kør:

```
git clone https://github.com/AzuriaDK/DiscordCamOverlay.git
cd DiscordCamOverlay
git config user.name "Dit navn"
git config user.email "din-mail"
cd server
npm install
cd ../desktop
npm install
```

Første gang du pusher, åbner Git browseren, så du kan logge ind. Repoet er offentligt, og din mail kan ses i dine commits. Vil du skjule den, så brug noreply-adressen fra **GitHub → Settings → Emails**.

### Har du allerede en mappe med din egen udgave?

**Arbejd videre i den nye mappe, ikke i den gamle.** Version 0.9.0 ligger allerede i repoet. Både 0.8.0 og 0.9.0 blev bygget på en gammel kopi, så de samme fejl kom med igen. De er rettet her, men ikke i din gamle mappe:

- 3D-filtre med hentede modeller (briller, klovnehat og vaskebjørn) blev aldrig vist. Rettet i `getModel()` i `three-filters.js`.
- Vaskebjørnen var hvid, fordi serverens sikkerhedsregel spærrede for teksturerne. Rettet i `server.js`.
- Electron er opdateret fra 35.7.5 til 45.8.2 i `desktop/package.json`.
- Stream Deck-pluginet stod stadig som version 0.7.0.0. Det følger nu appens version.
- `start.bat`, `start.sh` og generatoren til Stream Deck-dashboards kender de nye filtre.

Har du lavet noget **efter** 0.9.0, så kopiér kun de filer over, du selv har ændret. Kør derefter `git diff`, og tjek, at du ikke fjerner rettelserne ovenfor.

## Hver gang du laver noget nyt

**1. Hent det nyeste, og lav en branch.** Giv den et navn, der siger, hvad du laver.

```
git checkout main
git pull
git checkout -b nye-filtre
```

**2. Ret koden** i de rigtige mapper:

| Mappe | Indhold |
|---|---|
| `server/` | Server, overlay, panel og filtre |
| `desktop/` | Windows-appen (Electron) |
| `extension/` | Det, der kører på Discord-siden. Bruges også af appen |
| `streamdeck/` | Stream Deck-plugin og dashboards |

Ret altid kilden, aldrig filerne i en installeret eller pakket app. Læs [PROJECT.md](PROJECT.md) først; den har de regler, der ikke må brydes. Bruger du en AI til at kode, så bed den læse `PROJECT.md`, før den går i gang.

**3. Test.** Alt skal være i orden, før du pusher.

```
cd server
npm run check
cd ..
```

Prøv også ændringen i appen: `cd desktop` og `npm start`. Luk en eventuel kørende udgave først, for begge bruger port 3030.

**4. Se, hvad du er ved at sende, og push.**

```
git status
git add .
git commit -m "Tilføj tre nye filtre"
git push -u origin nye-filtre
```

**5. Opret en pull request.** Åbn repoet på GitHub, og tryk **Compare & pull request**. Skriv kort, hvad der er nyt, og hvordan du har testet det. Vedhæft gerne et billede.

Skal noget rettes bagefter, så ret det i samme branch, og kør `git add .`, `git commit` og `git push` igen. Din pull request opdateres selv.

## Huskeliste

**Nyt eller ændret filter:** Filterlisten findes to steder og skal være ens. Kopiér `server/public/filters/catalog.js` til `streamdeck/dk.azuria.discordcam.sdPlugin/bin/catalog.js`, hæv `Version` i pluginets `manifest.json`, og pak pluginet fra projektets rodmappe:

```
npx @elgato/cli pack streamdeck/dk.azuria.discordcam.sdPlugin -o streamdeck -f
```

**Stream Deck-dashboards:** Ret `server/scripts/generate-streamdeck-profiles.js`, og kør `npm run deck:profiles` i `server`. Ret ikke de færdige `.streamDeckProfile`-filer.

**Ændret `rtc-sender.js`:** Den skal være ens i `server/public/` og `extension/`.

**Nye billeder, lyde eller 3D-modeller:** Brug kun noget, vi må dele videre. Læg licensen ved siden af filen, og skriv ophavspersonen på listen i [README](README.md#krediteringer).

**Skal ikke med op:** `node_modules`, `server/config.json`, `server/logs`, `desktop/dist` og `.exe`-filer. De første fire springer Git selv over. Loggen indeholder deltagernes navne, og skærmbilleder må ikke vise andre uden deres accept.

## Ny version af appen

Gør dette, når ændringerne er godkendt og ligger på `main`.

1. Hæv versionsnummeret i en branch, og få den godkendt som alt andet:

```
cd server
npm version 0.9.1 --no-git-tag-version
cd ../desktop
npm version 0.9.1 --no-git-tag-version
```

2. Hent `main` igen, og byg på Windows:

```
git checkout main
git pull
cd desktop
npm install
npm run build
```

3. Installationsfilen ligger i `desktop/dist`. Prøv den.
4. Gå til **Releases → Draft a new release** på GitHub. Lav tagget `v0.9.1` på `main`, vedhæft `.exe`-filen, og skriv, hvad der er nyt.

Byg altid fra `main`, så installationsfilen svarer til koden i repoet.

## Hvis noget driller

| Problem | Gør dette |
|---|---|
| `Permission denied` eller `403` ved push | Invitationen er ikke accepteret, eller Git er logget ind med en anden konto |
| Push til `main` afvises | Du står på `main`. Kør `git checkout -b mit-navn`, og push den branch i stedet |
| GitHub melder om konflikter | Kør `git pull origin main` i din branch, ret de markerede steder, og commit og push igen |
| `npm run check` melder, at `catalog.js` ikke er ens | Kopiér filen som beskrevet i huskelisten |
| Du er kommet til at rette direkte på `main` uden at committe | `git checkout -b mit-navn` tager ændringerne med over i en ny branch |

## Til AzuriaDK: kræv godkendelse

En inviteret bruger kan som standard pushe direkte til `main`. Vil du godkende alt først:

1. **Settings → Rules → Rulesets → New branch ruleset**. Sæt den til **Active**, og vælg default branch som mål.
2. Slå **Require a pull request before merging** til med **1** godkendelse. Behold **Block force pushes**.
3. Tilføj **Repository admin** under **Bypass list**. Ellers kan du ikke selv lægge noget på `main`, for GitHub lader dig ikke godkende dine egne pull requests.

Du godkender under **Pull requests → Files changed → Review changes → Approve** og trykker derefter **Merge pull request**.
