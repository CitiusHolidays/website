"use client";

import TrailHero from "@/components/pilgrimage/TrailHeroSlideshow";
import TrailSection from "@/components/pilgrimage/TrailSection";

export default function PilgrimageTrailPageClient({ trail, relatedBlogPosts }) {
  return (
    <div className="min-h-screen bg-public-paper text-public-ink">
      <TrailHero trail={trail} />
      <TrailSection relatedBlogPosts={relatedBlogPosts} trail={trail} />
    </div>
  );
}
