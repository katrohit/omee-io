export default function Features() {
  const features = [
    {
      title: "Create Anything",
      description:
        'Use natural prompts ("make a page for my cat Muffin who fights aliens") or drag-and-drop blocks to design sites, apps, and stories.',
      icon: "✨",
    },
    {
      title: "Talk to Your Characters",
      description: "Bring creations to life with AI-powered personalities that kids can chat with safely.",
      icon: "💬",
    },
    {
      title: "Play & Share Safely",
      description:
        "Publish projects in a protected gallery, join school or community groups, and remix each other's ideas.",
      icon: "🎉",
    },
    {
      title: "Kid-Friendly Design",
      description: "Bold, colorful layouts, animated stickers, and creative themes curated for younger audiences.",
      icon: "🎨",
    },
  ]

  return (
    <section id="features" className="py-20 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
      <div className="space-y-16">
        {/* Header */}
        <div className="text-center space-y-4">
          <h2 className="text-4xl md:text-5xl font-black text-foreground">Key Features</h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
            Everything young creators need to express their ideas
          </p>
        </div>

        {/* Features Grid */}
        <div className="grid md:grid-cols-2 gap-8">
          {features.map((feature) => (
            <div
              key={feature.title}
              className="p-8 rounded-2xl bg-gradient-to-br from-primary/5 via-background to-accent/5 border border-border hover:border-primary/50 hover:shadow-xl transition-all group"
            >
              <div className="text-5xl mb-4 group-hover:animate-float">{feature.icon}</div>
              <h3 className="text-2xl font-bold text-foreground mb-3">{feature.title}</h3>
              <p className="text-muted-foreground leading-relaxed">{feature.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
