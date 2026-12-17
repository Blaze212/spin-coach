# Class editor

**Status:** Implemented - completed 2026-12-16 (PRs #2 and #3); awaiting human verify
**Owner:** Barton
**Linear:** BH-273
**Last updated:** 2026-12-16

## Objective

Let the rider change a saved class, or start an empty one, by choosing the songs: search the exported Spotify library, add, remove and reorder songs, and set each song's type. One button writes the spoken lines for what changed. A second button records the lines that have no recording yet. Both say when they are out of date.

## Non-goals

- Typing your own cue text, cadence or gear by hand.
- Suggesting songs, or matching songs to a tempo.
- Searching all of Spotify. Only the rider's own exported songs.
- Changing a class's flat road gear. Saved lines name exact gears, so a class keeps the one it was built with.
- Sharing classes, or editing on a phone.
- Deleting saved classes.

## Business rationale

Today the only ways to get a different class are to rebuild the whole thing at random or edit JSON by hand. One bad song means throwing away a class the rider likes.

## Decisions

The issue left two questions open. These are the defaults picked here. Both are cheap to change.

1. **Save over the original, or as a copy? Both, and copy is the main button.** An opened class saves as a copy unless the rider clicks **Save over the original**. A class can be hand-written and impossible to regenerate, so the safe choice is the default one. After a save, the editor is on the saved file.
2. **Regenerate everything, or only what changed? Only what changed.** New songs and songs whose type changed get new lines. Every other song keeps its own words. A **Rewrite every song** checkbox covers the rest.

## Architecture

Plain ES modules, no new dependencies, no new env vars, same as the rest of the app. Pure logic lives in its own files with tests. The page file only wires the DOM.

### Plan state (`public/edit.js`, pure)

A plan is `{ title, summary, baseGear, rows, changed }`. A row is `{ id, track, phase, nextId }`:

- `track`: the song as last written, with its targets and cues. A song just added has no `cues`.
- `phase`: the type the rider wants now. The picker offers the seven song types in `phases.js` (warm up, endurance, climb, tempo, sprints, recovery, cool down). Nothing forces the first song to be a warm up or the last a cool down.
- `nextId`: the id of the row that followed when this row's lines were last written, or `null` if it was last.

What is out of date is worked out from the rows, never stored separately:

- A row **needs lines** when it has no cues or `phase !== track.phase`. Changing the type back restores the original lines.
- A row **needs its ending rewritten** when its `nextId` is not the row after it now, or the row after it needs lines.

A new song goes in before a closing cool down, otherwise last. It starts as endurance, or a warm up if the class is empty.

Functions: `planFromRide`, `emptyPlan`, `addSong`, `removeSong`, `moveSong`, `setPhase`, `outOfDate`, `previewTrack`, `writeLines`, `rideFromPlan`. Each returns a new plan and never changes its input.

### Writing lines

`writeLines(plan, { intensity, all, written })` returns a plan with nothing out of date.

1. Rows that need lines (or every row, with `all`) get a new track. It comes from `written` (AI songs by row index) when there is a usable one, otherwise from the template for that type. `fallbackRide`'s per-song code moves into `templateTrack` so both use it.
2. Rows that need a new ending, and rows just rewritten, get their heads-up or goodbye from the existing `withHeadsUps` in `callouts.js`. It rewrites every song it's given, so it runs on the whole class and only those rows are copied back. Before that, a kept song loses the lines in its last 60 seconds that say "next" or "coming". A song that used to be last also loses its goodbye lines there ("great ride", "stretch"). Sprint calls, climb cues and the opening line always stay.
3. Every other row's track is left exactly as it was.
4. The summary is rewritten, because the old one describes the old songs.

### AI lines (`public/ai.js`, `public/ride.js`)

`writeSongs(tracks, indexes, opts, { apiKey, model })` sends the whole plan for context and asks for only the songs at `indexes`. `buildPrompt` takes an optional `plan: { phases, write }`: each song's line ends with its chosen type, the "assign a phase" and "first is a warm up" rules are replaced by "the rider chose the types, use them", and the model is told which song numbers to return. Songs that weren't asked for or came back with the wrong type are dropped first, because `normalizeRide` turns a missing song into an endurance song. What's left goes through `normalizeRide`, so AI lines get the same checks as a built ride, and only those songs are used. The AI's title and summary are ignored. A song with no usable AI version uses the template. The request and error handling shared with `generateRide` moves into one function.

The AI checkbox, key and model are the Ride page's own settings, read from the same localStorage keys.

### Song library

- Search runs in the browser (`public/songs.js`, pure): every word typed must match somewhere in the title, artist or album, ignoring case and accents. Title matches come first. It shows 20 at a time with the total, and a **Show more** button.
- `POST /api/library` writes `public/spin-coach-library.json`. The existing `.gitignore` line `spin-coach-library*.json` already covers it, and a test asserts that. The server keeps only `uri`, `name`, `artist`, `album`, `year` and `durationMs` for each song, and refuses a body with no valid Spotify songs.
- Three ways to fill it: **Export my library** on the Ride page also posts it; **Import library file** on the editor takes a file already downloaded; **Refresh from Spotify** on the editor reads it live when connected.

### Saving

- A new class or a copy uses the existing `POST /api/rides`.
- `POST /api/rides/update` with `{ file, ride }` replaces a class. Like rename, it only touches files named in `rides/index.json`, checks the ride with the same rules as a new save, and writes atomically. It returns `{ file, title, minutes }`.
- Saving is off while instructions are out of date, so a class with wrong callouts can't be saved. Templates are instant and free, so this never blocks for long. Leaving with unsaved changes asks first.
- If the Ride page's remembered ride is the class just replaced, the remembered copy is updated too. Otherwise the Ride page would reopen the old plan. For that, the Ride page now remembers which file a loaded class came from. Rides remembered before this have no file name and are left alone.
- Older class files don't say which flat road gear they were built with. The editor uses the rider's current one, the same as the Ride page does, says so on the page, and writes it into the file on save.

### Voice

**Record voice** posts only the lines with no entry in the voice manifest to the existing `/api/voice`, in the existing batches. The editor never records by itself. The Ride page still records missing lines when a class is loaded to ride, as it does today.

### Page

`public/editor.html` and `public/editor.js`, linked from every page's nav as **Edit**. The Ride page gets an **Edit** button beside **Load** that opens the chosen class (`editor.html?file=...`). The editor's **Ride this class** link opens the saved class on the Ride page. All song names are written with `textContent`, never HTML.

No ADR: the app has none, and the decisions are recorded here.

## PR list

### PR-1 🟢 Plan editing, partial line writing, library and update endpoints

- **Domain:** pure, backend
- **Scope:** `public/edit.js`, `public/songs.js`, `public/ride.js`, `public/ai.js`, `rides-store.mjs`, `library-store.mjs`, `server.mjs`, tests, this spec
- **Acceptance:** the unit tests below pass, and all existing tests pass unchanged
- **Est:** ~800 changed lines
- **Gate:** none

### PR-2 🟢 Editor page and Ride page links

- **Domain:** frontend
- **Scope:** `public/editor.html`, `public/editor.js`, small shared helpers, `public/app.js`, `public/index.html`, nav links, README
- **Acceptance:** the browser checks below pass on the simulated setup with ElevenLabs stubbed
- **Est:** ~700 changed lines
- **Gate:** none

## Edge cases and risk

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Reordering leaves a neighbour announcing the wrong song | H | H | Endings are out of date whenever the next row differs; tested on every saved class |
| Hand-written lines get rewritten | M | H | Only out-of-date rows change; a test compares every other track before and after |
| The same song twice in a row | M | M | The Ride page finds its place by song, so it can't tell them apart. A song already in the class can't be added again |
| A song too short for sprints or a full climb | M | L | The template code already handles both; tested at 30 seconds |
| AI returns the wrong song numbers or types, or fails | M | M | Wrong songs use templates. A failed call changes nothing and shows the error |
| The plan is edited while the AI is writing | M | M | Editing is off until the call finishes |
| Overwriting a good class by mistake | M | H | Copy is the default; overwriting needs its own button |
| Library file missing or huge | M | L | The page says how to get one; the 5 MB body limit already applies and a 1,300-song export is about 0.3 MB |
| A hand-written line early in a song mentions songs that are gone ("a staircase, a Tabata and a summit") | L | L | The app can't tell. The lines are listed under each song, and **Rewrite every song** replaces them |
| Review compares an overwritten class with rides of its old version | L | L | Review matches by title. Copies get a new title, so only overwriting does this |

## Acceptance criteria

- [ ] Typing part of a title, artist or album lists matches, 20 at a time, with the total.
- [ ] Add, remove, move and change-type each mark the right rows out of date, and only those.
- [ ] Changing a type and changing it back leaves the plan unchanged.
- [ ] After **Generate instructions**, every heads-up names the type of the song that follows it, the last song says goodbye, and no other song announces the end.
- [ ] Rows that weren't out of date are identical before and after, unless **Rewrite every song** is on.
- [ ] Generating sends nothing to `/api/voice`.
- [ ] **Record voice** sends only lines with no recording, and shows how many are left.
- [ ] `/api/rides/update` refuses files not in the index, path tricks, rides with no songs and non-Spotify songs, and leaves the old file intact when it refuses.
- [ ] `npm test` passes.

## Human verify

Setup: pull main, run `npm start`, open the Ride page in Chrome.

- [ ] On **Edit**, import `spin-coach-library.json` once. Searching an artist you know lists their songs.
- [ ] Open a class, change one song's type, click **Generate instructions**, then **Record voice**. The new lines play in the recorded voice on a ride.
- [ ] With AI ticked, the new lines sound like the coach, not like a template.
