/**
 * Photograph selection for the MICE page. Every photograph comes from the approved Citius gallery in
 * Sanity. The page prefers specific frames for specific jobs and falls back to gallery order when an
 * editor removes one, so the composition never depends on a single asset surviving.
 */

const DIMENSIONS = /-(\d+)x(\d+)\.[a-z]+$/i;
const ASSET_PREFIX = /^image-/;
const MIN_RATIO = 0.66;
const MAX_RATIO = 1.6;

/** Alt text for preferred frames, written from what each photograph shows. The CMS has no alt yet. */
const DESCRIBED = {
  "0ec576c8088f15d9bde6d0ea88f8b6a7f96a92e8":
    "Conference hall with round tables facing a lit stage before the session",
  "1c31fcb796efff0a60ec7c2102b0dc062f7215b8":
    "Large group gathered in front of India Gate, New Delhi",
  "4b4b4510debb130aefef52d5d3374dcdd53efa30":
    "Group with Indian flags outside a Paris 2024 Olympic venue",
  "09de914ec6a7e41c9b0fe60910338b8061058b6d":
    "Banquet hall set for a gala dinner under magenta light",
  "82f216708513b53ef90ea9ceaa1116d7fbf418af": "Product display stands lining a hotel corridor",
  "833c016f752c271ddf05b0ddd0a5c8d5d8f0e8ce":
    "Group holding the Indian flag below the Eiffel Tower",
  "916abdf5ecf712cfc10d7b7796c611d356fea3e5": "Group on the steps below the Sacré-Cœur, Paris",
  "97091be6478d71a3810b562b58d97e83fe8bbb71": "Catamarans pulled up on a beach under a clear sky",
  a20366030d53313d3ef7446fca3611a1857152b7: "Two people on a snowfield beside a Glacier 3000 sign",
  d0e6f60bf81ecb2171e335a6686c21a98c017dd6: "Packed auditorium facing a stage under moving lights",
  d26f96362914a108248c3ef8d26cb982d4a8f7cc:
    "Stars of Vietnam event backdrop above an I love Hanoi sign",
  fee252ddfa00cd29e545f0b193e043aa67a031ad: "Audience facing a wide conference stage and screens",
};

const FALLBACK_PHOTO = {
  alt: "Conference stage and seated audience",
  hash: "approved-mice-event",
  ratio: 1.5,
  src: "/gallery/mice.webp",
};

function assetHash(item) {
  const id = item?.asset?._id || "";
  return id.replace(ASSET_PREFIX, "").split("-")[0] || item?.asset?.url || "";
}

function aspectRatio(url) {
  const match = DIMENSIONS.exec(url || "");
  if (!match) {
    return 1.5;
  }
  const ratio = Number(match[1]) / Number(match[2]);
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}

function toPhoto(item) {
  const hash = assetHash(item);
  return {
    alt: item.alt || DESCRIBED[hash] || "",
    hash,
    ratio: aspectRatio(item.asset?.url),
    src: item.asset?.url || "",
  };
}

/** The usable gallery as photographs, in editor order. */
export function galleryPhotos(images) {
  const photos = images.filter((item) => item?.asset?.url).map(toPhoto);
  return photos.length > 0 ? photos : [FALLBACK_PHOTO];
}

/** One preferred photograph, or null when an editor has removed it. Claims it when found. */
export function claimExact(photos, hash, claimed) {
  const photo = photos.find((item) => item.hash === hash && !claimed.has(item.hash));
  if (photo) {
    claimed.add(photo.hash);
  }
  return photo ?? null;
}
