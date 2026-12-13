# VOT Lingua

![VOT Lingua promo: The City Lights Up](media/VOT-Lingua-City.gif)

VOT Lingua turns subtitled video into language practice. Replay a line, check its meaning, or save it as a draft. The browser extension supports voice-over translation, Anki export, subtitle transfer to asbplayer, and grammar examples in Obsidian.

## Long recordings

In Chrome, choose **Translate → Local parts** to prepare the voice-over in sequence and resume after a browser restart. If prompted, supply a [parts manifest](src/longVideo/START.txt) with separate, accessible media files. For ordinary on-demand playback use the current part option. Saved parts are kept for up to seven days. Translation does not continue while the tab is closed.

## Build and install

Use Node.js 24 and npm. From the repository root, run `npm ci` and `npm run build:ext`. In Chrome or Edge, enable Developer mode and load `dist-ext/chrome` as an unpacked extension. Reload the video page. For a temporary Firefox installation, load `dist-ext/firefox/manifest.json` through `about:debugging`.

Run `npm run build:gm` for the userscript or `bun test` for the test suite. See the [Russian guide](GUIDE.md) for study features, setup and shortcuts.

VOT Lingua is based on [voice-over-translation](https://github.com/ilyhalight/voice-over-translation). See [LICENSE](LICENSE) for credits and license terms.

[Data and permissions](PRIVACY.md)
