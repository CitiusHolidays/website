/** Travel notes for the AI journey planner, for the places we have them. Missing means not known. */
export const JOURNEY_NOTES = new Map(
  Object.entries({
    akshardham: {
      background: "Modern marble monument to Swaminarayan spirituality and Indian heritage.",
      bestSeason: "Oct to Mar",
      estimatedDays: 1,
      nearestAirport: "Delhi (DEL)",
    },
    ayodhya: {
      background: "Birthplace of Lord Rama; heart of the Ramayana trail and Moksha cities.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Lucknow (LKO) / Ayodhya (AYJ)",
    },
    badrinath: {
      background: "Char Dham seat of Lord Badri Vishal in the Alaknanda valley.",
      bestSeason: "May to Jun, Sep to Oct",
      estimatedDays: 4,
      nearestAirport: "Dehradun (DED)",
    },
    "banke-bihari": {
      background: "Beloved Krishna deity of Vrindavan; darshan in the Krishna circuit.",
      bestSeason: "Oct to Mar (Holi & Janmashtami festive)",
      estimatedDays: 2,
      nearestAirport: "Delhi (DEL) / Agra (AGR)",
    },
    chitrakoot: {
      background: "Where Rama, Sita, and Lakshmana spent years of exile in the forest.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Prayagraj (IXD)",
    },
    dakshineswar: {
      background: "Kali temple where Sri Ramakrishna attained enlightenment on the Hooghly.",
      bestSeason: "Oct to Mar",
      estimatedDays: 1,
      nearestAirport: "Kolkata (CCU)",
    },
    dwarka: {
      background: "Krishna's ancient kingdom; western anchor of the Char Dham.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Jamnagar (JGA)",
    },
    guruvayur: {
      background: "Dwarka of the South, Krishna temple known for strict darshan traditions.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Kochi (COK) / Calicut (CCJ)",
    },
    haridwar: {
      background: "Gateway where the Ganga leaves the mountains; Kumbh Mela host.",
      bestSeason: "Oct to Mar (Kumbh: periodic)",
      estimatedDays: 2,
      nearestAirport: "Dehradun (DED)",
    },
    jagannath: {
      background: "Jagannath Puri, eastern Char Dham and the abode of the Lord of the Universe.",
      bestSeason: "Oct to Mar (Rath Yatra: Jun to Jul)",
      estimatedDays: 2,
      nearestAirport: "Bhubaneswar (BBI)",
    },
    "kailash-mansarovar": {
      background: "Legendary Himalayan quest, abode of Shiva; highest difficulty pilgrimage.",
      bestSeason: "May to Sep",
      estimatedDays: 14,
      nearestAirport: "Kathmandu (KTM) / Lucknow (LKO) via route",
    },
    kamakhya: {
      background: "Ancient Shakti peetha on Nilachal hill; centre of tantric worship.",
      bestSeason: "Oct to Apr (Ambubachi: Jun)",
      estimatedDays: 2,
      nearestAirport: "Guwahati (GAU)",
    },
    kanchipuram: {
      background: "City of a thousand temples; one of the seven Moksha cities.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Chennai (MAA)",
    },
    "kashi-vishwanath": {
      background:
        "The Kashi Vishwanath Jyotirlinga stands a short walk from the Ganga ghats of Varanasi.",
      bestSeason: "Oct to Mar",
      estimatedDays: 3,
      nearestAirport: "Varanasi (VNS)",
    },
    kedarnath: {
      background: "Among the holiest Char Dham sites and a Jyotirlinga in the Garhwal Himalaya.",
      bestSeason: "May to Jun, Sep to Oct",
      estimatedDays: 4,
      nearestAirport: "Dehradun (DED)",
    },
    konark: {
      background: "Sun Temple chariot of stone, UNESCO heritage on Odisha's coast.",
      bestSeason: "Oct to Mar",
      estimatedDays: 1,
      nearestAirport: "Bhubaneswar (BBI)",
    },
    mahakaleshwar: {
      background: "A Jyotirlinga in Ujjain, one of the seven sacred cities, on the Shipra river.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Indore (IDR)",
    },
    mathura: {
      background: "Krishna's birthplace; paired with Vrindavan in the Krishna and Moksha trails.",
      bestSeason: "Oct to Mar (Janmashtami festive)",
      estimatedDays: 2,
      nearestAirport: "Delhi (DEL) / Agra (AGR)",
    },
    meenakshi: {
      background: "Meenakshi Amman and Sundareswarar; jewel of Tamil temple architecture.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Madurai (IXM)",
    },
    "nashik-panchavati": {
      background: "Panchavati grove where Rama lived during exile; Kumbh Mela host city.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Mumbai (BOM) / Nashik (ISK)",
    },
    prayagraj: {
      background: "Triveni Sangam of Ganga, Yamuna, and Saraswati; Maha Kumbh host.",
      bestSeason: "Oct to Mar (Kumbh: periodic)",
      estimatedDays: 2,
      nearestAirport: "Prayagraj (IXD)",
    },
    "prem-mandir": {
      background: "Marble temple celebrating Radha-Krishna leelas with evening light displays.",
      bestSeason: "Oct to Mar",
      estimatedDays: 1,
      nearestAirport: "Delhi (DEL) / Agra (AGR)",
    },
    ramanathaswamy: {
      background:
        "Ramanathaswamy Jyotirlinga and Char Dham southern anchor, Rama worshipped Shiva here before Lanka.",
      bestSeason: "Oct to Apr",
      estimatedDays: 2,
      nearestAirport: "Madurai (IXM)",
    },
    siddhivinayak: {
      background: "Mumbai's most beloved Ganesha temple; wishes fulfilled for countless devotees.",
      bestSeason: "Year-round (Tuesdays & Ganesh Chaturthi peak)",
      estimatedDays: 1,
      nearestAirport: "Mumbai (BOM)",
    },
    somnath: {
      background: "The first among Jyotirlingas, rebuilt many times on Gujarat's western shore.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Diu (DIU) / Rajkot (RAJ)",
    },
    "sri-rangam": {
      background:
        "Largest functioning Hindu temple complex; Sri Ranganathaswamy on an island in the Kaveri.",
      bestSeason: "Oct to Mar",
      estimatedDays: 2,
      nearestAirport: "Tiruchirappalli (TRZ)",
    },
    tirupati: {
      background: "Tirumala Venkateswara, among the most visited pilgrimage sites on earth.",
      bestSeason: "Sep to Feb",
      estimatedDays: 2,
      nearestAirport: "Tirupati (TIR) / Chennai (MAA)",
    },
    "vaishno-devi": {
      background:
        "The cave shrine of Mata Vaishno Devi in the Trikuta hills, reached on foot from Katra.",
      bestSeason: "Mar to Jun, Sep to Nov",
      estimatedDays: 3,
      nearestAirport: "Jammu (IXJ)",
    },
  })
);
