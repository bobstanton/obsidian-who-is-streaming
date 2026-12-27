# Style the Viewing stats view

Set these variables on `.who-is-streaming-stats` in a [CSS snippet](https://help.obsidian.md/snippets).

| Variable                | What it controls                                     | Default                  |
| ----------------------- | ---------------------------------------------------- | ------------------------ |
| `--stats-accent`        | Color of bars, columns and the busiest calendar days | Theme accent color       |
| `--stats-accent-hover`  | Color of a bar or column under the pointer           | Theme accent hover color |
| `--stats-empty`         | Color of a calendar day with no watches              | Theme border color       |
| `--stats-gap`           | Space between tiles and between panels               | `12px`                   |
| `--stats-panel-padding` | Padding inside tiles and panels                      | `12px 14px`              |
| `--stats-panel-radius`  | Corner rounding of tiles and panels                  | Theme medium radius      |
| `--stats-bar-height`    | Thickness of horizontal bars                         | `10px`                   |
| `--stats-bar-radius`    | Rounding of bar and column ends                      | `4px`                    |
| `--stats-column-height` | Height of the column charts                          | `170px`                  |
| `--stats-cell-size`     | Size of one day in the activity calendar             | `11px`                   |
| `--stats-cell-gap`      | Space between calendar days                          | `2px`                    |

Target individual elements with these attributes.

| Attribute      | On                | Values                                                                                                 |
| -------------- | ----------------- | ------------------------------------------------------------------------------------------------------ |
| `data-panel`   | Each panel        | `matches`, `timeline`, `activity`, `genres`, `cast`, `directors`, `decades`, `ratings`, `availability` |
| `data-tile`    | Each summary tile | `titles`, `watched`, `watches`, `hours`, `streak`, `busy-days`, `average-rating`                       |
| `data-measure` | The view          | `titles`, `watches`, `hours`                                                                           |
| `data-period`  | The view          | `all`, `this-year`, `last-year`, `last-12-months`, `custom`                                            |
| `data-scope`   | The view          | `watched`, `all`                                                                                       |

```css
/* Green charts, with larger calendar days. */
.who-is-streaming-stats {
  --stats-accent: #2e8b57;
  --stats-accent-hover: #1f6f43;
  --stats-cell-size: 15px;
}

/* Give one panel its own colour, and hide another. */
.who-is-streaming-stats [data-panel="genres"] {
  --stats-accent: #c0392b;
}

.who-is-streaming-stats [data-panel="cast"] {
  display: none;
}
```
