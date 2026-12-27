import { record, rows, string } from "./catalog";

export type BiographySource = "auto" | "tmdb" | "wikipedia" | "off";
export const wikipediaField = "Wikipedia URL";

export interface Article {
  language: string;
  title: string;
  url: string;
}
export interface Introduction {
  article: Article;
  text: string;
  license: string;
  licenseUrl: string;
}

export function articleLanguages(locale: string) {
  const language = locale.toLowerCase().split(/[-_]/)[0];

  return /^[a-z]{2,3}$/.test(language) && language !== "en" ? [language === "nb" ? "no" : language, "en"] : ["en"];
}

export function articles(sitelinks: unknown, languages: string[]): Article[] {
  return languages.flatMap((language) => {
    const title = string(record(record(sitelinks)[language + "wiki"]).title).trim();

    if (!title || !/^[a-z]{2,3}$/.test(language)) return [];
    const slug = encodeURIComponent(title.replace(/ /g, "_"));

    return [{ language, title, url: `https://${language}.wikipedia.org/wiki/${slug}` }];
  });
}

export function introductionUrl(article: Article) {
  const params = new URLSearchParams({
    action: "query",
    meta: "siteinfo",
    siprop: "rightsinfo",
    prop: "extracts|pageprops",
    ppprop: "disambiguation",
    exintro: "1",
    explaintext: "1",
    titles: article.title,
    format: "json",
    formatversion: "2",
  });

  return `https://${article.language}.wikipedia.org/w/api.php?${params.toString()}`;
}

export function introduction(article: Article, raw: unknown): Introduction | undefined {
  const data = record(record(raw).query);
  const page = rows(data.pages)[0];

  if (!page || page.ns !== 0 || "disambiguation" in record(page.pageprops)) return;
  const text = string(page.extract).trim();
  const licenseUrl = string(record(data.rightsinfo).url);
  const version = /^https:\/\/creativecommons\.org\/licenses\/by-sa\/(\d+\.\d+)\//.exec(licenseUrl)?.[1];

  if (!text || !version) return;

  return { article, text, licenseUrl, license: "CC BY-SA " + version };
}
