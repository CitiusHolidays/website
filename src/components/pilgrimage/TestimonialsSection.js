"use client";

import { ArrowRight, Star } from "lucide-react";
import AnimatedSection from "@/components/layout/AnimatedSection";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";
import { kailashTestimonials } from "../../data/trails";

function Testimonial({ testimonial }) {
  return (
    <figure className="wrap-break-word flex h-full flex-col rounded-[1.75rem] bg-public-surface p-[min(1.75rem,8.75vw)] ring-1 ring-public-ink/10 sm:p-9">
      <div
        aria-label={`Rated ${testimonial.rating} out of 5`}
        className="flex gap-1 text-public-orange-ink"
        role="img"
      >
        {Array.from({ length: testimonial.rating }, (_, i) => `star-${i + 1}`).map((starKey) => (
          <Star aria-hidden="true" className="size-4 fill-current" key={starKey} />
        ))}
      </div>
      <blockquote className="mt-5 flex-1 text-pretty text-base text-public-ink leading-7 md:text-lg md:leading-8">
        <p>&ldquo;{testimonial.quote}&rdquo;</p>
      </blockquote>
      <figcaption className="mt-7">
        <p className="font-heading font-semibold text-public-night">{testimonial.name}</p>
        <p className="mt-0.5 text-public-muted text-sm">
          {testimonial.location} • {testimonial.journey}
        </p>
      </figcaption>
    </figure>
  );
}

export default function TestimonialsSection({ className }) {
  return (
    <AnimatedSection
      aria-labelledby="yatri-testimonials-title"
      className={cn(
        "relative isolate overflow-hidden bg-public-paper py-20 text-public-ink lg:py-26",
        className
      )}
    >
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:linear-gradient(to_bottom,black,transparent_80%)]`}
      />
      <div className={PUBLIC_FRAME}>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="yatri-testimonials-title">
            From past yatris
          </h2>
          <p className="max-w-[48ch] text-pretty text-base text-public-ink/78 leading-7 lg:col-span-5 lg:col-start-8">
            People who travelled with us on the Kailash Mansarovar yatra and the aerial darshan.
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:mt-16">
          {kailashTestimonials.map((testimonial) => (
            <Testimonial key={testimonial.id} testimonial={testimonial} />
          ))}
        </div>

        <div className="mt-16 flex flex-col gap-5 border-public-ink/15 border-t pt-8 sm:flex-row sm:items-center sm:justify-between md:mt-20">
          <p className="text-base text-public-ink">
            Over 1,000 yatris have travelled with Citius Spiritual Trails.
          </p>
          <a
            className="group inline-flex min-h-11 items-center gap-2 self-start font-semibold text-public-night underline-offset-4 fine-hover:hover:underline focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-4 sm:self-auto"
            href="#journey-details"
          >
            Compare the two routes
            <ArrowRight
              aria-hidden="true"
              className="size-4 transition-transform duration-200 fine-hover:group-hover:translate-x-1 motion-reduce:transition-none"
            />
          </a>
        </div>
      </div>
    </AnimatedSection>
  );
}
