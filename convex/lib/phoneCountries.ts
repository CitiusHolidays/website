/**
 * Which country a full phone number belongs to, and the channel people there really use.
 * Owner's rule (2026-12-30): WhatsApp for India and every country that mainly uses WhatsApp, RCS for
 * the rest. `phoneCountries.fixture.csv` is the researched list; the test fails if the two differ.
 */

export type PhoneChannel = "rcs" | "whatsapp";

interface PhoneCountry {
  channel: PhoneChannel;
  /** "low" is a guess from neighbours or one old source: the first rows to revise. */
  confidence: "high" | "low" | "medium";
  dialCode: `+${number}`;
}

/** Keyed by ISO country code. To move a country, change its row here and in the CSV. */
export const PHONE_COUNTRIES = {
  AD: { channel: "whatsapp", confidence: "medium", dialCode: "+376" },
  AE: { channel: "whatsapp", confidence: "high", dialCode: "+971" },
  AF: { channel: "whatsapp", confidence: "low", dialCode: "+93" },
  AG: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  AI: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  AL: { channel: "whatsapp", confidence: "medium", dialCode: "+355" },
  AM: { channel: "rcs", confidence: "low", dialCode: "+374" },
  AO: { channel: "whatsapp", confidence: "medium", dialCode: "+244" },
  AR: { channel: "whatsapp", confidence: "high", dialCode: "+54" },
  AS: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  AT: { channel: "whatsapp", confidence: "high", dialCode: "+43" },
  AU: { channel: "rcs", confidence: "medium", dialCode: "+61" },
  AW: { channel: "whatsapp", confidence: "low", dialCode: "+297" },
  AX: { channel: "whatsapp", confidence: "low", dialCode: "+358" },
  AZ: { channel: "whatsapp", confidence: "medium", dialCode: "+994" },
  BA: { channel: "rcs", confidence: "low", dialCode: "+387" },
  BB: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  BD: { channel: "rcs", confidence: "low", dialCode: "+880" },
  BE: { channel: "whatsapp", confidence: "high", dialCode: "+32" },
  BF: { channel: "whatsapp", confidence: "medium", dialCode: "+226" },
  BG: { channel: "rcs", confidence: "medium", dialCode: "+359" },
  BH: { channel: "whatsapp", confidence: "medium", dialCode: "+973" },
  BI: { channel: "whatsapp", confidence: "medium", dialCode: "+257" },
  BJ: { channel: "whatsapp", confidence: "medium", dialCode: "+229" },
  BL: { channel: "whatsapp", confidence: "low", dialCode: "+590" },
  BM: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  BN: { channel: "whatsapp", confidence: "low", dialCode: "+673" },
  BO: { channel: "whatsapp", confidence: "medium", dialCode: "+591" },
  BQ: { channel: "whatsapp", confidence: "low", dialCode: "+599" },
  BR: { channel: "whatsapp", confidence: "high", dialCode: "+55" },
  BS: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  BT: { channel: "rcs", confidence: "low", dialCode: "+975" },
  BV: { channel: "whatsapp", confidence: "low", dialCode: "+47" },
  BW: { channel: "whatsapp", confidence: "medium", dialCode: "+267" },
  BY: { channel: "rcs", confidence: "medium", dialCode: "+375" },
  BZ: { channel: "whatsapp", confidence: "medium", dialCode: "+501" },
  CA: { channel: "rcs", confidence: "medium", dialCode: "+1" },
  CC: { channel: "whatsapp", confidence: "low", dialCode: "+61" },
  CD: { channel: "whatsapp", confidence: "medium", dialCode: "+243" },
  CF: { channel: "whatsapp", confidence: "medium", dialCode: "+236" },
  CG: { channel: "whatsapp", confidence: "medium", dialCode: "+242" },
  CH: { channel: "whatsapp", confidence: "high", dialCode: "+41" },
  CI: { channel: "whatsapp", confidence: "medium", dialCode: "+225" },
  CK: { channel: "whatsapp", confidence: "low", dialCode: "+682" },
  CL: { channel: "whatsapp", confidence: "high", dialCode: "+56" },
  CM: { channel: "whatsapp", confidence: "medium", dialCode: "+237" },
  CN: { channel: "rcs", confidence: "high", dialCode: "+86" },
  CO: { channel: "whatsapp", confidence: "high", dialCode: "+57" },
  CR: { channel: "whatsapp", confidence: "medium", dialCode: "+506" },
  CU: { channel: "whatsapp", confidence: "medium", dialCode: "+53" },
  CV: { channel: "whatsapp", confidence: "medium", dialCode: "+238" },
  CW: { channel: "whatsapp", confidence: "low", dialCode: "+599" },
  CX: { channel: "whatsapp", confidence: "low", dialCode: "+61" },
  CY: { channel: "whatsapp", confidence: "medium", dialCode: "+357" },
  CZ: { channel: "whatsapp", confidence: "medium", dialCode: "+420" },
  DE: { channel: "whatsapp", confidence: "high", dialCode: "+49" },
  DJ: { channel: "whatsapp", confidence: "medium", dialCode: "+253" },
  DK: { channel: "rcs", confidence: "high", dialCode: "+45" },
  DM: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  DO: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  DZ: { channel: "whatsapp", confidence: "medium", dialCode: "+213" },
  EC: { channel: "whatsapp", confidence: "medium", dialCode: "+593" },
  EE: { channel: "whatsapp", confidence: "medium", dialCode: "+372" },
  EG: { channel: "whatsapp", confidence: "medium", dialCode: "+20" },
  EH: { channel: "whatsapp", confidence: "low", dialCode: "+212" },
  ER: { channel: "whatsapp", confidence: "medium", dialCode: "+291" },
  ES: { channel: "whatsapp", confidence: "high", dialCode: "+34" },
  ET: { channel: "rcs", confidence: "low", dialCode: "+251" },
  FI: { channel: "whatsapp", confidence: "medium", dialCode: "+358" },
  FJ: { channel: "whatsapp", confidence: "low", dialCode: "+679" },
  FK: { channel: "whatsapp", confidence: "low", dialCode: "+500" },
  FM: { channel: "whatsapp", confidence: "low", dialCode: "+691" },
  FO: { channel: "whatsapp", confidence: "low", dialCode: "+298" },
  FR: { channel: "whatsapp", confidence: "high", dialCode: "+33" },
  GA: { channel: "whatsapp", confidence: "medium", dialCode: "+241" },
  GB: { channel: "whatsapp", confidence: "high", dialCode: "+44" },
  GD: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  GE: { channel: "whatsapp", confidence: "low", dialCode: "+995" },
  GF: { channel: "whatsapp", confidence: "low", dialCode: "+594" },
  GG: { channel: "whatsapp", confidence: "low", dialCode: "+44" },
  GH: { channel: "whatsapp", confidence: "medium", dialCode: "+233" },
  GI: { channel: "whatsapp", confidence: "low", dialCode: "+350" },
  GL: { channel: "rcs", confidence: "low", dialCode: "+299" },
  GM: { channel: "whatsapp", confidence: "medium", dialCode: "+220" },
  GN: { channel: "whatsapp", confidence: "medium", dialCode: "+224" },
  GP: { channel: "whatsapp", confidence: "low", dialCode: "+590" },
  GQ: { channel: "whatsapp", confidence: "medium", dialCode: "+240" },
  GR: { channel: "rcs", confidence: "medium", dialCode: "+30" },
  GS: { channel: "whatsapp", confidence: "low", dialCode: "+500" },
  GT: { channel: "whatsapp", confidence: "medium", dialCode: "+502" },
  GU: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  GW: { channel: "whatsapp", confidence: "medium", dialCode: "+245" },
  GY: { channel: "whatsapp", confidence: "medium", dialCode: "+592" },
  HK: { channel: "whatsapp", confidence: "high", dialCode: "+852" },
  HN: { channel: "whatsapp", confidence: "medium", dialCode: "+504" },
  HR: { channel: "whatsapp", confidence: "medium", dialCode: "+385" },
  HT: { channel: "whatsapp", confidence: "medium", dialCode: "+509" },
  HU: { channel: "rcs", confidence: "medium", dialCode: "+36" },
  ID: { channel: "whatsapp", confidence: "high", dialCode: "+62" },
  IE: { channel: "whatsapp", confidence: "high", dialCode: "+353" },
  IL: { channel: "whatsapp", confidence: "high", dialCode: "+972" },
  IM: { channel: "whatsapp", confidence: "low", dialCode: "+44" },
  IN: { channel: "whatsapp", confidence: "high", dialCode: "+91" },
  IO: { channel: "whatsapp", confidence: "low", dialCode: "+246" },
  IQ: { channel: "whatsapp", confidence: "low", dialCode: "+964" },
  IR: { channel: "rcs", confidence: "medium", dialCode: "+98" },
  IS: { channel: "whatsapp", confidence: "medium", dialCode: "+354" },
  IT: { channel: "whatsapp", confidence: "high", dialCode: "+39" },
  JE: { channel: "whatsapp", confidence: "low", dialCode: "+44" },
  JM: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  JO: { channel: "whatsapp", confidence: "low", dialCode: "+962" },
  JP: { channel: "rcs", confidence: "high", dialCode: "+81" },
  KE: { channel: "whatsapp", confidence: "high", dialCode: "+254" },
  KG: { channel: "whatsapp", confidence: "medium", dialCode: "+996" },
  KH: { channel: "rcs", confidence: "low", dialCode: "+855" },
  KI: { channel: "whatsapp", confidence: "low", dialCode: "+686" },
  KM: { channel: "whatsapp", confidence: "medium", dialCode: "+269" },
  KN: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  KP: { channel: "rcs", confidence: "low", dialCode: "+850" },
  KR: { channel: "rcs", confidence: "high", dialCode: "+82" },
  KW: { channel: "whatsapp", confidence: "high", dialCode: "+965" },
  KY: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  KZ: { channel: "whatsapp", confidence: "medium", dialCode: "+7" },
  LA: { channel: "rcs", confidence: "low", dialCode: "+856" },
  LB: { channel: "whatsapp", confidence: "low", dialCode: "+961" },
  LC: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  LI: { channel: "whatsapp", confidence: "medium", dialCode: "+423" },
  LK: { channel: "whatsapp", confidence: "medium", dialCode: "+94" },
  LR: { channel: "whatsapp", confidence: "medium", dialCode: "+231" },
  LS: { channel: "whatsapp", confidence: "medium", dialCode: "+266" },
  LT: { channel: "rcs", confidence: "low", dialCode: "+370" },
  LU: { channel: "whatsapp", confidence: "medium", dialCode: "+352" },
  LV: { channel: "whatsapp", confidence: "medium", dialCode: "+371" },
  LY: { channel: "rcs", confidence: "low", dialCode: "+218" },
  MA: { channel: "whatsapp", confidence: "medium", dialCode: "+212" },
  MC: { channel: "whatsapp", confidence: "medium", dialCode: "+377" },
  MD: { channel: "rcs", confidence: "medium", dialCode: "+373" },
  ME: { channel: "whatsapp", confidence: "medium", dialCode: "+382" },
  MF: { channel: "whatsapp", confidence: "low", dialCode: "+590" },
  MG: { channel: "whatsapp", confidence: "medium", dialCode: "+261" },
  MH: { channel: "whatsapp", confidence: "low", dialCode: "+692" },
  MK: { channel: "rcs", confidence: "low", dialCode: "+389" },
  ML: { channel: "whatsapp", confidence: "medium", dialCode: "+223" },
  MM: { channel: "rcs", confidence: "low", dialCode: "+95" },
  MN: { channel: "rcs", confidence: "low", dialCode: "+976" },
  MO: { channel: "whatsapp", confidence: "low", dialCode: "+853" },
  MP: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  MQ: { channel: "whatsapp", confidence: "low", dialCode: "+596" },
  MR: { channel: "whatsapp", confidence: "medium", dialCode: "+222" },
  MS: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  MT: { channel: "whatsapp", confidence: "medium", dialCode: "+356" },
  MU: { channel: "whatsapp", confidence: "medium", dialCode: "+230" },
  MV: { channel: "whatsapp", confidence: "low", dialCode: "+960" },
  MW: { channel: "whatsapp", confidence: "medium", dialCode: "+265" },
  MX: { channel: "whatsapp", confidence: "high", dialCode: "+52" },
  MY: { channel: "whatsapp", confidence: "high", dialCode: "+60" },
  MZ: { channel: "whatsapp", confidence: "medium", dialCode: "+258" },
  NA: { channel: "whatsapp", confidence: "medium", dialCode: "+264" },
  NC: { channel: "whatsapp", confidence: "low", dialCode: "+687" },
  NE: { channel: "whatsapp", confidence: "medium", dialCode: "+227" },
  NF: { channel: "whatsapp", confidence: "low", dialCode: "+672" },
  NG: { channel: "whatsapp", confidence: "high", dialCode: "+234" },
  NI: { channel: "whatsapp", confidence: "medium", dialCode: "+505" },
  NL: { channel: "whatsapp", confidence: "high", dialCode: "+31" },
  NO: { channel: "rcs", confidence: "high", dialCode: "+47" },
  NP: { channel: "rcs", confidence: "low", dialCode: "+977" },
  NR: { channel: "whatsapp", confidence: "low", dialCode: "+674" },
  NU: { channel: "whatsapp", confidence: "low", dialCode: "+683" },
  NZ: { channel: "rcs", confidence: "medium", dialCode: "+64" },
  OM: { channel: "whatsapp", confidence: "medium", dialCode: "+968" },
  PA: { channel: "whatsapp", confidence: "medium", dialCode: "+507" },
  PE: { channel: "whatsapp", confidence: "high", dialCode: "+51" },
  PF: { channel: "whatsapp", confidence: "low", dialCode: "+689" },
  PG: { channel: "rcs", confidence: "low", dialCode: "+675" },
  PH: { channel: "rcs", confidence: "high", dialCode: "+63" },
  PK: { channel: "whatsapp", confidence: "high", dialCode: "+92" },
  PL: { channel: "rcs", confidence: "medium", dialCode: "+48" },
  PM: { channel: "whatsapp", confidence: "low", dialCode: "+508" },
  PN: { channel: "whatsapp", confidence: "low", dialCode: "+64" },
  PR: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  PS: { channel: "whatsapp", confidence: "low", dialCode: "+970" },
  PT: { channel: "whatsapp", confidence: "high", dialCode: "+351" },
  PW: { channel: "whatsapp", confidence: "low", dialCode: "+680" },
  PY: { channel: "whatsapp", confidence: "medium", dialCode: "+595" },
  QA: { channel: "whatsapp", confidence: "high", dialCode: "+974" },
  RE: { channel: "whatsapp", confidence: "low", dialCode: "+262" },
  RO: { channel: "whatsapp", confidence: "medium", dialCode: "+40" },
  RS: { channel: "rcs", confidence: "low", dialCode: "+381" },
  RU: { channel: "rcs", confidence: "high", dialCode: "+7" },
  RW: { channel: "whatsapp", confidence: "medium", dialCode: "+250" },
  SA: { channel: "whatsapp", confidence: "high", dialCode: "+966" },
  SB: { channel: "whatsapp", confidence: "low", dialCode: "+677" },
  SC: { channel: "whatsapp", confidence: "medium", dialCode: "+248" },
  SD: { channel: "whatsapp", confidence: "medium", dialCode: "+249" },
  SE: { channel: "rcs", confidence: "medium", dialCode: "+46" },
  SG: { channel: "whatsapp", confidence: "high", dialCode: "+65" },
  SH: { channel: "whatsapp", confidence: "low", dialCode: "+290" },
  SI: { channel: "whatsapp", confidence: "medium", dialCode: "+386" },
  SJ: { channel: "rcs", confidence: "low", dialCode: "+47" },
  SK: { channel: "whatsapp", confidence: "medium", dialCode: "+421" },
  SL: { channel: "whatsapp", confidence: "medium", dialCode: "+232" },
  SM: { channel: "whatsapp", confidence: "medium", dialCode: "+378" },
  SN: { channel: "whatsapp", confidence: "medium", dialCode: "+221" },
  SO: { channel: "whatsapp", confidence: "medium", dialCode: "+252" },
  SR: { channel: "whatsapp", confidence: "medium", dialCode: "+597" },
  SS: { channel: "whatsapp", confidence: "low", dialCode: "+211" },
  ST: { channel: "whatsapp", confidence: "medium", dialCode: "+239" },
  SV: { channel: "whatsapp", confidence: "medium", dialCode: "+503" },
  SX: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  SY: { channel: "rcs", confidence: "low", dialCode: "+963" },
  SZ: { channel: "whatsapp", confidence: "medium", dialCode: "+268" },
  TC: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  TD: { channel: "whatsapp", confidence: "medium", dialCode: "+235" },
  TF: { channel: "whatsapp", confidence: "low", dialCode: "+262" },
  TG: { channel: "whatsapp", confidence: "medium", dialCode: "+228" },
  TH: { channel: "rcs", confidence: "high", dialCode: "+66" },
  TJ: { channel: "whatsapp", confidence: "low", dialCode: "+992" },
  TK: { channel: "whatsapp", confidence: "low", dialCode: "+690" },
  TL: { channel: "whatsapp", confidence: "low", dialCode: "+670" },
  TM: { channel: "whatsapp", confidence: "low", dialCode: "+993" },
  TN: { channel: "whatsapp", confidence: "medium", dialCode: "+216" },
  TO: { channel: "whatsapp", confidence: "low", dialCode: "+676" },
  TR: { channel: "whatsapp", confidence: "high", dialCode: "+90" },
  TT: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  TV: { channel: "whatsapp", confidence: "low", dialCode: "+688" },
  TW: { channel: "rcs", confidence: "high", dialCode: "+886" },
  TZ: { channel: "whatsapp", confidence: "medium", dialCode: "+255" },
  UA: { channel: "rcs", confidence: "medium", dialCode: "+380" },
  UG: { channel: "whatsapp", confidence: "medium", dialCode: "+256" },
  UM: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  US: { channel: "rcs", confidence: "high", dialCode: "+1" },
  UY: { channel: "whatsapp", confidence: "medium", dialCode: "+598" },
  UZ: { channel: "rcs", confidence: "high", dialCode: "+998" },
  VA: { channel: "whatsapp", confidence: "medium", dialCode: "+39" },
  VC: { channel: "whatsapp", confidence: "medium", dialCode: "+1" },
  VE: { channel: "whatsapp", confidence: "medium", dialCode: "+58" },
  VG: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  VI: { channel: "whatsapp", confidence: "low", dialCode: "+1" },
  VN: { channel: "rcs", confidence: "high", dialCode: "+84" },
  VU: { channel: "whatsapp", confidence: "low", dialCode: "+678" },
  WF: { channel: "whatsapp", confidence: "low", dialCode: "+681" },
  WS: { channel: "whatsapp", confidence: "low", dialCode: "+685" },
  XK: { channel: "whatsapp", confidence: "low", dialCode: "+383" },
  YE: { channel: "whatsapp", confidence: "low", dialCode: "+967" },
  YT: { channel: "whatsapp", confidence: "low", dialCode: "+262" },
  ZA: { channel: "whatsapp", confidence: "high", dialCode: "+27" },
  ZM: { channel: "whatsapp", confidence: "medium", dialCode: "+260" },
  ZW: { channel: "whatsapp", confidence: "medium", dialCode: "+263" },
} satisfies Record<string, PhoneCountry>;

export type PhoneCountryCode = keyof typeof PHONE_COUNTRIES;

/**
 * Countries whose numbers look the same as a neighbour's, so a number there reads as the
 * neighbour's. Their own row cannot take effect.
 */
export const READS_AS = new Map<PhoneCountryCode, PhoneCountryCode>([
  ["BL", "GP"],
  ["BV", "NO"],
  ["GS", "FK"],
  ["MF", "GP"],
  ["PN", "NZ"],
  ["TF", "RE"],
  ["UM", "US"],
]);

/**
 * Area codes in use in 2026. A new one is not guessed: its numbers are reported as unknown until it
 * is added here. Toll-free and other codes that belong to no place are left out on purpose.
 */
const US_AREA_CODES = `
    201 202 203 205 206 207 208 209 210 212 213 214 215 216 217 218
    219 220 223 224 225 227 228 229 231 234 235 239 240 248 251 252
    253 254 256 260 262 267 269 270 272 274 276 279 281 283 301 302
    303 304 305 307 308 309 310 312 313 314 315 316 317 318 319 320
    321 323 324 325 326 327 329 330 331 332 334 336 337 339 341 346
    347 350 351 352 353 360 361 363 364 369 380 385 386 401 402 404
    405 406 407 408 409 410 412 413 414 415 417 419 423 424 425 430
    432 434 435 440 442 443 445 447 448 458 463 464 469 470 472 475
    478 479 480 484 501 502 503 504 505 507 508 509 510 512 513 515
    516 517 518 520 530 531 534 539 540 541 551 557 559 561 562 563
    564 567 570 571 572 573 574 575 580 582 585 586 601 602 603 605
    606 607 608 609 610 612 614 615 616 617 618 619 620 623 626 628
    629 630 631 636 640 641 645 646 650 651 656 657 659 660 661 662
    667 669 678 680 681 682 686 689 701 702 703 704 706 707 708 712
    713 714 715 716 717 718 719 720 724 725 726 727 728 730 731 732
    734 737 738 740 743 747 748 754 757 760 762 763 765 769 770 771
    772 773 774 775 779 781 785 786 801 802 803 804 805 806 808 810
    812 813 814 815 816 817 818 820 821 826 828 830 831 832 835 838
    839 840 843 845 847 848 850 854 856 857 858 859 860 862 863 864
    865 870 872 878 901 903 904 906 907 908 909 910 912 913 914 915
    916 917 918 919 920 925 928 929 930 931 934 936 937 938 940 941
    943 945 947 948 949 951 952 954 956 959 970 971 972 973 975 978
    979 980 983 984 985 986 989`;
const CANADA_AREA_CODES = `
    204 226 236 249 250 257 263 273 289 306 343 354 365 367 368 382
    403 416 418 428 431 437 438 450 468 474 506 514 519 548 579 581
    584 587 604 613 639 647 672 683 705 709 742 753 778 780 782 807
    819 825 867 873 879 902 905 942`;

interface SharedDialCode {
  /** Whose number it is when no start matches; without it, nobody's. */
  otherwise?: PhoneCountryCode;
  /** A country and how its numbers begin after the dial code. */
  starts: [PhoneCountryCode, string][];
}

const SHARED_DIAL_CODES = new Map<string, SharedDialCode>([
  [
    "1",
    {
      starts: [
        ["AG", "268"],
        ["AI", "264"],
        ["AS", "684"],
        ["BB", "246"],
        ["BM", "441"],
        ["BS", "242"],
        ["CA", CANADA_AREA_CODES],
        ["DM", "767"],
        ["DO", "809 829 849"],
        ["GD", "473"],
        ["GU", "671"],
        ["JM", "658 876"],
        ["KN", "869"],
        ["KY", "345"],
        ["LC", "758"],
        ["MP", "670"],
        ["MS", "664"],
        ["PR", "787 939"],
        ["SX", "721"],
        ["TC", "649"],
        ["TT", "868"],
        ["US", US_AREA_CODES],
        ["VC", "784"],
        ["VG", "284"],
        ["VI", "340"],
      ],
    },
  ],
  [
    "7",
    {
      starts: [
        ["KZ", "6 7"],
        ["RU", "3 4 8 9"],
      ],
    },
  ],
  ["39", { otherwise: "IT", starts: [["VA", "06698"]] }],
  [
    "44",
    {
      otherwise: "GB",
      starts: [
        ["GG", "1481 7781 7839"],
        ["IM", "1624 7524 7624 7924"],
        ["JE", "1534 7509 7797 7829 7937"],
      ],
    },
  ],
  ["47", { otherwise: "NO", starts: [["SJ", "79"]] }],
  [
    "61",
    {
      otherwise: "AU",
      starts: [
        ["CC", "89162"],
        ["CX", "89164"],
      ],
    },
  ],
  ["64", { otherwise: "NZ", starts: [] }],
  ["212", { otherwise: "MA", starts: [["EH", "5288 5289"]] }],
  ["262", { otherwise: "RE", starts: [["YT", "269 639"]] }],
  ["358", { otherwise: "FI", starts: [["AX", "18"]] }],
  ["500", { otherwise: "FK", starts: [] }],
  ["590", { otherwise: "GP", starts: [] }],
  [
    "599",
    {
      starts: [
        ["BQ", "3 4 7"],
        ["CW", "9"],
      ],
    },
  ],
  // The rest of +672 is Antarctic bases.
  ["672", { starts: [["NF", "3"]] }],
]);

const WHITESPACE = /\s+/;
/** After +1 and +7 there are always ten digits, so a shorter or longer number is a typing slip. */
const TEN_DIGIT_DIAL_CODES = new Set(["1", "7"]);
const LONGEST_DIAL_CODE = 3;

const isCountryCode = (code: string): code is PhoneCountryCode => code in PHONE_COUNTRIES;
const ownerByDialCode = new Map(
  Object.keys(PHONE_COUNTRIES)
    .filter(isCountryCode)
    .map((country) => [PHONE_COUNTRIES[country].dialCode.slice(1), country])
);

function countryOfSharedCode({ otherwise, starts }: SharedDialCode, rest: string) {
  const found = starts.find(([, prefixes]) =>
    prefixes
      .trim()
      .split(WHITESPACE)
      .some((prefix) => rest.startsWith(prefix))
  );
  return found?.[0] ?? otherwise ?? null;
}

/** The country of a "+" and digits number, or null when no country we know has such numbers. */
export function phoneCountry(internationalNumber: string): PhoneCountryCode | null {
  const digits = internationalNumber.slice(1);
  for (let length = 1; length <= LONGEST_DIAL_CODE; length += 1) {
    const dialCode = digits.slice(0, length);
    const owner = ownerByDialCode.get(dialCode);
    if (owner) {
      const rest = digits.slice(length);
      if (TEN_DIGIT_DIAL_CODES.has(dialCode) && rest.length !== 10) {
        return null;
      }
      const shared = SHARED_DIAL_CODES.get(dialCode);
      return shared ? countryOfSharedCode(shared, rest) : owner;
    }
  }
  return null;
}

/** WhatsApp refuses business messages to these countries, whoever sends them (Meta, 2026). */
const BLOCKED_COUNTRIES = new Set<PhoneCountryCode>(["CU", "IR", "KP", "SY", "VE"]);

/**
 * The three blocked regions of Ukraine, by their Ukrainian and Russian codes. A number cannot tell
 * everything: a Ukrainian mobile looks the same wherever its owner lives, and the landline codes of
 * Donetsk and Luhansk also cover towns that are not under the block.
 */
const BLOCKED_REGIONS = {
  crimea: ["+38065", "+380692", "+7365", "+7869", "+7978"],
  donetsk: ["+38062", "+7856", "+7949"],
  luhansk: ["+38064", "+7857", "+7959"],
};

/** The blocked place a number belongs to, or null. */
export function blockedPhonePlace(internationalNumber: string, country: PhoneCountryCode) {
  if (BLOCKED_COUNTRIES.has(country)) {
    return country;
  }
  const region = Object.entries(BLOCKED_REGIONS).find(([, prefixes]) =>
    prefixes.some((prefix) => internationalNumber.startsWith(prefix))
  );
  return region?.[0] ?? null;
}
