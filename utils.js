// Kleine hulpfuncties, gebruikt door app.js.
import { DAGEN } from './constants.js';

export function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

export function normName(s) {
  return (s || '')
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// ─────────────────────────────── Eenheden normaliseren
// De keuzelijst met eenheden zelf staat niet meer hier, maar in Supabase
// (tabel "eenheden", beheerbaar via de app). Deze aliassen zijn een losse,
// vaste vangnet-normalisatie voor tekst die uit een JSON-import komt (bv.
// van een AI die "gram" typt in plaats van "gr") — onafhankelijk van welke
// eenheden je op dit moment beheert.
const EENHEID_ALIASSEN = {
  'gram': 'gr', 'grammen': 'gr', 'g': 'gr',
  'kilogram': 'kg', 'kilo': 'kg',
  'milliliter': 'ml',
  'liter': 'l', 'ltr': 'l',
  'eetlepel': 'el', 'eetlepels': 'el', 'tbsp': 'el',
  'theelepel': 'tl', 'theelepels': 'tl', 'tsp': 'tl',
  'stuk': 'st', 'stuks': 'st', 'stk': 'st',
  'teen': 'tenen', 'teentje': 'tenen', 'teentjes': 'tenen',
  'snuf': 'snufje', 'snufjes': 'snufje',
  'blik': 'blikje', 'blikjes': 'blikje'
};

// Zet "g"/"gram"/"Gram" allemaal om naar dezelfde schrijfwijze ("gr"),
// en "stuk"/"stuks" naar "st".
// Onbekende eenheden worden alleen getrimd/lowercase gemaakt, niet
// weggegooid.
export function normalizeEenheid(input) {
  const clean = (input || '').toLowerCase().trim();
  if (!clean) return '';
  return EENHEID_ALIASSEN[clean] || clean;
}

// ─────────────────────────────── Ingrediënten over alle onderdelen
// Recepten zijn opgebouwd uit "onderdelen" (bv. Marinade + Saus); dit geeft
// een platte lijst van alle ingrediëntregels van een recept, ongeacht bij
// welk onderdeel ze horen.
export function alleIngredienten(recipe) {
  return (recipe.onderdelen || []).flatMap((o) => o.ingredienten || []);
}

// Exacte match: alleen als de genormaliseerde namen (kleine letters, zonder
// accenten, getrimd) gelijk zijn. "kip" matcht dus niet op "kipgehakt".
function inKoelkast(naam, fridgeNorm) {
  const n = normName(naam);
  return !!n && fridgeNorm.some((f) => f && f === n);
}

// Hoeveel van de ingrediënten van een recept staan al in de koelkast-lijst?
export function fridgeMatchForRecipe(recipe, fridgeItems) {
  const fridgeNorm = fridgeItems.map(normName);
  const ingredienten = alleIngredienten(recipe);
  const total = ingredienten.length;
  if (total === 0) return { matched: 0, total: 0, pct: 0, missing: [] };
  let matched = 0;
  const missing = [];
  ingredienten.forEach((ing) => {
    const hit = inKoelkast(ing.naam, fridgeNorm);
    if (hit) matched++; else missing.push(ing.naam);
  });
  return { matched, total, pct: Math.round((matched / total) * 100), missing };
}

// Bouwt de boodschappenlijst op basis van het weekmenu. Elke dag heeft zijn
// eigen aantal personen; hoeveelheden worden per dag geschaald ten opzichte
// van het aantal personen waar het recept oorspronkelijk voor bedoeld is.
// Er wordt opgeteld op het canonieke ingredient_id (+ eenheid) in plaats van
// op losse tekst, zodat "ui" uit twee recepten samen op één regel komt, ook
// als de een "g" en de ander "gram" schreef.
export function buildShoppingList(weekmenu, recipes, fridgeItems, extra) {
  const byId = Object.fromEntries(recipes.map((r) => [r.id, r]));
  const agg = {};
  const regels = [];
  DAGEN.forEach((dag) => {
    if (weekmenu[dag]) regels.push({ dag, entry: weekmenu[dag], gang: null });
    Object.entries((extra && extra[dag]) || {}).forEach(([gang, e]) => { if (e) regels.push({ dag, entry: e, gang }); });
  });
  regels.forEach(({ dag, entry, gang }) => {
    if (!entry || !entry.recipeId) return;
    const recipe = byId[entry.recipeId];
    if (!recipe) return;
    const personen = entry.personen || recipe.personen;
    const factor = recipe.personen > 0 ? personen / recipe.personen : 1;
    alleIngredienten(recipe).forEach((ing) => {
      if (!ing.naam) return;
      const eenheid = normalizeEenheid(ing.eenheid);
      const key = (ing.ingredientId || normName(ing.naam)) + '|' + eenheid;
      const hoeveelheid = (typeof ing.hoeveelheid === 'number' && !isNaN(ing.hoeveelheid))
        ? ing.hoeveelheid * factor : null;
      if (!agg[key]) {
        agg[key] = { key, ingredientId: ing.ingredientId || null, naam: ing.naam, eenheid, hoeveelheid, bronnen: [] };
      } else if (hoeveelheid !== null) {
        agg[key].hoeveelheid = (agg[key].hoeveelheid || 0) + hoeveelheid;
      }
      // Per-bron uitsplitsing: welk recept/welke dag levert hoeveel.
      const bron = agg[key].bronnen.find((b) => b.dag === dag && b.recipeId === recipe.id);
      if (bron) {
        if (hoeveelheid !== null) bron.hoeveelheid = (bron.hoeveelheid || 0) + hoeveelheid;
      } else {
        agg[key].bronnen.push({ dag, gang, recipeId: recipe.id, titel: recipe.titel, hoeveelheid });
      }
    });
  });
  const fridgeNorm = fridgeItems.map(normName);
  return Object.values(agg)
    .map((item) => {
      const inHuis = inKoelkast(item.naam, fridgeNorm);
      return {
        ...item,
        bronnen: item.bronnen.map((b) => ({ ...b, hoeveelheid: b.hoeveelheid !== null ? Math.round(b.hoeveelheid * 100) / 100 : null })),
        hoeveelheid: item.hoeveelheid !== null ? Math.round(item.hoeveelheid * 100) / 100 : null,
        inHuis
      };
    })
    .sort((a, b) => a.naam.localeCompare(b.naam));
}

export function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function normalizeOnderdeel(raw) {
  raw = raw || {};
  return {
    naam: raw.naam ? String(raw.naam).trim() : '',
    ingredienten: Array.isArray(raw.ingredienten)
      ? raw.ingredienten
          .map((ing) => ({
            naam: ing && ing.naam ? String(ing.naam).trim() : '',
            afdeling: ing && ing.afdeling ? String(ing.afdeling).trim() : '',
            hoeveelheid: ing && ing.hoeveelheid !== '' && ing.hoeveelheid != null && !isNaN(Number(ing.hoeveelheid))
              ? Number(ing.hoeveelheid) : null,
            eenheid: ing && ing.eenheid ? normalizeEenheid(String(ing.eenheid)) : '',
            notitie: ing && ing.notitie ? String(ing.notitie).trim() : ''
          }))
          .filter((i) => i.naam)
      : [],
    instructies: Array.isArray(raw.instructies) ? raw.instructies.map((s) => String(s).trim()).filter(Boolean) : []
  };
}

// Zet een (los) JSON-object om naar een geldig recept-object voor het
// formulier: dwingt kenmerken af tot een geldige optie uit de huidige
// (beheerde) lijsten, vult ontbrekende velden met redelijke
// standaardwaarden, en negeert onbruikbare regels. Ondersteunt zowel het
// nieuwe schema (met "onderdelen") als het oude platte schema (met
// "ingredienten"/"instructies" direct op het recept) — dat laatste wordt
// automatisch als één naamloos onderdeel behandeld.
export function normalizeRecipeJson(raw, basisOptions, proteineOptions, keukenOptions, gangOptions) {
  raw = raw || {};
  const minuten = (v) => (Number(v) > 0 ? Math.round(Number(v)) : null);
  const voor = minuten(raw.voorbereidingstijd);
  const oven = minuten(raw.oventijd);
  // Is de tijd opgesplitst, dan is het totaal altijd de som van de twee.
  const totaal = voor != null || oven != null ? (voor || 0) + (oven || 0) : (minuten(raw.bereidingstijd) || 30);
  const pick = (val, options, fallback) => {
    if (!val) return fallback;
    const found = options.find((o) => o.toLowerCase() === String(val).toLowerCase());
    return found || fallback;
  };
  const onderdelen = Array.isArray(raw.onderdelen) && raw.onderdelen.length
    ? raw.onderdelen.map(normalizeOnderdeel)
    : [normalizeOnderdeel({ naam: '', ingredienten: raw.ingredienten, instructies: raw.instructies })];
  return {
    titel: raw.titel ? String(raw.titel).trim() : 'Naamloos recept',
    gang: pick(raw.gang, gangOptions || [], (gangOptions || []).includes('Hoofdgerecht') ? 'Hoofdgerecht' : (gangOptions || ['Hoofdgerecht'])[0]),
    basis: pick(raw.basis, basisOptions, basisOptions[basisOptions.length - 1]),
    proteine: pick(raw.proteine, proteineOptions, proteineOptions[proteineOptions.length - 1]),
    keuken: pick(raw.keuken, keukenOptions, keukenOptions[keukenOptions.length - 1]),
    personen: Number(raw.personen) > 0 ? Math.round(Number(raw.personen)) : 4,
    bereidingstijd: totaal,
    voorbereidingstijd: voor,
    oventijd: oven,
    onderdelen,
    bron: raw.bron ? String(raw.bron).trim() : ''
  };
}

// Formatteert een ISO-datum (YYYY-MM-DD) als DD-M-YYYY, zoals in het
// opmerkingen-log.
export function formatDatumNL(isoDatum) {
  if (!isoDatum) return '';
  const [y, m, d] = isoDatum.split('-');
  if (!y || !m || !d) return isoDatum;
  return `${Number(d)}-${Number(m)}-${y}`;
}

export function slugify(str) {
  return (str || 'recept').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'recept';
}

// ─────────────────────────────── Afdeling voorstellen (trefwoordenregels)
// Wordt alleen gebruikt voor NIEUWE ingrediënten zonder afdeling en voor de
// knop "Automatisch indelen". De eerste regel die past wint, dus de
// specifieke regels staan bovenaan. Trefwoord-notatie:
//   "kip"   = begin van een woord  (kip, kipfilet, kippendij)
//   "~olie" = overal in het woord  (olijfolie, sesamolie)
//   "ei!"   = alleen het hele woord (ei, niet eiland)
const AFDELING_REGELS = [
  ['Conserven & sauzen', ['bakpoeder', '~bouillon', 'fond!', 'tomatenpuree', 'passata', 'gezeefde', 'tomatenblokjes', 'blik', 'ingeblikt', 'kikkererwten', 'kidneybonen', 'witte bonen', 'bruine bonen', 'zwarte bonen', 'bonen!', 'linzen', 'mais!', 'maiskorrels', 'olijven', 'kappertjes', 'augurk', 'suiker', 'bloem!', '~meel', 'maizena', 'paneermeel', 'gist', 'pindas', 'noten', 'amandel', 'cashew', 'walnoot', 'hazelnoot', 'pijnboompitten', 'rozijnen', 'tonijn', 'sardine', 'ansjovis', '~olie', '~azijn', '~saus', 'harissa', 'pesto', 'ketchup', 'mayonaise', 'mosterd', 'salsa', 'teriyaki']],
  ['Groente & fruit', ['rode peper', 'groene peper', 'spaanse peper', 'chilipeper', 'peperoni', 'jalapeno']],
  ['Pasta, rijst & wereld', ['currypasta', 'kerriepasta', 'sambal', 'miso', 'tahin', 'sriracha', 'ketjap', 'hoisin', 'kokosmelk', 'kokosroom', 'santen', 'wasabi', 'gochujang', 'taco', 'nacho', 'hummus', 'guacamole', 'wrap', 'tortilla',
    'pasta', 'spaghetti', 'penne', 'macaroni', 'fusilli', 'farfalle', 'tagliatelle', 'lasagne', 'rigatoni', 'linguine', 'fettuccine', 'orzo', 'gnocchi', 'rijst', 'basmati', 'jasmijn', 'risotto', 'noedel', 'mie!', 'mihoen', 'udon', 'ramen', 'soba', 'couscous', 'bulgur', 'quinoa', 'gries', 'polenta', 'cannelloni', 'vermicelli', 'tortelloni', 'ravioli']],
  ['Kruiden & specerijen', ['~poeder', 'zout', '~zeezout', '~keukenzout', 'peper!', '~kruiden', 'gedroogd', 'laurier', 'kruidnagel', 'kardemom', 'saffraan', 'vanille', 'komijn', 'kurkuma', 'kaneel', 'nootmuskaat', 'oregano', 'garam', 'masala', 'kerrie', 'curry!', 'cayenne', 'piment', 'venkelzaad', 'sesamzaad', 'chilivlokken', '~vlokken', 'ras el hanout', 'zaatar', 'sumak', 'jeneverbes',
    'koriander', 'peterselie', 'basilicum', 'munt', 'bieslook', 'dille', 'tijm', 'rozemarijn', 'salie']],
  ['Diepvries', ['diepvries', 'bevroren', 'bladerdeeg', 'frites', 'friet']],
  ['Zuivel & eieren', ['melk', '~melk', 'yoghurt', 'kwark', 'room', 'slagroom', 'creme fraiche', 'kaas', '~kaas', '~boter', 'margarine', 'ei!', 'eieren', 'eiwit', 'eidooier', 'mozzarella', 'parmezaan', 'parmigiano', 'pecorino', 'feta', 'ricotta', 'mascarpone', 'cheddar', 'gouda', 'brie', 'camembert', 'halloumi', 'paneer', 'boursin', 'vla', 'skyr']],
  ['Vlees, vis & vega', ['kip', 'kalkoen', 'gehakt', 'rundvlees', 'rund', 'varkens', 'spek', 'ham!', 'hamlap', 'worst', 'braadworst', 'rookworst', 'bacon', 'biefstuk', 'entrecote', 'lams', 'eend', 'schnitzel', 'shoarma', 'kebab', 'chorizo', 'salami', 'pancetta', 'prosciutto', 'vlees', 'filet', 'ribs', 'slavink', 'hamburger', 'vis', 'zalm', 'kabeljauw', 'forel', 'makreel', 'haring', 'garnaal', 'gamba', 'mosselen', 'inktvis', 'schol', 'tilapia', 'pangasius', 'zeevruchten', 'lapjes', 'stoofvlees', 'balletjes', 'tofu', 'tempeh', 'seitan', 'vegetarisch', 'vegan', 'gyros']],
  ['Brood & beleg', ['brood', 'broodje', 'stokbrood', 'bol!', 'bollen', 'pistolet', 'pita', 'naan', 'chapati', 'roti', 'bagel', 'croissant', 'toast', 'beschuit', 'cracker', 'pizzabodem', 'pizzadeeg', 'focaccia', 'ciabatta', 'flatbread', 'beleg', 'pindakaas', '~jam', 'honing', 'hagelslag', 'havermout', 'muesli', 'cornflakes']],
  ['Groente & fruit', ['ui', 'uien', 'sjalot', 'knoflook', 'prei', 'lente', 'bosui', 'tomaat', 'tomaten', 'kerstomaat', 'cherry', 'komkommer', 'paprika', 'courgette', 'aubergine', 'wortel', 'peen', 'aardappel', 'krieltjes', 'zoete aardappel', 'bataat', 'pompoen', 'broccoli', 'bloemkool', 'spinazie', 'sla', 'ijsbergsla', 'rucola', 'andijvie', 'spruitjes', 'boerenkool', 'kool', 'witlof', 'sperziebonen', 'snijbonen', 'doperwten', 'erwten', 'champignon', 'paddenstoel', 'oesterzwam', 'shiitake', 'maiskolf', 'avocado', 'citroen', 'limoen', 'sinaasappel', 'appel', 'peer', 'banaan', 'druiven', 'aardbei', 'framboos', 'bosbes', 'blauwe bessen', 'mango', 'ananas', 'meloen', 'kiwi', 'perzik', 'nectarine', 'pruim', 'gember', 'selderij', 'bleekselderij', 'venkel', 'radijs', 'knolselderij', 'pastinaak', 'biet', 'asperge', 'artisjok', 'edamame', 'taugee', 'paksoi', 'citroengras', 'groente', 'fruit', 'salade', 'veldsla', 'rabarber', 'abrikoos', 'granaatappel', 'vijgen']],
  ['Dranken & snacks', ['wijn', 'bier', 'sap!', 'jus', 'water!', 'cola', 'limonade', 'frisdrank', 'koffie', 'thee', 'prosecco', 'whisky', 'tonic', 'chips', 'koek', 'snoep', 'chocola', 'kroepoek']]
];

const AFDELING_REGELS_RE = AFDELING_REGELS.map(([afdeling, woorden]) => [
  afdeling,
  woorden.map((w) => {
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (w.startsWith('~')) return new RegExp(esc(w.slice(1)));
    if (w.endsWith('!')) return new RegExp('(^|[^a-z])' + esc(w.slice(0, -1)) + '(?![a-z])');
    return new RegExp('(^|[^a-z])' + esc(w));
  })
]);

// Geeft de NAAM van een voorgestelde afdeling terug, of null als geen regel past.
export function suggestAfdeling(naam) {
  const n = normName(naam);
  if (!n) return null;
  for (const [afdeling, regexen] of AFDELING_REGELS_RE) {
    if (regexen.some((re) => re.test(n))) return afdeling;
  }
  return null;
}

// Maakt een deelbare tekst van de boodschappenlijst, gegroepeerd per afdeling.
// groepen: [{ titel, items: [{ naam, hoeveelheid, eenheid }] }]
export function shoppingListToText(groepen) {
  const regels = ['Boodschappen'];
  groepen.forEach((g) => {
    if (!g.items.length) return;
    regels.push('', g.titel);
    g.items.forEach((i) => {
      const hoev = i.hoeveelheid != null ? ` ${i.hoeveelheid}${i.eenheid ? ' ' + i.eenheid : ''}` : '';
      regels.push(`- ${i.naam}${hoev}`);
    });
  });
  return regels.join('\n');
}

// Bouwt de volledige AI-prompt (zie ook ai-prompt.md) met de lijsten uit de
// app zelf: basis, proteïne, keuken, afdelingen en eenheden.
export function buildAiPrompt({ gang = ['Voorgerecht', 'Hoofdgerecht', 'Bijgerecht', 'Nagerecht'], basis, proteine, keuken, afdelingen, eenheden, extra, ingredienten }) {
  const lijst = (a) => a.join(', ');
  const heeft = (e) => eenheden.includes(e);
  const hints = [
    heeft('gr') ? '"gr" in plaats van "gram" of "g"' : '',
    heeft('st') ? '"st" in plaats van "stuk" of "stuks"' : '',
    heeft('tenen') ? '"tenen" voor knoflook ("teentjes" wordt dus "tenen")' : '',
    heeft('tl') ? '"tl" in plaats van "theelepel"' : ''
  ].filter(Boolean);
  const regels = [
    `Kies voor "gang", "basis", "proteine" en "keuken" altijd exact één van de genoemde opties, letterlijk overgenomen (geen eigen bewoording). Gebruik "${basis[basis.length - 1]}" (bij proteine "${proteine[proteine.length - 1]}", bij keuken "${keuken[keuken.length - 1]}") als niets goed past.`,
    `Kies voor "gang" de rol van het gerecht in een maaltijd: een soep of kleine start is een voorgerecht, een groente- of aardappelschotel die naast een hoofdgerecht past is een bijgerecht, een dessert is een nagerecht. Twijfel je, kies dan "${gang.includes('Hoofdgerecht') ? 'Hoofdgerecht' : gang[0]}".`,
    'Schat "personen" in als het niet in het recept staat.',
    `Tijd, alles in minuten:
  - "voorbereidingstijd" is de tijd dat je zelf actief bezig bent (snijden, roeren, bakken met aandacht).
  - "oventijd" is de tijd dat het gerecht zichzelf klaarmaakt in de oven of pan (laten sudderen, bakken in de oven, rijzen), zonder handwerk.
  - "bereidingstijd" is het totaal: voorbereidingstijd + oventijd.
  - Staat er in het recept maar één totale tijd, of weet je de verdeling niet? Laat "voorbereidingstijd" en "oventijd" dan weg en vul alleen "bereidingstijd" in (schat die als er niets staat).`,
    `Gebruik voor "eenheid" uitsluitend: ${lijst(eenheden)} (of laat leeg).${hints.length ? ` Schrijf dus ${hints.join(', ')}.` : ''} Zo telt de boodschappenlijst dezelfde ingrediënten van verschillende recepten goed bij elkaar op.`,
    '"hoeveelheid" is een getal (gebruik een punt voor decimalen, bv. 0.5), of null wanneer er geen hoeveelheid is aangegeven (bv. "naar smaak" of "een snufje").',
    'Gebruik voor "naam" van een ingrediënt de gewone, korte naam in het enkelvoud of zoals je het in de winkel koopt, zonder bereidingswijze ("ui", niet "fijngesneden ui"; "kipfilet", niet "gebakken kipfilet"), en gebruik voor hetzelfde product steeds dezelfde naam.',
    `Kies voor "afdeling" bij elk ingrediënt exact één van deze afdelingen, letterlijk overgenomen (geen eigen bewoording): ${lijst(afdelingen)}. Kies de afdeling waar je het product in een gewone Nederlandse supermarkt vindt. Gebruik "${afdelingen[afdelingen.length - 1]}" alleen als niets past.`,
    'Bron: staat het recept op een foto uit een kookboek? Zet dan in "bron" de boektitel en de bladzijde, bv. "Ottolenghi Simple, blz 45". Komt het van een website, zet dan de link. Weet je het niet, laat "bron" leeg.',
    'Eén handeling per stap in "instructies", kort en duidelijk.',
    'Geef uitsluitend het JSON-object terug, verder niets — het moet direct als .json-bestand opgeslagen en geüpload kunnen worden.'
  ];
  if (ingredienten && ingredienten.length) {
    regels.push(`Staat een ingrediënt in onderstaande lijst van mijn bestaande ingrediënten? Gebruik dan exact die naam. Alleen als iets er echt niet in staat, bedenk je een nieuwe naam.\n  Bestaande ingrediënten: ${lijst(ingredienten)}`);
  }
  const eigen = (extra || '').trim();
  if (eigen) regels.push(`Extra regels van mij:\n${eigen.split('\n').map((r) => '  ' + r).join('\n')}`);

  return `Zet het volgende recept om naar geldige JSON met exact deze structuur. Geef ALLEEN het JSON-object terug — geen uitleg, geen inleidende tekst, geen markdown-codeblok (dus niet tussen \`\`\`).

Voor een GEWOON recept (één geheel, geen aparte onderdelen) gebruik je één item in "onderdelen" met "naam": "":

{
  "titel": "string",
  "gang": "kies exact één van: ${lijst(gang)}",
  "basis": "kies exact één van: ${lijst(basis)}",
  "proteine": "kies exact één van: ${lijst(proteine)}",
  "keuken": "kies exact één van: ${lijst(keuken)}",
  "personen": 4,
  "voorbereidingstijd": 20,
  "oventijd": 35,
  "bereidingstijd": 55,
  "onderdelen": [
    {
      "naam": "",
      "ingredienten": [
        { "naam": "kipfilet", "hoeveelheid": 500, "eenheid": "${heeft('gr') ? 'gr' : eenheden[0] || ''}", "afdeling": "${afdelingen.find((a) => /vlees/i.test(a)) || afdelingen[0]}" },
        { "naam": "zout", "hoeveelheid": null, "eenheid": "", "afdeling": "${afdelingen.find((a) => /kruid/i.test(a)) || afdelingen[0]}" }
      ],
      "instructies": ["Eerste stap.", "Tweede stap.", "..."]
    }
  ],
  "bron": "boektitel + bladzijde, of een link, of leeg"
}

Bestaat het recept uit aparte delen die je apart bereidt (bv. een marinade en een saus, of een deeg en een vulling)? Geef dan per deel een eigen item in "onderdelen", elk met een eigen "naam" (bv. "Marinade", "Saus"), eigen "ingredienten" en eigen "instructies".

Regels:
${regels.map((r) => '- ' + r).join('\n')}

Wil je meerdere recepten in één keer? Geef dan een JSON-array van meerdere van dit soort objecten terug ([ {...}, {...} ]).

Het recept:

[plak hier de tekst van het recept, een link, of een omschrijving]
`;
}

// ─────────────────────────────────────────── Verras me (release 9)
// Kiest recepten voor de opgegeven dagen. Regels:
//  - nooit een recept dat al in de week staat, en nooit boven de maximale tijd;
//  - voorkeur (score) voor favorieten, recepten die lang niet gekookt zijn en
//    recepten waarvan je veel in de koelkast hebt, met een beetje toeval.
// week: { Ma: recipeId|null, ... } = de stand van de week zonder de dagen die vervangen worden.
export function verrasVoorstel({ recipes, week, dagen, maxTijd, laatstGekookt, fridgeNames, uitsluiten, random }) {
  const rnd = random || Math.random;
  const plan = { ...week };
  const picks = {};
  const onvolledig = [];
  const vandaag = new Date();
  const dagenGeleden = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Math.round((new Date(vandaag.getFullYear(), vandaag.getMonth(), vandaag.getDate()) - new Date(y, m - 1, d)) / 86400000);
  };
  const score = (r) => {
    let s = r.favoriet ? 3 : 0;
    const laatst = laatstGekookt(r.id);
    s += laatst ? Math.min(Math.max(dagenGeleden(laatst), 0) / 7, 8) * 0.375 : 3;
    if (fridgeNames && fridgeNames.length) s += (fridgeMatchForRecipe(r, fridgeNames).pct / 100) * 2;
    return s + rnd();
  };
  for (const dag of dagen) {
    const inWeek = new Set(Object.values(plan).filter(Boolean));
    const kand = recipes.filter((r) => !inWeek.has(r.id) && !(uitsluiten || []).includes(r.id) && (!maxTijd || r.bereidingstijd <= maxTijd));
    if (!kand.length) { onvolledig.push(dag); continue; }
    const keuze = kand.map((r) => ({ r, s: score(r) })).sort((x, y) => y.s - x.s)[0].r;
    plan[dag] = keuze.id;
    picks[dag] = keuze.id;
  }
  return { picks, onvolledig };
}

// ─────────────────────────────────────────── Kookmodus (release 10)
// Zoekt tijden in een bereidingsstap ("15 minuten", "1,5 uur", "10-15 min")
// en geeft per tijd het aantal seconden en een label voor de timerknop.
export function timersUitTekst(tekst) {
  const re = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|tot)\s*(\d+(?:[.,]\d+)?))?\s*(minuten|minuut|min|uur|seconden|sec)\b/gi;
  const uit = [];
  let m;
  while ((m = re.exec(tekst || '')) !== null) {
    const lo = parseFloat(m[1].replace(',', '.'));
    const hi = m[2] ? parseFloat(m[2].replace(',', '.')) : null;
    const eenheid = m[3].toLowerCase();
    const factor = eenheid === 'uur' ? 3600 : (eenheid.startsWith('sec') ? 1 : 60);
    const seconden = Math.round(lo * factor);
    if (seconden <= 0) continue;
    const naam = eenheid === 'uur' ? 'uur' : (factor === 1 ? 'sec' : 'min');
    const label = `${m[1]}${hi != null ? '–' + m[2] : ''} ${naam}`;
    if (!uit.some((t) => t.seconden === seconden && t.label === label)) uit.push({ seconden, label });
  }
  return uit;
}

// Alle stappen van een recept als één lijst, elk met het onderdeel waar het bij hoort.
export function kookStappen(recipe) {
  const stappen = [];
  for (const o of (recipe.onderdelen || [])) {
    const instr = (o.instructies || []).filter(Boolean);
    if (instr.length) instr.forEach((tekst) => stappen.push({ onderdeel: o, tekst }));
    else if ((o.ingredienten || []).length) stappen.push({ onderdeel: o, tekst: 'Bereid dit onderdeel met de ingrediënten hierboven.' });
  }
  if (!stappen.length) stappen.push({ onderdeel: { naam: '', ingredienten: [] }, tekst: 'Dit recept heeft geen bereidingsstappen.' });
  return stappen;
}

// ─────────────────────────────────────────── Kookmodus v2 (release 11): voorbereiden + koken
const KOP_RE = /^(voorbereiding|voorbereidingen|bereiding|bereidingswijze|bereiden)\s*:?$/i;
const PREP_RE = /^(snijd|snij|punt|hak|snipper|pel|was|spoel|pluk|rasp|schil|ris|pers|halveer|kwart|kluts|weeg|verwarm de oven)\b/i;

function schoneStap(t) { return String(t || '').replace(/^\s*[-•*]\s*/, '').trim(); }

export function autoVoorbereidingTot(raw) {
  const kopIdx = raw.findIndex((t, i) => i > 0 && KOP_RE.test(t));
  if (kopIdx > 0) return kopIdx;
  let k = 0;
  while (k < raw.length && (PREP_RE.test(raw[k]) || KOP_RE.test(raw[k]))) k++;
  return k;
}

// Splitst stappen in voorbereiding en koken. `tot` = aantal voorbereidende stappen aan het begin
// (null = automatisch gokken). Kopjes ("Voorbereiding:") worden verborgen.
export function schoneStappen(instructies) { return (instructies || []).map(schoneStap).filter(Boolean); }

export function splitsVoorbereiding(instructies, tot) {
  const raw = (instructies || []).map(schoneStap).filter(Boolean);
  const k = Number.isInteger(tot) && tot >= 0 ? Math.min(tot, raw.length) : autoVoorbereidingTot(raw);
  const nietKop = (t) => !KOP_RE.test(t);
  let prep = raw.slice(0, k).filter(nietKop);
  let koken = raw.slice(k).filter(nietKop);
  if (!koken.length && prep.length) koken = [prep.pop()];
  return { prep, koken };
}

function stamWoord(w) { return w.replace(/[^a-z0-9 ]/g, ''); }

// Welke ingrediënten komen in deze tekst voor? Geeft indexen in `ingredienten`.
function ingredientenInTekst(tekst, ingredienten) {
  const t = ' ' + normName(tekst).replace(/[^a-z0-9 ]/g, ' ') + ' ';
  const uit = [];
  ingredienten.forEach((ing, idx) => {
    const naam = normName(String(ing.naam || '').replace(/\(.*?\)/g, '')).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!naam) return;
    const woorden = naam.split(' ').filter(Boolean);
    const kopWoord = woorden[woorden.length - 1];
    const kandidaten = [naam, kopWoord].filter((c, i, a) => c && a.indexOf(c) === i);
    const hit = kandidaten.some((c) => {
      const s = stamWoord(c);
      if (s.length < 2) return false;
      const re = s.length <= 3 ? new RegExp(` ${s}(s|en)? `) : new RegExp(` ${s}(s|en|n|jes|tjes|helften|helft)? `);
      return re.test(t);
    });
    if (hit) uit.push(idx);
  });
  return uit;
}

// Bouwt de schermen voor de kookmodus: per onderdeel een voorbereidscherm (indien nodig)
// en daarna één scherm per kookstap, met ingrediënten per stap.
export function kookSchermen(recipe) {
  const schermen = [];
  const onderdelen = recipe.onderdelen || [];
  let kookTotaal = 0;
  const plannen = onderdelen.map((o) => {
    const ing = o.ingredienten || [];
    let { prep, koken } = splitsVoorbereiding(o.instructies, o.voorbereiding_tot);
    if (!prep.length && !koken.length && ing.length) koken = ['Bereid dit onderdeel met de ingrediënten.'];
    const alle = [...prep, ...koken];
    const gebruik = alle.map((t) => ingredientenInTekst(t, ing));
    const stappen = alle.map((tekst, i) => {
      const groepen = new Map();
      gebruik[i].forEach((idx) => {
        const sl = normName(ing[idx].naam);
        if (!groepen.has(sl)) groepen.set(sl, { naam: ing[idx].naam, delen: [], idxs: [] });
        const g = groepen.get(sl);
        g.delen.push({ hoeveelheid: ing[idx].hoeveelheid, eenheid: ing[idx].eenheid });
        g.idxs.push(idx);
      });
      const chips = [...groepen.values()].map((g) => ({
        ing: { naam: g.naam, delen: g.delen },
        keren: gebruik.map((gg, j) => (g.idxs.some((x) => gg.includes(x)) ? j + 1 : 0)).filter(Boolean)
      }));
      return { tekst, nr: i + 1, chips, prep: i < prep.length };
    });
    kookTotaal += koken.length;
    return { onderdeel: o, stappen, nPrep: prep.length };
  });
  let kookNr = 0;
  plannen.forEach(({ onderdeel, stappen, nPrep }) => {
    if (nPrep) schermen.push({ type: 'prep', onderdeel, stappen: stappen.slice(0, nPrep) });
    stappen.slice(nPrep).forEach((s) => { kookNr++; schermen.push({ type: 'koken', onderdeel, ...s, kookNr, kookTotaal }); });
  });
  if (!schermen.length) schermen.push({ type: 'koken', onderdeel: { naam: '', ingredienten: [] }, tekst: 'Dit recept heeft geen bereidingsstappen.', nr: 1, chips: [], kookNr: 1, kookTotaal: 1 });
  return schermen;
}
