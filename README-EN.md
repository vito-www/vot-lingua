# VOT Lingua

> One day, you’ll turn off the translation and realize you can still follow along.

Learn a language right from a video with VOT Lingua: turn on subtitles or a translated voice-over, replay a line, and save it with a timestamp. Export a flashcard to Anki or add the example to a grammar note in Obsidian.

**[Download for Chrome / Edge (ZIP)](https://github.com/vito-www/vot-lingua/releases/latest/download/vot-extension-chrome.zip)** · [All release files](https://github.com/vito-www/vot-lingua/releases/latest) · [Русский](README.md)

## Quick start: Chrome and Edge

1. Download and unpack the ZIP into a folder you can keep.
2. Open `chrome://extensions` or `edge://extensions` and enable Developer mode.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Reload the video tab, choose subtitles in the VOT menu, and open the study panel to replay your first line.

Node.js is only needed to build from source. To update, unpack the new version into the same folder and reload the extension from the extensions page instead of removing it.

![VOT Lingua promo: The City Lights Up](media/VOT-Lingua-City.gif)

## Language support

- **Subtitles and flashcards.** You are not limited to English. For example, choose the French subtitle track when the video has one. Replay a line, save it with a timestamp, or export it to Anki when AnkiConnect is set up.
- **Translation and AI.** Available language pairs for voice-over depend on the translation service. AI explanations require a configured provider, and their quality depends on the model and language.
- **English only for now.** Automatic grammar-pattern hints and the listening exercise that asks you to reconstruct a line.

If you find VOT Lingua useful, I plan to bring the exercises and grammar hints to more languages. [Tell me in Issues](https://github.com/vito-www/vot-lingua/issues) which language you would like to see first.

[See the Russian guide for details](GUIDE.md)

## Long recordings

In Chrome, choose **Translate → Local parts** to prepare the voice-over in sequence and resume after a browser restart. If prompted, supply a [parts manifest](src/longVideo/START.txt) with separate, accessible media files. For ordinary on-demand playback use the current part option. Saved parts are kept for up to seven days. Translation does not continue while the tab is closed.

## Build and install

Use Node.js 24 and npm. From the repository root, run `npm ci` and `npm run build:ext`. In Chrome or Edge, enable Developer mode and load `dist-ext/chrome` as an unpacked extension. Reload the video page. For a temporary Firefox installation, load `dist-ext/firefox/manifest.json` through `about:debugging`.

Run `npm run build:gm` for the userscript or `bun test` for the test suite. See the [Russian guide](GUIDE.md) for study features, setup and shortcuts.

VOT Lingua is based on [voice-over-translation](https://github.com/ilyhalight/voice-over-translation). See [LICENSE](LICENSE) for credits and license terms.

[Data and permissions](PRIVACY.md)
