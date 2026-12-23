/**
 * A trip's photo, chosen by staff (convex/crm/tripPhotos.ts). It sits on a website path because the
 * phone apps load covers through the website's image optimizer. The address is random and its file
 * never changes. Caches keep it for a day only, so a photo staff take down is soon gone.
 */

const PHOTO_FILE = /^([a-f0-9]{32})\.webp$/;
const NO_INDEX = { "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const [, publicId] = PHOTO_FILE.exec((await params).file) ?? [];
  const site = process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
  if (!(publicId && site)) {
    return new Response(null, { headers: NO_INDEX, status: publicId ? 503 : 404 });
  }
  const photo = await fetch(new URL(`/trip-photo?id=${publicId}`, site), {
    cache: "no-store",
  }).catch(() => null);
  if (!photo?.ok) {
    return new Response(null, { headers: NO_INDEX, status: photo?.status === 404 ? 404 : 502 });
  }
  return new Response(photo.body, {
    headers: {
      ...NO_INDEX,
      "Cache-Control": "public, max-age=86400",
      "Content-Type": "image/webp",
    },
  });
}
