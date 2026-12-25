// Research & development and convoy data, from the TripleA Global 1940 Second Edition map
// (github.com/triplea-maps/world_war_ii_global, map/games/ww2global40_2nd_edition.xml).
// Regenerate convoy zones with tools/data/parse_convoy.py.
// Only names, prices and zone lists are encoded here: what each technology does, and how convoy damage is
// rolled, are left to the rulebook (ask the rules assistant).

export type TechId =
  | "artillery" | "rockets" | "paratroopers" | "factories" | "warBonds" | "mech"
  | "superSubs" | "jets" | "shipyards" | "radar" | "longRange" | "heavyBombers";

export interface TechChart { name: string; techs: { id: TechId; name: string }[] }

/** The two breakthrough charts, in the TripleA file's order. */
export const TECH_CHARTS: TechChart[] = [
  {
    name: "Land & Production",
    techs: [
      { id: "artillery", name: "Advanced Artillery" },
      { id: "rockets", name: "Rockets" },
      { id: "paratroopers", name: "Paratroopers" },
      { id: "factories", name: "Increased Factory Production" },
      { id: "warBonds", name: "War Bonds" },
      { id: "mech", name: "Improved Mechanized Infantry" },
    ],
  },
  {
    name: "Air & Naval",
    techs: [
      { id: "superSubs", name: "Super Submarines" },
      { id: "jets", name: "Jet Fighters" },
      { id: "shipyards", name: "Improved Shipyards" },
      { id: "radar", name: "Radar" },
      { id: "longRange", name: "Long-Range Aircraft" },
      { id: "heavyBombers", name: "Heavy Bombers" },
    ],
  },
];

export const TECH: Record<TechId, { name: string; chart: string }> = Object.fromEntries(
  TECH_CHARTS.flatMap((c) => c.techs.map((t) => [t.id, { name: t.name, chart: c.name }])),
) as Record<TechId, { name: string; chart: string }>;

/** Naval prices with Improved Shipyards (TripleA's "productionShipyards" frontier). */
export const SHIPYARD_COSTS: Record<string, number> = {
  Transport: 6, Submarine: 5, Destroyer: 7, Cruiser: 9, Carrier: 13, Battleship: 17,
};

/** Convoy zones (sea zone number -> land territories touching it). */
export const CONVOY_ZONES: Record<string, string[]> = {
  "1": ["Alaska", "British Columbia"],
  "6": ["Japan", "Korea"],
  "10": ["Mexico", "Western United States"],
  "19": ["Jehol", "Kiangsu", "Manchuria", "Okinawa", "Shantung"],
  "20": ["Formosa", "Kiangsi", "Kwangtung"],
  "26": ["Hawaiian Islands"],
  "35": ["Philippines"],
  "36": ["French Indo China", "Hainan", "Kwangsi"],
  "37": ["Malaya", "Shan State", "Siam"],
  "39": ["Ceylon", "India"],
  "41": ["Sumatra"],
  "42": ["Java"],
  "43": ["Borneo"],
  "44": ["Celebes"],
  "54": ["Queensland"],
  "62": ["New South Wales", "Victoria"],
  "63": ["New Zealand"],
  "70": ["Angola", "Belgian Congo", "South West Africa"],
  "71": ["Mozambique", "Union of South Africa"],
  "72": ["French Madagascar", "Kenya", "Mozambique", "Tanganyika Territory"],
  "80": ["Eastern Persia", "Iraq", "Persia", "Saudi Arabia"],
  "82": ["French Equatorial Africa", "French West Africa", "Gold Coast", "Nigeria"],
  "85": ["Argentina", "Brazil", "Uruguay"],
  "89": ["Central America", "Southeast Mexico", "Venezuela", "West Indies"],
  "93": ["Southern France", "Spain"],
  "97": ["Albania", "Greece", "Northern Italy", "Southern Italy", "Yugoslavia"],
  "98": ["Alexandria", "Egypt", "Syria", "Trans-Jordan"],
  "99": ["Crete", "Cyprus", "Greece", "Syria", "Turkey"],
  "101": ["Central United States", "Eastern United States"],
  "105": ["Normandy Bordeaux", "Spain"],
  "106": ["New Brunswick Nova Scotia", "Quebec"],
  "109": ["Eire", "Scotland", "United Kingdom"],
  "119": ["Eire", "Scotland"],
  "125": ["Norway"],
};
