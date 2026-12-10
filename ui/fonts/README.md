# Fonts

The approved UI uses **Clash Display** (headings) and **General Sans** (body),
both from Fontshare under the ITF Free Font License — see the LICENSE files
below.

Real font files were not provided when this UI was built (web/app/globals.css
already declares `@font-face` rules pointing at `/fonts/ClashDisplay-Variable.woff2`
and `/fonts/GeneralSans-Variable.woff2`). Until real files land, the stack
falls back to `system-ui`/sans-serif, so the app still renders correctly.

To wire up the real fonts later:
1. Download the variable woff2 files from Fontshare (fontshare.com) or export
   them from the brand kit.
2. Drop them in `web/public/fonts/` using those exact filenames.
3. No CSS changes needed — globals.css already references those paths.
