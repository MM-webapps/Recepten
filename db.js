// Alle communicatie met data loopt via dit bestand.
//
// DEMO-MODUS: zolang config.js nog de placeholder-waarden bevat, gebruikt de
// app voorbeelddata in het geheugen in plaats van Supabase. Zo kun je de
// site meteen bekijken op GitHub Pages, nog voordat je Supabase hebt
// ingesteld. Wijzigingen in demo-modus worden NIET bewaard (ze verdwijnen
// bij een herlaad van de pagina).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { DEFAULT_BASIS_OPTIONS, DEFAULT_PROTEINE_OPTIONS, DEFAULT_KEUKEN_OPTIONS, DEFAULT_GANG_OPTIONS, DEFAULT_EENHEDEN, DEFAULT_AFDELINGEN } from './constants.js';
import { normalizeEenheid, normName, suggestAfdeling } from './utils.js';

export const DEMO_MODE =
  !SUPABASE_URL || SUPABASE_URL.includes('JOUW-PROJECT') ||
  !SUPABASE_ANON_KEY || SUPABASE_ANON_KEY.includes('JOUW-ANON-KEY');

const supabase = DEMO_MODE ? null : createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

function check(error) {
  if (error) throw new Error(error.message || 'Onbekende Supabase-fout');
}

function uuid() {
  return (crypto.randomUUID && crypto.randomUUID()) || ('demo-' + Math.random().toString(36).slice(2));
}

function todayISO() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

// Volgende volgorde-waarde (achteraan) voor een tabel, optioneel binnen een
// categorie. Nieuwe items komen zo onderaan de lijst in Beheren.
async function nextVolgorde(table, filter) {
  let q = supabase.from(table).select('volgorde').order('volgorde', { ascending: false }).limit(1);
  if (filter) q = q.eq(filter.kolom, filter.waarde);
  const { data, error } = await q;
  check(error);
  return data && data.length ? (data[0].volgorde || 0) + 1 : 1;
}

function maxVolgorde(lijst) {
  return lijst.reduce((m, x) => Math.max(m, x.volgorde || 0), 0);
}

// Kiest de afdeling voor een NIEUW ingrediënt: eerst de afdeling die de import
// meegaf (alleen als die exact bij een bestaande afdeling hoort en niet
// "Overig" is), anders de trefwoordenregels, anders geen afdeling.
function kiesAfdelingId(naam, voorstel, afdelingen) {
  const vind = (n) => (n && normName(n) !== 'overig' ? afdelingen.find((a) => normName(a.naam) === normName(n)) : null);
  const hit = vind(voorstel) || vind(suggestAfdeling(naam));
  return hit ? hit.id : null;
}

const byVolgorde = (a, b) => (a.volgorde || 0) - (b.volgorde || 0) || a.naam.localeCompare(b.naam);

// Slaat een nieuwe volgorde op. "rows" bevat alleen de gewijzigde items:
// [{ id, volgorde }, ...]. Tabelnaam komt uit een vaste lijst.
const ORDERABLE = ['tags', 'ingredients', 'eenheden', 'kenmerk_opties', 'afdelingen'];
export async function reorderItems(table, rows) {
  if (!ORDERABLE.includes(table)) throw new Error('Onbekende tabel.');
  if (DEMO_MODE) {
    const patch = (lijst) => lijst.map((x) => { const r = rows.find((y) => y.id === x.id); return r ? { ...x, volgorde: r.volgorde } : x; });
    if (table === 'tags') demoTags = patch(demoTags);
    else if (table === 'ingredients') demoIngredients = patch(demoIngredients);
    else if (table === 'eenheden') demoEenheden = patch(demoEenheden);
    else if (table === 'afdelingen') demoAfdelingen = patch(demoAfdelingen);
    else demoKenmerkOpties = patch(demoKenmerkOpties);
    return;
  }
  const results = await Promise.all(rows.map((r) => supabase.from(table).update({ volgorde: r.volgorde }).eq('id', r.id)));
  results.forEach((res) => check(res.error));
}

// ─────────────────────────────── Demo-data (alleen gebruikt in demo-modus)
let demoIngredients = [];
let demoAfdelingen = DEFAULT_AFDELINGEN.map((naam, i) => ({ id: uuid(), naam, volgorde: i + 1 }));
let demoIngredientAliassen = [];

function demoResolveIngredient(naam, voorstel) {
  const clean = (naam || '').trim();
  const lower = clean.toLowerCase();
  let found = demoIngredients.find((i) => i.naam.toLowerCase() === lower);
  if (!found) {
    const alias = demoIngredientAliassen.find((a) => a.alias.toLowerCase() === lower);
    if (alias) found = demoIngredients.find((i) => i.id === alias.ingredient_id);
  }
  if (!found) {
    found = { id: uuid(), naam: clean, standaard_eenheid: null, volgorde: maxVolgorde(demoIngredients) + 1, afdeling_id: kiesAfdelingId(clean, voorstel, demoAfdelingen), altijd_in_huis: false };
    demoIngredients.push(found);
  }
  return found;
}

function buildDemoOnderdelen(onderdelen) {
  return (onderdelen || []).map((o, oi) => ({
    id: uuid(),
    naam: o.naam || '',
    volgorde: oi + 1,
    instructies: o.instructies || [],
    voorbereiding_tot: Number.isInteger(o.voorbereiding_tot) ? o.voorbereiding_tot : null,
    ingredienten: (o.ingredienten || []).filter((i) => i.naam).map((ing, ii) => {
      const canon = demoResolveIngredient(ing.naam, ing.afdeling);
      return {
        id: uuid(),
        ingredientId: canon.id,
        naam: canon.naam,
        hoeveelheid: ing.hoeveelheid != null ? ing.hoeveelheid : null,
        eenheid: normalizeEenheid(ing.eenheid || ''),
        notitie: ing.notitie || '',
        volgorde: ii + 1
      };
    })
  }));
}

function alleIngredientenDemo(recipe) {
  return (recipe.onderdelen || []).flatMap((o) => o.ingredienten || []);
}

const demoSeedRecipes = [
  {
    titel: 'Kip-kerrie met rijst',
    basis: 'Rijst', proteine: 'Kip', keuken: 'Indiaas', personen: 4, bereidingstijd: 35,
    onderdelen: [{
      naam: '',
      ingredienten: [
        { naam: 'Kipfilet', hoeveelheid: 500, eenheid: 'gr' },
        { naam: 'Rijst', hoeveelheid: 300, eenheid: 'gr' },
        { naam: 'Ui', hoeveelheid: 1, eenheid: '' },
        { naam: 'Kerriepoeder', hoeveelheid: 2, eenheid: 'el' },
        { naam: 'Kokosmelk', hoeveelheid: 400, eenheid: 'ml' }
      ],
      instructies: [
        'Snijd de kipfilet en ui in stukken.',
        'Bak de ui glazig, voeg de kip toe en bak aan.',
        'Voeg kerriepoeder en kokosmelk toe, laat 15 minuten sudderen.',
        'Kook ondertussen de rijst en serveer samen.'
      ]
    }]
  },
  {
    titel: 'Pasta met gehaktsaus',
    basis: 'Pasta', proteine: 'Gehakt', keuken: 'Italiaans', personen: 4, bereidingstijd: 30,
    onderdelen: [{
      naam: '',
      ingredienten: [
        { naam: 'Pasta', hoeveelheid: 350, eenheid: 'gr' },
        { naam: 'Gehakt', hoeveelheid: 400, eenheid: 'gr' },
        { naam: 'Gezeefde tomaten', hoeveelheid: 700, eenheid: 'ml' },
        { naam: 'Ui', hoeveelheid: 1, eenheid: '' },
        { naam: 'Knoflook', hoeveelheid: 2, eenheid: 'tenen' }
      ],
      instructies: [
        'Fruit ui en knoflook aan.',
        'Voeg het gehakt toe en bak rul.',
        'Blus af met de tomaten, laat 15 minuten sudderen.',
        'Kook de pasta en meng erdoor.'
      ]
    }]
  },
  {
    titel: 'Butter chicken',
    basis: 'Rijst', proteine: 'Kip', keuken: 'Indiaas', personen: 4, bereidingstijd: 50,
    onderdelen: [
      {
        naam: 'Marinade',
        ingredienten: [
          { naam: 'Kipfilet', hoeveelheid: 500, eenheid: 'gr' },
          { naam: 'Yoghurt', hoeveelheid: 150, eenheid: 'gr' },
          { naam: 'Kerriepoeder', hoeveelheid: 1, eenheid: 'el' },
          { naam: 'Knoflook', hoeveelheid: 2, eenheid: 'tenen' }
        ],
        instructies: [
          'Meng de yoghurt met kerriepoeder en geperste knoflook.',
          'Snijd de kip in stukken en meng door de marinade.',
          'Laat minimaal 1 uur (het liefst een nacht) marineren in de koelkast.'
        ]
      },
      {
        naam: 'Saus',
        ingredienten: [
          { naam: 'Boter', hoeveelheid: 40, eenheid: 'gr' },
          { naam: 'Ui', hoeveelheid: 1, eenheid: '' },
          { naam: 'Gezeefde tomaten', hoeveelheid: 400, eenheid: 'ml' },
          { naam: 'Slagroom', hoeveelheid: 100, eenheid: 'ml' }
        ],
        instructies: [
          'Bak de gemarineerde kip rondom bruin en zet apart.',
          'Fruit de ui in de boter, voeg de tomaten toe en laat inkoken.',
          'Voeg de room en de kip toe, laat 10 minuten sudderen.'
        ]
      }
    ]
  }
];

let demoRecipes = demoSeedRecipes.map((r, idx) => ({
  id: uuid(),
  titel: r.titel,
  gang: r.gang || 'Hoofdgerecht',
  basis: r.basis,
  proteine: r.proteine,
  keuken: r.keuken,
  personen: r.personen,
  bereidingstijd: r.bereidingstijd,
  bron: '',
  aangemaakt: new Date(Date.now() - (demoSeedRecipes.length - idx) * 86400000).toISOString(),
  onderdelen: buildDemoOnderdelen(r.onderdelen)
}));

let demoWeekmenu = { Ma: null, Di: null, Wo: null, Do: null, Vr: null, Za: null, Zo: null };
let demoWeekmenuExtra = {};
let demoKoelkast = [];
let demoInstellingen = { id: 1, huishoud_personen: 2, boodschappen_vinkjes: {}, boodschappen_thuis: true, prompt_extra: '' };

let demoKenmerkOpties = [
  ...DEFAULT_GANG_OPTIONS.map((naam, i) => ({ id: uuid(), categorie: 'gang', naam, volgorde: i + 1 })),
  ...DEFAULT_BASIS_OPTIONS.map((naam, i) => ({ id: uuid(), categorie: 'basis', naam, volgorde: i + 1 })),
  ...DEFAULT_PROTEINE_OPTIONS.map((naam, i) => ({ id: uuid(), categorie: 'proteine', naam, volgorde: i + 1 })),
  ...DEFAULT_KEUKEN_OPTIONS.map((naam, i) => ({ id: uuid(), categorie: 'keuken', naam, volgorde: i + 1 }))
];

let demoEenheden = DEFAULT_EENHEDEN.map((naam, i) => ({ id: uuid(), naam, volgorde: i + 1 }));

let demoTags = [
  { id: uuid(), naam: 'Grote groepen', volgorde: 1 },
  { id: uuid(), naam: 'Snel klaar', volgorde: 2 }
];
let demoRecipeTagIds = {}; // { [recipeId]: [tagId, ...] }
let demoGekookt = []; // [{id, recipe_id, datum, aangemaakt}]
let demoNotities = {}; // { [recipeId]: [{id, tekst, datum, aangemaakt}, ...] }

function demoTagsFor(recipeId) {
  return (demoRecipeTagIds[recipeId] || []).map((tid) => demoTags.find((t) => t.id === tid)).filter(Boolean);
}

// ─────────────────────────────── Recepten
const RECIPE_SELECT = '*, recipe_tags(tags(id, naam)), recipe_onderdelen(id, naam, volgorde, instructies, voorbereiding_tot, recipe_ingredienten(id, hoeveelheid, eenheid, notitie, volgorde, ingredients(id, naam)))';

function transformRecipeRow(row) {
  const { recipe_tags, recipe_onderdelen, ...rest } = row;
  const onderdelen = (recipe_onderdelen || [])
    .slice()
    .sort((a, b) => a.volgorde - b.volgorde)
    .map((o) => ({
      id: o.id,
      naam: o.naam || '',
      instructies: o.instructies || [],
      voorbereiding_tot: Number.isInteger(o.voorbereiding_tot) ? o.voorbereiding_tot : null,
      ingredienten: (o.recipe_ingredienten || [])
        .slice()
        .sort((a, b) => a.volgorde - b.volgorde)
        .map((ri) => ({
          id: ri.id,
          ingredientId: ri.ingredients ? ri.ingredients.id : null,
          naam: ri.ingredients ? ri.ingredients.naam : '',
          hoeveelheid: ri.hoeveelheid,
          eenheid: ri.eenheid || '',
          notitie: ri.notitie || ''
        }))
    }));
  return { ...rest, tags: (recipe_tags || []).map((rt) => rt.tags).filter(Boolean), onderdelen };
}

export async function fetchRecipes() {
  if (DEMO_MODE) {
    return demoRecipes
      .slice()
      .sort((a, b) => new Date(b.aangemaakt) - new Date(a.aangemaakt))
      .map((r) => ({ ...r, tags: demoTagsFor(r.id) }));
  }
  const { data, error } = await supabase.from('recipes').select(RECIPE_SELECT).order('aangemaakt', { ascending: false });
  check(error);
  return data.map(transformRecipeRow);
}

// Sleutel waarmee we ingrediënten vergelijken: hetzelfde als de unieke index in
// de database (kleine letters, zonder spaties aan de randen).
const dbKey = (s) => (s || '').trim().toLowerCase();

async function fetchAlles(tabel, kolommen) {
  const rijen = [];
  for (let van = 0; ; van += 1000) {
    const { data, error } = await supabase.from(tabel).select(kolommen).range(van, van + 999);
    check(error);
    rijen.push(...data);
    if (data.length < 1000) break;
  }
  return rijen;
}

// Laadt ingrediënten, bijnamen en afdelingen één keer in het geheugen, zodat
// het opslaan van een recept (of tien recepten) niet per ingrediënt de
// database hoeft te bevragen. In demo-modus is dit niet nodig (null).
export async function createImportContext() {
  if (DEMO_MODE) return null;
  const [ingredienten, aliassen, afdelingen] = await Promise.all([
    fetchAlles('ingredients', 'id, naam, afdeling_id, volgorde'),
    fetchAlles('ingredient_aliassen', 'alias, ingredient_id'),
    fetchAfdelingen()
  ]);
  const byNaam = new Map(ingredienten.map((i) => [dbKey(i.naam), i]));
  const byAlias = new Map(aliassen.map((a) => [dbKey(a.alias), a.ingredient_id]));
  return { byNaam, byAlias, afdelingen, volgorde: ingredienten.reduce((m, i) => Math.max(m, i.volgorde || 0), 0) };
}

// Vervangt alle onderdelen (en hun ingrediënten) van een recept door de
// nieuw opgegeven set. Alles in een paar grote stappen: onderdelen in één
// insert, nieuwe ingrediënten in één insert, alle regels in één insert.
async function saveOnderdelen(recipeId, onderdelen, ctx) {
  const { error: delErr } = await supabase.from('recipe_onderdelen').delete().eq('recipe_id', recipeId);
  check(delErr);
  if (!onderdelen.length) return;

  const { data: ros, error: roErr } = await supabase.from('recipe_onderdelen')
    .insert(onderdelen.map((o, i) => ({ recipe_id: recipeId, naam: o.naam || '', volgorde: i + 1, instructies: o.instructies || [], voorbereiding_tot: Number.isInteger(o.voorbereiding_tot) ? o.voorbereiding_tot : null })))
    .select();
  check(roErr);
  const onderdeelId = new Map(ros.map((r) => [r.volgorde, r.id]));

  // 1. Welke ingrediënten bestaan al, welke zijn nieuw?
  const nieuw = new Map();
  const afdelingUpdates = [];
  for (const o of onderdelen) {
    for (const ing of (o.ingredienten || [])) {
      if (!ing.naam) continue;
      const clean = ing.naam.trim();
      const key = dbKey(clean);
      const bestaand = ctx.byNaam.get(key);
      if (bestaand) {
        // Bestaand ingrediënt: afdeling blijft zoals die is, tenzij er nog geen is.
        if (!bestaand.afdeling_id) {
          const afdelingId = kiesAfdelingId(clean, ing.afdeling, ctx.afdelingen);
          if (afdelingId) { bestaand.afdeling_id = afdelingId; afdelingUpdates.push({ id: bestaand.id, afdeling_id: afdelingId }); }
        }
      } else if (!ctx.byAlias.has(key) && !nieuw.has(key)) {
        nieuw.set(key, { naam: clean, afdeling_id: kiesAfdelingId(clean, ing.afdeling, ctx.afdelingen) });
      }
    }
  }
  if (nieuw.size) {
    const rijen = [...nieuw.values()].map((n) => ({ ...n, volgorde: ++ctx.volgorde }));
    const { data: gemaakt, error: cErr } = await supabase.from('ingredients').insert(rijen).select('id, naam, afdeling_id, volgorde');
    check(cErr);
    gemaakt.forEach((i) => ctx.byNaam.set(dbKey(i.naam), i));
  }
  for (const u of afdelingUpdates) {
    const { error: uErr } = await supabase.from('ingredients').update({ afdeling_id: u.afdeling_id }).eq('id', u.id);
    check(uErr);
  }

  // 2. Alle ingrediëntregels in één keer.
  const regels = [];
  onderdelen.forEach((o, oi) => {
    let volgorde = 1;
    for (const ing of (o.ingredienten || [])) {
      if (!ing.naam) continue;
      const key = dbKey(ing.naam);
      const hit = ctx.byNaam.get(key);
      regels.push({
        onderdeel_id: onderdeelId.get(oi + 1),
        ingredient_id: hit ? hit.id : ctx.byAlias.get(key),
        hoeveelheid: ing.hoeveelheid,
        eenheid: normalizeEenheid(ing.eenheid || ''),
        notitie: ing.notitie || null,
        volgorde: volgorde++
      });
    }
  });
  if (regels.length) {
    const { error: riErr } = await supabase.from('recipe_ingredienten').insert(regels);
    check(riErr);
  }
}

// ctx = optioneel resultaat van createImportContext() (hergebruiken bij meerdere recepten).
export async function saveRecipe(recipe, ctx) {
  const { tagIds, tags, onderdelen, ...fields } = recipe;
  if (DEMO_MODE) {
    let saved;
    if (fields.id) {
      demoRecipes = demoRecipes.map((r) => (r.id === fields.id ? { ...r, ...fields } : r));
      saved = demoRecipes.find((r) => r.id === fields.id);
    } else {
      saved = { ...fields, id: uuid(), aangemaakt: new Date().toISOString() };
      demoRecipes = [saved, ...demoRecipes];
    }
    if (onderdelen) {
      const nieuweOnderdelen = buildDemoOnderdelen(onderdelen);
      demoRecipes = demoRecipes.map((r) => (r.id === saved.id ? { ...r, onderdelen: nieuweOnderdelen } : r));
      saved = { ...saved, onderdelen: nieuweOnderdelen };
    }
    if (tagIds) demoRecipeTagIds[saved.id] = tagIds;
    return { ...saved, tags: demoTagsFor(saved.id) };
  }
  const payload = { ...fields };
  if (!payload.id) delete payload.id;
  const { data, error } = await supabase.from('recipes').upsert(payload, { onConflict: 'id' }).select().single();
  check(error);
  if (tagIds) await setRecipeTags(data.id, tagIds);
  if (onderdelen) await saveOnderdelen(data.id, onderdelen, ctx || await createImportContext());
  const { data: full, error: fullErr } = await supabase.from('recipes').select(RECIPE_SELECT).eq('id', data.id).single();
  check(fullErr);
  return transformRecipeRow(full);
}

export async function deleteRecipe(id) {
  if (DEMO_MODE) {
    demoRecipes = demoRecipes.filter((r) => r.id !== id);
    delete demoRecipeTagIds[id];
    delete demoNotities[id];
    return;
  }
  const { error } = await supabase.from('recipes').delete().eq('id', id);
  check(error);
}

// ─────────────────────────────── Weekmenu
export async function fetchWeekmenu() {
  if (DEMO_MODE) return { ...demoWeekmenu };
  const { data, error } = await supabase.from('weekmenu').select('*');
  check(error);
  const map = {};
  data.forEach((row) => {
    map[row.dag] = row.recipe_id ? { recipeId: row.recipe_id, personen: row.personen || null } : null;
  });
  return map;
}

export async function setWeekmenuDag(dag, recipeId, personen) {
  if (DEMO_MODE) {
    demoWeekmenu[dag] = recipeId ? { recipeId, personen: personen || null } : null;
    return;
  }
  const { error } = await supabase.from('weekmenu')
    .update({ recipe_id: recipeId, personen: recipeId ? (personen || null) : null })
    .eq('dag', dag);
  check(error);
}

export async function setWeekmenuPersonen(dag, personen) {
  if (DEMO_MODE) {
    if (demoWeekmenu[dag]) demoWeekmenu[dag] = { ...demoWeekmenu[dag], personen };
    return;
  }
  const { error } = await supabase.from('weekmenu').update({ personen }).eq('dag', dag);
  check(error);
}

// Extra gangen: { Zo: { voor: { recipeId, personen }, na: {...} } }
export async function fetchWeekmenuExtra() {
  if (DEMO_MODE) return JSON.parse(JSON.stringify(demoWeekmenuExtra));
  const { data, error } = await supabase.from('weekmenu_extra').select('*');
  if (error) { console.warn('weekmenu_extra ontbreekt nog (draai schema.sql):', error.message); return {}; }
  const map = {};
  data.forEach((row) => {
    (map[row.dag] = map[row.dag] || {})[row.gang] = { recipeId: row.recipe_id, personen: row.personen || null };
  });
  return map;
}

// recipeId null = deze extra gang weghalen.
export async function setWeekmenuExtra(dag, gang, recipeId, personen) {
  if (DEMO_MODE) {
    demoWeekmenuExtra[dag] = demoWeekmenuExtra[dag] || {};
    if (recipeId) demoWeekmenuExtra[dag][gang] = { recipeId, personen: personen || null };
    else delete demoWeekmenuExtra[dag][gang];
    return;
  }
  if (!recipeId) {
    const { error } = await supabase.from('weekmenu_extra').delete().eq('dag', dag).eq('gang', gang);
    check(error);
    return;
  }
  const { error } = await supabase.from('weekmenu_extra')
    .upsert({ dag, gang, recipe_id: recipeId, personen: personen || null }, { onConflict: 'dag,gang' });
  check(error);
}

export async function setWeekmenuExtraPersonen(dag, gang, personen) {
  if (DEMO_MODE) {
    if (demoWeekmenuExtra[dag] && demoWeekmenuExtra[dag][gang]) demoWeekmenuExtra[dag][gang].personen = personen;
    return;
  }
  const { error } = await supabase.from('weekmenu_extra').update({ personen }).eq('dag', dag).eq('gang', gang);
  check(error);
}

// ─────────────────────────────── Koelkast
export async function fetchKoelkast() {
  if (DEMO_MODE) return demoKoelkast.slice();
  const { data, error } = await supabase.from('koelkast').select('*').order('aangemaakt', { ascending: true });
  check(error);
  return data;
}

export async function addKoelkastItem(naam) {
  if (DEMO_MODE) {
    const row = { id: uuid(), naam, aangemaakt: new Date().toISOString() };
    demoKoelkast.push(row);
    return row;
  }
  const { data, error } = await supabase.from('koelkast').insert({ naam }).select().single();
  check(error);
  return data;
}

export async function removeKoelkastItem(id) {
  if (DEMO_MODE) { demoKoelkast = demoKoelkast.filter((i) => i.id !== id); return; }
  const { error } = await supabase.from('koelkast').delete().eq('id', id);
  check(error);
}

// ─────────────────────────────── Instellingen
export async function fetchInstellingen() {
  if (DEMO_MODE) return { ...demoInstellingen };
  const { data, error } = await supabase.from('instellingen').select('*').eq('id', 1).single();
  check(error);
  return data;
}

// Luistert naar wijzigingen in de instellingen (o.a. boodschappenvinkjes) van anderen.
export function abonneerOpInstellingen(callback) {
  if (DEMO_MODE || !supabase) return () => {};
  const kanaal = supabase.channel('instellingen-live')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'instellingen' }, (payload) => {
      if (payload && payload.new) callback(payload.new);
    })
    .subscribe();
  return () => supabase.removeChannel(kanaal);
}

export async function updateInstellingen(patch) {
  if (DEMO_MODE) { demoInstellingen = { ...demoInstellingen, ...patch }; return { ...demoInstellingen }; }
  const { data, error } = await supabase.from('instellingen').update(patch).eq('id', 1).select().single();
  check(error);
  return data;
}

// ─────────────────────────────── Kenmerk-opties (basis / proteine / keuken)
export async function fetchKenmerkOpties() {
  if (DEMO_MODE) {
    return demoKenmerkOpties.slice().sort(byVolgorde);
  }
  const { data, error } = await supabase.from('kenmerk_opties').select('*').order('categorie').order('volgorde').order('naam');
  check(error);
  return data;
}

export async function addKenmerkOptie(categorie, naam) {
  if (DEMO_MODE) {
    const volgorde = maxVolgorde(demoKenmerkOpties.filter((k) => k.categorie === categorie)) + 1;
    const row = { id: uuid(), categorie, naam, volgorde };
    demoKenmerkOpties.push(row);
    return row;
  }
  const volgorde = await nextVolgorde('kenmerk_opties', { kolom: 'categorie', waarde: categorie });
  const { data, error } = await supabase.from('kenmerk_opties').insert({ categorie, naam, volgorde }).select().single();
  check(error);
  return data;
}

// Hernoemen werkt door naar bestaande recepten: elk recept dat de oude
// waarde gebruikte, krijgt automatisch de nieuwe naam.
export async function renameKenmerkOptie(id, categorie, oudeNaam, nieuweNaam) {
  if (DEMO_MODE) {
    demoKenmerkOpties = demoKenmerkOpties.map((k) => (k.id === id ? { ...k, naam: nieuweNaam } : k));
    demoRecipes = demoRecipes.map((r) => (r[categorie] === oudeNaam ? { ...r, [categorie]: nieuweNaam } : r));
    return;
  }
  const { error } = await supabase.from('kenmerk_opties').update({ naam: nieuweNaam }).eq('id', id);
  check(error);
  const { error: err2 } = await supabase.from('recipes').update({ [categorie]: nieuweNaam }).eq(categorie, oudeNaam);
  check(err2);
}

// Verwijderen mag alleen als geen enkel recept deze waarde nog gebruikt,
// zodat recepten nooit stilzwijgend een ongeldig kenmerk overhouden.
export async function deleteKenmerkOptie(id, categorie, naam) {
  if (DEMO_MODE) {
    const inUse = demoRecipes.some((r) => r[categorie] === naam);
    if (inUse) throw new Error(`Kan "${naam}" niet verwijderen: nog in gebruik bij een of meer recepten.`);
    demoKenmerkOpties = demoKenmerkOpties.filter((k) => k.id !== id);
    return;
  }
  const { count, error: cErr } = await supabase.from('recipes').select('id', { count: 'exact', head: true }).eq(categorie, naam);
  check(cErr);
  if (count && count > 0) throw new Error(`Kan "${naam}" niet verwijderen: nog in gebruik bij ${count} recept(en).`);
  const { error } = await supabase.from('kenmerk_opties').delete().eq('id', id);
  check(error);
}

// ─────────────────────────────── Eenheden (keuzelijst voor het formulier)
export async function fetchEenheden() {
  if (DEMO_MODE) return demoEenheden.slice().sort(byVolgorde);
  const { data, error } = await supabase.from('eenheden').select('*').order('volgorde').order('naam');
  check(error);
  return data;
}

export async function addEenheid(naam) {
  if (DEMO_MODE) {
    const row = { id: uuid(), naam: naam.trim(), volgorde: maxVolgorde(demoEenheden) + 1 };
    demoEenheden.push(row);
    return row;
  }
  const volgorde = await nextVolgorde('eenheden');
  const { data, error } = await supabase.from('eenheden').insert({ naam: naam.trim(), volgorde }).select().single();
  check(error);
  return data;
}

// Hernoemen werkt door naar bestaande receptregels die deze eenheid gebruiken.
export async function renameEenheid(id, oudeNaam, nieuweNaam) {
  if (DEMO_MODE) {
    demoEenheden = demoEenheden.map((e) => (e.id === id ? { ...e, naam: nieuweNaam } : e));
    demoRecipes = demoRecipes.map((r) => ({
      ...r,
      onderdelen: (r.onderdelen || []).map((o) => ({
        ...o,
        ingredienten: o.ingredienten.map((ing) => (ing.eenheid === oudeNaam ? { ...ing, eenheid: nieuweNaam } : ing))
      }))
    }));
    return;
  }
  const { error } = await supabase.from('eenheden').update({ naam: nieuweNaam }).eq('id', id);
  check(error);
  const { error: err2 } = await supabase.from('recipe_ingredienten').update({ eenheid: nieuweNaam }).eq('eenheid', oudeNaam);
  check(err2);
}

// Verwijderen mag alleen als geen enkele receptregel deze eenheid nog gebruikt.
export async function deleteEenheid(id, naam) {
  if (DEMO_MODE) {
    const inUse = demoRecipes.some((r) => alleIngredientenDemo(r).some((ing) => ing.eenheid === naam));
    if (inUse) throw new Error(`Kan "${naam}" niet verwijderen: nog in gebruik bij een of meer receptregels.`);
    demoEenheden = demoEenheden.filter((e) => e.id !== id);
    return;
  }
  const { count, error: cErr } = await supabase.from('recipe_ingredienten').select('id', { count: 'exact', head: true }).eq('eenheid', naam);
  check(cErr);
  if (count && count > 0) throw new Error(`Kan "${naam}" niet verwijderen: nog in gebruik bij ${count} receptregel(s).`);
  const { error } = await supabase.from('eenheden').delete().eq('id', id);
  check(error);
}

// ─────────────────────────────── Tags
export async function fetchTags() {
  if (DEMO_MODE) return demoTags.slice().sort(byVolgorde);
  const { data, error } = await supabase.from('tags').select('*').order('volgorde').order('naam');
  check(error);
  return data;
}

export async function addTag(naam) {
  if (DEMO_MODE) {
    const row = { id: uuid(), naam, volgorde: maxVolgorde(demoTags) + 1 };
    demoTags.push(row);
    return row;
  }
  const volgorde = await nextVolgorde('tags');
  const { data, error } = await supabase.from('tags').insert({ naam, volgorde }).select().single();
  check(error);
  return data;
}

export async function renameTag(id, naam) {
  if (DEMO_MODE) { demoTags = demoTags.map((t) => (t.id === id ? { ...t, naam } : t)); return; }
  const { error } = await supabase.from('tags').update({ naam }).eq('id', id);
  check(error);
}

export async function deleteTag(id) {
  if (DEMO_MODE) {
    demoTags = demoTags.filter((t) => t.id !== id);
    Object.keys(demoRecipeTagIds).forEach((rid) => {
      demoRecipeTagIds[rid] = demoRecipeTagIds[rid].filter((tid) => tid !== id);
    });
    return;
  }
  const { error } = await supabase.from('tags').delete().eq('id', id);
  check(error);
}

export async function setRecipeTags(recipeId, tagIds) {
  if (DEMO_MODE) { demoRecipeTagIds[recipeId] = tagIds; return; }
  const { error: delErr } = await supabase.from('recipe_tags').delete().eq('recipe_id', recipeId);
  check(delErr);
  if (tagIds.length) {
    const { error: insErr } = await supabase.from('recipe_tags').insert(tagIds.map((tagId) => ({ recipe_id: recipeId, tag_id: tagId })));
    check(insErr);
  }
}

// ─────────────────────────────── Ingrediënten (canoniek) beheren
export async function fetchIngredients() {
  if (DEMO_MODE) return demoIngredients.slice().sort(byVolgorde);
  const { data, error } = await supabase.from('ingredients').select('*').order('volgorde').order('naam');
  check(error);
  return data.slice().sort((a, b) => (a.volgorde - b.volgorde) || a.naam.localeCompare(b.naam, 'nl'));
}

const metHoofdletter = (s) => { const t = String(s || '').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

export async function addIngredient(naam) {
  const clean = metHoofdletter(naam);
  if (DEMO_MODE) {
    const row = { id: uuid(), naam: clean, standaard_eenheid: null, volgorde: 0, afdeling_id: kiesAfdelingId(clean, null, demoAfdelingen), altijd_in_huis: false };
    demoIngredients.push(row);
    return row;
  }
  const afdelingen = await fetchAfdelingen();
  const { data, error } = await supabase.from('ingredients').insert({ naam: clean, volgorde: 0, afdeling_id: kiesAfdelingId(clean, null, afdelingen) }).select().single();
  check(error);
  return data;
}

export async function renameIngredient(id, naamRuw) {
  const naam = metHoofdletter(naamRuw);
  if (DEMO_MODE) {
    demoIngredients = demoIngredients.map((i) => (i.id === id ? { ...i, naam } : i));
    demoRecipes = demoRecipes.map((r) => ({
      ...r,
      onderdelen: (r.onderdelen || []).map((o) => ({
        ...o,
        ingredienten: o.ingredienten.map((ing) => (ing.ingredientId === id ? { ...ing, naam } : ing))
      }))
    }));
    return;
  }
  const { error } = await supabase.from('ingredients').update({ naam }).eq('id', id);
  check(error);
}

export async function deleteIngredient(id) {
  if (DEMO_MODE) {
    const inUse = demoRecipes.some((r) => alleIngredientenDemo(r).some((ing) => ing.ingredientId === id));
    if (inUse) throw new Error('Kan dit ingrediënt niet verwijderen: nog in gebruik bij een of meer recepten.');
    demoIngredients = demoIngredients.filter((i) => i.id !== id);
    demoIngredientAliassen = demoIngredientAliassen.filter((a) => a.ingredient_id !== id);
    return;
  }
  const { count, error: cErr } = await supabase.from('recipe_ingredienten').select('id', { count: 'exact', head: true }).eq('ingredient_id', id);
  check(cErr);
  if (count && count > 0) throw new Error(`Kan dit ingrediënt niet verwijderen: nog in gebruik bij ${count} receptregel(s).`);
  const { error } = await supabase.from('ingredients').delete().eq('id', id);
  check(error);
}

// Voegt alle receptregels van "vanId" samen onder "naarId" en onthoudt de
// oude naam als bijnaam, zodat toekomstige invoer met die tekst vanzelf
// weer bij het juiste (samengevoegde) ingrediënt uitkomt.
export async function mergeIngredients(vanId, naarId) {
  if (DEMO_MODE) {
    const van = demoIngredients.find((i) => i.id === vanId);
    const naar = demoIngredients.find((i) => i.id === naarId);
    if (!van || !naar) return;
    demoRecipes = demoRecipes.map((r) => ({
      ...r,
      onderdelen: (r.onderdelen || []).map((o) => ({
        ...o,
        ingredienten: o.ingredienten.map((ing) => (ing.ingredientId === vanId ? { ...ing, ingredientId: naarId, naam: naar.naam } : ing))
      }))
    }));
    demoIngredientAliassen.push({ id: uuid(), ingredient_id: naarId, alias: van.naam });
    demoIngredients = demoIngredients.filter((i) => i.id !== vanId);
    return;
  }
  const { data: van, error: vanErr } = await supabase.from('ingredients').select('naam').eq('id', vanId).single();
  check(vanErr);
  const { error: upErr } = await supabase.from('recipe_ingredienten').update({ ingredient_id: naarId }).eq('ingredient_id', vanId);
  check(upErr);
  if (van) {
    const { error: aliasErr } = await supabase.from('ingredient_aliassen').insert({ ingredient_id: naarId, alias: van.naam });
    if (aliasErr && !String(aliasErr.message || '').toLowerCase().includes('duplicate')) check(aliasErr);
  }
  const { error: delErr } = await supabase.from('ingredients').delete().eq('id', vanId);
  check(delErr);
}

// ─────────────────────────────── Afdelingen & basisvoorraad
export async function fetchAfdelingen() {
  if (DEMO_MODE) return demoAfdelingen.slice().sort(byVolgorde);
  const { data, error } = await supabase.from('afdelingen').select('*').order('volgorde').order('naam');
  check(error);
  return data;
}

export async function addAfdeling(naam) {
  const clean = naam.trim();
  if (DEMO_MODE) {
    const row = { id: uuid(), naam: clean, volgorde: maxVolgorde(demoAfdelingen) + 1 };
    demoAfdelingen.push(row);
    return row;
  }
  const volgorde = await nextVolgorde('afdelingen');
  const { data, error } = await supabase.from('afdelingen').insert({ naam: clean, volgorde }).select().single();
  check(error);
  return data;
}

export async function renameAfdeling(id, naam) {
  if (DEMO_MODE) { demoAfdelingen = demoAfdelingen.map((a) => (a.id === id ? { ...a, naam } : a)); return; }
  const { error } = await supabase.from('afdelingen').update({ naam }).eq('id', id);
  check(error);
}

// Ingrediënten van een verwijderde afdeling worden "niet ingedeeld".
export async function deleteAfdeling(id) {
  if (DEMO_MODE) {
    demoAfdelingen = demoAfdelingen.filter((a) => a.id !== id);
    demoIngredients = demoIngredients.map((i) => (i.afdeling_id === id ? { ...i, afdeling_id: null } : i));
    return;
  }
  const { error } = await supabase.from('afdelingen').delete().eq('id', id);
  check(error);
}

// updates: [{ id, afdeling_id }] — gegroepeerd per afdeling in één call per afdeling.
export async function setIngredientAfdelingen(updates) {
  if (DEMO_MODE) {
    demoIngredients = demoIngredients.map((i) => {
      const u = updates.find((x) => x.id === i.id);
      return u ? { ...i, afdeling_id: u.afdeling_id } : i;
    });
    return;
  }
  const perAfdeling = new Map();
  updates.forEach((u) => {
    const sleutel = u.afdeling_id || '__geen__';
    if (!perAfdeling.has(sleutel)) perAfdeling.set(sleutel, []);
    perAfdeling.get(sleutel).push(u.id);
  });
  for (const [sleutel, ids] of perAfdeling) {
    const waarde = sleutel === '__geen__' ? null : sleutel;
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await supabase.from('ingredients').update({ afdeling_id: waarde }).in('id', ids.slice(i, i + 100));
      check(error);
    }
  }
}

export async function setIngredientBasisvoorraad(id, aan) {
  if (DEMO_MODE) {
    demoIngredients = demoIngredients.map((i) => (i.id === id ? { ...i, altijd_in_huis: !!aan } : i));
    return;
  }
  const { error } = await supabase.from('ingredients').update({ altijd_in_huis: !!aan }).eq('id', id);
  check(error);
}

// ─────────────────────────────── Opmerkingen-log per recept
export async function fetchNotities(recipeId) {
  if (DEMO_MODE) {
    return (demoNotities[recipeId] || []).slice().sort((a, b) => (b.datum + b.aangemaakt).localeCompare(a.datum + a.aangemaakt));
  }
  const { data, error } = await supabase.from('notities').select('*').eq('recipe_id', recipeId)
    .order('datum', { ascending: false }).order('aangemaakt', { ascending: false });
  check(error);
  return data;
}

export async function addNotitie(recipeId, tekst, datum) {
  if (DEMO_MODE) {
    const row = { id: uuid(), recipe_id: recipeId, tekst, datum: datum || todayISO(), aangemaakt: new Date().toISOString() };
    demoNotities[recipeId] = [row, ...(demoNotities[recipeId] || [])];
    return row;
  }
  const payload = { recipe_id: recipeId, tekst };
  if (datum) payload.datum = datum;
  const { data, error } = await supabase.from('notities').insert(payload).select().single();
  check(error);
  return data;
}

export async function deleteNotitie(id, recipeId) {
  if (DEMO_MODE) {
    demoNotities[recipeId] = (demoNotities[recipeId] || []).filter((n) => n.id !== id);
    return;
  }
  const { error } = await supabase.from('notities').delete().eq('id', id);
  check(error);
}

// ─────────────────────────────── Favorieten en Gekookt
export async function setFavoriet(recipeId, aan) {
  if (DEMO_MODE) {
    demoRecipes = demoRecipes.map((r) => (r.id === recipeId ? { ...r, favoriet: aan } : r));
    return;
  }
  const { error } = await supabase.from('recipes').update({ favoriet: aan }).eq('id', recipeId);
  check(error);
}

export async function fetchGekookt() {
  if (DEMO_MODE) return demoGekookt.slice();
  const { data, error } = await supabase.from('gekookt').select('*').order('datum', { ascending: false });
  check(error);
  return data;
}

export async function addGekookt(recipeId, datum) {
  if (DEMO_MODE) {
    const row = { id: uuid(), recipe_id: recipeId, datum: datum || todayISO(), aangemaakt: new Date().toISOString() };
    demoGekookt = [row, ...demoGekookt];
    return row;
  }
  const payload = { recipe_id: recipeId };
  if (datum) payload.datum = datum;
  const { data, error } = await supabase.from('gekookt').insert(payload).select().single();
  check(error);
  return data;
}

export async function deleteGekookt(id) {
  if (DEMO_MODE) { demoGekookt = demoGekookt.filter((g) => g.id !== id); return; }
  const { error } = await supabase.from('gekookt').delete().eq('id', id);
  check(error);
}
