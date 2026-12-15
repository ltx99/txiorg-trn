# Texas Rainbow News subscriptions

Sign-up and payment page for the Texas Rainbow News.

- **Front end:** static HTML, CSS and JavaScript with no build step, served by GitHub Pages.
- **Backend:** a Google Apps Script web app (`apps-script/Code.gs`) attached to a private Google Sheet.
- **Payments:** Zeffy or check.

```
index.html, thank-you.html, 404.html
config.js            public site settings
assets/              styles and script
apps-script/Code.gs  backend, pasted into Apps Script
bump-version.sh      run before committing so browsers load the new files
```

## Configuration

`config.js` holds public settings only: the web app URL, price, the Zeffy form link and display text.

Everything private goes in the Apps Script project's **Script properties**. That includes email addresses, the check mailing address, API keys and the sheet ID. The comment at the top of `Code.gs` lists each property.

Leave `endpoint` in `config.js` empty to preview the site in demo mode. Nothing is saved in that mode. To test locally, run `python3 -m http.server` and open http://localhost:8000.

## Data

Subscriber information is stored only in the Google Sheet. The web app accepts new sign-ups but never returns subscriber data. Keep the sheet's sharing set to Restricted.

Don't commit personal information to this repo: names, email addresses, mailing addresses or keys.
