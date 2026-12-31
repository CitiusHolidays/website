/**
 * Ids that were saved with visits, wishlists and enquiries before the 2026-12-30 catalogue.
 * Nothing here may be removed while a row can still hold it.
 */

/** Old place id to the place it is now. Two old ids for one place are one visit and one score. */
export const RENAMED_SITE_IDS = new Map(
  Object.entries({
    rameswaram: "ramanathaswamy",
    // Our `ujjain` was the city. Its sacred place is the Mahakaleshwar temple.
    ujjain: "mahakaleshwar",
    varanasi: "kashi-vishwanath",
  })
);

export interface RetiredTrail {
  id: string;
  name: string;
  /** The circuit with exactly the same places, where there is one. */
  replacedBy?: string;
  siteIds: readonly string[];
}

/**
 * The twelve trails of the first tracker. A saved one still opens under its old name with its old
 * places. New plans use CIRCUITS.
 */
export const RETIRED_TRAILS: readonly RetiredTrail[] = [
  {
    id: "shiva-trail",
    name: "Shiva Trail",
    siteIds: ["kashi-vishwanath", "kedarnath", "somnath", "mahakaleshwar", "ramanathaswamy"],
  },
  {
    id: "char-dham-trail",
    name: "Char Dham Trail",
    replacedBy: "char-dham",
    siteIds: ["badrinath", "dwarka", "jagannath", "ramanathaswamy"],
  },
  {
    id: "ramayana-trail",
    name: "Ramayana Trail",
    siteIds: ["ayodhya", "chitrakoot", "nashik-panchavati", "ramanathaswamy"],
  },
  {
    id: "krishna-trail",
    name: "Krishna Trail",
    siteIds: ["banke-bihari", "prem-mandir", "dwarka"],
  },
  {
    id: "shakti-trail",
    name: "Shakti Trail",
    siteIds: ["vaishno-devi", "kamakhya", "meenakshi", "dakshineswar"],
  },
  {
    id: "vishnu-trail",
    name: "Vishnu Trail",
    siteIds: ["tirupati", "badrinath", "jagannath", "sri-rangam"],
  },
  {
    id: "sacred-rivers-trail",
    name: "Sacred Rivers Trail",
    siteIds: ["kashi-vishwanath", "haridwar", "prayagraj", "ramanathaswamy"],
  },
  {
    id: "moksha-cities-trail",
    name: "Moksha Cities Trail",
    replacedBy: "sapta-puri",
    siteIds: [
      "ayodhya",
      "mathura",
      "haridwar",
      "kashi-vishwanath",
      "mahakaleshwar",
      "dwarka",
      "kanchipuram",
    ],
  },
  {
    id: "divine-south-trail",
    name: "Divine South Trail",
    siteIds: ["tirupati", "meenakshi", "ramanathaswamy", "sri-rangam", "guruvayur"],
  },
  {
    id: "himalayan-awakening-trail",
    name: "Himalayan Awakening Trail",
    siteIds: ["kedarnath", "badrinath", "kailash-mansarovar"],
  },
  {
    id: "temple-architecture-trail",
    name: "Temple Architecture Trail",
    siteIds: ["konark", "meenakshi", "sri-rangam", "akshardham"],
  },
  // It asked for one place in every region and never named any.
  { id: "bharat-explorer-trail", name: "Bharat Explorer Trail", siteIds: [] },
];
