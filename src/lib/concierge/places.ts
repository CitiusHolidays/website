/**
 * Places visitors ask the Concierge about, each with other spellings of it. Countries need no line:
 * the browser knows their names in English and Hindi. A name that is also an everyday word (Nice,
 * Male, Puri) is left out, because a wrong place in the contact form is worse than an empty field.
 * A star marks a state, which can follow a place in it: "Munnar, Kerala". Doubled letters, "aa", "ee" and "oo" are read alike, so those spellings need no entry.
 */
const PLACES = `
Abu Dhabi|abudhabi
Agra|आगरा
Ahmedabad|amdavad
Ajmer
Alaska
Alleppey|alappuzha
Almaty
Amalfi Coast|amalfi
Amarnath|अमरनाथ
Amritsar|golden temple|अमृतसर
Amsterdam
Andaman Islands|andaman|andamans|andaman and nicobar|अंडमान
Antarctica
Athens
Auckland
Auli
Ayodhya|अयोध्या
Badrinath|बद्रीनाथ
Baku
Bali|बाली
Banff
Bangkok|बैंकॉक
Barcelona
Batumi
Beijing
Bengaluru|bangalore|बेंगलुरु
Berlin
Bhubaneswar
Bikaner
Bodh Gaya|bodhgaya|बोधगया
Boracay
Boston
Brisbane
Bruges
Brussels
Budapest
Buenos Aires
Busan
Cairns
Cairo
Cancun
Cannes
Cape Town
Cappadocia
Cebu
Chandigarh
Char Dham|chardham|chota char dham|चार धाम|चारधाम
Chennai|madras|चेन्नई
Cherrapunji|cherrapunjee|sohra
Chiang Mai
Chicago
Chittorgarh
Chitwan
Colombo
Coorg|kodagu
Copenhagen
Crete
Da Nang|danang
Dalhousie
Darjeeling|दार्जिलिंग
Dehradun
Delhi|new delhi|दिल्ली
Dharamshala|dharamsala|mcleodganj|mcleod ganj
Doha
Dubai|दुबई
Dublin
Dubrovnik
Dwarka|द्वारका
Edinburgh
Europe|यूरोप
Everest Base Camp|ebc trek
Florence
Gangotri
Gangtok
Geneva
*Goa|गोवा
Gokarna
Gold Coast
Gulmarg|गुलमर्ग
Guwahati
Hallstatt
Halong Bay|ha long bay|ha long
Hampi
Hanoi
Haridwar|hardwar|हरिद्वार
Havana
Hawaii
Helsinki
Hemkund Sahib|hemkund
*Himachal Pradesh|himachal|हिमाचल
Ho Chi Minh City|saigon
Hoi An
Hokkaido
Hong Kong
Hyderabad|हैदराबाद
Ibiza
Innsbruck
Interlaken
Istanbul
Jaipur|जयपुर
Jaisalmer|जैसलमेर
Jakarta
Jeju
Jerusalem
Jim Corbett|corbett
Jodhpur|जोधपुर
Johannesburg
Kailash Mansarovar|kailash|mansarovar|mount kailash|mt kailash|kailash manasarovar|manasarovar|kailas|कैलाश मानसरोवर|कैलाश|मानसरोवर
Kalimpong
Kandy
Kanyakumari
Kargil
Kasauli
*Kashmir|jammu and kashmir|कश्मीर
Kasol
Kathmandu|काठमांडू
Katra
Kaziranga
Kedarnath|केदारनाथ
*Kerala|केरल
Khajuraho
Kochi|cochin
Kodaikanal
Koh Samui|samui
Kolkata|calcutta|कोलकाता
Konark
Kovalam
Krabi
Kruger National Park|kruger
Kuala Lumpur
Kumarakom
Kutch|kachchh|rann of kutch
Kyoto
*Ladakh|लद्दाख
Lake Como
Lakshadweep|लक्षद्वीप
Langkawi
Lapland
Las Vegas|vegas
Leh|लेह
Lisbon
Lombok
Lonavala
London|लंदन
Los Angeles
Lucerne
Lucknow
Lumbini
Luxor
Macau|macao
Machu Picchu
Madrid
Madurai
Mahabaleshwar
Manali|मनाली
Manila
Marrakech|marrakesh
Masai Mara|maasai mara
Mathura|मथुरा
Mecca|makkah
*Meghalaya
Melbourne
Miami
Milan
Mount Abu|mt abu
Mount Kilimanjaro|kilimanjaro
Muktinath
Mumbai|bombay|मुंबई
Munich
Munnar
Muscat
Mussoorie
Mykonos
Mysuru|mysore
Nainital|नैनीताल
Nairobi
Naples
Nashik|nasik
New York|nyc
Nha Trang
Nubra Valley|nubra
Okinawa
Ooty|ootacamund|udhagamandalam
Orlando
Osaka
Oslo
Pahalgam
Pangong Lake|pangong
Paris|पेरिस
Patagonia
Pattaya
Pelling
Penang
Perth
Petra
Phnom Penh
Phu Quoc
Phuket|फुकेत
Pokhara
Pondicherry|puducherry
Porto
Prague
Prayagraj|allahabad|प्रयागराज
Punakha
Pune|पुणे
Puri, Odisha|jagannath puri|puri jagannath|जगन्नाथ पुरी
Pushkar
Queenstown
*Rajasthan|राजस्थान
Rameswaram|rameshwaram|रामेश्वरम
Ranthambore|ranthambhore
Reykjavik
Rio de Janeiro|rio
Rishikesh|hrishikesh|ऋषिकेश
Rome
Salzburg
Samarkand
San Francisco
Santorini
Sapa
Scandinavia
Scotland
Sentosa
Seoul
Serengeti
Seville
Shanghai
Sharjah
Shillong
Shimla|simla|शिमला
Shirdi|शिरडी
Sicily
Siem Reap|angkor wat
*Sikkim|सिक्किम
Somnath|सोमनाथ
Sonamarg
Spiti Valley|spiti
Srinagar|श्रीनगर
Stockholm
Sundarbans
Swiss Alps
Sydney
*Tamil Nadu
Tashkent
Tasmania
Tawang
Tbilisi
Thekkady|periyar
Thimphu
Tibet
Tirupati|तिरुपति
Tiruvannamalai|arunachala
Tokyo
Toronto
Tuscany
Ubud
Udaipur|उदयपुर
Ujjain|उज्जैन
Uluru
United Arab Emirates|uae|u a e
United Kingdom|uk|u k|england|great britain
United States|usa|u s a|america
*Uttarakhand|उत्तराखंड
Vaishno Devi|वैष्णो देवी
Valley of Flowers
Vancouver
Varanasi|banaras|benares|kashi|वाराणसी|काशी
Varkala
Venice
Vienna
Vrindavan|वृंदावन
Warsaw
Wayanad
Yamunotri
Yerevan
Yogyakarta
Zanskar
Zanzibar
Zermatt
Zurich
`;

/** Chad, Jersey and Réunion are first of all a name, a shirt and a family gathering. */
const EVERYDAY_REGIONS = new Set(["TD", "JE", "RE"]);
const NO_PLACE = /unknown|pseudo|united nations|outlying|european union|eurozone/i;
const IN_BRACKETS = /\s*\(.*\)/;
const LETTERS = Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index));

/** Every country's English name with its Hindi one, from the browser's own language data. */
function countries(): [string, string][] {
  const english = new Intl.DisplayNames(["en"], { type: "region" });
  const hindi = new Intl.DisplayNames(["hi"], { type: "region" });
  return LETTERS.flatMap((first) => LETTERS.map((second) => first + second)).flatMap((code) => {
    const name = english.of(code)?.replace(IN_BRACKETS, "") ?? code;
    return name === code || EVERYDAY_REGIONS.has(code) || NO_PLACE.test(name)
      ? []
      : [[name, hindi.of(code)?.replace(IN_BRACKETS, "") ?? name] as [string, string]];
  });
}

/** Each way to write a place with the name the form shows, and whether it is a country or state. */
export function writtenPlaces() {
  const listed = PLACES.trim()
    .split("\n")
    .flatMap((line) => {
      const isRegion = line.startsWith("*");
      const spellings = line.replace("*", "").split("|");
      return spellings.map((written) => ({ isRegion, name: spellings[0] ?? "", written }));
    });
  const known = countries().flatMap(([name, hindi]) =>
    [name, hindi].map((written) => ({ isRegion: true, name, written }))
  );
  // The list has the last word on a name both have, such as Hong Kong.
  return [...known, ...listed];
}
