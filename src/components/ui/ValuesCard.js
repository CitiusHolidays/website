import { BookOpen, Globe, Handshake, Heart, Plane, Sparkle, TreePine, Users } from "lucide-react";

const values = [
  {
    description: "We operate with transparency, trust, and respect in every interaction.",
    Icon: Globe,
    title: "Integrity",
  },
  {
    description:
      "We hold ourselves to high standards in planning, supplier selection, and on-ground delivery.",
    Icon: Plane,
    title: "Quality",
  },
  {
    description:
      "We adopt tools and methods that make programme planning faster and more reliable.",
    Icon: Sparkle,
    title: "Innovation",
  },
  {
    description:
      "People matter most. We nurture genuine, long-term bonds with clients, partners, and our team.",
    Icon: Handshake,
    title: "Relationships",
  },
  {
    description: "We travel responsibly — respecting communities, culture, and the environment.",
    Icon: TreePine,
    title: "Sustainability",
  },
  {
    description: "We invest in our people. Their growth fuels our growth.",
    Icon: BookOpen,
    title: "Employee Development",
  },
  {
    description: "We champion equal opportunities, leadership, and voices at every level.",
    Icon: Heart,
    title: "Women's Inclusiveness",
  },
  {
    description: "We aim for programmes that clients remember — not just itineraries on paper.",
    Icon: Users,
    title: "Impact",
  },
];

/**
 * The eight values as an open list for Citius blue: an orange icon, the value, one line on what it
 * means. The page owns the heading and where the list sits.
 */
export default function ValuesCard({ className = "" }) {
  return (
    <ul
      className={`grid grid-cols-1 gap-x-8 gap-y-7 md:grid-cols-4 md:gap-y-9 min-[30rem]:grid-cols-2 ${className}`}
    >
      {values.map(({ description, Icon, title }) => (
        <li key={title}>
          <div className="flex items-center gap-2.5 md:block">
            <Icon
              aria-hidden="true"
              className="size-5 shrink-0 text-citius-orange md:size-6"
              strokeWidth={1.8}
            />
            <h3 className="font-heading font-semibold text-base tracking-[-0.01em] md:mt-3">
              {title}
            </h3>
          </div>
          <p className="mt-1.5 text-pretty text-sm text-white/80 leading-6">{description}</p>
        </li>
      ))}
    </ul>
  );
}
