/**
 * Places visitors ask the Concierge about: a state or country, then the places in it, each with its
 * other spellings after "|". Every other country comes from the browser's own list. A name that is
 * also an everyday word (Nice, Male, Puri) or a first name (Jordan) is left out: a wrong place in the
 * contact form is worse than an empty field. India is left out too, as nearly everyone here is in it.
 */
const PLACES = `
Andaman Islands|andaman|andamans|andaman and nicobar|andaman nicobar|अंडमान: Havelock, Port Blair
Andhra Pradesh: Tirupati|tirupati balaji|तिरुपति
Bihar: Bodh Gaya|bodhgaya|बोधगया
Goa|गोवा|north goa|south goa
Gujarat: Ahmedabad, Dwarka|द्वारका, Gir, Kutch|kachchh|rann of kutch, Somnath|सोमनाथ, Statue of Unity
Himachal Pradesh|himachal|हिमाचल: Dalhousie, Dharamshala|dharamsala|mcleodganj, Kasauli, Kasol, Kullu, Manali|kullu manali|मनाली, Shimla|simla|शिमला, Spiti Valley|spiti
Karnataka: Bengaluru|bangalore|बेंगलुरु, Coorg|kodagu, Gokarna, Hampi, Mysuru|mysore
Kashmir|kashmeer|kasmir|jammu and kashmir|jammu kashmir|कश्मीर: Amarnath|अमरनाथ, Gulmarg|गुलमर्ग, Jammu, Pahalgam, Sonamarg, Srinagar|srinager|श्रीनगर, Vaishno Devi|vaishnodevi|वैष्णो देवी
Kerala|kerela|केरल: Alleppey|alappuzha, Kochi|cochin, Kovalam, Kumarakom, Munnar, Thekkady, Varkala, Wayanad
Ladakh|laddakh|leh ladakh|ladhak|लद्दाख: Leh|लेह, Nubra Valley|nubra, Pangong Lake|pangong, Zanskar
Lakshadweep|लक्षद्वीप
Madhya Pradesh: Khajuraho, Ujjain|उज्जैन, Omkareshwar
Maharashtra: Lonavala, Mahabaleshwar, Mumbai|bombay|मुंबई, Nashik, Pune|पुणे, Shirdi|शिरडी
Meghalaya: Cherrapunji|cherrapunjee, Shillong
Odisha: Bhubaneswar, Konark, Jagannath Puri|puri jagannath|जगन्नाथ पुरी
Punjab: Amritsar|अमृतसर
Rajasthan|राजस्थान: Ajmer, Jaipur|जयपुर, Jaisalmer|जैसलमेर, Jodhpur|जोधपुर, Mount Abu, Pushkar, Ranthambore, Udaipur|उदयपुर
Sikkim|सिक्किम: Gangtok, Pelling
Tamil Nadu: Chennai|madras|चेन्नई, Kanyakumari, Kodaikanal, Madurai, Ooty, Rameswaram|rameshwaram|रामेश्वरम
Telangana: Hyderabad|हैदराबाद
Uttar Pradesh: Agra|taj mahal|आगरा, Ayodhya|अयोध्या, Lucknow, Mathura|मथुरा, Prayagraj|allahabad|प्रयागराज, Varanasi|banaras|benares|kashi|kashi vishwanath|वाराणसी|काशी, Vrindavan|वृंदावन
Uttarakhand|उत्तराखंड: Adi Kailash, Auli, Haridwar|हरिद्वार, Jim Corbett|corbett, Mussoorie, Nainital|नैनीताल, Om Parvat, Rishikesh|ऋषिकेश, Valley of Flowers
Char Dham|chardham|चार धाम|चारधाम: Badrinath|बद्रीनाथ, Gangotri, Kedarnath|kedarnaath|केदारनाथ, Yamunotri
West Bengal: Darjeeling|दार्जिलिंग, Kolkata|calcutta|कोलकाता, Sundarbans
Delhi|new delhi|दिल्ली: Greater Kailash, Kailash Colony
Assam: Guwahati, Kaziranga
Kailash Mansarovar|kailash|mansarovar|mount kailash|mt kailash|kailash manasarovar|kailash mansarover|kailash parvat|कैलाश मानसरोवर|कैलाश|मानसरोवर
Europe|यूरोप
Scandinavia
Tibet: Lhasa
Hawaii
Australia: Gold Coast, Melbourne, Sydney, Tasmania
Austria: Salzburg, Vienna
Cambodia: Siem Reap|angkor wat
China: Beijing, Shanghai
Croatia: Dubrovnik
Czechia|czech republic: Prague
Egypt: Cairo, Luxor
France: Paris|पेरिस
Georgia: Batumi, Tbilisi
Germany: Berlin, Munich
Greece: Athens, Mykonos, Santorini
Hong Kong
Hungary: Budapest
Indonesia: Bali|बाली, Lombok, Ubud
Italy: Florence, Milan, Rome, Venice
Japan: Kyoto, Osaka, Tokyo
Malaysia: Kuala Lumpur, Langkawi, Penang
Nepal: Chitwan, Kathmandu|काठमांडू, Lumbini, Muktinath, Pashupatinath, Pokhara
Netherlands: Amsterdam
New Zealand: Auckland, Queenstown
Portugal: Lisbon
Spain: Barcelona, Madrid
South Korea|korea: Seoul
Switzerland|swiss alps: Interlaken, Lucerne, Zermatt, Zurich
Thailand: Bangkok|बैंकॉक, Chiang Mai, Krabi, Pattaya, Phuket|फुकेत
Turkey|türkiye: Cappadocia, Istanbul
United Arab Emirates|uae: Abu Dhabi, Dubai|दुबई
United Kingdom|uk|england: Edinburgh, London|लंदन, Scotland
United States|usa|america: Alaska, Las Vegas, Los Angeles, New York, San Francisco
Vietnam: Da Nang|danang, Halong Bay, Hanoi, Ho Chi Minh City
`;

/** Everyday words and first names among the countries, India, and what the browser lists beside them. */
const LEFT_OUT = new Set(["CX", "GN", "IM", "IN", "JE", "JO", "ML", "NE", "RE", "TD", "TG"]);
const NO_PLACE = /unknown|pseudo|united nations|outlying|european union|eurozone|\(/i;
const LETTERS = Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index));
const ENGLISH = new Intl.DisplayNames(["en"], { type: "region" });
const HINDI = new Intl.DisplayNames(["hi"], { type: "region" });

export interface Place {
  /** The state or country it is in, when the list says so. */
  inside: string | null;
  name: string;
}

/** Every way to write a place, in small letters. The list has the last word over the browser. */
export function placesByName() {
  const places = new Map<string, Place>();
  const add = (spellings: readonly string[], inside: string | null) => {
    const [name = ""] = spellings;
    for (const spelling of spellings) {
      places.set(spelling.toLowerCase(), { inside, name });
    }
    return name;
  };
  for (const code of LETTERS.flatMap((first) => LETTERS.map((second) => first + second))) {
    const name = ENGLISH.of(code) ?? code;
    if (!(name === code || LEFT_OUT.has(code) || NO_PLACE.test(name))) {
      add([name, HINDI.of(code) ?? name], null);
    }
  }
  for (const line of PLACES.trim().split("\n")) {
    const [region = "", inside] = line.split(": ");
    const name = add(region.split("|"), null);
    for (const place of inside?.split(", ") ?? []) {
      add(place.split("|"), name);
    }
  }
  return places;
}
