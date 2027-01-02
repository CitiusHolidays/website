const values = [
  {
    description: "We operate with transparency, trust, and respect in every interaction.",
    title: "Integrity",
  },
  {
    description:
      "We hold ourselves to high standards in planning, supplier selection, and on-ground delivery.",
    title: "Quality",
  },
  {
    description:
      "We adopt tools and methods that make programme planning faster and more reliable.",
    title: "Innovation",
  },
  {
    description:
      "People matter most. We nurture genuine, long-term bonds with clients, partners, and our team.",
    title: "Relationships",
  },
  {
    description: "We travel responsibly — respecting communities, culture, and the environment.",
    title: "Sustainability",
  },
  {
    description: "We invest in our people. Their growth fuels our growth.",
    title: "Employee Development",
  },
  {
    description: "We champion equal opportunities, leadership, and voices at every level.",
    title: "Women's Inclusiveness",
  },
  {
    description: "We aim for programmes that clients remember — not just itineraries on paper.",
    title: "Impact",
  },
];

/**
 * The eight values as an open list for Citius blue: a rule, the value, one line on what it means,
 * set as the goal, vision and mission above it are. The page owns the heading and where the list sits.
 */
export default function ValuesCard({ className = "" }) {
  return (
    // Four across, as long as the longest name has room in its column: enlarged text gets fewer.
    <ul
      className={`grid grid-cols-1 gap-x-8 gap-y-7 md:grid-cols-[repeat(auto-fill,minmax(max(7.75rem,25%_-_1.5rem),1fr))] md:gap-y-9 min-[30rem]:grid-cols-2 ${className}`}
    >
      {values.map(({ description, title }) => (
        <li className="border-white/20 border-t pt-4" key={title}>
          <h3 className="font-heading font-semibold text-base tracking-[-0.01em]">{title}</h3>
          <p className="mt-1.5 text-pretty text-sm text-white/80 leading-6">{description}</p>
        </li>
      ))}
    </ul>
  );
}
