# Who Is Streaming

Check streaming availability for movies and series and save the results as note properties.

## Demo

https://github.com/user-attachments/assets/ab89ea54-b529-49e0-aa6a-15a6ee7679ca

## Getting started

1. Create a note named after a movie or series.
2. Run the **Who Is Streaming: Search** command and select a result.

## Providers

**Automatic** selects the first configured provider in each row.

| Feature                   | Provider order                             |
| ------------------------- | ------------------------------------------ |
| Movie search and details  | TMDB, Movie of the Night, Wikidata         |
| Series search and details | TVmaze, TMDB, Movie of the Night, Wikidata |
| Movie posters             | TMDB, Movie of the Night                   |
| Discover movies and TV    | TMDB, Movie of the Night                   |
| Series posters            | TVmaze, TMDB, Movie of the Night           |
| Streaming availability    | Movie of the Night, TMDB                   |
| People and photographs    | TMDB, TVmaze                               |

Under **Refresh > Field sources**, choose a provider for each movie or series property. **Off** and missing results preserve existing values.

## Streaming availability

1. Under **Providers**, enter a [TMDB key or token](https://www.themoviedb.org/settings/api) or a [Movie of the Night key](https://developers.movieofthenight.com/).
2. Select a country under **Streaming availability** and choose **Streaming services**. Each provider and country has its own selection.

To filter by service, use the same provider for **Discover movies and TV** and **Streaming availability**.

Enable **Refresh > Field sources > Series fields > Season availability** to list services that offer only some seasons.

```yaml
Season availability:
  - Netflix (S1–S4, S7)
  - Prime Video (S5–S8)
```

## Movie cards

Use an empty `who-is-streaming-movie` block to show the current note’s movie or series. To show several titles, add one `note` line per wikilink or vault path.

````markdown
```who-is-streaming-movie
layout: poster
note: [[Alien (1979)]]
note: [[Aliens (1986)]]
note: [[Alien 3 (1992)]]
```
````

## Cast and directors

Run **Search people** to explore filmographies, browse connections and add movies or series to the collection.

Add a `who-is-streaming-people` block to a title note or template to display the cast and directors. Leave the block empty to use the defaults under **People**.

````markdown
```who-is-streaming-people
filmography: manual
biography: false
```
````

Filmography lists movies and series outside the collection. Set `filmography` to `manual` to load the filmography on request, `false` to hide it or `true` to load it automatically. Press **Ctrl+Space** inside the block to list options and values.

A block containing only `text` displays names without photographs.

Wikipedia biographies require **Wikidata**.

People with identical names may share collection titles and graph connections.

## Note templates

New title notes and the first refresh of an empty note use the [Knap template](docs/templates.md) set under **Notes > Note template**. Leave **Note template** unset to insert the People block. Later refreshes preserve body edits.

## Customization

[Customize Viewing stats](docs/styling.md) with a CSS snippet.

## Network requests

| Destination                                                                                   | Data sent                                                           | Purpose                                                                                 |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [Streaming Availability API](https://www.movieofthenight.com/about/api) by Movie of the Night | API key, title or TMDB ID, country, services and filters            | Search titles, check availability and load countries and genres.                        |
| Configured Jellyfin servers                                                                   | API key, item IDs and optional user ID                              | Read library titles, availability and watch history.                                    |
| [TVmaze](https://www.tvmaze.com/api)                                                          | Series titles, TVmaze, TVDB and IMDb IDs, person names and IDs      | Search series and people, load credits, episodes, profiles and images.                  |
| [Wikidata](https://www.wikidata.org/)                                                         | Search terms and title, person and entity IDs                       | Search titles, match IDs and load selected details.                                     |
| [Wikipedia](https://www.wikipedia.org/)                                                       | Article title and language                                          | Load a linked biography introduction and its license.                                   |
| Poster hosts                                                                                  | Image paths from title metadata                                     | Display posters or save them in the vault or plugin folder.                             |
| `api.themoviedb.org`                                                                          | TMDB API key or token, title, year, external IDs, person ID or name | Search, discover and identify titles, load availability, artwork, credits and profiles. |
| `image.tmdb.org`                                                                              | Image paths                                                         | Load posters, backdrops and headshots.                                                  |

**Search TMDB** opens a browser search for the selected name.

## Credits

Streaming availability from [Movie of the Night](https://www.movieofthenight.com/about/api) and [JustWatch](https://www.justwatch.com/). TV data from [TVmaze](https://www.tvmaze.com/) under [CC BY-SA](https://www.tvmaze.com/api#licensing).

