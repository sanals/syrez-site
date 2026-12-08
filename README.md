# syrez.co.in

Served by GitHub Pages at https://syrez.co.in (the `CNAME` file).

- `christmas-tree/`: the assembly guide for the printed Christmas tree kit. It is a copy: the page is made in the
  parametric-models repo (`web/assembly/`). Refresh it with `sh update-christmas-tree.sh`, then commit and push.
  A visitor can open a print file (.3mf); it is read in their browser and never uploaded.

## Visit counting (Google Analytics 4)

Property `G-DNH44KZGZ9`. The tag lives in `ga-tag.html`; `update-christmas-tree.sh` puts it after `<meta charset>`
in `index.html` and `christmas-tree/index.html` (the source page in parametric-models has no tag, so it sends
nothing there). Page views, scrolls and outbound clicks come from GA's enhanced measurement. The guide's own events
(`track()` in `guide.js`, a no-op without the tag):

- `kit_file_open`: `result` ok or the reader's error code (notzip, not3mf, big, browser, noassemble, unreadable),
  `pieces`, `plates`. No file name is sent.
- `select_content`: `content_type` tab, `content_id` plates / pieces / build / compare, on a tab click; `content_type`
  compare_view, `content_id` all / have / print, on the Compare tab's switch.
- `build_complete`: the last build step reached, once per model shown; `pieces`.
- `kit_compare`: a second file (a tree printed before) compared with the one shown; `result` as `kit_file_open`,
  `pieces` the tree takes, `printed` of them already in the other files, `files` how many printed trees are open. No file name is sent.
- `kit_topup`: the print file of what is left written; `result` ok, other_tree or a reader's error code, `pieces`,
  `plates` in it. No file name is sent.

Check: GA, Reports, Realtime (within a minute); standard reports take about a day.
