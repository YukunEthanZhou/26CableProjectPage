# Rod Simulation and Cable Manipulation

Research demonstration videos from an ongoing simulation and robotics project at UCLA.

Live page: https://yukunethanzhou.github.io/26CableProjectPage/

Static site, served by GitHub Pages from the `gh-pages` branch: one page per section sharing `site.css` /
`site.js`, plus `images/` and `videos/`. `index.html` = Home (news, then the project Overview); Real2Sim › `gs-enhancement.html`,
`perception.html` and `parameter-identification.html`; `simulator.html`; `sim.html` › `post-wrap.html`; `sim2real.html`. `gs-optimization.html` only redirects old links.
The section menu is repeated in every page - change all copies.

Every commit adds one short dated entry (newest first) to the news list on `index.html`. Only the newest five
show until a reader clicks Expand; the older ones hide by themselves.

Local edit mode: `python edit/server.py`, then open http://127.0.0.1:8766/. The pages carry an "编辑" button
there: headings, paragraphs, list items, table cells, captions and `<details>` summaries become editable in
place (the section menu does not), and "保存" (Ctrl+S) writes the changed elements back into the HTML file.
Text only: new rows, entries or images still go into the HTML by hand. Nothing is committed or pushed. The
published pages never load `edit/edit.js`; the server adds it to the pages it serves.
