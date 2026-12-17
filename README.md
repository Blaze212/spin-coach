# Spin Coach (prototype)

Builds a spin class from a playlist, one segment per song, and speaks timed coaching cues over the music. The music is turned down while the coach talks.

```bash
npm start   # http://127.0.0.1:8888
npm test
```

No dependencies. Plain ES modules in `public/`, served by `server.mjs`.

## Modes

- **Demo beat**: six fake songs and a synthetic kick drum at each song's target cadence. You don't need any accounts. Use 4x or 10x speed to hear a whole class quickly.
- **Spotify**: plays your playlist in the browser through the Web Playback SDK.
  1. Create an app at developer.spotify.com/dashboard and tick **Web API** and **Web Playback SDK**.
  2. Add `http://127.0.0.1:8888/callback` as a redirect URI. Spotify no longer accepts `localhost`.
  3. Put the client ID in a `.env` file (`cp .env.example .env`, then fill in `SPOTIFY_CLIENT_ID`) and restart `npm start`, or paste it into the page. You need Spotify Premium.
  4. Only playlists you own or collaborate on are listed. Since the February 2026 API change, Spotify blocks reading the tracks of playlists you only follow.

**Build ride** shuffles your Spotify playlist, then goes down the shuffled list adding songs until the ride is as close to the chosen length as it can get. A song that would take the ride further from the length is skipped, and the next one is tried, so one long song can't end the ride early. Each build gives a different mix. **Whole playlist** plays every song in a random order. Demo beat always plays its six songs in order, and a saved class always keeps its song order.

## Gears

Built for a Keiser M3i (gears 1–24). You set a flat road gear, usually 8–12, and every target is counted from it: recovery is −1 to −3, sprints +2 to +4, hills +5 to +8, and steep climbs bump one gear at a time toward 24. The offsets live in `public/knowledge/activities.json`; `public/gears.js` turns them into real gears.

## Bike

**Connect Keiser** reads the M3i's Bluetooth broadcast (cadence, gear, power, heart rate) in Chrome on a laptop. You need Chrome's "Experimental Web Platform features" flag turned on (`chrome://flags`) so the page can read the broadcast. The page shows your numbers next to the targets. If your gear or cadence stays off target for 8 seconds, the coach says so ("Too light for this one. Find gear 15."): never in the first 12 seconds of a song, and at most once every 25 seconds. Chrome stops listening when its window loses focus, and on a Mac it sometimes stops after a few seconds anyway. So the page checks every second and restarts listening when it needs to, never more than one restart at a time:

- If Chrome has stopped listening, it restarts within a second.
- If Chrome says it's still listening but nothing has come in, it depends on what the bike last said. If you were pedalling (any cadence or power), it restarts after 4 seconds of quiet and keeps trying about every 5 seconds until readings come back. If the bike was idle (cadence and power both 0), or nothing has come in since you connected, it waits 6 seconds, then twice as long each time it stays quiet (12, 24, then every 30 seconds). That wait starts over at 6 seconds once a reading comes in, and when a ride starts or resumes.
- When the window comes back into focus, or you click the page, it restarts only if nothing has come in for the last 3 seconds.

Keep the Chrome window in front during a ride. The ride also records each time the signal dropped: any time more than 3 seconds pass between two bike readings while the ride is playing. Each drop saves when it started in the ride, how many seconds passed until the next reading, and what restarted listening during it (`quiet`, `stopped`, `focus` or `click`), or `gap` if nothing did. These don't count: anything before the first reading after you press Start or Resume, a gap that starts while the ride is paused, and a gap after a reading with cadence and power both 0, because that's you stopping, not the signal. A drop still open when the ride finishes ends at the finish. A ride keeps its first 300 drops and just counts any after that. Review shows "Signal dropped N times, X s lost" under the ride title when there were any.

The page remembers the last bike you picked and connects to it again by itself when the page loads, so you don't have to use the picker every time. **Use a different bike** forgets it and opens the picker. For Chrome to remember the bike after a restart, also turn on "Use the new permissions backend for Web Bluetooth" in `chrome://flags`. Without it you'll see the picker again after each restart. **Simulated bike** fakes a rider for testing without the bike. The byte layout follows Keiser's M Series Direct docs (dev.keiser.com/mseries/direct).

### Raw signal log

While the Keiser is connected, every Bluetooth broadcast the page hears is written to `public/history/signal/<start time>.csv`: the time, signal strength, raw bytes, the cadence, power and gear read from them, and any packet it couldn't read. Listener restarts, window focus changes, heart rate readings, coach lines and the ride's start and finish go in the same file, so gaps can be lined up with what else was going on. Rows are sent to the local server every 5 seconds. The folder is gitignored.

## Heart rate

The Keiser's own broadcast usually has no heart rate. **Connect heart rate** in the Bike card connects to anything that sends standard Bluetooth heart rate: a Garmin watch with Broadcast Heart Rate turned on, or a chest strap. It runs alongside the bike. When both send heart rate, the watch or strap wins. The Heart rate tile says in small text where the number comes from ("Garmin", the strap's name, "bike" or "simulated"). The tile keeps showing the last heart rate for up to 10 seconds after a monitor goes quiet. The line under the buttons shows the live number too, or says when a monitor is connected but not sending. The ride readings saved each second are stricter: they take the watch or strap's heart rate if it sent one in the last 3 seconds, otherwise the bike's if it did, otherwise none. Readings are only saved while the bike is sending.

To broadcast from a Garmin, go to Settings > Sensors & Accessories > Wrist Heart Rate > Broadcast Heart Rate. Many models also have a heart rate broadcast control you can add to the controls menu. The exact menu varies by model. Start the broadcast before you click Connect heart rate, and keep the watch near the laptop.

The page remembers the monitor you picked and tries once to connect to it when the page loads (this needs the same "Use the new permissions backend for Web Bluetooth" flag as the bike). If the watch isn't broadcasting yet at that moment, turn the broadcast on and click **Connect heart rate**. Once connected, if the watch drops out mid-ride, the page keeps trying to reconnect: after 1 second, then 2, 4, 8 and 16, and then every 30 seconds until it's back. **Disconnect heart rate** stops it. **Simulated HR** fakes a heart rate that climbs with the target gear and cadence and drifts back down between efforts, for testing without a watch.

## Ride screen

Pressing Start hides the setup column so the ride screen fills the window. **Show setup** brings it back. From top to bottom:

- A class bar with one block per song, colored by ride type (easy, flat/tempo, climb, intervals, sprint). Each block's height is the song's top gear.
- The current song with its progress, what the coach just said, and the next cue with a countdown.
- A countdown panel. In a sprint song it counts down each sprint and each recovery (in a Tabata, each work and rest period). In a song where the coach calls gear changes (a staircase, for example), it counts down to the next change and shows the steps. Otherwise it shows the time left in the song.
- A cadence dial with the target band, your gear next to the target gear, and a power gauge split into 7 zones based on your FTP. On a climb, the gear card also says whether to be **Seated** or **Standing** right now.
- Power and cadence for the last 5 minutes, plus heart rate and total work in kJ. When the last 5 minutes have heart rate, the graph adds a pink heart rate line (60 bpm at the bottom, your max heart rate at the top) and a "— heart rate" legend entry. While a heart rate is coming in, a bar beside the graph shows it in five zones as a percent of your max heart rate: Z1 50–60%, Z2 60–70%, Z3 70–80%, Z4 80–90%, Z5 90–100% (below 50% counts as Z1). The current zone is lit and the Heart rate tile names it. The zone colors run grey, blue, green, orange, red, the same colors the power gauge uses for easy through all-out.

The target gear comes from the cues. "Flat road plus six", "gear 16", "bump", "add two" and "drop three" all move it. Heads-ups that mention "next" are skipped, and so is everything after the first sprint starts on an interval song. Set your FTP in the Bike card; it defaults to 200 W. Set your max heart rate there too (100–230 bpm); until you do, the zones use 185 and the card says "Set your max heart rate for accurate zones."

## Review

While the bike is connected, the ride saves one reading per second. When the last song ends, or when you press **Finish ride**, the ride is saved to this browser and the Review page opens. Review shows the whole class with your gear, power or cadence drawn over the targets, your totals, time in each power zone, a Heart rate chart tab and time in each heart rate zone (only for rides with heart rate), how often you were on target, how often the bike signal dropped, a coach note, and a song-by-song table. It also compares your total work with the last time you rode the same class. The last 10 rides are kept in localStorage, and every finished ride is also written to `public/history/<id>.json` (listed in `public/history/index.json`) by the local server, so clearing the browser or switching browsers doesn't lose it. Review lists rides from both places, newest first, each ride once. Each time the Ride or Review page loads, any ride still only in this browser is copied into a file, so rides from before files existed are kept too. Nothing is removed from the browser, and a ride that can't be copied because the server is unreachable is tried again on the next load. If the server refuses a ride, Review names it at the top ("Couldn't save to file: Mixed ride, Dec 14. It's only in this browser.") so it doesn't drop out of the last 10 unnoticed. If the file can't be written, the ride is still saved in the browser and Review still opens.

## Recorded voice (ElevenLabs)

`npm run voice -- --list-voices` lists the voices on your account. `VOICE_ID=<id> npm run voice` records every cue in the saved rides once and saves the MP3s to `public/voice/`, with `manifest.json` mapping each line of text to its file. It only records lines it hasn't recorded yet, so re-running it is cheap. Both need `ELEVENLABS_API_KEY` set, either in your shell or in `.env`. The default model is `eleven_multilingual_v2`; set `MODEL=eleven_flash_v2_5` for about half the cost. The app plays a recording whenever one exists and falls back to the browser voice for anything else, such as live bike nudges.

## Intervals

A track in a ride file can carry `"intervals": { "startSec": 15, "workSec": 20, "restSec": 10, "rounds": 8 }`. The Ride page then shows a countdown with the round number, and beeps at each change plus a 3-2-1 before every work period. The song's cadence and gear are the targets during work only. Before the first round and after the last, the targets drop to recovery: any cadence from 60 to 95 at flat road −3 to −1. Between rounds the cadence target is 60–95 too. In recovery, and in recovery songs, the coach only speaks up if the gear is too heavy. When the rest is 20 seconds or more, the countdown says Sprint/Recover and the gear target drops to recovery as well. Shorter rests, like a Tabata's 10 seconds, say Work/Rest and keep the gear. The dial, the gear target, the bike nudges and Review all follow the switch. Nudges start their 8 seconds over at each switch and stay quiet in the last 5 seconds of a period. A sprint song saved without intervals keeps one target for the whole song.

## Sprints and tempo

A template sprint song is a set of short efforts at 100–115 RPM in flat road +2 to +4, with easy spinning between: 20 seconds on and 60 off at easy, 20 on and 40 off at moderate, 30 on and 45 off at hard. The set sits in the middle of the song, and the last sprint ends at least 30 seconds before the song does. The coach says "Go!" at each sprint and "Recover" at each recovery. A tempo song holds 95–105 RPM in flat road +1 to +3 for the whole song. The Intervals and Mixed styles use both.

## Climbs

A template climb switches between the saddle and standing: seated at flat road +5, bump one still seated, bump one and stand, sit with the gear on, then a last bump standing to the end of the song. Each switch has its own cue. The song's cadence range is the seated cadence at the starting gear. The target drops 2 RPM for every gear above where the song started, and another 5 RPM while standing, but never below 50 RPM. At a moderate intensity that's 60–75 at the start and 50–65 standing at the top. The dial, the Seated/Standing label, the bike nudges, the simulated bike and Review's cadence grading all use the target for that moment. A climb saved before this, like the Saturday class, has no standing sections and keeps one cadence range for the whole song.

Every ride you build from Spotify is saved to `public/rides/` as soon as it's built, with its songs, targets and cues, and shows at the top of **Ride a saved class**. Its name starts as the ride's title plus the date and time; change it and click **Rename**. It keeps the flat road gear it was built with, because the coach's lines name exact gears; build a new ride after changing yours. If the save fails, the button says **Save class** so you can try again. Demo beat rides aren't saved. The page also opens the last ride you had open after a refresh. Recorded lines are kept in `public/voice/`, so loading a saved ride doesn't record them again.

## Edit

The **Edit** page changes a saved class, or builds one from nothing, out of your own songs. Open it from the nav, or pick a class on the Ride page and click **Edit**.

1. **Get your songs in once.** Click **Import library file** and pick the `spin-coach-library.json` that **Export my library** downloads, or click **Refresh from Spotify** if you're connected. **Export my library** now fills it in too. The songs are kept in `public/spin-coach-library.json`, which is gitignored.
2. **Change the songs.** Search by title, artist or album; Enter adds the first match. A new song goes in before the cool down. Drag a song or use the arrows to move it, and pick its type from the list. A song can only be in a class once.
3. **Generate instructions** writes lines only for what changed: new songs, songs with a new type, and the "next up" line of any song whose next song is different. Everything else keeps its own words. Tick **Rewrite every song** to replace them all. With **Write with AI** ticked it uses the model and key from the Ride page; otherwise it uses the templates. It never records anything.
4. **Record voice** records only the lines that have no recording yet. Loading a class on the Ride page still records any that are missing, as before.
5. **Save as a copy**, or **Save over the original**. You can't save while the instructions are out of date, so a saved class never calls the wrong next song.

A class keeps the flat road gear it was built with. Older classes don't say which one that was, so the editor uses yours, tells you, and writes it into the file when you save.

## Cues

`public/coach-voice.md` is the coach's voice guide: how a spin instructor opens a song, calls a gear change, warns you what's next and pulls you back when you fall off the target. The AI gets the whole file with every build, so edit it there. The template cues in `public/ride.js` and the bike nudges in `public/nudges.js` are written to match it by hand, and `test/coach-voice.test.js` checks the basics.

- **Templates** (default): a rule-based class plan built from your chosen style and intensity.
- **AI**: tick "Write cues with AI". Put `OPENROUTER_API_KEY` in `.env` and the server makes the call, so the key never reaches the browser; or paste a key into the page, which keeps it in this browser's localStorage. The default model is `openai/gpt-6-luna`; `deepseek/deepseek-v4.1-flash-1017` is about half the price. The model gets the track names and lengths and returns a phase, cadence, gear range and 2 to 5 cues for each song, plus an intervals block for each sprint song and the standing sections of each climb, using JSON schema output. Intervals are kept only on sprint songs with 15–60 second sprints and at least 10 seconds of rest, and rounds are cut so the last sprint ends inside the song. A sprint song with no usable intervals gets the template set for the chosen intensity. The app, not the AI, writes every line that depends on the plan (`public/callouts.js`): the heads-up before each song with its gear change, each sprint's "Go" and "Recover" with the gear change, and the goodbye. It also checks the AI's stand and sit cues against the standing sections, fixes the wrong ones and adds any that are missing. Hand-written classes keep their own cues. On interval songs, a cue at the start of a sprint is never dropped for a cue just before it. Standing sections are kept only on climbs; sections shorter than 10 seconds, overlapping or outside the song are dropped, and an AI climb with no usable sections is a seated climb.

## Files

- `public/callouts.js`: the spoken lines that come from the plan (heads-ups, sprint calls, stand/sit checks).
- `public/phases.js`: the song types and their opening lines.
- `public/ride.js`: the ride plan, templates, prompt, validation and cue timing. Pure functions, covered by `test/`.
- `public/ai.js`: the OpenRouter calls, for a whole ride or just the songs that changed.
- `public/edit.js`: the class editor's plan: what each edit does, what it makes out of date, and writing lines for only that. Pure functions.
- `public/songs.js`: searching your exported songs.
- `public/editor.html` and `public/editor.js`: the Edit page.
- `public/spotify.js`: PKCE login, playlist reading and the Web Playback SDK player.
- `public/coach.js`: speech, plus the demo and Spotify transports (start, pause, next, state, volume).
- `public/app.js`: UI wiring and the 250 ms loop that fires cues.
- `public/targets.js`: ride types, and the target gear at each moment of a song, read from the cues.
- `public/metrics.js`: power zones, dial geometry and the ride summary used by Review.
- `public/dials.js`: SVG for the dials, the 5-minute graph and the Review chart.
- `public/heartrate.js`: the Bluetooth heart rate monitor (parsing, reconnecting, simulated HR), and which heart rate to show and save.
- `public/history.js`: saving finished rides to localStorage, and merging them with the ride files for Review.
- `public/signal.js` and `signal-store.mjs`: the raw Bluetooth log.
- `library-store.mjs`: writing your exported songs to `public/spin-coach-library.json`.
- `rides-store.mjs`: writing and replacing saved classes to `public/rides/` and finished rides to `public/history/`.
- `public/review.html` and `public/review.js`: the Review page.
