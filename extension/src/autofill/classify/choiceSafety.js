// Choice questions where a wrong answer is worse than a blank one (spec 052).
// PURE (no DOM): unit-tested in test/fill-answers-052.spec.js.
//
// - Relatives, a board seat, a conflict of interest, a government official, a
//   past application here: never guessed Yes from another question.
// - Work authorization and sponsorship: only into a plain Yes / No list, and
//   never for a country the profile doesn't name.
import { yesNo, isPlaceholderOption } from "./answers.js";
import { formerEmployerQuestion } from "./formerEmployer.js";
import { cleanQuestion } from "./question.js";

// About people the user knows here, or ties that may be a conflict of interest.
const TIES =
  /\b(relatives?|family( members?)?|friends?|spouse|partner|in-laws?|household|related to|relationship (with|to))\b[^?]{0,120}\b(work|works|working|worked|employ\w*|board|director|officer|manager|staff|here|company|organi[sz]ation)\b|\bconflicts? of interest\b|\bboard (of directors|member|seat)\b|\bmember of (the|its|our) board\b|\b(government|public) (official|officer|employee)\b|\bpolitically exposed\b/i;
// A past application or interview here ("Have you applied to us before?").
const APPLIED_BEFORE = /\b(previously|ever|already|before|in the past)\b[^?]{0,60}\b(applied|interviewed)\b|\b(applied|interviewed)\b[^?]{0,60}\b(before|previously|in the past)\b/i;

/**
 * A relatives / board / conflict-of-interest question, or one about working
 * or applying here before (never "Have you previously worked in retail?").
 */
export function isTiesQuestion(question) {
  const q = String(question || "");
  return TIES.test(q) || APPLIED_BEFORE.test(q) || !!formerEmployerQuestion(q);
}

// ---- Work authorization: which country --------------------------------------

const COUNTRIES = [
  // Never a bare "America": Latin, South, Central and North America aren't it (spec 057 review).
  ["united states", /\b[Uu]nited [Ss]tates\b|\b[Aa]merican (citizen|national)s?\b|\bU\.S\.(A\.)?|\b(US|USA)\b/],
  ["canada", /\bcanad(a|ian)\b/i],
  ["united kingdom", /\bunited kingdom\b|\bbritain\b|\b(UK|U\.K\.)\b|\bengland\b/i],
  ["germany", /\bgerman(y)?\b/i],
  ["france", /\bfrance\b/i],
  ["ireland", /\bireland\b/i],
  ["netherlands", /\bnetherlands\b|\bholland\b/i],
  ["spain", /\bspain\b/i],
  ["italy", /\bital(y|ian)\b/i],
  ["india", /\bindia\b/i],
  ["australia", /\baustralia\b/i],
  ["mexico", /\bmexico\b/i],
  ["japan", /\bjapan\b/i],
  ["china", /\bchina\b/i],
  ["singapore", /\bsingapore\b/i],
  ["brazil", /\bbrazil\b/i],
  ["poland", /\bpoland\b/i],
  ["switzerland", /\bswitzerland\b/i],
  ["sweden", /\bsweden\b/i],
  ["european union", /\beuropean union\b|\b(EU|EEA)\b/],
  // Every other country by its own name (091: "legally authorized to live and
  // work in Greece?" named no country this list knew, so it read as the
  // profile's own). Never "Georgia" (a U.S. state too); a word that is also a
  // name or a thing only as written, with its capital.
  ["afghanistan", /\bAfghanistan\b/i],
  ["albania", /\bAlbania\b/i],
  ["algeria", /\bAlgeria\b/i],
  ["andorra", /\bAndorra\b/i],
  ["angola", /\bAngola\b/i],
  ["argentina", /\bArgentina\b/i],
  ["armenia", /\bArmenia\b/i],
  ["austria", /\bAustria\b/i],
  ["azerbaijan", /\bAzerbaijan\b/i],
  ["bahamas", /\bBahamas\b/i],
  ["bahrain", /\bBahrain\b/i],
  ["bangladesh", /\bBangladesh\b/i],
  ["barbados", /\bBarbados\b/i],
  ["belarus", /\bBelarus\b/i],
  ["belgium", /\bBelgium\b/i],
  ["belize", /\bBelize\b/i],
  ["benin", /\bBenin\b/i],
  ["bhutan", /\bBhutan\b/i],
  ["bolivia", /\bBolivia\b/i],
  ["bosnia", /\bBosnia\b/i],
  ["botswana", /\bBotswana\b/i],
  ["brunei", /\bBrunei\b/i],
  ["bulgaria", /\bBulgaria\b/i],
  ["burkina faso", /\bBurkina\s+Faso\b/i],
  ["burundi", /\bBurundi\b/i],
  ["cambodia", /\bCambodia\b/i],
  ["cameroon", /\bCameroon\b/i],
  ["chile", /\bChile\b/i],
  ["colombia", /\bColombia\b/i],
  ["costa rica", /\bCosta\s+Rica\b/i],
  ["croatia", /\bCroatia\b/i],
  ["cuba", /\bCuba\b/i],
  ["cyprus", /\bCyprus\b/i],
  ["czech republic", /\bCzech\s+Republic\b/i],
  ["czechia", /\bCzechia\b/i],
  ["denmark", /\bDenmark\b/i],
  ["dominican republic", /\bDominican\s+Republic\b/i],
  ["ecuador", /\bEcuador\b/i],
  ["egypt", /\bEgypt\b/i],
  ["el salvador", /\bEl\s+Salvador\b/i],
  ["estonia", /\bEstonia\b/i],
  ["ethiopia", /\bEthiopia\b/i],
  ["fiji", /\bFiji\b/i],
  ["finland", /\bFinland\b/i],
  ["ghana", /\bGhana\b/i],
  ["greece", /\bGreece\b/i],
  ["guatemala", /\bGuatemala\b/i],
  ["honduras", /\bHonduras\b/i],
  ["hong kong", /\bHong\s+Kong\b/i],
  ["hungary", /\bHungary\b/i],
  ["iceland", /\bIceland\b/i],
  ["indonesia", /\bIndonesia\b/i],
  ["iran", /\bIran\b/i],
  ["iraq", /\bIraq\b/i],
  ["israel", /\bIsrael\b/i],
  ["jamaica", /\bJamaica\b/i],
  ["kazakhstan", /\bKazakhstan\b/i],
  ["kenya", /\bKenya\b/i],
  ["kuwait", /\bKuwait\b/i],
  ["kyrgyzstan", /\bKyrgyzstan\b/i],
  ["laos", /\bLaos\b/i],
  ["latvia", /\bLatvia\b/i],
  ["lebanon", /\bLebanon\b/i],
  ["libya", /\bLibya\b/i],
  ["liechtenstein", /\bLiechtenstein\b/i],
  ["lithuania", /\bLithuania\b/i],
  ["luxembourg", /\bLuxembourg\b/i],
  ["madagascar", /\bMadagascar\b/i],
  ["malawi", /\bMalawi\b/i],
  ["malaysia", /\bMalaysia\b/i],
  ["maldives", /\bMaldives\b/i],
  ["malta", /\bMalta\b/i],
  ["mauritius", /\bMauritius\b/i],
  ["moldova", /\bMoldova\b/i],
  ["monaco", /\bMonaco\b/i],
  ["mongolia", /\bMongolia\b/i],
  ["montenegro", /\bMontenegro\b/i],
  ["morocco", /\bMorocco\b/i],
  ["mozambique", /\bMozambique\b/i],
  ["myanmar", /\bMyanmar\b/i],
  ["namibia", /\bNamibia\b/i],
  ["nepal", /\bNepal\b/i],
  ["new zealand", /\bNew\s+Zealand\b/i],
  ["nicaragua", /\bNicaragua\b/i],
  ["nigeria", /\bNigeria\b/i],
  ["north macedonia", /\bNorth\s+Macedonia\b/i],
  ["norway", /\bNorway\b/i],
  ["pakistan", /\bPakistan\b/i],
  ["panama", /\bPanama\b/i],
  ["paraguay", /\bParaguay\b/i],
  ["philippines", /\bPhilippines\b/i],
  ["portugal", /\bPortugal\b/i],
  ["puerto rico", /\bPuerto\s+Rico\b/i],
  ["qatar", /\bQatar\b/i],
  ["romania", /\bRomania\b/i],
  ["russia", /\bRussia\b/i],
  ["rwanda", /\bRwanda\b/i],
  ["saudi arabia", /\bSaudi\s+Arabia\b/i],
  ["scotland", /\bScotland\b/i],
  ["senegal", /\bSenegal\b/i],
  ["serbia", /\bSerbia\b/i],
  ["slovakia", /\bSlovakia\b/i],
  ["slovenia", /\bSlovenia\b/i],
  ["south africa", /\bSouth\s+Africa\b/i],
  ["south korea", /\bSouth\s+Korea\b/i],
  ["korea", /\bKorea\b/i],
  ["sri lanka", /\bSri\s+Lanka\b/i],
  ["sudan", /\bSudan\b/i],
  ["taiwan", /\bTaiwan\b/i],
  ["tanzania", /\bTanzania\b/i],
  ["thailand", /\bThailand\b/i],
  ["tunisia", /\bTunisia\b/i],
  ["uganda", /\bUganda\b/i],
  ["ukraine", /\bUkraine\b/i],
  ["united arab emirates", /\bUnited\s+Arab\s+Emirates\b/i],
  ["uruguay", /\bUruguay\b/i],
  ["uzbekistan", /\bUzbekistan\b/i],
  ["venezuela", /\bVenezuela\b/i],
  ["vietnam", /\bVietnam\b/i],
  ["wales", /\bWales\b/i],
  ["yemen", /\bYemen\b/i],
  ["zambia", /\bZambia\b/i],
  ["zimbabwe", /\bZimbabwe\b/i],
  ["northern ireland", /\bNorthern\s+Ireland\b/i],
  ["turkey", /\bT[uü]rk(ey|iye)\b/],
  ["jordan", /\bJordan\b/],
  ["chad", /\bChad\b/],
  ["peru", /\bPeru\b/],
  ["oman", /\bOman\b/],
  ["mali", /\bMali\b/],
  ["niger", /\bNiger\b/],
  ["togo", /\bTogo\b/],
  ["uae", /\bUAE\b/],
  ["europe", /\bEurope(an)?\b/],
];

/** The countries a text names (case kept: "US" the country is never "us"). */
export function countriesIn(text) {
  const t = String(text || "").replace(/\([^)]*\)/g, " ");
  return COUNTRIES.filter(([, re]) => re.test(t)).map(([name]) => name);
}

/**
 * A work-authorization question about a country other than the profile's
 * ("Can you legally work in Canada?" for someone authorized in the United
 * States): the profile's Yes says nothing about it. False when the question
 * names no country ("…in the country of this job") or the profile has none.
 */
export function otherCountry(question, profileCountry) {
  // The question itself: never a country its "Note: …" names (spec 057).
  const asked = countriesIn(cleanQuestion(question));
  const mine = countriesIn(profileCountry)[0] || "";
  if (!asked.length || !mine) return false;
  return !asked.includes(mine);
}

/**
 * Is this a plain Yes / No list: exactly one choice that means yes and one
 * that means no? ("Yes", "No, I will need sponsorship", "Prefer not to say"
 * is fine.) A list whose choices say neither, or two of one, is the user's.
 * `options` unknown (a list drawn only when opened): true, the writer still
 * matches only a single yes or no.
 */
export function plainYesNo(options) {
  const labels = (options || []).map((o) => String(o?.label ?? "")).filter((l) => l.trim() && !isPlaceholderOption(l));
  if (!labels.length) return !(options || []).length;
  const said = labels.map(yesNo);
  return said.filter((s) => s === "yes").length === 1 && said.filter((s) => s === "no").length === 1;
}
