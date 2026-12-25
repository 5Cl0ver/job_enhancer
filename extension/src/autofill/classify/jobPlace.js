// Where is THIS job (spec 091, climb round 1)? PURE: `jobCountry` takes plain
// text; `readJobPlace` reads a document. Unit-tested in test/job-place-091.spec.js.
//
// The profile's work authorization is about the profile's own country. A
// question that names no country ("Do you have the legal right to work in
// the country where this job is located?", "Are you authorised to work
// without visa sponsorship?") was answered from it on jobs in Stockholm,
// Munich and Athens: a wrong Yes. So before a legal answer goes into a box
// that names no country, the page is asked where its job is:
//   "mine"        the page says the profile's country (a U.S. state, "United States")
//   "other"       the page names another country or one of its cities
//   "maybe_other" only a weak sign (the site's address or language), or both
//   "unknown"     the page doesn't say (the answer goes in as it always has)
// A blank or a card is right; a wrong fill never is.
import { countriesIn } from "./choiceSafety.js";

const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
// "Denver, CO", "New York, NY 10001": a town, a comma, a state's two letters.
const US_STATE_CODE = new RegExp(`[A-Za-z.]\\s*,\\s*(?:${US_STATES})\\b(?!\\.)`);
const US_STATE_NAME =
  /\b(?:Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|San Francisco|Los Angeles|Seattle|Chicago|Boston|Austin|Denver|Atlanta|Miami|Dallas|Houston|Philadelphia|Phoenix|San Diego|San Jose|Brooklyn|Manhattan)\b/i;
// Towns outside the United States that job pages name without their country.
const CITIES =
  "London|Manchester|Edinburgh|Glasgow|Leeds|Belfast|Cardiff|Dublin|Berlin|Munich|München|Hamburg|Frankfurt|Cologne|Köln|Stuttgart|Düsseldorf|Dusseldorf|Leipzig|Paris|Lyon|Marseille|Toulouse|Amsterdam|Rotterdam|Utrecht|Eindhoven|The Hague|Brussels|Antwerp|Ghent|Zurich|Zürich|Geneva|Basel|Lausanne|Vienna|Wien|Stockholm|Gothenburg|Göteborg|Malmö|Malmo|Oslo|Copenhagen|Aarhus|Helsinki|Espoo|Reykjavik|Madrid|Barcelona|Málaga|Malaga|Lisbon|Lisboa|Rome|Milan|Milano|Turin|Athens|Thessaloniki|Warsaw|Kraków|Krakow|Wrocław|Wroclaw|Gdańsk|Gdansk|Prague|Brno|Budapest|Bucharest|Cluj|Sofia|Belgrade|Zagreb|Ljubljana|Bratislava|Vilnius|Riga|Tallinn|Kyiv|Kiev|Lviv|Istanbul|Ankara|Tel Aviv|Jerusalem|Dubai|Abu Dhabi|Riyadh|Doha|Cairo|Lagos|Nairobi|Accra|Cape Town|Johannesburg|Toronto|Montreal|Montréal|Vancouver|Calgary|Ottawa|Edmonton|Winnipeg|Mexico City|Ciudad de México|Guadalajara|Monterrey|Bogotá|Bogota|Medellín|Medellin|Buenos Aires|São Paulo|Sao Paulo|Rio de Janeiro|Bangalore|Bengaluru|Hyderabad|Mumbai|Pune|Chennai|New Delhi|Delhi|Gurgaon|Gurugram|Noida|Kolkata|Ahmedabad|Karachi|Lahore|Dhaka|Colombo|Singapore|Kuala Lumpur|Jakarta|Bangkok|Manila|Ho Chi Minh|Hanoi|Hong Kong|Shanghai|Beijing|Shenzhen|Guangzhou|Taipei|Seoul|Tokyo|Osaka|Sydney|Melbourne|Brisbane|Adelaide|Canberra|Auckland";
// A town here is another country's unless a U.S. state follows it ("Athens,
// GA", "Dublin, OH", "Vancouver, WA"). "DE", "CA" and "IN" after a town are
// more often Germany, Canada and India than Delaware, California, Indiana.
// (Any case: a page may draw its place in capitals, "STOCKHOLM · HYBRID".)
const FOREIGN_CITY = new RegExp(`(?<![\\w-])(?:${CITIES})(?![\\w-])(?!\\s*,\\s*(?:${US_STATES.replace(/\b(?:DE|CA|IN)\|/g, "")})\\b)`, "i");
const FOREIGN_CITY_CODE = new RegExp(`${FOREIGN_CITY.source}(?:\\s*,\\s*(?:DE|IN)\\b)?`, "gi");
// Two-letter country endings of a site's address (never the ones sites take for
// their looks: .co, .io, .ai, .me, .us, .hr, .it, .in, .is, .ly…).
const FOREIGN_TLD =
  /\.(?:de|se|gr|fr|nl|uk|ie|es|pl|ch|at|be|dk|no|fi|pt|cz|au|nz|jp|cn|sg|br|mx|ca|za|il|tr|ro|hu|bg|sk|lt|lv|ee|lu|kr|hk|tw|eu)$/i;

/**
 * Where the page says its job is, against the profile's country.
 * @param {{place?: string, codes?: string[], lang?: string, host?: string}|null|undefined} at what `readJobPlace` read
 * @param {string} mine the profile's country as `countriesIn` names it ("united states")
 * @returns {"mine"|"other"|"maybe_other"|"unknown"}
 */
export function jobCountry(at, mine) {
  if (!at) return "unknown";
  const place = String(at.place || "");
  const us = mine === "united states";
  const named = countriesIn(place);
  const codes = (at.codes || []).map((c) => String(c || "").trim().toUpperCase()).filter((c) => /^[A-Z]{2,3}$/.test(c));
  const mineCode = us ? /^(US|USA)$/ : /^$/;
  // "Munich, DE" is Germany's, never Delaware's: a foreign town takes its two letters with it.
  const rest = place.replace(FOREIGN_CITY_CODE, " ");
  const here = named.includes(mine) || codes.some((c) => mineCode.test(c)) || (us && (US_STATE_CODE.test(rest) || US_STATE_NAME.test(rest)));
  const there = named.some((c) => c !== mine) || codes.some((c) => !mineCode.test(c)) || FOREIGN_CITY.test(place);
  if (here && there) return "maybe_other";
  if (there) return "other";
  if (here) return "mine";
  const lang = String(at.lang || "").trim().toLowerCase();
  if (lang && !/^en\b/.test(lang)) return "maybe_other";
  if (FOREIGN_TLD.test(String(at.host || ""))) return "maybe_other";
  return "unknown";
}

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

/**
 * What the page says about where its job is: its JSON-LD JobPosting's
 * addresses, the words around its heading, its own "location" lines, its
 * language and its address. Never throws.
 * @param {Document} doc
 */
export function readJobPlace(doc) {
  const out = { place: "", codes: [], lang: "", host: "" };
  try {
    const parts = [];
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try {
        data = JSON.parse(s.textContent || "");
      } catch {
        continue;
      }
      const nodes = Array.isArray(data) ? data : data?.["@graph"] || [data];
      for (const n of nodes) {
        const t = n?.["@type"];
        if (!(Array.isArray(t) ? t : [t]).includes("JobPosting")) continue;
        for (const loc of [].concat(n.jobLocation || [])) {
          const a = loc?.address;
          if (!a || typeof a !== "object") continue;
          const country = typeof a.addressCountry === "object" ? a.addressCountry?.name : a.addressCountry;
          if (/^[A-Za-z]{2,3}$/.test(String(country || "").trim())) out.codes.push(String(country).trim());
          else if (country) parts.push(clean(country));
          parts.push(clean([a.addressLocality, a.addressRegion].filter((x) => typeof x === "string").join(", ")));
        }
      }
    }
    const heading = doc.querySelector('[data-automation-id="jobPostingHeader"]') || doc.querySelector("h1");
    if (heading) {
      let block = heading;
      for (let i = 0; i < 4 && block.parentElement && block.parentElement !== doc.body; i++) {
        const next = block.parentElement;
        // The heading's own lines, never the form under it (a question there may name any country).
        if (String(next.textContent ?? "").length > 600 || next.querySelector("input, select, textarea")) break;
        block = next;
      }
      // (The page's own letters, not how its styles draw them: capitals would hide "US" from "us".)
      parts.push(clean(block.textContent).slice(0, 600));
    }
    let n = 0;
    for (const el of doc.querySelectorAll("[itemprop='jobLocation'], [class*='location' i], [data-testid*='location' i], [data-ui*='location' i], [data-qa*='location' i]")) {
      // The page's own line about the job, never a box of the form ("Location (City)").
      if (el.closest("form, label, fieldset") || el.matches("input, select, textarea, label, option") || el.querySelector("input, select, textarea")) continue;
      const text = clean(el.textContent);
      if (!text || text.length > 120) continue;
      parts.push(text);
      if (++n >= 4) break;
    }
    parts.push(clean(doc.title).slice(0, 200));
    out.place = parts.filter(Boolean).join(" · ").slice(0, 1600);
    out.lang = clean(doc.documentElement?.getAttribute("lang"));
    out.host = String(doc.location?.hostname || "");
  } catch {
    /* an odd page: nothing known */
  }
  return out;
}
