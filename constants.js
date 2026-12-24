// Gedeelde constanten: dagen, en de kleur/iconenstijl per kenmerk.
// De kenmerk-opties (basis/proteine/keuken) en tags komen nu uit de database
// en zijn vanuit de app te beheren — deze lijstjes hieronder worden alleen
// gebruikt als startwaarden voor de demo-modus (zie db.js).

export const DEFAULT_GANG_OPTIONS = ['Voorgerecht', 'Hoofdgerecht', 'Bijgerecht', 'Nagerecht'];
export const STANDAARD_GANG = 'Hoofdgerecht';

// Extra gangen per weekmenu-dag naast het hoofdgerecht. De sleutel staat vast in de
// database; 'gang' is de naam van de recept-gang waaruit je in de keuzelijst kiest.
export const WEEK_SLOTS = [
  { key: 'voor', gang: 'Voorgerecht', kort: 'Voor' },
  { key: 'bij', gang: 'Bijgerecht', kort: 'Bij' },
  { key: 'na', gang: 'Nagerecht', kort: 'Na' }
];

export const DEFAULT_BASIS_OPTIONS = [
  'Aardappel', 'Pasta', 'Rijst', 'Wraps/Tortilla', 'Brood',
  'Peulvruchten', 'Noedels', 'Couscous/Bulgur', 'Overig'
];

export const DEFAULT_PROTEINE_OPTIONS = [
  'Kip', 'Rundvlees', 'Gehakt', 'Varkensvlees', 'Vis/Zeevruchten',
  'Ei', 'Tofu/Peulvruchten', 'Vegetarisch overig', 'Geen'
];

export const DEFAULT_KEUKEN_OPTIONS = [
  'Nederlands', 'Italiaans', 'Mediterraans', 'Aziatisch',
  'Mexicaans', 'Indiaas', 'Midden-Oosters', 'Overig'
];

export const DEFAULT_EENHEDEN = ['gr', 'kg', 'ml', 'l', 'el', 'tl', 'st', 'tenen', 'snufje', 'blikje'];

// Afdelingen in een gebruikelijke supermarkt-volgorde. In de app zijn ze
// beheerbaar en sleepbaar (Beheren → Afdelingen); dit is de startlijst.
export const DEFAULT_AFDELINGEN = [
  'Groente & fruit', 'Kruiden & specerijen', 'Vlees, vis & vega', 'Zuivel & eieren',
  'Brood & beleg', 'Pasta, rijst & wereld', 'Conserven & sauzen', 'Diepvries',
  'Dranken & snacks', 'Overig'
];

// De week begint op zondag (boodschappendag) en eindigt op zaterdag.
export const DAGEN = ['Zo', 'Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za'];

export const DAG_NAMEN = {
  Ma: 'Maandag', Di: 'Dinsdag', Wo: 'Woensdag', Do: 'Donderdag',
  Vr: 'Vrijdag', Za: 'Zaterdag', Zo: 'Zondag'
};

// Icoon = Lucide-icoonnaam als losse SVG-paden (zie icons.js), kleur/bg voor de kenmerk-pills.
export const KENMERK_STYLE = {
  gang:     { color: '#4A3A7A', bg: '#E4DEF2', icon: 'utensils' },
  basis:    { color: '#8A5F1F', bg: '#F3E3C4', icon: 'wheat' },
  proteine: { color: '#8A3624', bg: '#F3D9CF', icon: 'beef' },
  keuken:   { color: '#1F4F44', bg: '#D7E8E3', icon: 'globe' }
};
