# Settings regression fixture

Run `npm run fixture:settings` after `npm ci`. Open the generated `.smoke/settings/index.html` in a temporary browser profile. Use `?lang=ru`, `?lang=en&about=1` or `?lang=ru&lingua=1` to inspect different states. Try 320, 360 and 680 CSS pixels.

The fixture uses the real SettingsView, shadow styles and controls with synthetic account, storage and locale data. It does not need a video or an authenticated account. The checks run automatically. Inspect `document.querySelector("#result").dataset.status` for `passed` and the same element's textContent for details.
