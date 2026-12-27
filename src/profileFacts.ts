function occupationLabel(value: string) {
  const label = value.trim();

  if (
    /^(?:(?:film|television|tv|stage|theatre|theater|voice|screen|movie|character|child|adult|video game|musical theatre) )*(actor|actress)$/i.test(
      label,
    )
  )
    return "Actor";
  if (/^(.* )?model$/i.test(label)) return "Model";

  if (/^(?:(?:film|television|tv|theatre|theater|stage|movie) )?(director|producer|editor)$/i.test(label)) {
    const role = label.split(" ").pop()!.toLowerCase();

    return role[0].toUpperCase() + role.slice(1);
  }

  if (/^(screenwriter|screenplay writer|scriptwriter)$/i.test(label)) return "Screenwriter";

  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function profileOccupations(values: string[] = [], department = "", director = false) {
  const labels = new Set(values.map(occupationLabel).filter(Boolean));

  if (!labels.size) {
    const key = department.trim().toLowerCase();

    if (!key || key === "acting") return "";

    return department.trim();
  }

  const primary = director ? "Director" : "Actor";
  const ordered = [...labels];

  if (labels.has(primary)) {
    ordered.splice(ordered.indexOf(primary), 1);
    ordered.unshift(primary);
  }

  return ordered.slice(0, 3).join(" · ");
}

function fullDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const date = new Date(value + "T00:00:00Z");

  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date;
}

export function profileDates(birth = "", place = "", death = "", locale?: string, today = new Date()) {
  const formatter = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  const start = fullDate(birth);
  const end = fullDate(death);
  const born = start ? formatter.format(start) : birth;
  const died = end ? formatter.format(end) : death;
  const lines: string[] = [];

  if (born) lines.push("Born " + [born, place].filter(Boolean).join(" in "));
  else if (place) lines.push("Born in " + place);
  if (died) lines.push("Died " + died);

  if (start && (!death || end)) {
    const year = end ? end.getUTCFullYear() : today.getFullYear();
    const month = end ? end.getUTCMonth() : today.getMonth();
    const day = end ? end.getUTCDate() : today.getDate();
    const beforeBirthday = month < start.getUTCMonth() || (month === start.getUTCMonth() && day < start.getUTCDate());
    const age = year - start.getUTCFullYear() - Number(beforeBirthday);

    if (age >= 0) lines[lines.length - 1] += death ? ` (aged ${age})` : ` (age ${age})`;
  }

  return lines;
}
