// Generated from vercel-app/public/shared.js (Global 1940 Second Edition). Do not edit by hand:
// regenerate with web/scripts/gen-data.cjs if the source data changes.
import type { EconInfo, EconId, Power, ObjectiveGroup } from "../types";

export const ECON: Record<EconId, EconInfo> = {
 "GER": {
  "name": "Germany",
  "color": "#5b6770",
  "side": "Axis",
  "start": 30
 },
 "USSR": {
  "name": "Soviet Union",
  "color": "#a9493f",
  "side": "Allies",
  "start": 37
 },
 "JAP": {
  "name": "Japan",
  "color": "#c9962b",
  "side": "Axis",
  "start": 26
 },
 "USA": {
  "name": "United States",
  "color": "#4f7d5c",
  "side": "Allies",
  "start": 52
 },
 "CHN": {
  "name": "China",
  "color": "#7f9142",
  "side": "Allies",
  "start": 12
 },
 "UKE": {
  "name": "UK (Europe)",
  "color": "#a8875a",
  "side": "Allies",
  "start": 28
 },
 "UKP": {
  "name": "UK (Pacific)",
  "color": "#c4a46e",
  "side": "Allies",
  "start": 17
 },
 "ITA": {
  "name": "Italy",
  "color": "#8a6d3b",
  "side": "Axis",
  "start": 10
 },
 "ANZ": {
  "name": "ANZAC",
  "color": "#6f8296",
  "side": "Allies",
  "start": 10
 },
 "FRA": {
  "name": "France",
  "color": "#4f78b0",
  "side": "Allies",
  "start": 19
 }
};

/** Turn order: Germany, USSR, Japan, USA, China, UK (two economies), Italy, ANZAC, France. */
export const POWERS: Power[] = [
 {
  "id": "GER",
  "name": "Germany",
  "econ": [
   "GER"
  ],
  "limit": 15
 },
 {
  "id": "USSR",
  "name": "Soviet Union",
  "econ": [
   "USSR"
  ],
  "limit": 10
 },
 {
  "id": "JAP",
  "name": "Japan",
  "econ": [
   "JAP"
  ],
  "limit": 15
 },
 {
  "id": "USA",
  "name": "United States",
  "econ": [
   "USA"
  ],
  "limit": 15
 },
 {
  "id": "CHN",
  "name": "China",
  "econ": [
   "CHN"
  ],
  "limit": 3
 },
 {
  "id": "UK",
  "name": "United Kingdom",
  "econ": [
   "UKE",
   "UKP"
  ],
  "limit": 15
 },
 {
  "id": "ITA",
  "name": "Italy",
  "econ": [
   "ITA"
  ],
  "limit": 8
 },
 {
  "id": "ANZ",
  "name": "ANZAC",
  "econ": [
   "ANZ"
  ],
  "limit": 5
 },
 {
  "id": "FRA",
  "name": "France",
  "econ": [
   "FRA"
  ],
  "limit": 3
 }
];

/** National objectives. kind: y = yes/no, c = count x value, o = one time only. */
export const NO: Record<EconId, ObjectiveGroup[]> = {
 "GER": [
  {
   "heading": "Not at war with the Soviet Union",
   "items": [
    {
     "id": "g_trade",
     "text": "Germany is not at war with the Soviet Union (Soviet trade).",
     "value": 5,
     "kind": "y"
    }
   ]
  },
  {
   "heading": "At war with the Soviet Union",
   "items": [
    {
     "id": "g_len",
     "text": "Germany controls Leningrad (Novgorod).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "g_sta",
     "text": "Germany controls Stalingrad (Volgograd).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "g_mos",
     "text": "Germany controls Moscow (Russia).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "g_cau",
     "text": "An Axis power controls the Caucasus.",
     "value": 5,
     "kind": "y"
    }
   ]
  },
  {
   "heading": "At war with the UK and France",
   "items": [
    {
     "id": "g_egy",
     "text": "A German land unit is in Axis-controlled Egypt.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "g_swe",
     "text": "Germany controls Denmark and Norway, and Sweden is neither pro-Allied nor Allied-controlled.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "g_irq",
     "text": "Germany controls Iraq.",
     "value": 2,
     "kind": "y"
    },
    {
     "id": "g_per",
     "text": "Germany controls Persia.",
     "value": 2,
     "kind": "y"
    },
    {
     "id": "g_nwp",
     "text": "Germany controls Northwest Persia.",
     "value": 2,
     "kind": "y"
    }
   ]
  }
 ],
 "USSR": [
  {
   "heading": "At war in Europe",
   "items": [
    {
     "id": "s_conv",
     "text": "Sea zone 125 has no Axis warships, the USSR controls Archangel, and no other Allied units are in original Soviet territories.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "s_terr",
     "text": "How many territories does the USSR control that were originally German, Italian or pro-Axis neutral? (3 each)",
     "value": 3,
     "kind": "c"
    },
    {
     "id": "s_ber",
     "text": "The USSR controls Berlin for the first time (one time only).",
     "value": 10,
     "kind": "o"
    }
   ]
  }
 ],
 "JAP": [
  {
   "heading": "Not at war with the United States",
   "items": [
    {
     "id": "j_peace",
     "text": "Japan has not attacked French Indo-China and has not made an unprovoked declaration of war on the UK or ANZAC.",
     "value": 10,
     "kind": "y"
    }
   ]
  },
  {
   "heading": "At war with the Western Allies",
   "items": [
    {
     "id": "j_isl",
     "text": "The Axis control Guam, Midway, Wake Island, the Gilbert Islands and the Solomon Islands.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "j_ind",
     "text": "The Axis control India (Calcutta).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "j_nsw",
     "text": "The Axis control New South Wales (Sydney).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "j_haw",
     "text": "The Axis control Hawaii (Honolulu).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "j_wus",
     "text": "The Axis control Western United States (San Francisco).",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "j_dei",
     "text": "The Axis control Sumatra, Java, Borneo and Celebes.",
     "value": 5,
     "kind": "y"
    }
   ]
  }
 ],
 "USA": [
  {
   "heading": "At war",
   "items": [
    {
     "id": "u_home",
     "text": "The US controls Eastern, Central and Western United States.",
     "value": 10,
     "kind": "y"
    },
    {
     "id": "u_pac",
     "text": "The US controls Alaska, the Aleutian Islands, the Hawaiian Islands, Johnston Island and the Line Islands.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "u_mex",
     "text": "The US controls Mexico, Southeastern Mexico, Central America and the West Indies.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "u_phi",
     "text": "The US controls the Philippines.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "u_fra",
     "text": "A US land unit is in France.",
     "value": 5,
     "kind": "y"
    }
   ]
  }
 ],
 "CHN": [
  {
   "heading": "At war",
   "items": [
    {
     "id": "c_road",
     "text": "The Burma Road is open: the Allies control India, Burma, Yunnan and Szechwan.",
     "value": 6,
     "kind": "y"
    }
   ]
  }
 ],
 "UKE": [
  {
   "heading": "At war in Europe",
   "items": [
    {
     "id": "k_orig",
     "text": "The UK controls all of its original territories on the Europe map.",
     "value": 5,
     "kind": "y"
    }
   ]
  }
 ],
 "UKP": [
  {
   "heading": "At war with Japan",
   "items": [
    {
     "id": "p_kwm",
     "text": "The UK controls Kwangtung and Malaya.",
     "value": 5,
     "kind": "y"
    }
   ]
  }
 ],
 "ITA": [
  {
   "heading": "At war",
   "items": [
    {
     "id": "i_3of4",
     "text": "The Axis control at least 3 of: Gibraltar, Southern France, Greece, Egypt.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "i_med",
     "text": "No Allied surface warships in sea zones 92 to 99.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "i_naf",
     "text": "The Axis control Morocco, Algeria, Tunisia, Libya, Tobruk and Alexandria.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "i_irq",
     "text": "Italy controls Iraq.",
     "value": 2,
     "kind": "y"
    },
    {
     "id": "i_per",
     "text": "Italy controls Persia.",
     "value": 2,
     "kind": "y"
    },
    {
     "id": "i_nwp",
     "text": "Italy controls Northwest Persia.",
     "value": 2,
     "kind": "y"
    }
   ]
  }
 ],
 "ANZ": [
  {
   "heading": "At war with Japan",
   "items": [
    {
     "id": "a_mal",
     "text": "An Allied power controls Malaya and ANZAC controls all of its original territories.",
     "value": 5,
     "kind": "y"
    },
    {
     "id": "a_ng",
     "text": "The Allies (not the Dutch) control Dutch New Guinea, New Guinea, New Britain and the Solomon Islands.",
     "value": 5,
     "kind": "y"
    }
   ]
  }
 ],
 "FRA": []
};

/** Second Edition shop prices (IPC). */
export const UNITS: [string, number][] = [["Infantry",3],["Artillery",4],["Mech infantry",4],["Tank",6],["AA gun",5],["Fighter",10],["Tactical bomber",11],["Strategic bomber",12],["Submarine",6],["Destroyer",8],["Transport",7],["Cruiser",12],["Carrier",16],["Battleship",20],["Minor factory",12],["Major factory",30],["Factory upgrade",20],["Air base",15],["Naval base",15]];
