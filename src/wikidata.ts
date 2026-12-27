import { positive, record, rows, string, unique, type Data, type Title } from "./catalog";
import { NOTE_NAME_FIELD } from "./fields";
import { numericId, type Identity, type TitleType } from "./titleId";

export const wikiRelationships = {
  Cast: "P161",
  Directors: "P57",
  Genres: "P136",
  Awards: "P166",
  "Country of origin": "P495",
  "Original language": "P364",
  "Production companies": "P272",
};

export function english(labels: unknown) {
  const names = record(labels);

  return string(record(names.en).value) || string(record(names.mul).value);
}

export function wikiEntity(qid: string, raw: unknown) {
  const entity = record(raw);

  if (!/^Q\d+$/.test(qid) || !entity.claims) return;
  const values = (key: string) =>
    rows(record(entity.claims)[key])
      .filter((c) => c.rank !== "deprecated")
      .map((c) => record(record(c.mainsnak).datavalue).value);

  return { qid, values, sitelinks: entity.sitelinks, name: english(entity.labels), description: english(entity.descriptions) };
}

type Entity = NonNullable<ReturnType<typeof wikiEntity>>;

function external(entity: Entity, key: string) {
  const ids = unique(entity.values(key).map(string));

  return ids.length === 1 ? ids[0] : undefined;
}

export function wikiIdentity(entity: Entity, type: TitleType): Identity {
  const imdb = external(entity, "P345");

  return {
    type,
    wikiId: entity.qid,
    tmdbId: positive(external(entity, type === "movie" ? "P4947" : "P4983")),
    tvdbId: type === "series" ? numericId(external(entity, "P4835")) : undefined,
    mazeId: type === "series" ? positive(external(entity, "P8600")) : undefined,
    imdbId: imdb && /^tt\d+$/.test(imdb) ? imdb : undefined,
  };
}

export function wikiType(entity: Entity): TitleType | undefined {
  const classes = entity.values("P31").map((value) => string(record(value).id));

  if (classes.some((id) => ["Q5398426", "Q1259759"].includes(id))) return "series";
  if (classes.some((id) => ["Q11424", "Q202866", "Q24862"].includes(id))) return "movie";
  const film = !!positive(external(entity, "P4947"));
  const series = !!(positive(external(entity, "P4983")) || positive(external(entity, "P8600")));

  if (film !== series) return film ? "movie" : "series";
}

function firstYear(entity: Entity, key: string) {
  const years = entity
    .values(key)
    .map(record)
    .flatMap((date) => {
      const match = /^\+(\d{4})-/.exec(string(date.time));

      return match && Number(date.precision) >= 9 ? [Number(match[1])] : [];
    });

  return years.length ? Math.min(...years) : undefined;
}

function amount(entity: Entity, key: string, unit: string) {
  const values = entity
    .values(key)
    .map(record)
    .filter((v) => string(v.unit).split("/").pop() === unit);

  return values.length === 1 ? positive(Math.round(Number(values[0].amount))) : undefined;
}

export function wikiFields(entity: Entity, type: TitleType): Data {
  const series = type === "series";

  return {
    [NOTE_NAME_FIELD]: entity.name,
    Year: (series && firstYear(entity, "P580")) || firstYear(entity, "P577"),
    Runtime: amount(entity, "P2047", "Q7727"),
    ...(series
      ? { Seasons: amount(entity, "P2437", "1"), Episodes: amount(entity, "P1113", "1"), lastAirYear: firstYear(entity, "P582") }
      : {}),
  };
}

export function wikiResult(qid: string, raw: unknown, filter?: TitleType): Title | undefined {
  const entity = wikiEntity(qid, raw);

  if (!entity?.name) return;
  const type = wikiType(entity);

  if (!type || (filter && type !== filter)) return;
  const fields = wikiFields(entity, type);

  return {
    ...wikiIdentity(entity, type),
    source: "wikidata",
    title: entity.name,
    year: positive(fields.Year),
    end: positive(fields.lastAirYear),
    fields: { ...fields, Overview: entity.description },
  };
}
