# Note templates

Set **Settings > Who Is Streaming > Notes > Note template** to a [Knap](https://knap.md/) file in the vault. Select a `.knap.md`, `.knap` or `.md` file, or enter a wikilink such as `[[Templates/Title.knap]]`.

Leave the setting blank to insert the People block. A selected template can leave the body empty. A missing or invalid file triggers a notice and leaves the body blank. Include the block in the template to display cast and directors alongside other content.

~~~knap
---
status: planned
tags: [screening]
---
# {{ title | escape_md }}

{% if overview %}{{ overview | escape_text }}{% endif %}

```who-is-streaming-people
```
~~~

New title notes and the first refresh of an empty note use the template. Existing body text takes precedence. Later refreshes preserve body edits, including removal of the People block.

Template frontmatter supplies defaults. Existing and generated properties take precedence. The lists `tags`, `aliases` and `cssclasses` merge without duplicates.

| Variable                                                     | Value                                                     |
| ------------------------------------------------------------ | --------------------------------------------------------- |
| `title`, `type`, `year`                                      | Title, `movie` or `series`, and release or first air year |
| `name`, `path`, `date`                                       | Note name without extension, vault path and ISO timestamp |
| `kind`                                                       | `streaming`, `jellyfin` or `letterboxd`                   |
| `properties`, `tags`                                         | Properties before template defaults and the current tags  |
| `cast`, `directors`, `watchedDates`                          | Property values under camel-case names                    |
| `overview`, `genres`, `runtime`, `rating`, `tmdb`, `tmdb_id` | Title details when available                              |
| `firstAirYear`, `lastAirYear`, `seasons`, `episodes`         | Series details when available                             |
