import * as db from './db.js';
import { DEMO_MODE } from './db.js';
import { DAGEN, DAG_NAMEN, KENMERK_STYLE, WEEK_SLOTS } from './constants.js';
import { escapeHtml, normName, fridgeMatchForRecipe, buildShoppingList, downloadJSON, slugify, normalizeRecipeJson, formatDatumNL, alleIngredienten, suggestAfdeling, shoppingListToText, buildAiPrompt, verrasVoorstel, timersUitTekst, kookSchermen, schoneStappen, autoVoorbereidingTot } from './utils.js';

const state = {
  loaded: false,
  recipes: [],
  weekmenuExtra: {},
  weekmenu: { Ma: null, Di: null, Wo: null, Do: null, Vr: null, Za: null, Zo: null },
  fridge: [],
  instellingen: { huishoud_personen: 2, boodschappen_vinkjes: {} },
  kenmerkOpties: { gang: [], basis: [], proteine: [], keuken: [] },
  tags: [],
  ingredients: [],
  afdelingen: [],
  eenheden: [],
  activeTab: 'recepten',
  filters: newFilters(),
  gekookt: [],
  surprise: null, // { undo: {dag: entry|null}, ids: {dag: recipeId}, melding }
  pickerSortFridge: false,
  viewPersonen: null,
  planDay: null,
  viewNotities: [],
  notitiesLoading: false,
  modal: null,
  confirm: null
};

function gangNamen() { return state.kenmerkOpties.gang.map((o) => o.naam); }
function basisNamen() { return state.kenmerkOpties.basis.map((o) => o.naam); }
function proteineNamen() { return state.kenmerkOpties.proteine.map((o) => o.naam); }
function keukenNamen() { return state.kenmerkOpties.keuken.map((o) => o.naam); }

function newFilters() {
  return { gang: '', basis: '', proteine: '', keuken: '', tag: '', maxTijd: '', zoek: '', favoriet: false, sort: '' };
}

const root = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');

// ─────────────────────────────────────────── Icoontjes (lucide)
function icon(name, cls) {
  return `<i data-lucide="${name}"${cls ? ` class="${cls}"` : ''}></i>`;
}
function hydrateIcons() {
  if (window.lucide) window.lucide.createIcons();
}

// ─────────────────────────────────────────── Opstarten
async function init() {
  root.addEventListener('click', onContainerClick);
  modalRoot.addEventListener('click', onContainerClick);
  modalRoot.addEventListener('change', onContainerChange);
  modalRoot.addEventListener('input', onContainerInput);
  root.innerHTML = renderLoading();
  hydrateIcons();
  try {
    await laadData();
    state.loaded = true;
    rerender();
    startLiveSync();
  } catch (e) {
    root.innerHTML = renderLoadError((e && e.message) || 'Onbekende fout.');
    hydrateIcons();
  }
}

// Haalt alle data opnieuw op (bij opstarten en bij "Vernieuwen").
async function laadData() {
  const [recipes, weekmenu, fridge, instellingen, kenmerkOptiesRaw, tags, ingredients, eenheden, afdelingen, gekookt] = await Promise.all([
    db.fetchRecipes(), db.fetchWeekmenu(), db.fetchKoelkast(), db.fetchInstellingen(),
    db.fetchKenmerkOpties(), db.fetchTags(), db.fetchIngredients(), db.fetchEenheden(), db.fetchAfdelingen(), db.fetchGekookt()
  ]);
  state.weekmenuExtra = await db.fetchWeekmenuExtra();
  state.recipes = recipes;
  state.weekmenu = weekmenu;
  state.fridge = fridge;
  state.instellingen = instellingen;
  state.kenmerkOpties = {
    gang: kenmerkOptiesRaw.filter((o) => o.categorie === 'gang'),
    basis: kenmerkOptiesRaw.filter((o) => o.categorie === 'basis'),
    proteine: kenmerkOptiesRaw.filter((o) => o.categorie === 'proteine'),
    keuken: kenmerkOptiesRaw.filter((o) => o.categorie === 'keuken')
  };
  state.tags = tags;
  state.ingredients = ingredients;
  state.eenheden = eenheden;
  state.afdelingen = afdelingen;
  state.gekookt = gekookt;
}

// Live meekijken: vinkjes van een ander verschijnen direct (Supabase Realtime).
// Daarnaast halen we de instellingen opnieuw op als de app weer in beeld komt,
// want een telefoon in de zak verbreekt de live verbinding.
let liveSyncGestart = false;
function startLiveSync() {
  if (liveSyncGestart) return;
  liveSyncGestart = true;
  db.abonneerOpInstellingen((rij) => {
    state.instellingen = { ...state.instellingen, ...rij };
    verversBoodschappenAlsZichtbaar();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !state.loaded) return;
    try {
      state.instellingen = await db.fetchInstellingen();
      verversBoodschappenAlsZichtbaar();
    } catch (_) { /* geen verbinding: volgende keer weer */ }
  });
}
function verversBoodschappenAlsZichtbaar() {
  if (state.activeTab === 'boodschappen' && !state.modal) rerender();
}

// Kopieert tekst naar het klembord (met een vangnet voor oudere browsers).
async function copyText(tekst) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(tekst); return true; }
  } catch (_) { /* val terug op de oude methode */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = tekst;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) { return false; }
}

// Toont even een korte tekst op een knop (bv. "Gekopieerd ✓") en zet hem terug.
function flashButton(el, tekst) {
  const oud = el.innerHTML;
  el.innerHTML = escapeHtml(tekst);
  setTimeout(() => { if (el.isConnected) { el.innerHTML = oud; hydrateIcons(); } }, 1800);
}

function werkSplitsBij(block) {
  if (!block) return;
  const regels = block.querySelector('.onderdeel-instructies').value.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
  const stappen = schoneStappen(regels);
  const tot = block.dataset.tot === '' ? null : Number(block.dataset.tot);
  block.querySelector('.splits').innerHTML = splitsHtml(stappen, tot);
  hydrateIcons();
}

function onContainerInput(e) {
  const t = e.target;
  if (t && t.matches && t.matches('.onderdeel-instructies')) { werkSplitsBij(t.closest('.onderdeel-block')); return; }
  if (t && t.matches && t.matches('[data-surprise-tijd]') && state.modal && state.modal.type === 'surprise') {
    state.modal.maxTijd = t.value;
    return;
  }
  if (t && t.matches && t.matches('[data-prompt-extra]') && state.modal && state.modal.step === 'prompt') {
    state.instellingen = { ...state.instellingen, prompt_extra: t.value };
    const pv = document.getElementById('prompt-preview');
    if (pv) pv.value = huidigePrompt();
  }
}

async function onContainerChange(e) {
  const t = e.target;
  if (t && t.matches && t.matches('[data-prompt-extra]')) {
    try { await db.updateInstellingen({ prompt_extra: t.value }); }
    catch (err) { console.error(err); if (state.modal) { state.modal.error = 'Je extra regels konden niet worden bewaard (is schema.sql opnieuw gedraaid?). Ze werken wel voor deze keer.'; rerender(); } }
    return;
  }
  if (t && t.matches && t.matches('[data-pick-alles]') && state.modal && state.modal.type === 'pick') {
    state.modal.alles = t.checked;
    rerender();
    return;
  }
  if (t && t.matches && t.matches('[data-surprise-extra]') && state.modal && state.modal.type === 'surprise') {
    state.modal.metExtra = t.checked;
    rerender();
    return;
  }
  if (t && t.matches && t.matches('[data-surprise-dag]') && state.modal && state.modal.type === 'surprise') {
    state.modal.dagen[t.dataset.surpriseDag] = t.checked;
    state.modal.error = '';
    rerender();
    return;
  }
  if (t && t.matches && t.matches('[data-prompt-ing]') && state.modal) {
    state.modal.metIngredienten = t.checked;
    rerender();
    return;
  }
  if (t && t.matches && t.matches('[data-share-optie]') && state.modal && state.modal.type === 'share') {
    state.modal[t.dataset.shareOptie] = t.checked;
    state.modal.error = '';
    rerender();
    return;
  }
  if (!t || !t.matches || !t.matches('[data-afdeling-select]')) return;
  const id = t.dataset.id;
  const afdelingId = t.value || null;
  try {
    await db.setIngredientAfdelingen([{ id, afdeling_id: afdelingId }]);
    state.ingredients = state.ingredients.map((i) => (i.id === id ? { ...i, afdeling_id: afdelingId } : i));
    if (state.modal && state.modal.zonderAfdeling && afdelingId) {
      const row = t.closest('.manage-row');
      if (row) row.remove();
    }
    const zonderKnop = document.querySelector('[data-action="manage-toggle-zonder"]');
    if (zonderKnop && zonderKnop.lastChild) {
      zonderKnop.lastChild.textContent = ` Zonder afdeling (${state.ingredients.filter((i) => !i.afdeling_id).length})`;
    }
  } catch (err) {
    state.modal.error = (err && err.message) || 'Opslaan mislukt.';
    rerender();
  }
}

function onContainerClick(e) {
  if (e.target.classList && e.target.classList.contains('modal-backdrop')) {
    if (state.confirm) { state.confirm = null; rerender(); return; }
    closeModal();
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  Promise.resolve(handleAction(el.dataset.action, el)).catch((err) => {
    console.error(err);
    window.alert('Er ging iets mis: ' + ((err && err.message) || 'onbekende fout'));
  });
}

function renderLoading() {
  return `<div style="min-height:60vh;display:flex;align-items:center;justify-content:center">
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px">
      ${icon('loader-2', 'spin')}
      <span class="text-sm text-soft">MMenu-Planner wordt geladen...</span>
    </div>
  </div>`;
}

function renderLoadError(msg) {
  return `<div style="min-height:60vh;display:flex;align-items:center;justify-content:center;padding:20px">
    <div class="card" style="padding:24px;max-width:480px;text-align:center">
      ${icon('alert-circle')}
      <h2 class="display mt-4" style="font-size:17px">Kon de gegevens niet laden</h2>
      <p class="text-sm text-soft mt-4">${escapeHtml(msg)}</p>
      <p class="text-sm text-soft mt-4">Controleer of config.js is ingevuld met je Supabase-project en of schema.sql is uitgevoerd.</p>
    </div>
  </div>`;
}

// ─────────────────────────────────────────── Render (top-level)
function rerender() {
  if (cook.tick && !(state.modal && state.modal.type === 'cook')) stopCookRuntime();
  root.innerHTML = renderMain();
  modalRoot.innerHTML = renderModalRoot();
  hydrateIcons();
  wireDynamicListeners();
}

function renderMain() {
  return `${renderHeaderNav()}${renderDemoBanner()}<main class="wrap">${renderActiveView()}</main>`;
}

function renderDemoBanner() {
  if (!DEMO_MODE) return '';
  return `
    <div class="wrap mt-4">
      <div class="banner banner-info" style="margin-bottom:0">
        ${icon('sparkles')}
        <span>Demo-modus: Supabase is nog niet ingesteld, dus je ziet voorbeeldrecepten. Wijzigingen worden niet bewaard totdat je <span class="mono">config.js</span> invult (zie README.md).</span>
      </div>
    </div>
  `;
}

function renderActiveView() {
  if (state.activeTab === 'weekmenu') return renderWeekmenu();
  if (state.activeTab === 'koelkast') return renderKoelkast();
  if (state.activeTab === 'boodschappen') return renderBoodschappen();
  return renderRecepten();
}

function renderModalRoot() {
  let html = '';
  if (state.modal) {
    if (state.modal.type === 'add') html += renderAddModal();
    else if (state.modal.type === 'view') html += renderViewModal(getRecipe(state.modal.id));
    else if (state.modal.type === 'edit') html += renderEditModal(getRecipe(state.modal.id));
    else if (state.modal.type === 'pick') html += renderPickModal(state.modal.day, state.modal.slot);
    else if (state.modal.type === 'manage') html += renderManageModal();
    else if (state.modal.type === 'shop-item') html += renderShopItemModal(state.modal.key);
    else if (state.modal.type === 'share') html += renderShareModal();
    else if (state.modal.type === 'surprise') html += renderSurpriseModal();
    else if (state.modal.type === 'cook') html += renderCookModal();
  }
  if (state.confirm) html += renderConfirmDialog(state.confirm.message);
  return html;
}

function getRecipe(id) {
  return state.recipes.find((r) => r.id === id);
}

// ─────────────────────────────────────────── Header / navigatie
function renderHeaderNav() {
  const tabs = [
    { key: 'recepten', label: 'Recepten', icon: 'chef-hat' },
    { key: 'weekmenu', label: 'Weekmenu', icon: 'calendar' },
    { key: 'koelkast', label: 'Koelkast', icon: 'refrigerator' },
    { key: 'boodschappen', label: 'Boodschappen', icon: 'shopping-cart' }
  ];
  return `
    <div class="header">
      <div class="wrap header-top">
        <div class="brand">${icon('chef-hat')}<span class="display">MMenu-Planner</span></div>
        <div class="flex gap-2">
          <button class="btn btn-outline btn-sm" data-action="refresh" aria-label="Vernieuwen" title="Vernieuwen">${icon('refresh-cw')}</button>
          <button class="btn btn-outline btn-sm" data-action="open-manage">${icon('settings')} Beheren</button>
          <button class="btn btn-primary btn-sm" data-action="open-add">${icon('plus')} Nieuw recept</button>
        </div>
      </div>
      <div class="wrap nav">
        ${tabs.map((t) => `
          <button class="nav-tab ${state.activeTab === t.key ? 'active' : ''}" data-action="tab" data-tab="${t.key}">
            ${icon(t.icon)} ${t.label}
          </button>
        `).join('')}
      </div>
    </div>
  `;
}

// ─────────────────────────────────────────── Kenmerk-pills & kaarten
// Op de kaart tonen we de gang alleen als het geen hoofdgerecht is; in het detailscherm altijd.
function gangPill(recipe, altijd) {
  const g = recipe.gang || 'Hoofdgerecht';
  return altijd || g !== 'Hoofdgerecht' ? renderPill('gang', g) : '';
}

function renderPill(field, value) {
  const s = KENMERK_STYLE[field];
  return `<span class="pill" style="background:${s.bg};color:${s.color}">${icon(s.icon)}${escapeHtml(value)}</span>`;
}

// Een bron kan een link zijn (https://...) of gewone tekst, bv. "Ottolenghi Simple, blz 45".
function bronInfo(bron) {
  const b = (bron || '').trim();
  if (!b) return null;
  if (/^https?:\/\//i.test(b)) {
    let tekst = b;
    try { tekst = new URL(b).hostname.replace(/^www\./, ''); } catch (_) { /* laat de volledige link staan */ }
    return { url: b, tekst };
  }
  return { url: null, tekst: b };
}

function tijdTekst(recipe) {
  const voorb = recipe.voorbereidingstijd > 0 && recipe.oventijd > 0 ? ` · ${recipe.voorbereidingstijd} min voorbereiding` : '';
  return `${recipe.bereidingstijd} min${voorb}`;
}

// ─────────────────────────────────────────── Gekookt-statistiek
function localISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function kookStats(recipeId) {
  const rijen = state.gekookt.filter((g) => g.recipe_id === recipeId);
  if (!rijen.length) return { laatst: '', aantal: 0 };
  return { laatst: rijen.map((g) => g.datum).sort().pop(), aantal: rijen.length };
}

function relatieveTijd(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const nu = new Date();
  const dagen = Math.round((new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()) - new Date(y, m - 1, d)) / 86400000);
  if (dagen <= 0) return 'vandaag';
  if (dagen === 1) return 'gisteren';
  if (dagen < 14) return `${dagen} dagen geleden`;
  if (dagen < 60) return `${Math.floor(dagen / 7)} weken geleden`;
  if (dagen < 365) return `${Math.floor(dagen / 30)} maanden geleden`;
  return 'meer dan een jaar geleden';
}

function laatstGekooktTekst(recipeId) {
  const s = kookStats(recipeId);
  return s.aantal ? `Laatst gekookt: ${relatieveTijd(s.laatst)} · ${s.aantal}×` : '';
}

// Datum van een weekmenu-dag in de huidige week (zo t/m za), nooit in de toekomst.
function dagDatum(dag) {
  const nu = new Date();
  const zondag = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() - nu.getDay());
  const doel = new Date(zondag.getFullYear(), zondag.getMonth(), zondag.getDate() + DAGEN.indexOf(dag));
  return localISO(doel > nu ? nu : doel);
}

function sortRecipes(list, sort) {
  if (sort !== 'lang') return list;
  return list.slice().sort((x, y) => {
    const lx = kookStats(x.id).laatst, ly = kookStats(y.id).laatst;
    if (lx !== ly) return lx < ly ? -1 : 1; // nooit gekookt ('') eerst, dan het langst geleden
    return new Date(x.aangemaakt) - new Date(y.aangemaakt);
  });
}

function renderRecipeCard(recipe, matchInfo, action) {
  const tags = recipe.tags || [];
  return `
    <div class="card recipe-card" data-action="${action || 'open-view'}" data-id="${recipe.id}">
      <h3 class="display">${recipe.favoriet ? `<span class="fav-hart">♥</span> ` : ''}${escapeHtml(recipe.titel)}</h3>
      <div class="pills">
        ${gangPill(recipe)}${renderPill('basis', recipe.basis)}${renderPill('proteine', recipe.proteine)}${renderPill('keuken', recipe.keuken)}
      </div>
      ${tags.length ? `<div class="pills mb-2">${tags.map((t) => `<span class="tag-chip-sm">${escapeHtml(t.naam)}</span>`).join('')}</div>` : ''}
      <div class="recipe-meta mono">
        <span>${icon('clock')}${tijdTekst(recipe)}</span>
        <span>${icon('users')}${recipe.personen}p</span>
      </div>
      ${laatstGekooktTekst(recipe.id) ? `<div class="recipe-bron">${icon('chef-hat')}<span>${laatstGekooktTekst(recipe.id)}</span></div>` : ''}
      ${(() => { const b = bronInfo(recipe.bron); return b ? `<div class="recipe-bron">${icon(b.url ? 'link' : 'book-open')}<span>${escapeHtml(b.tekst)}</span></div>` : ''; })()}
      ${matchInfo ? `
        <div class="mt-4">
          <div class="flex justify-between text-sm mb-1"><span>${matchInfo.matched}/${matchInfo.total} in huis</span><span>${matchInfo.pct}%</span></div>
          <div class="progress-track"><div class="progress-fill" style="width:${matchInfo.pct}%"></div></div>
        </div>` : ''}
    </div>
  `;
}

function renderEmptyState(iconName, text, action) {
  return `
    <div class="card empty-state">
      ${icon(iconName)}
      <p class="text-sm" style="margin:0">${escapeHtml(text)}</p>
      ${action ? `<button class="btn btn-primary" data-action="${action.action}">${escapeHtml(action.label)}</button>` : ''}
    </div>
  `;
}

function bannerError(msg) {
  return `<div class="banner banner-error">${icon('alert-circle')}<span>${escapeHtml(msg)}</span></div>`;
}

// ─────────────────────────────────────────── Filterbalk (gedeeld door Recepten-tab en dagkeuze-modal)
function optionListHtml(options, value) {
  return `<option value="">Alle</option>` + options.map((o) => `<option value="${escapeHtml(o)}" ${o === value ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('');
}

function renderFilterBarInner(showSortFridge) {
  const f = state.filters;
  const active = f.gang || f.basis || f.proteine || f.keuken || f.tag || f.maxTijd || f.zoek || f.favoriet || f.sort;
  return `
    <div class="card flex flex-wrap items-end gap-3" style="padding:14px">
      <div style="flex:1;min-width:160px">
        <label class="field-label">Zoeken</label>
        <input class="input" name="f-zoek" placeholder="Titel of ingrediënt..." value="${escapeHtml(f.zoek)}">
      </div>
      <div><label class="field-label">Gang</label><select class="input" name="f-gang">${optionListHtml(gangNamen(), f.gang)}</select></div>
      <div><label class="field-label">Basis</label><select class="input" name="f-basis">${optionListHtml(basisNamen(), f.basis)}</select></div>
      <div><label class="field-label">Proteïne</label><select class="input" name="f-proteine">${optionListHtml(proteineNamen(), f.proteine)}</select></div>
      <div><label class="field-label">Keuken</label><select class="input" name="f-keuken">${optionListHtml(keukenNamen(), f.keuken)}</select></div>
      <div><label class="field-label">Tag</label><select class="input" name="f-tag">${optionListHtml(state.tags.map((t) => t.naam), f.tag)}</select></div>
      <div style="width:110px"><label class="field-label">Max. tijd</label><input class="input" type="number" min="0" name="f-maxtijd" placeholder="min" value="${escapeHtml(f.maxTijd)}"></div>
      <div><label class="field-label">Sorteren</label><select class="input" name="f-sort"><option value="">Nieuwste eerst</option><option value="lang" ${f.sort === 'lang' ? 'selected' : ''}>Lang niet gemaakt</option></select></div>
      <label class="flex items-center gap-2 text-sm" style="padding-bottom:9px"><input type="checkbox" name="f-fav" ${f.favoriet ? 'checked' : ''}> Alleen favorieten</label>
      ${showSortFridge ? `<label class="flex items-center gap-2 text-sm" style="padding-bottom:9px"><input type="checkbox" name="f-sortfridge" ${state.pickerSortFridge ? 'checked' : ''}> Sorteer op koelkastmatch</label>` : ''}
      ${active ? `<button type="button" class="btn btn-outline btn-sm" data-action="clear-filters">${icon('x')} Wis filters</button>` : ''}
    </div>
  `;
}

function filterRecipes(recipes, filters) {
  return recipes.filter((r) => {
    if (filters.gang && (r.gang || 'Hoofdgerecht') !== filters.gang) return false;
    if (filters.basis && r.basis !== filters.basis) return false;
    if (filters.proteine && r.proteine !== filters.proteine) return false;
    if (filters.keuken && r.keuken !== filters.keuken) return false;
    if (filters.tag && !(r.tags || []).some((t) => t.naam === filters.tag)) return false;
    if (filters.maxTijd && r.bereidingstijd > Number(filters.maxTijd)) return false;
    if (filters.favoriet && !r.favoriet) return false;
    if (filters.zoek) {
      const q = filters.zoek.toLowerCase();
      const inTitle = r.titel.toLowerCase().includes(q);
      const inIng = alleIngredienten(r).some((i) => (i.naam || '').toLowerCase().includes(q));
      const inBron = (r.bron || '').toLowerCase().includes(q);
      if (!inTitle && !inIng && !inBron) return false;
    }
    return true;
  });
}

function wireFilterBar(barId, resultsId, renderResultsFn) {
  const bar = document.getElementById(barId);
  if (!bar) return;
  const refresh = () => {
    const target = document.getElementById(resultsId);
    if (target) { target.innerHTML = renderResultsFn(); hydrateIcons(); }
  };
  const rebuildBar = (showSortFridge) => {
    bar.innerHTML = renderFilterBarInner(showSortFridge);
    hydrateIcons();
    wireFilterBar(barId, resultsId, renderResultsFn);
    refresh();
  };
  const hasSortFridge = !!bar.querySelector('[name="f-sortfridge"]');
  const zoek = bar.querySelector('[name="f-zoek"]');
  const gang = bar.querySelector('[name="f-gang"]');
  const basis = bar.querySelector('[name="f-basis"]');
  const proteine = bar.querySelector('[name="f-proteine"]');
  const keuken = bar.querySelector('[name="f-keuken"]');
  const tag = bar.querySelector('[name="f-tag"]');
  const maxTijd = bar.querySelector('[name="f-maxtijd"]');
  const sortFridge = bar.querySelector('[name="f-sortfridge"]');
  const sortSel = bar.querySelector('[name="f-sort"]');
  const favBox = bar.querySelector('[name="f-fav"]');
  if (sortSel) sortSel.addEventListener('change', () => { state.filters.sort = sortSel.value; rebuildBar(hasSortFridge); });
  if (favBox) favBox.addEventListener('change', () => { state.filters.favoriet = favBox.checked; rebuildBar(hasSortFridge); });
  if (zoek) zoek.addEventListener('input', () => { state.filters.zoek = zoek.value; refresh(); });
  if (maxTijd) maxTijd.addEventListener('input', () => { state.filters.maxTijd = maxTijd.value; refresh(); });
  if (gang) gang.addEventListener('change', () => { state.filters.gang = gang.value; rebuildBar(hasSortFridge); });
  if (basis) basis.addEventListener('change', () => { state.filters.basis = basis.value; rebuildBar(hasSortFridge); });
  if (proteine) proteine.addEventListener('change', () => { state.filters.proteine = proteine.value; rebuildBar(hasSortFridge); });
  if (keuken) keuken.addEventListener('change', () => { state.filters.keuken = keuken.value; rebuildBar(hasSortFridge); });
  if (tag) tag.addEventListener('change', () => { state.filters.tag = tag.value; rebuildBar(hasSortFridge); });
  if (sortFridge) sortFridge.addEventListener('change', () => { state.pickerSortFridge = sortFridge.checked; rebuildBar(hasSortFridge); });
}

// ─────────────────────────────────────────── Tab: Recepten
function renderRecepten() {
  return `
    <div id="recepten-filterbar" class="mb-4">${renderFilterBarInner(false)}</div>
    <div id="recepten-results">${renderReceptenResults()}</div>
  `;
}

function renderReceptenResults() {
  if (state.recipes.length === 0) {
    return renderEmptyState('chef-hat', 'Nog geen recepten bewaard. Voeg je eerste recept toe.', { label: 'Nieuw recept', action: 'open-add' });
  }
  const filtered = sortRecipes(filterRecipes(state.recipes, state.filters), state.filters.sort);
  if (filtered.length === 0) return renderEmptyState('search', 'Geen recepten gevonden met deze filters.');
  return `<div class="grid grid-3">${filtered.map((r) => renderRecipeCard(r)).join('')}</div>`;
}

// ─────────────────────────────────────────── Tab: Weekmenu
function renderWeekmenu() {
  const filled = DAGEN.filter((d) => state.weekmenu[d] || heeftExtra(d)).length;
  return `
    <div class="card mb-4" style="padding:16px">
      <div class="flex justify-between items-center flex-wrap gap-3">
        <div>
          <h2 class="display" style="font-size:18px;margin:0 0 2px">Weekmenu</h2>
          <p class="text-sm text-soft" style="margin:0">${filled} van de 7 dagen gepland</p>
        </div>
        <div class="flex items-center gap-3 flex-wrap" style="max-width:100%">
          <div class="flex items-center gap-2">
            <span class="text-sm" style="white-space:nowrap">Standaard personen</span>
            <div class="stepper">
              <button data-action="huishoud-min">${icon('minus')}</button>
              <span class="mono">${state.instellingen.huishoud_personen}</span>
              <button data-action="huishoud-plus">${icon('plus')}</button>
            </div>
          </div>
          <div class="flex gap-2 flex-wrap">
            <button class="btn btn-outline" style="white-space:nowrap" data-action="open-surprise">${icon('sparkles')} Verras me</button>
            ${filled > 0 ? `<button class="btn btn-outline" style="white-space:nowrap" data-action="open-share">${icon('share-2')} Delen</button>` : ''}
            ${filled > 0 ? `<button class="btn btn-outline" style="white-space:nowrap" data-action="ask-clear-week">${icon('trash-2')} Weekmenu leegmaken</button>` : ''}
            <button class="btn btn-primary" style="white-space:nowrap" data-action="go-shopping">${icon('shopping-cart')} Boodschappenlijst</button>
          </div>
        </div>
      </div>
    </div>
    ${state.surprise ? `
      <div class="banner banner-info mb-4" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <span>${icon('sparkles')} ${escapeHtml(state.surprise.melding)}</span>
        <button class="btn btn-outline btn-sm" data-action="surprise-undo">${icon('undo-2')} Ongedaan maken</button>
      </div>` : ''}
    <div class="week-grid">${DAGEN.map((d) => renderWeekDay(d)).join('')}</div>
  `;
}

function heeftExtra(dag) {
  const e = state.weekmenuExtra[dag];
  return !!e && Object.keys(e).some((k) => e[k]);
}

function renderWeekExtra(dag) {
  const e = state.weekmenuExtra[dag] || {};
  const rijen = WEEK_SLOTS.filter((s) => e[s.key]).map((s) => {
    const r = getRecipe(e[s.key].recipeId);
    if (!r) return '';
    const p = e[s.key].personen || r.personen || 1;
    return `
      <div class="week-extra">
        <div class="flex items-center gap-2" style="justify-content:space-between">
          <span class="week-extra-label">${s.kort}</span>
          <button class="btn btn-outline btn-icon btn-sm" data-action="remove-extra" data-day="${dag}" data-slot="${s.key}" aria-label="Verwijder ${s.gang.toLowerCase()}">${icon('x')}</button>
        </div>
        <div class="week-extra-titel" data-action="open-view" data-id="${r.id}" title="Open recept">${escapeHtml(r.titel)}</div>
        <div class="stepper stepper-sm">
          <button data-action="extra-personen-min" data-day="${dag}" data-slot="${s.key}">${icon('minus')}</button>
          <span class="mono">${p}</span>
          <button data-action="extra-personen-plus" data-day="${dag}" data-slot="${s.key}">${icon('plus')}</button>
        </div>
      </div>`;
  }).join('');
  const knoppen = WEEK_SLOTS.filter((s) => !e[s.key]).map((s) =>
    `<button class="btn btn-outline btn-sm week-plus" data-action="open-pick-extra" data-day="${dag}" data-slot="${s.key}" title="Voeg ${s.gang.toLowerCase()} toe">+ ${s.kort}</button>`).join('');
  return `${rijen}${knoppen ? `<div class="week-plus-rij">${knoppen}</div>` : ''}`;
}

function dagGekookt(dag, recipe) {
  const datum = dagDatum(dag);
  return state.gekookt.find((g) => g.recipe_id === recipe.id && g.datum === datum) || null;
}

function renderWeekDay(dag) {
  const entry = state.weekmenu[dag];
  const recipe = entry ? getRecipe(entry.recipeId) : null;
  const personen = entry ? (entry.personen || (recipe && recipe.personen) || 1) : null;
  return `
    <div class="card" style="padding:12px;display:flex;flex-direction:column;min-height:190px">
      <div class="mono text-soft" style="font-size:11px;font-weight:600;margin-bottom:8px">${DAG_NAMEN[dag]}</div>
      ${recipe ? `
        <div style="flex:1;display:flex;flex-direction:column">
          <div class="week-titel" style="font-weight:600;font-size:13.5px;margin-bottom:8px;flex:1;cursor:pointer" data-action="open-view" data-id="${recipe.id}" title="Open recept">${escapeHtml(recipe.titel)}</div>
          <div class="pills mb-2">${renderPill('basis', recipe.basis)}${renderPill('proteine', recipe.proteine)}</div>
          <div class="recipe-meta mono mb-2"><span>${icon('clock')}${recipe.bereidingstijd} min</span></div>
          <div class="flex items-center gap-2 mb-2">
            <span class="text-sm text-soft">${icon('users')}</span>
            <div class="stepper">
              <button data-action="day-personen-min" data-day="${dag}">${icon('minus')}</button>
              <span class="mono">${personen}</span>
              <button data-action="day-personen-plus" data-day="${dag}">${icon('plus')}</button>
            </div>
          </div>
          ${state.surprise && state.surprise.ids[dag] === recipe.id ? `<button class="btn btn-outline btn-sm btn-block mb-2" data-action="surprise-other" data-day="${dag}">${icon('refresh-cw')} Ander voorstel</button>` : ''}
          <button class="btn btn-outline btn-sm btn-block mb-2" data-action="open-cook" data-id="${recipe.id}" data-personen="${personen}">${icon('chef-hat')} Kookmodus</button>
          <button class="btn ${dagGekookt(dag, recipe) ? 'btn-primary' : 'btn-outline'} btn-sm btn-block mb-2" data-action="toggle-gekookt-dag" data-day="${dag}">${icon('check')} Gekookt</button>
          <div class="flex gap-2">
            <button class="btn btn-outline btn-sm" style="flex:1" data-action="open-pick" data-day="${dag}">Wijzig</button>
            <button class="btn btn-outline btn-sm btn-icon" data-action="remove-day" data-day="${dag}">${icon('x')}</button>
          </div>
        </div>
      ` : `
        <button class="btn btn-outline btn-block" style="flex:1;flex-direction:column;border-style:dashed" data-action="open-pick" data-day="${dag}">
          ${icon('plus')}<span style="margin-top:4px">Kies recept</span>
        </button>
      `}
      ${renderWeekExtra(dag)}
    </div>
  `;
}

// ─────────────────────────────────────────── Tab: Koelkast
function renderKoelkast() {
  return `
    <div class="card mb-4" style="padding:16px">
      <h2 class="display" style="font-size:18px;margin:0 0 4px">Koelkast</h2>
      <p class="text-sm text-soft mb-3">Vul in wat je in huis hebt, dan zie je welke recepten je er (bijna) mee kunt maken.</p>
      <div class="flex gap-2 mb-3">
        <input id="fridge-input" class="input" style="flex:1" placeholder="Bijv. ui, kipfilet, kokosmelk...">
        <button class="btn btn-primary btn-icon" data-action="add-fridge-item">${icon('plus')}</button>
      </div>
      <div class="flex flex-wrap gap-2">
        ${state.fridge.length === 0 ? `<span class="text-sm text-soft">Nog niets toegevoegd.</span>` :
          state.fridge.map((item) => `<span class="tag-chip">${escapeHtml(item.naam)}<button data-action="remove-fridge-item" data-id="${item.id}">${icon('x')}</button></span>`).join('')}
      </div>
    </div>
    <h3 class="display mb-3" style="font-size:16px">Recepten op basis van je koelkast</h3>
    ${renderKoelkastResults()}
  `;
}

function renderKoelkastResults() {
  if (state.fridge.length === 0) return renderEmptyState('refrigerator', 'Voeg ingrediënten toe om suggesties te zien.');
  const fridgeNames = state.fridge.map((f) => f.naam);
  const scored = state.recipes
    .map((r) => ({ recipe: r, match: fridgeMatchForRecipe(r, fridgeNames) }))
    .filter((x) => x.match.total > 0)
    .sort((a, b) => b.match.pct - a.match.pct);
  if (scored.length === 0) return renderEmptyState('refrigerator', 'Nog geen match. Voeg meer ingrediënten toe of bewaar meer recepten.');
  return `<div class="grid grid-3">${scored.map((x) => renderRecipeCard(x.recipe, x.match)).join('')}</div>`;
}

// ─────────────────────────────────────────── Tab: Boodschappenlijst
// Eén bron voor scherm én deeltekst: de lijst per afdeling, rekening houdend
// met Thuis/Alles (basisvoorraad verborgen of niet) en de koelkast.
function getShoppingView() {
  const fridgeNames = state.fridge.map((f) => f.naam);
  const list = buildShoppingList(state.weekmenu, state.recipes, fridgeNames, state.weekmenuExtra);
  const thuis = state.instellingen.boodschappen_thuis !== false;
  const byIng = Object.fromEntries(state.ingredients.map((i) => [i.id, i]));
  const isBasis = (item) => !!(item.ingredientId && byIng[item.ingredientId] && byIng[item.ingredientId].altijd_in_huis);
  const hidden = thuis ? list.filter(isBasis) : [];
  const visible = thuis ? list.filter((i) => !isBasis(i)) : list;
  const teKopen = visible.filter((i) => !i.inHuis);
  const alInHuis = visible.filter((i) => i.inHuis);
  const afdelingVan = (item) => (byIng[item.ingredientId] ? byIng[item.ingredientId].afdeling_id : null);
  const groepen = [];
  state.afdelingen.forEach((afd) => {
    const items = teKopen.filter((i) => afdelingVan(i) === afd.id);
    if (items.length) groepen.push({ titel: afd.naam, items });
  });
  const bekend = new Set(state.afdelingen.map((afd) => afd.id));
  const rest = teKopen.filter((i) => !bekend.has(afdelingVan(i)));
  if (rest.length) groepen.push({ titel: 'Nog niet ingedeeld', items: rest });
  return { list, visible, hidden, groepen, alInHuis, thuis };
}

function renderBoodschappen() {
  const v = getShoppingView();
  if (v.list.length === 0) {
    return renderEmptyState('shopping-cart', 'Je weekmenu is nog leeg. Plan eerst een paar dagen in.', { label: 'Naar weekmenu', action: 'go-weekmenu' });
  }
  const checked = state.instellingen.boodschappen_vinkjes || {};
  const checkedCount = v.visible.filter((i) => checked[i.key]).length;
  const uitleg = v.thuis
    ? (v.hidden.length ? `${v.hidden.length} basisproduct${v.hidden.length === 1 ? '' : 'en'} (altijd in huis) staan niet op de lijst.` : '')
    : 'Alles wordt getoond, ook je basisvoorraad.';
  return `
    <div class="card mb-4" style="padding:16px">
      <div class="flex justify-between items-center flex-wrap gap-3">
        <div>
          <h2 class="display" style="font-size:18px;margin:0 0 2px">Boodschappenlijst</h2>
          <p class="text-sm text-soft" style="margin:0">${checkedCount} van ${v.visible.length} afgevinkt</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <button class="btn btn-outline btn-sm" data-action="open-share">${icon('share-2')} Delen</button>
          <button class="btn btn-outline btn-sm" data-action="clear-checked">${icon('rotate-ccw')} Wis vinkjes</button>
        </div>
      </div>
      <div class="flex items-center gap-2 flex-wrap mt-4">
        <button class="btn btn-sm ${v.thuis ? 'btn-primary' : 'btn-outline'}" data-action="set-thuis" data-waarde="1">${icon('home')} Thuis</button>
        <button class="btn btn-sm ${v.thuis ? 'btn-outline' : 'btn-primary'}" data-action="set-thuis" data-waarde="0">${icon('luggage')} Alles</button>
        ${uitleg ? `<span class="text-sm text-soft">${escapeHtml(uitleg)}</span>` : ''}
      </div>
    </div>
    ${v.visible.length === 0 ? renderEmptyState('shopping-cart', 'Alles op je lijst is al in huis.') : ''}
    ${v.groepen.map((g) => renderShopSection(g.titel, g.items, checked)).join('')}
    ${v.alInHuis.length ? renderShopSection('Al in huis', v.alInHuis, checked, true) : ''}
  `;
}

function renderShopSection(title, items, checked, muted) {
  const klaar = items.filter((i) => checked[i.key]).length;
  const alles = items.length > 0 && klaar === items.length;
  return `
    <div class="card mb-4" style="padding:16px;${muted ? 'opacity:.75;' : alles ? 'opacity:.55;' : ''}">
      <h3 class="display" style="font-size:15px;margin:0 0 10px">${escapeHtml(title)} <span class="mono text-soft" style="font-size:12px;font-weight:400">(${klaar}/${items.length})</span></h3>
      ${[...items.filter((i) => !checked[i.key]), ...items.filter((i) => checked[i.key])].map((item) => `
        <div class="shop-item ${checked[item.key] ? 'checked' : ''}">
          <input type="checkbox" data-action="toggle-checked" data-key="${item.key}" ${checked[item.key] ? 'checked' : ''}>
          <span class="naam" data-action="open-shop-item" data-key="${escapeHtml(item.key)}" style="cursor:pointer" title="Toon in welke recepten">${escapeHtml(item.naam)}</span>
          <span class="mono hoeveelheid">${item.hoeveelheid != null ? item.hoeveelheid : ''} ${escapeHtml(item.eenheid)}</span>
        </div>
      `).join('')}
    </div>
  `;
}

// ─────────────────────────────────────────── Kookmodus
const cook = { timers: [], tick: null, wake: null, audio: null, nextId: 1 };

function mmss(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(r).padStart(2, '0');
}

async function requestWake() {
  try {
    if ('wakeLock' in navigator) {
      cook.wake = await navigator.wakeLock.request('screen');
      cook.wake.addEventListener('release', () => { cook.wake = null; });
      if (state.modal && state.modal.type === 'cook') { state.modal.wake = true; const el = document.getElementById('cook-wake'); if (el) el.hidden = false; }
    }
  } catch (_) { /* niet ondersteund of geweigerd: het scherm kan dan dimmen */ }
}

function startCookRuntime() {
  requestWake();
  if (!cook.tick) cook.tick = setInterval(cookTick, 1000);
}

function stopCookRuntime() {
  if (cook.tick) clearInterval(cook.tick);
  cook.tick = null;
  cook.timers = [];
  try { if (cook.wake) cook.wake.release(); } catch (_) { /* niets aan te doen */ }
  cook.wake = null;
}

// Swipe in de kookmodus: naar links = volgende, naar rechts = vorige.
let swipeStart = null;
document.addEventListener('touchstart', (e) => {
  swipeStart = e.target.closest && e.target.closest('.cook-body') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!swipeStart || !state.modal || state.modal.type !== 'cook') return;
  const dx = e.changedTouches[0].clientX - swipeStart.x;
  const dy = e.changedTouches[0].clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const knop = document.querySelector(dx < 0 ? '.cook-nav [data-action="cook-next"]' : '.cook-nav [data-action="cook-prev"]');
  if (knop && !knop.disabled) knop.click();
}, { passive: true });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.modal && state.modal.type === 'cook') {
    if (!cook.wake) requestWake();
    cookTick();
  }
});

function cookAlarm() {
  try { if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]); } catch (_) { /* geen trilfunctie */ }
  try {
    const ctx = cook.audio;
    if (!ctx) return;
    [0, 0.4, 0.8].forEach((t) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = 880; osc.connect(gain); gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.25, ctx.currentTime + t);
      gain.gain.setValueAtTime(0, ctx.currentTime + t + 0.25);
      osc.start(ctx.currentTime + t); osc.stop(ctx.currentTime + t + 0.3);
    });
  } catch (_) { /* geen geluid mogelijk */ }
}

function cookTick() {
  if (!state.modal || state.modal.type !== 'cook') return;
  const nu = Date.now();
  let klaar = false;
  for (const t of cook.timers) {
    if (!t.done && t.eind <= nu) { t.done = true; klaar = true; }
  }
  if (klaar) { cookAlarm(); rerender(); return; }
  document.querySelectorAll('[data-timer-tijd]').forEach((el) => {
    const t = cook.timers.find((x) => String(x.id) === el.dataset.timerTijd);
    if (t && !t.done) el.textContent = mmss(Math.ceil((t.eind - nu) / 1000));
  });
}

function startTimer(seconden, label) {
  try {
    if (!cook.audio && (window.AudioContext || window.webkitAudioContext)) cook.audio = new (window.AudioContext || window.webkitAudioContext)();
    if (cook.audio && cook.audio.state === 'suspended') cook.audio.resume();
  } catch (_) { /* geluid werkt dan niet, trillen/beeld wel */ }
  cook.timers.push({ id: cook.nextId++, label, eind: Date.now() + seconden * 1000, done: false });
}

function bedragTekst(ing, factor) {
  return (ing.delen || []).filter((d) => d.hoeveelheid != null)
    .map((d) => `${Math.round(d.hoeveelheid * factor * 100) / 100}${d.eenheid ? ' ' + d.eenheid : ''}`).join(' + ');
}

function kookChipsHtml(chips, factor) {
  if (!chips || !chips.length) return '';
  return `<div class="cook-chips">${chips.map((c) => {
    const b = bedragTekst(c.ing, factor);
    const meerdere = c.keren.length > 1;
    const nrs = c.keren.length > 1 ? c.keren.slice(0, -1).join(', ') + ' en ' + c.keren[c.keren.length - 1] : '';
    return `<span class="cook-chip ${meerdere ? 'meer' : ''}">${escapeHtml(c.ing.naam)}${b ? ` · <b>${escapeHtml(b)}</b>` : ''}${meerdere ? ` totaal<span class="cook-chip-sub">gebruik je in stap ${nrs}</span>` : ''}</span>`;
  }).join('')}</div>`;
}

function renderCookModal() {
  const m = state.modal;
  const recipe = getRecipe(m.id);
  if (!recipe) return '';
  const schermen = kookSchermen(recipe);
  const i = Math.min(m.stap, schermen.length - 1);
  const sc = schermen[i];
  const laatste = i === schermen.length - 1;
  const factor = recipe.personen > 0 ? m.personen / recipe.personen : 1;
  const pct = Math.round(((i + 1) / schermen.length) * 100);
  const nu = Date.now();
  const sleutel = (n) => `${recipe.id}:${sc.onderdeel.id || sc.onderdeel.naam}:${n}`;
  let inhoud = '';
  let kop = '';
  if (sc.type === 'prep') {
    const klaar = sc.stappen.filter((s) => m.prepKlaar[sleutel(s.nr)]).length;
    kop = 'Voorbereiden';
    inhoud = `
      <p class="text-sm text-soft mb-2">Dit kan in elke volgorde. Tik af wat klaar is (${klaar}/${sc.stappen.length}).</p>
      <div class="cook-prep">${sc.stappen.map((s) => `
        <button class="cook-prep-item ${m.prepKlaar[sleutel(s.nr)] ? 'klaar' : ''}" data-action="cook-prep-toggle" data-key="${escapeHtml(sleutel(s.nr))}">
          <span class="cook-check">${m.prepKlaar[sleutel(s.nr)] ? icon('check') : ''}</span>
          <span style="flex:1;min-width:0"><span class="cook-prep-tekst">${escapeHtml(s.tekst)}</span>${kookChipsHtml(s.chips, factor)}</span>
        </button>`).join('')}</div>
      ${(sc.onderdeel.ingredienten || []).length ? `
        <button class="btn btn-outline btn-sm mb-2" data-action="cook-ing-toggle">${icon(m.ingOpen ? 'chevron-up' : 'chevron-down')} Alle ingrediënten (${sc.onderdeel.ingredienten.length})</button>
        ${m.ingOpen ? `<div class="mb-3">${ingredientenListHtml(sc.onderdeel.ingredienten, factor)}</div>` : ''}` : ''}`;
  } else {
    const timers = timersUitTekst(sc.tekst);
    kop = `Stap ${sc.nr}`;
    const vorige = schermen[i - 1];
    const vorigeTekst = vorige ? (vorige.type === 'prep' ? 'Voorbereiding klaar' : vorige.tekst) : '';
    const hierna = schermen.slice(i + 1, i + 3).map((x) => (x.type === 'prep' ? `Voorbereiden${x.onderdeel.naam ? ': ' + x.onderdeel.naam : ''}` : x.tekst));
    inhoud = `
      ${vorigeTekst ? `<div class="cook-vorige">${icon('check')} <span>${escapeHtml(vorigeTekst)}</span></div>` : ''}
      <div class="cook-stap">${escapeHtml(sc.tekst)}</div>
      ${kookChipsHtml(sc.chips, factor)}
      ${timers.length ? `<div class="flex gap-2 flex-wrap mb-3">${timers.map((t) => `<button class="btn btn-primary" data-action="cook-timer" data-sec="${t.seconden}" data-label="${escapeHtml(t.label)}">${icon('timer')} Start timer ${escapeHtml(t.label)}</button>`).join('')}</div>` : ''}
      ${hierna.length ? `<div class="cook-hierna"><div class="cook-hierna-kop">Hierna</div>${hierna.map((t, n) => `<div class="cook-hierna-stap" style="opacity:${0.55 - n * 0.15}">${escapeHtml(t)}</div>`).join('')}</div>` : ''}
      ${(sc.onderdeel.ingredienten || []).length ? `
        <button class="btn btn-outline btn-sm mb-2" data-action="cook-ing-toggle">${icon(m.ingOpen ? 'chevron-up' : 'chevron-down')} Alle ingrediënten (${sc.onderdeel.ingredienten.length})</button>
        ${m.ingOpen ? `<div class="mb-3">${ingredientenListHtml(sc.onderdeel.ingredienten, factor)}</div>` : ''}` : ''}`;
  }
  const overzicht = m.overzicht ? `
    <div class="cook-overzicht">
      <div class="flex justify-between items-center mb-2"><b class="display">Alle stappen</b><button class="btn btn-outline btn-icon btn-sm" data-action="cook-overzicht" aria-label="Sluiten">${icon('x')}</button></div>
      ${schermen.map((x, n) => `<button class="cook-ov-rij ${n === i ? 'nu' : ''}" data-action="cook-goto" data-i="${n}">
        <span class="mono text-soft">${x.type === 'prep' ? '◦' : x.nr}</span>
        <span>${x.type === 'prep' ? `<b>Voorbereiden${x.onderdeel.naam ? ' · ' + escapeHtml(x.onderdeel.naam) : ''}</b> (${x.stappen.length} dingen)` : escapeHtml(x.tekst)}</span></button>`).join('')}
    </div>` : '';
  return `
    <div class="modal-backdrop cook-backdrop">
      <div class="modal-card cook">
        <div class="flex justify-between items-center gap-3 mb-2">
          <div style="min-width:0">
            <div class="display" style="font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(recipe.titel)}</div>
            <div class="text-sm text-soft">${escapeHtml(kop)}${sc.onderdeel.naam ? ' · ' + escapeHtml(sc.onderdeel.naam) : ''}<span id="cook-wake" ${m.wake ? '' : 'hidden'}> · scherm blijft aan</span></div>
          </div>
          <div class="flex gap-2">
            <button class="btn btn-outline btn-icon" data-action="cook-overzicht" aria-label="Alle stappen">${icon('list')}</button>
            <button class="btn btn-outline btn-icon" data-action="cook-close" aria-label="Sluiten">${icon('x')}</button>
          </div>
        </div>
        <div class="progress-track mb-3"><div class="progress-fill" style="width:${pct}%"></div></div>
        ${cook.timers.length ? `<div class="cook-timers mb-3">${cook.timers.map((t) => `
          <span class="cook-timer ${t.done ? 'klaar' : ''}">
            ${icon('timer')} ${escapeHtml(t.label)} · <b data-timer-tijd="${t.id}">${t.done ? 'Klaar!' : mmss(Math.ceil((t.eind - nu) / 1000))}</b>
            <button class="cook-timer-x" data-action="cook-timer-stop" data-id="${t.id}" aria-label="Stop timer">×</button>
          </span>`).join('')}</div>` : ''}
        <div class="flex items-center gap-2 mb-3 flex-wrap">
          <span class="text-sm">${icon('users')}</span>
          <div class="stepper">
            <button data-action="cook-personen-min">${icon('minus')}</button>
            <span class="mono">${m.personen}</span>
            <button data-action="cook-personen-plus">${icon('plus')}</button>
          </div>
          ${recipe.oventijd > 0 ? `<button class="btn btn-outline btn-sm" style="margin-left:auto" data-action="cook-timer" data-sec="${recipe.oventijd * 60}" data-label="oven ${recipe.oventijd} min">${icon('timer')} Oventimer ${recipe.oventijd} min</button>` : ''}
        </div>
        <div class="cook-body">${inhoud}</div>
        <div class="cook-nav">
          <button class="btn btn-outline" data-action="cook-prev" ${i === 0 ? 'disabled' : ''}>${icon('arrow-left')} Vorige</button>
          ${laatste
            ? `<button class="btn btn-primary" data-action="cook-done">${icon('check')} Klaar, gekookt</button>`
            : `<button class="btn btn-primary" data-action="cook-next">${sc.type === 'prep' ? 'Alles klaar, start met koken' : 'Volgende'} ${icon('arrow-right')}</button>`}
        </div>
        ${overzicht}
      </div>
    </div>
  `;
}

function sluitKookmodus() {
  const m = state.modal;
  state.modal = m && m.terug ? { type: 'view', id: m.id } : null;
  stopCookRuntime();
  rerender();
}

// ─────────────────────────────────────────── Verras me
function renderSurpriseModal() {
  const m = state.modal;
  const aantal = DAGEN.filter((d) => m.dagen[d]).length;
  return `
    <div class="modal-backdrop">
      <div class="modal-card narrow">
        <div class="flex justify-between items-center mb-3">
          <h2 class="display" style="font-size:18px;margin:0">Verras me</h2>
          <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
        </div>
        <p class="text-sm text-soft mb-2">Welke dagen mag ik invullen? Lege dagen staan aan. Een dag die al gevuld is, staat uit: zet hem aan om hem te vervangen.</p>
        ${DAGEN.map((d) => {
          const entry = state.weekmenu[d];
          const recipe = entry ? getRecipe(entry.recipeId) : null;
          return `<label class="share-optie"><input type="checkbox" data-surprise-dag="${d}" ${m.dagen[d] ? 'checked' : ''}>
            <span>${DAG_NAMEN[d]}${recipe ? `<span class="text-sm text-soft"> — al gevuld: ${escapeHtml(recipe.titel)}</span>` : ''}</span></label>`;
        }).join('')}
        <div class="mt-3">
          <label class="field-label">Maximale totale tijd (minuten, leeg = geen grens)</label>
          <input class="input" type="number" min="0" data-surprise-tijd placeholder="bijv. 45" value="${escapeHtml(m.maxTijd || '')}">
        </div>
        <label class="share-optie mt-3"><input type="checkbox" data-surprise-extra ${m.metExtra ? 'checked' : ''}>
          <span>Kies ook een voorgerecht en een nagerecht<span class="text-sm text-soft"> — voor dezelfde dagen, uit je recepten met die gang</span></span></label>
        <p class="text-sm text-soft mt-3">Ik geef voorrang aan favorieten, recepten die je lang niet gekookt hebt en recepten met veel uit je koelkast, en neem nooit een recept dat al in je week staat.</p>
        ${m.error ? `<div class="mt-4">${bannerError(m.error)}</div>` : ''}
        <div class="flex justify-end gap-2 mt-4">
          <button class="btn btn-outline" data-action="close-modal">Annuleren</button>
          <button class="btn btn-primary" data-action="surprise-run" ${aantal ? '' : 'disabled'}>${icon('sparkles')} Verras me (${aantal})</button>
        </div>
      </div>
    </div>
  `;
}

function weekStand(zonderDagen) {
  const week = {};
  DAGEN.forEach((d) => { week[d] = zonderDagen.includes(d) || !state.weekmenu[d] ? null : state.weekmenu[d].recipeId; });
  return week;
}

// Kiest voor elke dag een recept van één gang (voor/na), zonder een recept dat al in die gang staat.
function voorstelExtra(slot, dagen) {
  const week = {};
  DAGEN.forEach((d) => { const e = state.weekmenuExtra[d] && state.weekmenuExtra[d][slot.key]; week[d] = e && !dagen.includes(d) ? e.recipeId : null; });
  return verrasVoorstel({
    recipes: state.recipes.filter((r) => (r.gang || 'Hoofdgerecht') === slot.gang), week, dagen, maxTijd: 0,
    laatstGekookt: (id) => kookStats(id).laatst, fridgeNames: state.fridge.map((f) => f.naam), uitsluiten: []
  }).picks;
}

function voorstelVoor(dagen, maxTijd, uitsluiten) {
  return verrasVoorstel({
    recipes: state.recipes.filter((r) => (r.gang || 'Hoofdgerecht') === 'Hoofdgerecht'), week: weekStand(dagen), dagen, maxTijd,
    laatstGekookt: (id) => kookStats(id).laatst, fridgeNames: state.fridge.map((f) => f.naam), uitsluiten
  });
}

// ─────────────────────────────────────────── Delen (weekmenu en/of boodschappenlijst)
function weekmenuTekst() {
  const regels = ['Weekmenu'];
  let gepland = 0;
  DAGEN.forEach((d) => {
    const entry = state.weekmenu[d];
    const recipe = entry ? getRecipe(entry.recipeId) : null;
    if (recipe) {
      gepland++;
      const personen = entry.personen || recipe.personen;
      regels.push(`${DAG_NAMEN[d]}: ${recipe.titel} (${personen} pers., ${recipe.bereidingstijd} min)`);
    } else if (!heeftExtra(d)) {
      regels.push(`${DAG_NAMEN[d]}: nog niets gepland`);
    } else {
      regels.push(`${DAG_NAMEN[d]}:`);
    }
    WEEK_SLOTS.forEach((s) => {
      const e = state.weekmenuExtra[d] && state.weekmenuExtra[d][s.key];
      const r = e ? getRecipe(e.recipeId) : null;
      if (r) { gepland++; regels.push(`   ${s.gang}: ${r.titel} (${e.personen || r.personen} pers.)`); }
    });
  });
  return gepland ? regels.join('\n') : '';
}

function boodschappenTekst() {
  const v = getShoppingView();
  const checked = state.instellingen.boodschappen_vinkjes || {};
  const groepen = v.groepen
    .map((g) => ({ titel: g.titel, items: g.items.filter((i) => !checked[i.key]) }))
    .filter((g) => g.items.length);
  return groepen.length ? shoppingListToText(groepen) : '';
}

function renderShareModal() {
  const m = state.modal;
  return `
    <div class="modal-backdrop">
      <div class="modal-card narrow">
        <div class="flex justify-between items-center mb-3">
          <h2 class="display" style="font-size:18px;margin:0">Delen</h2>
          <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
        </div>
        <p class="text-sm text-soft mb-2">Wat wil je delen? Het gaat als één bericht, bijvoorbeeld naar WhatsApp.</p>
        <label class="share-optie"><input type="checkbox" data-share-optie="weekmenu" ${m.weekmenu ? 'checked' : ''}> Weekmenu</label>
        <label class="share-optie"><input type="checkbox" data-share-optie="boodschappen" ${m.boodschappen ? 'checked' : ''}> Boodschappenlijst</label>
        ${m.error ? `<div class="mt-4">${bannerError(m.error)}</div>` : ''}
        <div class="flex justify-end gap-2 mt-4">
          <button class="btn btn-outline" data-action="close-modal">Annuleren</button>
          <button class="btn btn-primary" data-action="share-confirm" ${m.weekmenu || m.boodschappen ? '' : 'disabled'}>${icon('share-2')} Delen</button>
        </div>
      </div>
    </div>
  `;
}

function renderShopItemModal(key) {
  const fridgeNames = state.fridge.map((f) => f.naam);
  const item = buildShoppingList(state.weekmenu, state.recipes, fridgeNames, state.weekmenuExtra).find((i) => i.key === key);
  if (!item) return '';
  const fmt = (b) => (b.hoeveelheid != null ? `${b.hoeveelheid} ${escapeHtml(item.eenheid)}`.trim() : '<span class="text-soft">naar smaak</span>');
  return `
    <div class="modal-backdrop">
      <div class="modal-card narrow">
        <div class="flex justify-between items-center mb-4">
          <h2 class="display" style="font-size:18px;margin:0">${escapeHtml(item.naam)}</h2>
          <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
        </div>
        <p class="text-sm text-soft mb-3">Totaal: <span class="mono">${item.hoeveelheid != null ? item.hoeveelheid : ''} ${escapeHtml(item.eenheid)}</span></p>
        ${item.bronnen.map((b) => `
          <div class="flex items-center gap-2 mb-2" style="justify-content:space-between">
            <button class="btn btn-outline btn-sm" style="text-align:left;flex:1" data-action="open-view" data-id="${b.recipeId}">
              <span class="mono text-soft" style="font-size:11px">${DAG_NAMEN[b.dag]}${b.gang ? ' · ' + ((WEEK_SLOTS.find((s) => s.key === b.gang) || {}).kort || '') : ''}</span> ${escapeHtml(b.titel)}
            </button>
            <span class="mono text-sm">${fmt(b)}</span>
          </div>`).join('')}
      </div>
    </div>
  `;
}

// ─────────────────────────────────────────── Receptformulier (nieuw & bewerken)
function eenheidOptiesHtml(huidigeWaarde) {
  const namen = state.eenheden.map((e) => e.naam);
  const extra = huidigeWaarde && !namen.includes(huidigeWaarde) ? [huidigeWaarde] : [];
  const alle = ['', ...namen, ...extra];
  return alle.map((e) => `<option value="${escapeHtml(e)}" ${e === (huidigeWaarde || '') ? 'selected' : ''}>${e ? escapeHtml(e) : '(geen)'}</option>`).join('');
}

function ingredientRowHtml(ing) {
  ing = ing || {};
  return `
    <div class="ing-row" data-afdeling="${escapeHtml(ing.afdeling || '')}">
      <input class="input naam" list="ingredient-namen" placeholder="Ingrediënt" value="${escapeHtml(ing.naam || '')}">
      <input class="input aantal" type="number" step="any" placeholder="aantal" value="${ing.hoeveelheid != null ? ing.hoeveelheid : ''}">
      <select class="input eenheid">${eenheidOptiesHtml(ing.eenheid || '')}</select>
      <button type="button" class="btn btn-outline btn-icon" data-action="remove-ing-row">${icon('x')}</button>
    </div>
  `;
}

function ingredientNamenDatalist() {
  return `<datalist id="ingredient-namen">${state.ingredients.map((i) => `<option value="${escapeHtml(i.naam)}">`).join('')}</datalist>`;
}

// Lijn "Hier begint het koken" tussen de stappen: tik tussen twee stappen om de lijn te verplaatsen.
function splitsHtml(stappen, tot) {
  if (stappen.length < 2) return '';
  const auto = !Number.isInteger(tot);
  const k = auto ? autoVoorbereidingTot(stappen) : Math.min(tot, stappen.length);
  const lijn = `<div class="splits-lijn">${icon('flame')} Hier begint het koken</div>`;
  const gat = (n) => `<button type="button" class="splits-gat" data-action="set-split" data-n="${n}">tik: koken begint hier</button>`;
  let h = `<div class="splits-kop"><b>Voorbereiding en koken</b><span class="text-sm text-soft">${auto ? 'automatisch gekozen' : 'door jou gekozen'}</span>${auto ? '' : `<button type="button" class="btn btn-outline btn-sm" data-action="set-split" data-n="auto">Automatisch</button>`}</div>`;
  h += '<div class="text-sm text-soft mb-1">Stappen boven de lijn mag je in elke volgorde doen (snijden, wegen).</div>';
  stappen.forEach((t, n) => {
    h += n === k ? lijn : (n > 0 ? gat(n) : gat(0));
    h += `<div class="splits-stap ${n < k ? 'prep' : ''}">${escapeHtml(t)}</div>`;
  });
  h += k >= stappen.length ? lijn : gat(stappen.length);
  return h;
}

function onderdeelBlockHtml(onderdeel) {
  onderdeel = onderdeel || {};
  const ingredienten = (onderdeel.ingredienten && onderdeel.ingredienten.length) ? onderdeel.ingredienten : [{}];
  const instructiesText = (onderdeel.instructies || []).join('\n');
  return `
    <div class="card onderdeel-block mb-3" style="padding:14px" data-tot="${Number.isInteger(onderdeel.voorbereiding_tot) ? onderdeel.voorbereiding_tot : ''}">
      <div class="flex items-center gap-2 mb-3">
        <input class="input onderdeel-naam" style="flex:1" placeholder="Naam onderdeel (optioneel, bv. Marinade)" value="${escapeHtml(onderdeel.naam || '')}">
        <button type="button" class="btn btn-outline btn-icon" data-action="remove-onderdeel" title="Onderdeel verwijderen">${icon('x')}</button>
      </div>
      <div class="flex justify-between items-center mb-1">
        <label class="field-label" style="margin:0">Ingrediënten</label>
        <button type="button" class="btn btn-outline btn-sm" data-action="add-ing-row">${icon('plus')} Regel</button>
      </div>
      <div class="ing-rows mb-3">${ingredienten.map(ingredientRowHtml).join('')}</div>
      <label class="field-label">Bereidingswijze (één stap per regel)</label>
      <textarea class="input onderdeel-instructies" rows="4" placeholder="Snijd de ui fijn.&#10;Bak de kip aan.">${escapeHtml(instructiesText)}</textarea>
      <div class="splits">${splitsHtml(schoneStappen(onderdeel.instructies || []), Number.isInteger(onderdeel.voorbereiding_tot) ? onderdeel.voorbereiding_tot : null)}</div>
    </div>
  `;
}

function selectFieldHtml(label, name, options, value) {
  return `
    <div>
      <label class="field-label">${label}</label>
      <select class="input" name="${name}">
        ${options.map((o) => `<option value="${escapeHtml(o)}" ${o === value ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('')}
      </select>
    </div>
  `;
}

function tagCheckboxesHtml(selectedIds) {
  selectedIds = selectedIds || [];
  if (state.tags.length === 0) return `<span class="text-sm text-soft">Nog geen tags — maak er hieronder één aan.</span>`;
  return state.tags.map((t) => `
    <label class="tag-chip" style="cursor:pointer">
      <input type="checkbox" name="tagIds" value="${t.id}" ${selectedIds.includes(t.id) ? 'checked' : ''} style="margin:0">
      ${escapeHtml(t.naam)}
    </label>
  `).join('');
}

function renderRecipeFormFields(initialRecipe, opts) {
  opts = opts || {};
  const r = initialRecipe || {};
  const onderdelen = (r.onderdelen && r.onderdelen.length) ? r.onderdelen : [{}];
  return `
    <form id="recipe-form">
      <div class="flex justify-between items-start mb-1">
        <h2 class="display" style="font-size:20px;margin:0">${escapeHtml(opts.heading || 'Recept')}</h2>
        <button type="button" class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
      </div>
      ${opts.subheading ? `<p class="text-sm text-soft mb-3">${escapeHtml(opts.subheading)}</p>` : '<div class="mb-3"></div>'}
      <div id="form-error"></div>
      <div class="mb-3">
        <label class="field-label">Naam van het recept</label>
        <input class="input" name="titel" value="${escapeHtml(r.titel || '')}" placeholder="Bijv. Kip-kerrie met rijst" required>
      </div>
      <div class="grid mb-3">
        ${selectFieldHtml('Gang', 'gang', gangNamen(), r.gang || 'Hoofdgerecht')}
        ${selectFieldHtml('Basis', 'basis', basisNamen(), r.basis)}
        ${selectFieldHtml('Proteïne', 'proteine', proteineNamen(), r.proteine)}
        ${selectFieldHtml('Keuken', 'keuken', keukenNamen(), r.keuken)}
        <div class="field-row">
          <div style="flex:1">
            <label class="field-label">Personen</label>
            <input class="input" type="number" min="1" name="personen" value="${r.personen || 4}">
          </div>
        </div>
      </div>
      <div class="mb-3">
        <div class="field-row">
          <div style="flex:1">
            <label class="field-label">Voorbereiding (min)</label>
            <input class="input" type="number" min="0" name="voorbereidingstijd" value="${r.voorbereidingstijd != null ? r.voorbereidingstijd : ''}" placeholder="optioneel">
          </div>
          <div style="flex:1">
            <label class="field-label">In de oven/pan (min)</label>
            <input class="input" type="number" min="0" name="oventijd" value="${r.oventijd != null ? r.oventijd : ''}" placeholder="optioneel">
          </div>
          <div style="flex:1">
            <label class="field-label">Totaal (min)</label>
            <input class="input" type="number" min="0" name="bereidingstijd" value="${r.bereidingstijd || 30}">
          </div>
        </div>
        <p class="text-sm text-soft" style="margin:6px 0 0">Vul voorbereiding en/of oven/pan in: het totaal wordt dan automatisch opgeteld. Of vul alleen het totaal in.</p>
      </div>
      <div class="mb-4">
        <label class="field-label">Tags</label>
        <div id="form-tags" class="flex flex-wrap gap-2 mb-2">${tagCheckboxesHtml((r.tags || []).map((t) => t.id))}</div>
        <div class="flex gap-2">
          <input id="form-new-tag" class="input" style="flex:1" placeholder="Nieuwe tag, bv. Grote groepen">
          <button type="button" class="btn btn-outline btn-sm" data-action="quick-add-tag">${icon('plus')} Toevoegen</button>
        </div>
      </div>
      <div class="mb-4">
        <div class="flex justify-between items-center mb-2">
          <label class="field-label" style="margin:0">Onderdelen</label>
          <button type="button" class="btn btn-outline btn-sm" data-action="add-onderdeel">${icon('plus')} Onderdeel</button>
        </div>
        <p class="text-sm text-soft mb-2">Voor de meeste recepten is één onderdeel genoeg — laat de naam dan leeg. Bestaat het recept uit aparte delen (zoals een marinade en een saus), voeg dan een extra onderdeel toe en geef ze allebei een naam.</p>
        <div id="onderdelen-list">${onderdelen.map(onderdeelBlockHtml).join('')}</div>
      </div>
      ${ingredientNamenDatalist()}
      <div class="mb-4">
        <label class="field-label">Bron (boek + bladzijde, of link) — optioneel</label>
        <input class="input" name="bron" value="${escapeHtml(r.bron || '')}" placeholder="boek, blz xx — of https://...">
      </div>
      <div class="flex justify-between items-center" style="border-top:1px solid var(--line);padding-top:16px">
        <button type="button" class="btn btn-outline" data-action="close-modal">Annuleren</button>
        <button type="submit" class="btn btn-primary">${escapeHtml(opts.submitLabel || 'Opslaan')}</button>
      </div>
    </form>
  `;
}

async function handleRecipeFormSubmit(e) {
  e.preventDefault();
  const form = e.target;
  const errorBox = document.getElementById('form-error');
  const fd = new FormData(form);
  const titel = (fd.get('titel') || '').toString().trim();
  if (!titel) {
    errorBox.innerHTML = bannerError('Geef het recept een naam.');
    hydrateIcons();
    return;
  }
  const onderdelen = Array.from(form.querySelectorAll('.onderdeel-block')).map((block) => {
    const naam = block.querySelector('.onderdeel-naam').value.trim();
    const ingredienten = Array.from(block.querySelectorAll('.ing-row'))
      .map((row) => ({
        naam: row.querySelector('.naam').value.trim(),
        hoeveelheid: row.querySelector('.aantal').value,
        eenheid: row.querySelector('.eenheid').value,
        afdeling: row.dataset.afdeling || ''
      }))
      .filter((i) => i.naam)
      .map((i) => ({ naam: i.naam, hoeveelheid: i.hoeveelheid === '' ? null : Number(i.hoeveelheid), eenheid: i.eenheid, afdeling: i.afdeling }));
    const instructiesText = block.querySelector('.onderdeel-instructies').value;
    const instructies = instructiesText.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
    const totRaw = block.dataset.tot;
    return { naam, ingredienten, instructies, voorbereiding_tot: totRaw === '' || totRaw == null ? null : Number(totRaw) };
  }).filter((o) => o.ingredienten.length || o.instructies.length || o.naam);
  const finalOnderdelen = onderdelen.length ? onderdelen : [{ naam: '', ingredienten: [], instructies: [] }];
  const tagIds = Array.from(form.querySelectorAll('[name="tagIds"]:checked')).map((cb) => cb.value);

  const minOfNull = (v) => (v !== null && v !== '' && Number(v) > 0 ? Math.round(Number(v)) : null);
  const voorTijd = minOfNull(fd.get('voorbereidingstijd'));
  const ovenTijd = minOfNull(fd.get('oventijd'));
  const totaalTijd = voorTijd != null || ovenTijd != null
    ? (voorTijd || 0) + (ovenTijd || 0)
    : Math.max(0, Number(fd.get('bereidingstijd')) || 0);

  const payload = {
    titel,
    gang: fd.get('gang') || 'Hoofdgerecht',
    basis: fd.get('basis'),
    proteine: fd.get('proteine'),
    keuken: fd.get('keuken'),
    personen: Math.max(1, Number(fd.get('personen')) || 1),
    bereidingstijd: totaalTijd,
    voorbereidingstijd: voorTijd,
    oventijd: ovenTijd,
    onderdelen: finalOnderdelen,
    tagIds,
    bron: (fd.get('bron') || '').toString().trim()
  };
  if (state.modal && state.modal.type === 'edit') payload.id = state.modal.id;

  const submitBtn = form.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    const saved = await db.saveRecipe(payload);
    const exists = state.recipes.some((r) => r.id === saved.id);
    state.recipes = exists ? state.recipes.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...state.recipes];
    state.ingredients = await db.fetchIngredients();
    state.modal = null;
    rerender();
  } catch (err) {
    errorBox.innerHTML = bannerError((err && err.message) || 'Opslaan mislukt.');
    hydrateIcons();
    submitBtn.disabled = false;
  }
}

// ─────────────────────────────────────────── Modal: Nieuw recept (handmatig / JSON-upload)
function renderAddModal() {
  const m = state.modal;
  let inner = '';
  if (m.step === 'kies') {
    inner = `
      <div class="flex justify-between items-center mb-1">
        <h2 class="display" style="font-size:20px;margin:0">Nieuw recept</h2>
        <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
      </div>
      <p class="text-sm text-soft mb-4">Kies hoe je het recept wilt toevoegen.</p>
      <div class="method-grid" style="grid-template-columns:1fr 1fr">
        <button class="btn btn-outline method-btn" data-action="ai-method" data-method="manual">${icon('pencil')}<span>Handmatig</span><span class="hint">Zelf alles invullen</span></button>
        <button class="btn btn-outline method-btn" data-action="ai-method" data-method="json">${icon('upload')}<span>JSON uploaden</span><span class="hint">Bestand van jouw AI-prompt</span></button>
      </div>
      <button class="btn btn-outline btn-block mt-3" data-action="ai-method" data-method="prompt">${icon('clipboard-copy')} AI-prompt kopiëren</button>
    `;
  } else if (m.step === 'prompt') {
    inner = `
      <div class="flex items-center gap-2 mb-1">
        <button class="btn btn-outline btn-icon" data-action="ai-back">${icon('arrow-left')}</button>
        <h2 class="display" style="font-size:20px;margin:0">AI-prompt</h2>
      </div>
      <p class="text-sm text-soft mb-3">Kopieer de prompt, plak hem in je AI en voeg het recept toe (tekst, link of foto). De lijsten uit Beheren zitten er al in, dus de uitkomst past direct in de app.</p>
      <label class="field-label">Mijn eigen extra regels</label>
      <textarea class="input mb-3" rows="3" data-prompt-extra placeholder="Bijv. Gebruik nooit koriander. Schrijf stappen in de gebiedende wijs.">${escapeHtml(state.instellingen.prompt_extra || '')}</textarea>
      <label class="share-optie" style="border-bottom:0"><input type="checkbox" data-prompt-ing ${m.metIngredienten ? 'checked' : ''}> Voeg mijn ingrediëntenlijst toe (${state.ingredients.length}) zodat de AI dezelfde namen gebruikt</label>
      ${m.error ? bannerError(m.error) : ''}
      <label class="field-label mt-3">De volledige prompt</label>
      <textarea id="prompt-preview" class="input mono mb-3" rows="9" readonly style="font-size:12px">${escapeHtml(huidigePrompt())}</textarea>
      <button class="btn btn-primary btn-block" data-action="copy-prompt">${icon('clipboard-copy')} Prompt kopiëren</button>
    `;
  } else if (m.step === 'bezig') {
    const v = m.voortgang;
    const pct = v.totaal ? Math.round((v.klaar / v.totaal) * 100) : 0;
    inner = `
      <h2 class="display mb-2" style="font-size:20px;margin:0 0 8px">Recepten opslaan</h2>
      <p class="mb-2"><b>${v.klaar} van ${v.totaal}</b> opgeslagen</p>
      <div class="progress-track mb-3"><div class="progress-fill" style="width:${pct}%"></div></div>
      <p class="text-sm text-soft">${v.klaar < v.totaal ? `Bezig met: ${escapeHtml(v.huidig || '')}` : 'Klaar met opslaan...'}</p>
      <p class="text-sm text-soft">Sluit dit scherm niet tijdens het opslaan.</p>
    `;
  } else if (m.step === 'klaar') {
    const res = m.voortgang.resultaten;
    const ok = res.filter((r) => r.ok).length;
    inner = `
      <h2 class="display" style="font-size:20px;margin:0 0 8px">${ok} van ${res.length} recepten opgeslagen</h2>
      <div class="mb-4">${res.map((r) => `
        <div class="text-sm" style="padding:6px 0;border-bottom:1px solid var(--line)">
          ${r.ok ? '✓' : '✗'} ${escapeHtml(r.titel)}${r.ok ? '' : `<div class="text-soft">${escapeHtml(r.fout)}</div>`}
        </div>`).join('')}</div>
      <button class="btn btn-primary btn-block" data-action="close-modal">Sluiten</button>
    `;
  } else if (m.step === 'json') {
    inner = `
      <div class="flex items-center gap-2 mb-1">
        <button class="btn btn-outline btn-icon" data-action="ai-back">${icon('arrow-left')}</button>
        <h2 class="display" style="font-size:20px;margin:0">Recept vanaf JSON</h2>
      </div>
      <p class="text-sm text-soft mb-3">Kies een .json-bestand met één recept (of een lijst van recepten) volgens het schema uit README.md.</p>
      <label class="file-drop">
        ${icon('upload')}<span>Klik om een .json-bestand te kiezen</span>
        <input id="json-file-input" type="file" accept=".json,application/json" class="hidden">
      </label>
      ${m.fileName ? `<p class="text-sm text-soft mb-2">Gekozen bestand: <span class="mono">${escapeHtml(m.fileName)}</span></p>` : ''}
      ${m.error ? bannerError(m.error) : ''}
      ${m.info ? `<div class="banner banner-info">${icon('sparkles')}<span>${escapeHtml(m.info)}</span></div>` : ''}
    `;
  } else {
    inner = renderRecipeFormFields(m.step === 'vorm' ? m.draftRecipe : null, {
      heading: m.step === 'vorm' ? 'Controleer het recept' : 'Nieuw recept',
      subheading: m.step === 'vorm' ? 'Uit het JSON-bestand — controleer en pas aan waar nodig.' : null,
      submitLabel: 'Recept opslaan'
    });
  }
  return `<div class="modal-backdrop"><div class="modal-card">${inner}</div></div>`;
}

function huidigePrompt() {
  return buildAiPrompt({
    gang: gangNamen(), basis: basisNamen(), proteine: proteineNamen(), keuken: keukenNamen(),
    afdelingen: state.afdelingen.map((x) => x.naam),
    eenheden: state.eenheden.map((x) => x.naam),
    extra: state.instellingen.prompt_extra || '',
    ingredienten: state.modal && state.modal.metIngredienten ? state.ingredients.map((i) => i.naam).sort((x, y) => x.localeCompare(y)) : []
  });
}

async function handleJsonFile(file) {
  state.modal.fileName = file.name;
  state.modal.error = '';
  state.modal.info = '';
  try {
    const text = await file.text();
    const raw = JSON.parse(text);
    const gang = gangNamen(), basis = basisNamen(), proteine = proteineNamen(), keuken = keukenNamen();
    if (Array.isArray(raw)) {
      const m = state.modal;
      m.step = 'bezig';
      m.voortgang = { klaar: 0, totaal: raw.length, huidig: '', resultaten: [] };
      rerender();
      const saved = [];
      try {
        const ctx = await db.createImportContext(); // ingrediënten één keer laden
        for (let i = 0; i < raw.length; i++) {
          let titel = (raw[i] && raw[i].titel) || `Recept ${i + 1}`;
          m.voortgang.huidig = titel;
          rerender();
          try {
            const r = normalizeRecipeJson(raw[i], basis, proteine, keuken, gang);
            titel = r.titel;
            saved.push(await db.saveRecipe(r, ctx));
            m.voortgang.resultaten.push({ ok: true, titel });
          } catch (err) {
            m.voortgang.resultaten.push({ ok: false, titel, fout: (err && err.message) || 'Opslaan mislukt.' });
          }
          m.voortgang.klaar = i + 1;
          rerender();
        }
      } catch (err) {
        m.step = 'json';
        m.error = (err && err.message) || 'Opslaan mislukt.';
      }
      if (saved.length) {
        state.recipes = [...saved, ...state.recipes];
        state.ingredients = await db.fetchIngredients();
      }
      if (m.step === 'bezig') m.step = 'klaar';
      rerender();
      return;
    }
    const recipe = normalizeRecipeJson(raw, basis, proteine, keuken, gang);
    state.modal.draftRecipe = recipe;
    state.modal.step = 'vorm';
    rerender();
  } catch (e) {
    state.modal.error = e instanceof SyntaxError
      ? 'Dit is geen geldig JSON-bestand. Controleer of de AI alleen JSON heeft teruggegeven (geen extra tekst of ```json-markering).'
      : ((e && e.message) || 'Kon het bestand niet verwerken.');
    rerender();
  }
}

// ─────────────────────────────────────────── Modal: Receptdetail
function todayISODate() {
  return localISO(new Date());
}

function renderGekooktBlok(recipe) {
  const rijen = state.gekookt.filter((g) => g.recipe_id === recipe.id).sort((x, y) => y.datum.localeCompare(x.datum));
  return `
    <div class="mb-3" style="padding:10px;border-radius:8px;background:#F6F2E7">
      <div class="text-sm mb-2">${rijen.length ? laatstGekooktTekst(recipe.id) : 'Nog niet gekookt'}</div>
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn btn-primary btn-sm" data-action="gekookt-vandaag" data-id="${recipe.id}">${icon('check')} Gekookt vandaag</button>
        <input id="gekookt-datum" class="input" type="date" style="width:150px" value="${todayISODate()}">
        <button class="btn btn-outline btn-sm" data-action="gekookt-datum" data-id="${recipe.id}">Andere datum</button>
      </div>
      ${rijen.length ? `<div class="mt-3">${rijen.slice(0, 5).map((g) => `
        <div class="flex items-center justify-between text-sm" style="padding:2px 0">
          <span class="mono text-soft">${formatDatumNL(g.datum)}</span>
          <button class="btn btn-outline btn-sm btn-icon" data-action="delete-gekookt" data-id="${g.id}" title="Verwijder deze keer">${icon('x')}</button>
        </div>`).join('')}${rijen.length > 5 ? `<div class="text-sm text-soft">en nog ${rijen.length - 5} eerdere keren</div>` : ''}</div>` : ''}
    </div>`;
}

function renderNotitiesLijst() {
  if (state.notitiesLoading) return `<p class="text-sm text-soft">Opmerkingen laden...</p>`;
  if (state.viewNotities.length === 0) return `<p class="text-sm text-soft">Nog geen opmerkingen.</p>`;
  return state.viewNotities.map((n) => `
    <div class="flex justify-between items-start gap-2" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <div class="text-sm"><span class="mono text-soft">${formatDatumNL(n.datum)}</span> — ${escapeHtml(n.tekst)}</div>
      <button class="btn btn-outline btn-icon btn-sm" data-action="delete-notitie" data-id="${n.id}">${icon('x')}</button>
    </div>
  `).join('');
}

function ingredientenListHtml(ingredienten, factor) {
  return (ingredienten || []).map((ing) => `
    <div class="flex justify-between text-sm" style="padding:5px 0;border-bottom:1px solid var(--line)">
      <span>${escapeHtml(ing.naam)}${ing.notitie ? ` <span class="text-soft">(${escapeHtml(ing.notitie)})</span>` : ''}</span>
      <span class="mono text-soft">${ing.hoeveelheid != null ? Math.round(ing.hoeveelheid * factor * 100) / 100 : ''} ${escapeHtml(ing.eenheid || '')}</span>
    </div>
  `).join('');
}

function instructiesListHtml(instructies) {
  return (instructies || []).map((s) => `<li style="margin-bottom:6px">${escapeHtml(s)}</li>`).join('');
}

// Tijd in de detailweergave: alleen het totaal, of — bij een opsplitsing — een
// balk met voorbereiding en oven/pan naast elkaar.
function renderTijdBlok(recipe) {
  const voor = recipe.voorbereidingstijd > 0 ? recipe.voorbereidingstijd : 0;
  const oven = recipe.oventijd > 0 ? recipe.oventijd : 0;
  if (!voor && !oven) {
    return `<div>
      <div class="field-label">Bereidingstijd</div>
      <div class="mono" style="font-weight:600;color:var(--plum)">${recipe.bereidingstijd} min</div>
    </div>`;
  }
  return `<div style="flex:1;min-width:230px;max-width:420px">
    <div class="field-label">Bereidingstijd</div>
    <div class="mono" style="font-weight:600;color:var(--plum);margin-bottom:6px">${recipe.bereidingstijd} min totaal</div>
    <div class="tijdbalk" role="img" aria-label="Voorbereiding ${voor} minuten, in de oven of pan ${oven} minuten">
      ${voor ? `<div class="tijd-voor" style="flex:${voor}"></div>` : ''}${oven ? `<div class="tijd-oven" style="flex:${oven}"></div>` : ''}
    </div>
    <div class="tijd-legenda text-sm text-soft">
      ${voor ? `<span><i class="tijd-dot tijd-voor"></i>Voorbereiding ${voor} min</span>` : ''}
      ${oven ? `<span><i class="tijd-dot tijd-oven"></i>In de oven/pan ${oven} min</span>` : ''}
    </div>
  </div>`;
}

function renderViewModal(recipe) {
  if (!recipe) return '';
  const vp = state.viewPersonen || recipe.personen;
  const factor = recipe.personen > 0 ? vp / recipe.personen : 1;
  const fridgeNames = state.fridge.map((f) => f.naam);
  const match = fridgeMatchForRecipe(recipe, fridgeNames);
  const planDay = state.planDay || DAGEN.find((d) => !state.weekmenu[d]) || DAGEN[0];
  return `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="flex justify-between items-start gap-3 mb-2">
          <h2 class="display" style="font-size:22px;margin:0">${escapeHtml(recipe.titel)}</h2>
          <div class="flex gap-2">
            <button class="btn btn-outline btn-icon ${recipe.favoriet ? 'fav-aan' : ''}" data-action="toggle-favoriet" data-id="${recipe.id}" title="Favoriet" aria-label="Favoriet">${recipe.favoriet ? '♥' : '♡'}</button>
            <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
          </div>
        </div>
        ${(() => {
          const b = bronInfo(recipe.bron);
          if (!b) return '';
          const inhoud = `${icon(b.url ? 'link' : 'book-open')}<span>${escapeHtml(b.tekst)}</span>`;
          return b.url
            ? `<a href="${escapeHtml(b.url)}" target="_blank" rel="noreferrer" class="recipe-bron-detail">${inhoud}</a>`
            : `<div class="recipe-bron-detail">${inhoud}</div>`;
        })()}
        <div class="pills mb-3">${gangPill(recipe, true)}${renderPill('basis', recipe.basis)}${renderPill('proteine', recipe.proteine)}${renderPill('keuken', recipe.keuken)}</div>
        ${(recipe.tags || []).length ? `<div class="pills mb-3">${recipe.tags.map((t) => `<span class="tag-chip-sm">${escapeHtml(t.naam)}</span>`).join('')}</div>` : ''}
        <div class="flex gap-4 mb-4 flex-wrap">
          ${renderTijdBlok(recipe)}
          <div>
            <div class="field-label">Personen</div>
            <div class="stepper">
              <button data-action="view-personen-min">${icon('minus')}</button>
              <span class="mono">${vp}</span>
              <button data-action="view-personen-plus">${icon('plus')}</button>
            </div>
          </div>
        </div>
        ${renderGekooktBlok(recipe)}
        <div class="mb-3" style="padding:10px;border-radius:8px;background:#F6F2E7">
          <div class="text-sm mb-1">${match.matched}/${match.total} ingrediënten in je koelkast</div>
          <div class="progress-track"><div class="progress-fill" style="width:${match.pct}%"></div></div>
        </div>
        ${(recipe.onderdelen || []).length <= 1 ? `
          <h3 class="display mb-2" style="font-size:15px">Ingrediënten</h3>
          <div class="mb-4">${ingredientenListHtml(((recipe.onderdelen || [])[0] || {}).ingredienten, factor)}</div>
          <h3 class="display mb-2" style="font-size:15px">Bereiding</h3>
          <ol class="text-sm mb-4" style="padding-left:20px">${instructiesListHtml(((recipe.onderdelen || [])[0] || {}).instructies)}</ol>
        ` : recipe.onderdelen.map((onderdeel) => `
          <div class="mb-4">
            <h3 class="display mb-2" style="font-size:15px;color:var(--teal)">${escapeHtml(onderdeel.naam || 'Onderdeel')}</h3>
            <div class="mb-2">${ingredientenListHtml(onderdeel.ingredienten, factor)}</div>
            <ol class="text-sm" style="padding-left:20px">${instructiesListHtml(onderdeel.instructies)}</ol>
          </div>
        `).join('')}
        <h3 class="display mb-2" style="font-size:15px">Opmerkingen</h3>
        <div id="notities-lijst" class="mb-3">${renderNotitiesLijst()}</div>
        <div class="flex gap-2 mb-4">
          <input id="notitie-tekst" class="input" style="flex:1" placeholder="Bijv. iets meer zout toegevoegd, was lekker">
          <input id="notitie-datum" class="input" type="date" style="width:150px" value="${todayISODate()}">
          <button class="btn btn-outline btn-sm" data-action="add-notitie" data-id="${recipe.id}">${icon('plus')}</button>
        </div>
        <div class="flex flex-wrap items-center gap-2" style="border-top:1px solid var(--line);padding-top:16px">
          <select id="plan-day-select" class="input" style="width:auto">
            ${DAGEN.map((d) => `<option value="${d}" ${d === planDay ? 'selected' : ''}>${DAG_NAMEN[d]}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" data-action="open-cook" data-id="${recipe.id}" data-terug="1">${icon('chef-hat')} Kookmodus</button>
          <button class="btn btn-outline btn-sm" data-action="plan-from-detail" data-id="${recipe.id}">${icon('calendar')} Inplannen</button>
          <button class="btn btn-outline btn-sm" data-action="download-json" data-id="${recipe.id}">${icon('download')} JSON</button>
          <button class="btn btn-outline btn-sm" data-action="open-edit" data-id="${recipe.id}">${icon('pencil')} Bewerken</button>
          <button class="btn btn-danger btn-sm" style="margin-left:auto" data-action="ask-delete" data-id="${recipe.id}">${icon('trash-2')} Verwijderen</button>
        </div>
      </div>
    </div>
  `;
}

function renderEditModal(recipe) {
  if (!recipe) return '';
  return `<div class="modal-backdrop"><div class="modal-card">${renderRecipeFormFields(recipe, { heading: 'Recept bewerken', submitLabel: 'Wijzigingen opslaan' })}</div></div>`;
}

// ─────────────────────────────────────────── Modal: dag kiezen voor weekmenu
function renderPickModal(day, slotKey) {
  const slot = slotKey ? WEEK_SLOTS.find((s) => s.key === slotKey) : null;
  return `
    <div class="modal-backdrop">
      <div class="modal-card wide">
        <div class="flex justify-between items-center mb-4">
          <h2 class="display" style="font-size:18px;margin:0">${slot ? `Kies ${slot.gang.toLowerCase()}` : 'Kies recept'} voor ${DAG_NAMEN[day]}</h2>
          <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
        </div>
        ${slot ? `<div class="flex gap-2 mb-3" role="group" aria-label="Welke recepten tonen">
          <button class="btn btn-sm ${state.modal.alles ? 'btn-outline' : 'btn-primary'}" data-action="pick-alles" data-waarde="0">${icon('utensils')} ${slot.gang}en</button>
          <button class="btn btn-sm ${state.modal.alles ? 'btn-primary' : 'btn-outline'}" data-action="pick-alles" data-waarde="1">${icon('list')} Alle recepten</button>
        </div>` : ''}
        <div id="pick-filterbar" class="mb-4">${renderFilterBarInner(true)}</div>
        <div id="pick-results">${renderPickResults()}</div>
      </div>
    </div>
  `;
}

function renderPickResults() {
  const pm = state.modal && state.modal.type === 'pick' ? state.modal : null;
  const pslot = pm && pm.slot && !pm.alles ? WEEK_SLOTS.find((s) => s.key === pm.slot) : null;
  const basisLijst = pslot ? state.recipes.filter((r) => (r.gang || 'Hoofdgerecht') === pslot.gang) : state.recipes;
  let list = sortRecipes(filterRecipes(basisLijst, state.filters), state.filters.sort);
  const fridgeNames = state.fridge.map((f) => f.naam);
  if (state.pickerSortFridge) {
    list = list.map((r) => ({ r, m: fridgeMatchForRecipe(r, fridgeNames) })).sort((a, b) => b.m.pct - a.m.pct).map((x) => x.r);
  }
  if (list.length === 0) return renderEmptyState('search', 'Geen recepten gevonden.');
  return `<div class="grid">${list.map((r) => renderRecipeCard(r, state.pickerSortFridge ? fridgeMatchForRecipe(r, fridgeNames) : null, 'pick-recipe')).join('')}</div>`;
}

// ─────────────────────────────────────────── Modal: Kenmerken, tags & ingrediënten beheren
// Welke ingrediënten staan op het scherm: filter "Zonder afdeling" en zoekterm.
function getoondeIngredienten(m) {
  const zoek = normName(m.zoekIng || '');
  return state.ingredients.filter((i) => (!m.zonderAfdeling || !i.afdeling_id) && (!zoek || normName(i.naam).includes(zoek)));
}

function ingredientenLijstHtml(m) {
  const rijen = getoondeIngredienten(m);
  if (rijen.length) return rijen.map((it) => renderIngredientRow(it, m)).join('');
  if (m.zoekIng) return `<p class="text-sm text-soft">Geen ingrediënt gevonden voor "${escapeHtml(m.zoekIng)}".</p>`;
  return `<p class="text-sm text-soft">${m.zonderAfdeling ? 'Alle ingrediënten hebben een afdeling.' : 'Nog niets toegevoegd.'}</p>`;
}

const MANAGE_PLACEHOLDER = { tags: 'tag', ingredienten: 'ingrediënt', eenheden: 'eenheid', afdelingen: 'afdeling' };

function renderManageModal() {
  const m = state.modal;
  const tabs = [
    { key: 'gang', label: 'Gang' },
    { key: 'basis', label: 'Basis' },
    { key: 'proteine', label: 'Proteïne' },
    { key: 'keuken', label: 'Keuken' },
    { key: 'tags', label: 'Tags' },
    { key: 'ingredienten', label: 'Ingrediënten' },
    { key: 'afdelingen', label: 'Afdelingen' },
    { key: 'basisvoorraad', label: 'Basisvoorraad' },
    { key: 'eenheden', label: 'Eenheden' }
  ];
  const isBasisTab = m.categorie === 'basisvoorraad';
  const isIng = m.categorie === 'ingredienten';
  const items = isBasisTab ? [] : manageItems(m.categorie);
  const getoond = items;
  const zonderCount = isIng ? items.filter((i) => !i.afdeling_id).length : 0;
  const body = isBasisTab ? renderBasisvoorraadBody() : `
        ${isIng ? `
        <input id="manage-zoek-ing" class="input mb-3" placeholder="Zoek in alle ${items.length} ingrediënten..." value="${escapeHtml(m.zoekIng || '')}">
        <div class="flex gap-2 flex-wrap mb-3">
          <button class="btn btn-sm ${m.zonderAfdeling ? 'btn-primary' : 'btn-outline'}" data-action="manage-toggle-zonder">${icon('filter')} Zonder afdeling (${zonderCount})</button>
          <button class="btn btn-outline btn-sm" data-action="manage-auto-afdeling">${icon('wand-2')} Automatisch indelen</button>
          <button class="btn btn-outline btn-sm" data-action="manage-copy-namen">${icon('copy')} Kopieer namen</button>
        </div>` : ''}
        <div id="manage-list" class="mb-3" style="max-height:340px;overflow-y:auto">
          ${isIng ? ingredientenLijstHtml(m) : (getoond.length === 0 ? `<p class="text-sm text-soft">Nog niets toegevoegd.</p>` : getoond.map((it) => renderManageRow(it, m)).join(''))}
        </div>
        <div class="flex gap-2">
          <input id="manage-new-item" class="input" style="flex:1" placeholder="Nieuwe ${MANAGE_PLACEHOLDER[m.categorie] || 'optie'}...">
          <button class="btn btn-primary btn-sm" data-action="manage-add">${icon('plus')} Toevoegen</button>
        </div>`;
  return `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="flex justify-between items-center mb-1">
          <h2 class="display" style="font-size:20px;margin:0">Beheren</h2>
          <button class="btn btn-outline btn-icon" data-action="close-modal">${icon('x')}</button>
        </div>
        <p class="text-sm text-soft mb-3">Wijzigingen gelden voor alle recepten. Hernoemen werkt overal door; verwijderen kan alleen als niets deze waarde meer gebruikt. Bij ingrediënten kun je twee dubbele varianten ook samenvoegen (bv. "rode ui" → "ui"), zodat de boodschappenlijst ze als één ding optelt. Sleep aan het handvat links om de volgorde te wijzigen; die volgorde zie je ook in de keuzelijsten en (bij Afdelingen) op de boodschappenlijst.</p>
        <div class="flex gap-2 mb-4 flex-wrap" style="border-bottom:1px solid var(--line);padding-bottom:12px">
          ${tabs.map((t) => `<button class="btn ${m.categorie === t.key ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="manage-tab" data-categorie="${t.key}">${escapeHtml(t.label)}</button>`).join('')}
        </div>
        ${m.error ? bannerError(m.error) : ''}
        ${m.info ? `<div class="banner banner-info" style="margin-bottom:12px">${icon('info')}<span>${escapeHtml(m.info)}</span></div>` : ''}
        ${body}
      </div>
    </div>
  `;
}

// ── Basisvoorraad: ingrediënten die altijd in huis zijn (niet op de lijst in Thuis-modus)
function basisLijstHtml() {
  const lijst = state.ingredients.filter((i) => i.altijd_in_huis).slice().sort((a, b) => a.naam.localeCompare(b.naam));
  if (lijst.length === 0) return `<p class="text-sm text-soft">Nog niets. Voeg hieronder ingrediënten toe met het plusje.</p>`;
  return lijst.map((i) => `
    <div class="flex items-center gap-2" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <span class="text-sm" style="flex:1">${escapeHtml(i.naam)}</span>
      <button class="btn btn-outline btn-sm btn-icon" data-action="basis-remove" data-id="${i.id}" title="Niet meer altijd in huis">${icon('x')}</button>
    </div>`).join('');
}

function basisKandidatenHtml() {
  const zoek = normName((state.modal && state.modal.zoek) || '');
  const lijst = state.ingredients
    .filter((i) => !i.altijd_in_huis && (!zoek || normName(i.naam).includes(zoek)))
    .slice().sort((a, b) => a.naam.localeCompare(b.naam));
  if (lijst.length === 0) return `<p class="text-sm text-soft">${zoek ? 'Geen ingrediënt gevonden.' : 'Alle ingrediënten staan al in je basisvoorraad.'}</p>`;
  return lijst.map((i) => `
    <div class="flex items-center gap-2" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <span class="text-sm" style="flex:1">${escapeHtml(i.naam)}</span>
      <button class="btn btn-outline btn-sm btn-icon" data-action="basis-add" data-id="${i.id}" title="Altijd in huis">${icon('plus')}</button>
    </div>`).join('');
}

function renderBasisvoorraadBody() {
  const m = state.modal;
  const aantal = state.ingredients.filter((i) => i.altijd_in_huis).length;
  return `
    <h3 class="display" style="font-size:15px;margin:0 0 4px">Altijd in huis <span id="basis-aantal" class="mono text-soft" style="font-size:12px;font-weight:400">(${aantal})</span></h3>
    <p class="text-sm text-soft mb-3">Dit komt niet op de boodschappenlijst als die op <strong>Thuis</strong> staat. Zet je de lijst op <strong>Alles</strong> (bv. voor een vakantie), dan staan ze er wel op.</p>
    <div id="basis-lijst" class="mb-4" style="max-height:200px;overflow-y:auto">${basisLijstHtml()}</div>
    <h3 class="display" style="font-size:15px;margin:0 0 8px">Toevoegen</h3>
    <input id="basis-zoek" class="input mb-2" placeholder="Zoek een ingrediënt..." value="${escapeHtml(m.zoek || '')}">
    <div id="basis-kandidaten" style="max-height:240px;overflow-y:auto">${basisKandidatenHtml()}</div>
  `;
}

function refreshBasisvoorraad() {
  const lijst = document.getElementById('basis-lijst');
  const kand = document.getElementById('basis-kandidaten');
  const aantal = document.getElementById('basis-aantal');
  if (lijst) lijst.innerHTML = basisLijstHtml();
  if (kand) kand.innerHTML = basisKandidatenHtml();
  if (aantal) aantal.textContent = `(${state.ingredients.filter((i) => i.altijd_in_huis).length})`;
  hydrateIcons();
}

const DRAG_HANDLE_HTML = () => `<span class="drag-handle" data-drag-handle title="Sleep om de volgorde te wijzigen">${icon('grip-vertical')}</span>`;

function renderManageRow(item, m) {
  const isRenaming = m.renameId === item.id;
  if (isRenaming) {
    return `
      <div class="flex items-center gap-2" style="padding:6px 0;border-bottom:1px solid var(--line)">
        <input id="manage-rename-input" class="input" style="flex:1" value="${escapeHtml(item.naam)}">
        <button class="btn btn-primary btn-sm btn-icon" data-action="manage-rename-save" data-id="${item.id}">${icon('check')}</button>
        <button class="btn btn-outline btn-sm btn-icon" data-action="manage-rename-cancel">${icon('x')}</button>
      </div>
    `;
  }
  return `
    <div class="flex items-center gap-2 manage-row" data-id="${item.id}" style="padding:6px 0;border-bottom:1px solid var(--line)">
      ${DRAG_HANDLE_HTML()}<span class="text-sm" style="flex:1">${escapeHtml(item.naam)}</span>
      <button class="btn btn-outline btn-sm btn-icon" data-action="manage-rename-start" data-id="${item.id}">${icon('pencil')}</button>
      <button class="btn btn-outline btn-sm btn-icon" data-action="manage-delete" data-id="${item.id}" data-naam="${escapeHtml(item.naam)}">${icon('trash-2')}</button>
    </div>
  `;
}

function afdelingSelectHtml(item) {
  return `<select class="input" data-afdeling-select data-id="${item.id}" style="width:100%;max-width:240px;margin-top:4px;padding:4px 8px;font-size:12.5px">
    <option value="">(geen afdeling)</option>
    ${state.afdelingen.map((a) => `<option value="${a.id}" ${a.id === item.afdeling_id ? 'selected' : ''}>${escapeHtml(a.naam)}</option>`).join('')}
  </select>`;
}

function renderIngredientRow(item, m) {
  const isRenaming = m.renameId === item.id;
  const isMerging = m.mergeId === item.id;
  if (isRenaming) {
    return `
      <div class="flex items-center gap-2" style="padding:6px 0;border-bottom:1px solid var(--line)">
        <input id="manage-rename-input" class="input" style="flex:1" value="${escapeHtml(item.naam)}">
        <button class="btn btn-primary btn-sm btn-icon" data-action="manage-rename-save" data-id="${item.id}">${icon('check')}</button>
        <button class="btn btn-outline btn-sm btn-icon" data-action="manage-rename-cancel">${icon('x')}</button>
      </div>
    `;
  }
  if (isMerging) {
    const opties = state.ingredients.filter((i) => i.id !== item.id);
    return `
      <div class="flex items-center gap-2" style="padding:6px 0;border-bottom:1px solid var(--line)">
        <span class="text-sm text-soft" style="white-space:nowrap">"${escapeHtml(item.naam)}" → </span>
        <select id="merge-target-select" class="input" style="flex:1">
          ${opties.map((o) => `<option value="${o.id}">${escapeHtml(o.naam)}</option>`).join('')}
        </select>
        <button class="btn btn-primary btn-sm btn-icon" data-action="manage-merge-save" data-id="${item.id}">${icon('check')}</button>
        <button class="btn btn-outline btn-sm btn-icon" data-action="manage-merge-cancel">${icon('x')}</button>
      </div>
    `;
  }
  return `
    <div class="flex items-center gap-2 manage-row" data-id="${item.id}" style="padding:6px 0;border-bottom:1px solid var(--line)">
      ${m.zonderAfdeling || m.zoekIng ? '' : DRAG_HANDLE_HTML()}
      <div style="flex:1;min-width:0">
        <div class="text-sm">${escapeHtml(item.naam)}</div>
        ${afdelingSelectHtml(item)}
      </div>
      <button class="btn btn-outline btn-sm btn-icon" data-action="manage-merge-start" data-id="${item.id}" title="Samenvoegen met ander ingrediënt">${icon('git-merge')}</button>
      <button class="btn btn-outline btn-sm btn-icon" data-action="manage-rename-start" data-id="${item.id}">${icon('pencil')}</button>
      <button class="btn btn-outline btn-sm btn-icon" data-action="manage-delete" data-id="${item.id}" data-naam="${escapeHtml(item.naam)}">${icon('trash-2')}</button>
    </div>
  `;
}

// ─────────────────────────────────────────── Bevestigingsdialoog
function renderConfirmDialog(message) {
  return `
    <div class="modal-backdrop" style="z-index:60">
      <div class="modal-card narrow">
        <p class="text-sm mb-4">${escapeHtml(message)}</p>
        <div class="flex gap-2 justify-end">
          <button class="btn btn-outline" data-action="confirm-no">Annuleren</button>
          <button class="btn btn-danger" data-action="confirm-yes">Verwijderen</button>
        </div>
      </div>
    </div>
  `;
}

function closeModal() {
  state.modal = null;
  rerender();
}

// ─────────────────────────────────────────── Koelkast-acties
async function handleAddFridgeItem() {
  const input = document.getElementById('fridge-input');
  const naam = input.value.trim();
  if (!naam) return;
  if (state.fridge.some((f) => normName(f.naam) === normName(naam))) { input.value = ''; return; }
  const row = await db.addKoelkastItem(naam);
  state.fridge.push(row);
  rerender();
}

// ─────────────────────────────────────────── Actie-router
async function handleAction(action, el) {
  switch (action) {
    case 'tab':
      state.activeTab = el.dataset.tab;
      state.filters = newFilters();
      rerender();
      break;

    case 'open-add':
      state.modal = { type: 'add', step: 'kies', error: '', info: '', fileName: '', draftRecipe: null };
      rerender();
      break;

    case 'close-modal':
      closeModal();
      break;

    case 'open-view':
      state.modal = { type: 'view', id: el.dataset.id };
      state.viewPersonen = null;
      state.planDay = null;
      state.viewNotities = [];
      state.notitiesLoading = true;
      rerender();
      db.fetchNotities(el.dataset.id).then((notities) => {
        if (!state.modal || state.modal.type !== 'view' || state.modal.id !== el.dataset.id) return;
        state.viewNotities = notities;
        state.notitiesLoading = false;
        rerender();
      }).catch((err) => {
        state.notitiesLoading = false;
        console.error(err);
        rerender();
      });
      break;

    case 'add-notitie': {
      const tekst = document.getElementById('notitie-tekst').value.trim();
      const datum = document.getElementById('notitie-datum').value;
      if (!tekst) break;
      const row = await db.addNotitie(el.dataset.id, tekst, datum);
      state.viewNotities = [row, ...state.viewNotities].sort((a, b) => (b.datum + b.aangemaakt).localeCompare(a.datum + a.aangemaakt));
      rerender();
      break;
    }

    case 'toggle-favoriet': {
      const recipe = getRecipe(el.dataset.id);
      if (!recipe) break;
      const aan = !recipe.favoriet;
      await db.setFavoriet(recipe.id, aan);
      state.recipes = state.recipes.map((r) => (r.id === recipe.id ? { ...r, favoriet: aan } : r));
      rerender();
      break;
    }

    case 'gekookt-vandaag':
    case 'gekookt-datum': {
      const datum = action === 'gekookt-datum' ? document.getElementById('gekookt-datum').value : todayISODate();
      if (!datum) break;
      const row = await db.addGekookt(el.dataset.id, datum);
      state.gekookt = [row, ...state.gekookt];
      rerender();
      break;
    }

    case 'delete-gekookt':
      await db.deleteGekookt(el.dataset.id);
      state.gekookt = state.gekookt.filter((g) => g.id !== el.dataset.id);
      rerender();
      break;

    case 'toggle-gekookt-dag': {
      const entry = state.weekmenu[el.dataset.day];
      const recipe = entry ? getRecipe(entry.recipeId) : null;
      if (!recipe) break;
      const bestaand = dagGekookt(el.dataset.day, recipe);
      if (bestaand) {
        await db.deleteGekookt(bestaand.id);
        state.gekookt = state.gekookt.filter((g) => g.id !== bestaand.id);
      } else {
        const row = await db.addGekookt(recipe.id, dagDatum(el.dataset.day));
        state.gekookt = [row, ...state.gekookt];
      }
      rerender();
      break;
    }

    case 'delete-notitie': {
      const recipeId = state.modal.id;
      await db.deleteNotitie(el.dataset.id, recipeId);
      state.viewNotities = state.viewNotities.filter((n) => n.id !== el.dataset.id);
      rerender();
      break;
    }

    case 'open-edit':
      state.modal = { type: 'edit', id: el.dataset.id };
      rerender();
      break;

    case 'open-pick':
      state.modal = { type: 'pick', day: el.dataset.day };
      state.pickerSortFridge = false;
      rerender();
      break;

    case 'open-manage':
      state.modal = { type: 'manage', categorie: 'basis', error: '', renameId: null, mergeId: null };
      rerender();
      break;

    case 'ai-method':
      state.modal.step = el.dataset.method === 'manual' ? 'manual' : el.dataset.method;
      state.modal.error = '';
      rerender();
      break;

    case 'copy-prompt': {
      const ok = await copyText(huidigePrompt());
      flashButton(el, ok ? 'Gekopieerd ✓' : 'Kopiëren mislukt');
      break;
    }

    case 'ai-back':
      state.modal.step = 'kies';
      state.modal.error = '';
      rerender();
      break;

    case 'ask-delete': {
      const recipe = getRecipe(el.dataset.id);
      if (!recipe) break;
      state.confirm = {
        message: `Weet je zeker dat je "${recipe.titel}" wilt verwijderen?`,
        onConfirm: async () => {
          await db.deleteRecipe(recipe.id);
          state.recipes = state.recipes.filter((r) => r.id !== recipe.id);
          DAGEN.forEach((d) => {
            if (state.weekmenu[d] && state.weekmenu[d].recipeId === recipe.id) state.weekmenu[d] = null;
            WEEK_SLOTS.forEach((s) => { if (state.weekmenuExtra[d] && state.weekmenuExtra[d][s.key] && state.weekmenuExtra[d][s.key].recipeId === recipe.id) delete state.weekmenuExtra[d][s.key]; });
          });
          state.confirm = null;
          state.modal = null;
          rerender();
        }
      };
      rerender();
      break;
    }

    case 'confirm-yes':
      if (state.confirm) await state.confirm.onConfirm();
      break;

    case 'confirm-no':
      state.confirm = null;
      rerender();
      break;

    case 'remove-day':
      await db.setWeekmenuDag(el.dataset.day, null);
      state.weekmenu[el.dataset.day] = null;
      rerender();
      break;

    case 'ask-clear-week':
      state.confirm = {
        message: 'Weet je zeker dat je het hele weekmenu wilt leegmaken?',
        onConfirm: async () => {
          for (const d of DAGEN) {
            if (state.weekmenu[d]) {
              await db.setWeekmenuDag(d, null);
              state.weekmenu[d] = null;
            }
            for (const s of WEEK_SLOTS) {
              if (state.weekmenuExtra[d] && state.weekmenuExtra[d][s.key]) {
                await db.setWeekmenuExtra(d, s.key, null);
                delete state.weekmenuExtra[d][s.key];
              }
            }
          }
          state.confirm = null;
          rerender();
        }
      };
      rerender();
      break;

    case 'set-thuis': {
      const waarde = el.dataset.waarde === '1';
      state.instellingen = { ...state.instellingen, boodschappen_thuis: waarde };
      await db.updateInstellingen({ boodschappen_thuis: waarde });
      rerender();
      break;
    }

    case 'open-cook': {
      const recipe = getRecipe(el.dataset.id);
      if (!recipe) break;
      const personen = Number(el.dataset.personen) || (el.dataset.terug ? (state.viewPersonen || recipe.personen) : recipe.personen);
      state.modal = { type: 'cook', id: recipe.id, stap: 0, personen, ingOpen: false, prepKlaar: {}, overzicht: false, terug: !!el.dataset.terug, wake: false };
      cook.timers = [];
      startCookRuntime();
      rerender();
      break;
    }

    case 'cook-close':
      sluitKookmodus();
      break;

    case 'cook-next':
      state.modal.stap++;
      rerender();
      { const k = document.querySelector('.modal-card.cook'); if (k) k.scrollTop = 0; }
      break;

    case 'cook-prev':
      state.modal.stap = Math.max(0, state.modal.stap - 1);
      rerender();
      break;

    case 'cook-prep-toggle':
      state.modal.prepKlaar[el.dataset.key] = !state.modal.prepKlaar[el.dataset.key];
      rerender();
      break;

    case 'cook-overzicht':
      state.modal.overzicht = !state.modal.overzicht;
      rerender();
      break;

    case 'cook-goto':
      state.modal.stap = Number(el.dataset.i);
      state.modal.overzicht = false;
      rerender();
      { const k = document.querySelector('.modal-card.cook'); if (k) k.scrollTop = 0; }
      break;

    case 'cook-ing-toggle':
      state.modal.ingOpen = !state.modal.ingOpen;
      rerender();
      break;

    case 'cook-personen-min':
    case 'cook-personen-plus':
      state.modal.personen = Math.max(1, state.modal.personen + (action === 'cook-personen-plus' ? 1 : -1));
      rerender();
      break;

    case 'cook-timer':
      startTimer(Number(el.dataset.sec), el.dataset.label);
      rerender();
      break;

    case 'cook-timer-stop':
      cook.timers = cook.timers.filter((t) => String(t.id) !== el.dataset.id);
      rerender();
      break;

    case 'cook-done': {
      const id = state.modal.id;
      const row = await db.addGekookt(id, todayISODate());
      state.gekookt = [row, ...state.gekookt];
      sluitKookmodus();
      break;
    }

    case 'open-surprise': {
      const dagen = {};
      DAGEN.forEach((d) => { dagen[d] = !state.weekmenu[d]; });
      state.modal = { type: 'surprise', dagen, maxTijd: '', metExtra: false, error: '' };
      rerender();
      break;
    }

    case 'surprise-run': {
      const m = state.modal;
      const dagen = DAGEN.filter((d) => m.dagen[d]);
      if (!dagen.length) break;
      const maxTijd = Number(m.maxTijd) > 0 ? Number(m.maxTijd) : 0;
      if (state.recipes.length === 0) { m.error = 'Je hebt nog geen recepten om uit te kiezen.'; rerender(); break; }
      const { picks, onvolledig } = voorstelVoor(dagen, maxTijd, []);
      const gekozen = Object.keys(picks);
      if (!gekozen.length) {
        m.error = maxTijd ? `Geen recepten gevonden die binnen ${maxTijd} minuten klaar zijn (of ze staan al in je week).` : 'Geen recepten meer beschikbaar die nog niet in je week staan.';
        rerender();
        break;
      }
      const undo = {};
      gekozen.forEach((d) => { undo[d] = state.weekmenu[d] || null; });
      const personen = state.instellingen.huishoud_personen;
      for (const d of gekozen) {
        await db.setWeekmenuDag(d, picks[d], personen);
        state.weekmenu[d] = { recipeId: picks[d], personen };
      }
      const undoExtra = {};
      let extraAantal = 0;
      if (m.metExtra) {
        for (const slot of WEEK_SLOTS.filter((s) => s.key !== 'bij')) {
          const picksX = voorstelExtra(slot, gekozen);
          for (const d of Object.keys(picksX)) {
            const prevE = state.weekmenuExtra[d] && state.weekmenuExtra[d][slot.key] || null;
            (undoExtra[d] = undoExtra[d] || {})[slot.key] = prevE;
            await db.setWeekmenuExtra(d, slot.key, picksX[d], personen);
            state.weekmenuExtra[d] = { ...(state.weekmenuExtra[d] || {}), [slot.key]: { recipeId: picksX[d], personen } };
            extraAantal++;
          }
        }
      }
      let melding = `Voorstel ingevuld voor ${gekozen.length} ${gekozen.length === 1 ? 'dag' : 'dagen'}.`;
      if (m.metExtra) melding += extraAantal ? ` Daarbij ${extraAantal} voor- en nagerechten.` : ' Er waren geen (andere) voor- of nagerechten beschikbaar. Geef recepten die gang via Bewerken.';
      if (onvolledig.length) melding += ` Voor ${onvolledig.map((d) => DAG_NAMEN[d]).join(', ')} was geen passend recept meer.`;
      state.surprise = { undo, undoExtra, ids: { ...picks }, melding, maxTijd };
      state.modal = null;
      rerender();
      break;
    }

    case 'surprise-other': {
      const dag = el.dataset.day;
      const huidig = state.weekmenu[dag];
      const { picks } = voorstelVoor([dag], state.surprise.maxTijd || 0, huidig ? [huidig.recipeId] : []);
      if (!picks[dag]) { state.surprise.melding = 'Geen ander passend recept gevonden voor deze dag.'; rerender(); break; }
      const personen = huidig ? huidig.personen : state.instellingen.huishoud_personen;
      await db.setWeekmenuDag(dag, picks[dag], personen);
      state.weekmenu[dag] = { recipeId: picks[dag], personen };
      state.surprise.ids[dag] = picks[dag];
      rerender();
      break;
    }

    case 'surprise-undo': {
      const undo = state.surprise ? state.surprise.undo : {};
      for (const d of Object.keys(undo)) {
        const prev = undo[d];
        await db.setWeekmenuDag(d, prev ? prev.recipeId : null, prev ? prev.personen : null);
        state.weekmenu[d] = prev;
      }
      const ue = state.surprise ? (state.surprise.undoExtra || {}) : {};
      for (const d of Object.keys(ue)) {
        for (const k of Object.keys(ue[d])) {
          const prevE = ue[d][k];
          await db.setWeekmenuExtra(d, k, prevE ? prevE.recipeId : null, prevE ? prevE.personen : null);
          state.weekmenuExtra[d] = { ...(state.weekmenuExtra[d] || {}) };
          if (prevE) state.weekmenuExtra[d][k] = prevE; else delete state.weekmenuExtra[d][k];
        }
      }
      state.surprise = null;
      rerender();
      break;
    }

    case 'open-share':
      state.modal = { type: 'share', weekmenu: true, boodschappen: true, error: '' };
      rerender();
      break;

    case 'share-confirm': {
      const delen = [];
      if (state.modal.weekmenu) { const t = weekmenuTekst(); if (t) delen.push(t); }
      if (state.modal.boodschappen) { const t = boodschappenTekst(); if (t) delen.push(t); }
      if (delen.length === 0) {
        state.modal.error = 'Er is niets om te delen: plan eerst een paar dagen in, of alles op de lijst is al afgevinkt.';
        rerender();
        break;
      }
      const tekst = delen.join('\n\n');
      if (navigator.share) {
        try { await navigator.share({ title: 'MMenu-Planner', text: tekst }); closeModal(); break; }
        catch (err) { if (err && err.name === 'AbortError') break; }
      }
      const ok = await copyText(tekst);
      flashButton(el, ok ? 'Gekopieerd ✓' : 'Kopiëren mislukt');
      if (ok) setTimeout(() => { if (state.modal && state.modal.type === 'share') closeModal(); }, 1200);
      break;
    }

    case 'manage-toggle-zonder':
      state.modal.zonderAfdeling = !state.modal.zonderAfdeling;
      state.modal.info = '';
      rerender();
      break;

    case 'manage-auto-afdeling': {
      const perNaam = new Map(state.afdelingen.map((x) => [normName(x.naam), x.id]));
      const updates = [];
      let onbekend = 0;
      state.ingredients.filter((i) => !i.afdeling_id).forEach((i) => {
        const voorstel = suggestAfdeling(i.naam);
        const afdelingId = voorstel ? perNaam.get(normName(voorstel)) : null;
        if (afdelingId) updates.push({ id: i.id, afdeling_id: afdelingId }); else onbekend++;
      });
      if (updates.length) await db.setIngredientAfdelingen(updates);
      const nieuw = new Map(updates.map((u) => [u.id, u.afdeling_id]));
      state.ingredients = state.ingredients.map((i) => (nieuw.has(i.id) ? { ...i, afdeling_id: nieuw.get(i.id) } : i));
      state.modal.info = `${updates.length} ingrediënt${updates.length === 1 ? '' : 'en'} ingedeeld, ${onbekend} niet herkend. Controleer de indeling gerust: je kunt elke afdeling zelf aanpassen.`;
      state.modal.error = '';
      rerender();
      break;
    }

    case 'manage-copy-namen': {
      const lijst = getoondeIngredienten(state.modal);
      const ok = await copyText(lijst.map((i) => i.naam).join('\n'));
      flashButton(el, ok ? `${lijst.length} namen gekopieerd ✓` : 'Kopiëren mislukt');
      break;
    }

    case 'basis-add':
    case 'basis-remove': {
      const aan = action === 'basis-add';
      const id = el.dataset.id;
      await db.setIngredientBasisvoorraad(id, aan);
      state.ingredients = state.ingredients.map((i) => (i.id === id ? { ...i, altijd_in_huis: aan } : i));
      refreshBasisvoorraad();
      break;
    }

    case 'open-shop-item':
      state.modal = { type: 'shop-item', key: el.dataset.key };
      rerender();
      break;

    case 'plan-from-detail': {
      const day = document.getElementById('plan-day-select').value;
      const recipeId = el.dataset.id;
      const personen = state.instellingen.huishoud_personen;
      await db.setWeekmenuDag(day, recipeId, personen);
      state.weekmenu[day] = { recipeId, personen };
      state.modal = null;
      rerender();
      break;
    }

    case 'pick-alles':
      state.modal.alles = el.dataset.waarde === '1';
      rerender();
      break;

    case 'open-pick-extra':
      state.modal = { type: 'pick', day: el.dataset.day, slot: el.dataset.slot, alles: false };
      rerender();
      break;

    case 'remove-extra': {
      const { day, slot } = el.dataset;
      await db.setWeekmenuExtra(day, slot, null);
      if (state.weekmenuExtra[day]) delete state.weekmenuExtra[day][slot];
      rerender();
      break;
    }

    case 'extra-personen-min':
    case 'extra-personen-plus': {
      const { day, slot } = el.dataset;
      const entry = state.weekmenuExtra[day] && state.weekmenuExtra[day][slot];
      if (!entry) break;
      const base = entry.personen || (getRecipe(entry.recipeId) || {}).personen || 1;
      const next = Math.max(1, base + (action === 'extra-personen-plus' ? 1 : -1));
      state.weekmenuExtra[day][slot] = { ...entry, personen: next };
      await db.setWeekmenuExtraPersonen(day, slot, next);
      rerender();
      break;
    }

    case 'pick-recipe': {
      const day = state.modal.day;
      const recipeId = el.dataset.id;
      const personen = state.instellingen.huishoud_personen;
      if (state.modal.slot) {
        const slot = state.modal.slot;
        await db.setWeekmenuExtra(day, slot, recipeId, personen);
        state.weekmenuExtra[day] = { ...(state.weekmenuExtra[day] || {}), [slot]: { recipeId, personen } };
        state.modal = null;
        rerender();
        break;
      }
      await db.setWeekmenuDag(day, recipeId, personen);
      state.weekmenu[day] = { recipeId, personen };
      state.modal = null;
      rerender();
      break;
    }

    case 'day-personen-min':
    case 'day-personen-plus': {
      const day = el.dataset.day;
      const entry = state.weekmenu[day];
      if (!entry) break;
      const base = entry.personen || (getRecipe(entry.recipeId) || {}).personen || 1;
      const next = Math.max(1, base + (action === 'day-personen-plus' ? 1 : -1));
      state.weekmenu[day] = { ...entry, personen: next };
      await db.setWeekmenuPersonen(day, next);
      rerender();
      break;
    }

    case 'go-shopping':
      state.activeTab = 'boodschappen';
      rerender();
      break;

    case 'go-weekmenu':
      state.activeTab = 'weekmenu';
      rerender();
      break;

    case 'huishoud-min':
    case 'huishoud-plus': {
      const next = Math.max(1, state.instellingen.huishoud_personen + (action === 'huishoud-plus' ? 1 : -1));
      state.instellingen.huishoud_personen = next;
      await db.updateInstellingen({ huishoud_personen: next });
      rerender();
      break;
    }

    case 'view-personen-min':
    case 'view-personen-plus': {
      const recipe = getRecipe(state.modal.id);
      const base = state.viewPersonen || recipe.personen;
      state.viewPersonen = Math.max(1, base + (action === 'view-personen-plus' ? 1 : -1));
      rerender();
      break;
    }

    case 'download-json': {
      const recipe = getRecipe(el.dataset.id);
      downloadJSON(recipe, slugify(recipe.titel) + '.json');
      break;
    }

    case 'set-split': {
      const block = el.closest('.onderdeel-block');
      block.dataset.tot = el.dataset.n === 'auto' ? '' : el.dataset.n;
      werkSplitsBij(block);
      break;
    }

    case 'refresh': {
      el.disabled = true;
      el.classList.add('draait');
      try { await laadData(); rerender(); } catch (e) { alert('Vernieuwen lukt niet: ' + ((e && e.message) || 'geen verbinding')); }
      break;
    }

    case 'add-onderdeel': {
      document.getElementById('onderdelen-list').insertAdjacentHTML('beforeend', onderdeelBlockHtml());
      hydrateIcons();
      break;
    }

    case 'remove-onderdeel': {
      const blocks = document.querySelectorAll('.onderdeel-block');
      if (blocks.length > 1) el.closest('.onderdeel-block').remove();
      break;
    }

    case 'add-ing-row': {
      const container = el.closest('.onderdeel-block').querySelector('.ing-rows');
      container.insertAdjacentHTML('beforeend', ingredientRowHtml());
      hydrateIcons();
      break;
    }

    case 'remove-ing-row':
      el.closest('.ing-row').remove();
      break;

    case 'add-fridge-item':
      await handleAddFridgeItem();
      break;

    case 'remove-fridge-item':
      await db.removeKoelkastItem(el.dataset.id);
      state.fridge = state.fridge.filter((f) => f.id !== el.dataset.id);
      rerender();
      break;

    case 'clear-filters':
      state.filters = newFilters();
      rerender();
      break;

    case 'toggle-checked': {
      const key = el.dataset.key;
      const vinkjes = { ...(state.instellingen.boodschappen_vinkjes || {}) };
      vinkjes[key] = !vinkjes[key];
      state.instellingen.boodschappen_vinkjes = vinkjes;
      await db.updateInstellingen({ boodschappen_vinkjes: vinkjes });
      rerender();
      break;
    }

    case 'clear-checked':
      state.instellingen.boodschappen_vinkjes = {};
      await db.updateInstellingen({ boodschappen_vinkjes: {} });
      rerender();
      break;

    case 'quick-add-tag': {
      const input = document.getElementById('form-new-tag');
      const naam = input.value.trim();
      if (!naam) break;
      if (state.tags.some((t) => t.naam.toLowerCase() === naam.toLowerCase())) { input.value = ''; break; }
      const tagsContainer = document.getElementById('form-tags');
      const checkedIds = tagsContainer
        ? Array.from(tagsContainer.querySelectorAll('[name="tagIds"]:checked')).map((cb) => cb.value)
        : [];
      const newTag = await db.addTag(naam);
      state.tags = [...state.tags, newTag];
      if (tagsContainer) { tagsContainer.innerHTML = tagCheckboxesHtml([...checkedIds, newTag.id]); hydrateIcons(); }
      input.value = '';
      break;
    }

    case 'manage-tab':
      state.modal.categorie = el.dataset.categorie;
      state.modal.renameId = null;
      state.modal.mergeId = null;
      state.modal.zonderAfdeling = false;
      state.modal.zoekIng = '';
      state.modal.zoek = '';
      state.modal.info = '';
      state.modal.error = '';
      rerender();
      break;

    case 'manage-add': {
      const input = document.getElementById('manage-new-item');
      const naam = input.value.trim();
      if (!naam) break;
      const categorie = state.modal.categorie;
      try {
        if (categorie === 'tags') {
          const row = await db.addTag(naam);
          state.tags = [...state.tags, row];
        } else if (categorie === 'ingredienten') {
          const row = await db.addIngredient(naam);
          state.ingredients = [...state.ingredients, row];
        } else if (categorie === 'afdelingen') {
          const row = await db.addAfdeling(naam);
          state.afdelingen = [...state.afdelingen, row];
        } else if (categorie === 'eenheden') {
          const row = await db.addEenheid(naam);
          state.eenheden = [...state.eenheden, row];
        } else {
          const row = await db.addKenmerkOptie(categorie, naam);
          state.kenmerkOpties[categorie] = [...state.kenmerkOpties[categorie], row];
        }
        state.modal.error = '';
        rerender();
      } catch (err) {
        state.modal.error = (err && err.message) || 'Toevoegen mislukt.';
        rerender();
      }
      break;
    }

    case 'manage-rename-start':
      state.modal.renameId = el.dataset.id;
      rerender();
      break;

    case 'manage-rename-cancel':
      state.modal.renameId = null;
      rerender();
      break;

    case 'manage-rename-save': {
      const id = el.dataset.id;
      const categorie = state.modal.categorie;
      const input = document.getElementById('manage-rename-input');
      const nieuweNaam = input.value.trim();
      if (!nieuweNaam) break;
      try {
        if (categorie === 'tags') {
          await db.renameTag(id, nieuweNaam);
          state.tags = state.tags.map((t) => (t.id === id ? { ...t, naam: nieuweNaam } : t));
          state.recipes = state.recipes.map((r) => ({ ...r, tags: (r.tags || []).map((t) => (t.id === id ? { ...t, naam: nieuweNaam } : t)) }));
        } else if (categorie === 'ingredienten') {
          await db.renameIngredient(id, nieuweNaam);
          state.ingredients = state.ingredients.map((i) => (i.id === id ? { ...i, naam: nieuweNaam } : i));
          state.recipes = state.recipes.map((r) => ({
            ...r,
            onderdelen: (r.onderdelen || []).map((o) => ({
              ...o,
              ingredienten: o.ingredienten.map((ing) => (ing.ingredientId === id ? { ...ing, naam: nieuweNaam } : ing))
            }))
          }));
        } else if (categorie === 'afdelingen') {
          await db.renameAfdeling(id, nieuweNaam);
          state.afdelingen = state.afdelingen.map((x) => (x.id === id ? { ...x, naam: nieuweNaam } : x));
        } else if (categorie === 'eenheden') {
          const oud = state.eenheden.find((e) => e.id === id);
          const oudeNaam = oud ? oud.naam : null;
          await db.renameEenheid(id, oudeNaam, nieuweNaam);
          state.eenheden = state.eenheden.map((e) => (e.id === id ? { ...e, naam: nieuweNaam } : e));
          if (oudeNaam) {
            state.recipes = state.recipes.map((r) => ({
              ...r,
              onderdelen: (r.onderdelen || []).map((o) => ({
                ...o,
                ingredienten: o.ingredienten.map((ing) => (ing.eenheid === oudeNaam ? { ...ing, eenheid: nieuweNaam } : ing))
              }))
            }));
          }
        } else {
          const oud = state.kenmerkOpties[categorie].find((k) => k.id === id);
          const oudeNaam = oud ? oud.naam : null;
          await db.renameKenmerkOptie(id, categorie, oudeNaam, nieuweNaam);
          state.kenmerkOpties[categorie] = state.kenmerkOpties[categorie].map((k) => (k.id === id ? { ...k, naam: nieuweNaam } : k));
          if (oudeNaam) state.recipes = state.recipes.map((r) => (r[categorie] === oudeNaam ? { ...r, [categorie]: nieuweNaam } : r));
        }
        state.modal.renameId = null;
        state.modal.error = '';
        rerender();
      } catch (err) {
        state.modal.error = (err && err.message) || 'Hernoemen mislukt.';
        rerender();
      }
      break;
    }

    case 'manage-merge-start':
      state.modal.mergeId = el.dataset.id;
      rerender();
      break;

    case 'manage-merge-cancel':
      state.modal.mergeId = null;
      rerender();
      break;

    case 'manage-merge-save': {
      const vanId = el.dataset.id;
      const select = document.getElementById('merge-target-select');
      const naarId = select && select.value;
      if (!naarId) break;
      try {
        await db.mergeIngredients(vanId, naarId);
        state.ingredients = state.ingredients.filter((i) => i.id !== vanId);
        state.recipes = await db.fetchRecipes();
        state.modal.mergeId = null;
        state.modal.error = '';
        rerender();
      } catch (err) {
        state.modal.error = (err && err.message) || 'Samenvoegen mislukt.';
        rerender();
      }
      break;
    }

    case 'manage-delete': {
      const id = el.dataset.id;
      const naam = el.dataset.naam;
      const categorie = state.modal.categorie;
      state.confirm = {
        message: categorie === 'tags'
          ? `Tag "${naam}" verwijderen? Dit haalt hem ook weg bij recepten die hem gebruiken.`
          : categorie === 'afdelingen'
            ? `Afdeling "${naam}" verwijderen? De ingrediënten in deze afdeling worden "niet ingedeeld".`
          : categorie === 'ingredienten'
            ? `Ingrediënt "${naam}" verwijderen?`
            : `"${naam}" verwijderen?`,
        onConfirm: async () => {
          try {
            if (categorie === 'tags') {
              await db.deleteTag(id);
              state.tags = state.tags.filter((t) => t.id !== id);
              state.recipes = state.recipes.map((r) => ({ ...r, tags: (r.tags || []).filter((t) => t.id !== id) }));
            } else if (categorie === 'ingredienten') {
              await db.deleteIngredient(id);
              state.ingredients = state.ingredients.filter((i) => i.id !== id);
            } else if (categorie === 'afdelingen') {
              await db.deleteAfdeling(id);
              state.afdelingen = state.afdelingen.filter((x) => x.id !== id);
              state.ingredients = state.ingredients.map((i) => (i.afdeling_id === id ? { ...i, afdeling_id: null } : i));
            } else if (categorie === 'eenheden') {
              await db.deleteEenheid(id, naam);
              state.eenheden = state.eenheden.filter((e) => e.id !== id);
            } else {
              await db.deleteKenmerkOptie(id, categorie, naam);
              state.kenmerkOpties[categorie] = state.kenmerkOpties[categorie].filter((k) => k.id !== id);
            }
            state.confirm = null;
            rerender();
          } catch (err) {
            state.confirm = null;
            state.modal.error = (err && err.message) || 'Verwijderen mislukt.';
            rerender();
          }
        }
      };
      rerender();
      break;
    }

    default:
      break;
  }
}

// ─────────────────────────────────────────── Slepen in Beheren (pointer events: werkt met muis en touch)
const MANAGE_TABELLEN = { tags: 'tags', ingredienten: 'ingredients', eenheden: 'eenheden', afdelingen: 'afdelingen' };

function manageItems(categorie) {
  return categorie === 'tags' ? state.tags
    : categorie === 'ingredienten' ? state.ingredients
    : categorie === 'eenheden' ? state.eenheden
    : categorie === 'afdelingen' ? state.afdelingen
    : state.kenmerkOpties[categorie];
}

function setManageItems(categorie, lijst) {
  if (categorie === 'tags') state.tags = lijst;
  else if (categorie === 'ingredienten') state.ingredients = lijst;
  else if (categorie === 'eenheden') state.eenheden = lijst;
  else if (categorie === 'afdelingen') state.afdelingen = lijst;
  else state.kenmerkOpties[categorie] = lijst;
}

function wireManageDrag() {
  const list = document.getElementById('manage-list');
  if (!list) return;
  list.querySelectorAll('[data-drag-handle]').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => startManageDrag(e, list, handle));
  });
}

function startManageDrag(e, list, handle) {
  const row = handle.closest('.manage-row');
  if (!row) return;
  e.preventDefault();
  try { handle.setPointerCapture(e.pointerId); } catch (_) { /* niet kritiek */ }
  row.classList.add('dragging');
  let lastY = e.clientY;

  const place = () => {
    const rows = Array.from(list.querySelectorAll('.manage-row')).filter((r) => r !== row);
    const next = rows.find((r) => {
      const b = r.getBoundingClientRect();
      return lastY < b.top + b.height / 2;
    });
    if (next) { if (row.nextElementSibling !== next) list.insertBefore(row, next); }
    else if (list.lastElementChild !== row) list.appendChild(row);
  };
  const onMove = (ev) => { lastY = ev.clientY; place(); };
  // Automatisch scrollen als je dicht bij de rand van de lijst sleept.
  const scrollTimer = setInterval(() => {
    const b = list.getBoundingClientRect();
    if (lastY < b.top + 28) { list.scrollTop -= 10; place(); }
    else if (lastY > b.bottom - 28) { list.scrollTop += 10; place(); }
  }, 16);
  const onEnd = () => {
    clearInterval(scrollTimer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
    row.classList.remove('dragging');
    const ids = Array.from(list.querySelectorAll('.manage-row')).map((r) => r.dataset.id);
    commitManageOrder(ids).catch((err) => console.error(err));
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
}

async function commitManageOrder(ids) {
  const categorie = state.modal && state.modal.categorie;
  if (!categorie) return;
  const huidig = manageItems(categorie);
  const byId = Object.fromEntries(huidig.map((i) => [i.id, i]));
  const nieuw = ids.filter((id) => byId[id]).map((id, idx) => ({ ...byId[id], volgorde: idx + 1 }));
  if (nieuw.length !== huidig.length) return;
  const gewijzigd = nieuw.filter((i) => (byId[i.id].volgorde || 0) !== i.volgorde).map((i) => ({ id: i.id, volgorde: i.volgorde }));
  if (gewijzigd.length === 0) return;
  setManageItems(categorie, nieuw);
  try {
    await db.reorderItems(MANAGE_TABELLEN[categorie] || 'kenmerk_opties', gewijzigd);
    state.modal.error = '';
  } catch (err) {
    setManageItems(categorie, huidig);
    state.modal.error = (err && err.message) || 'Volgorde opslaan mislukt.';
    rerender();
  }
}

// ─────────────────────────────────────────── Dynamische listeners (na elke render opnieuw aangekoppeld)
function wireDynamicListeners() {
  const fridgeInput = document.getElementById('fridge-input');
  if (fridgeInput) fridgeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddFridgeItem(); } });

  const jsonInput = document.getElementById('json-file-input');
  if (jsonInput) jsonInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    handleJsonFile(file);
  });

  wireManageDrag();

  // Totale tijd = voorbereiding + oven/pan zodra een van beide is ingevuld.
  const receptForm = document.getElementById('recipe-form');
  if (receptForm && receptForm.elements.voorbereidingstijd) {
    const voorEl = receptForm.elements.voorbereidingstijd;
    const ovenEl = receptForm.elements.oventijd;
    const totaalEl = receptForm.elements.bereidingstijd;
    const sync = () => {
      if (voorEl.value !== '' || ovenEl.value !== '') {
        totaalEl.value = (Number(voorEl.value) || 0) + (Number(ovenEl.value) || 0);
        totaalEl.readOnly = true;
      } else {
        totaalEl.readOnly = false;
      }
    };
    voorEl.addEventListener('input', sync);
    ovenEl.addEventListener('input', sync);
    sync();
  }

  const ingZoek = document.getElementById('manage-zoek-ing');
  if (ingZoek) ingZoek.addEventListener('input', () => {
    state.modal.zoekIng = ingZoek.value;
    const lijst = document.getElementById('manage-list');
    if (lijst) { lijst.innerHTML = ingredientenLijstHtml(state.modal); hydrateIcons(); wireManageDrag(); }
  });

  const basisZoek = document.getElementById('basis-zoek');
  if (basisZoek) basisZoek.addEventListener('input', () => {
    state.modal.zoek = basisZoek.value;
    const kand = document.getElementById('basis-kandidaten');
    if (kand) { kand.innerHTML = basisKandidatenHtml(); hydrateIcons(); }
  });

  const form = document.getElementById('recipe-form');
  if (form) form.addEventListener('submit', handleRecipeFormSubmit);

  if (state.activeTab === 'recepten') wireFilterBar('recepten-filterbar', 'recepten-results', renderReceptenResults);
  if (state.modal && state.modal.type === 'pick') wireFilterBar('pick-filterbar', 'pick-results', renderPickResults);
}

init();
