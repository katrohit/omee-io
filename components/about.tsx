export default function About() {
  const highlights = [
    { icon: "🛡️", label: "Safe AI", description: "Kid-friendly filters and moderation" },
    { icon: "🚀", label: "No Code", description: "Drag-and-drop or natural prompts" },
    { icon: "⚡", label: "Instant Publish", description: "Share with one click" },
    { icon: "👥", label: "Creative Community", description: "Connect and remix together" },
  ]

  return (
    <section id="about" className="py-20 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
      <div className="space-y-12">
        {/* About Text */}
        <div className="space-y-4 text-center max-w-3xl mx-auto">
          <p className="text-lg text-muted-foreground leading-relaxed">
            <span className="font-bold text-foreground">Omee</span> is an AI-powered creative studio where kids and
            teens can build their own digital worlds — from personal pages and school clubs to animated stories,
            mini-games, and interactive characters — all inside a safe, playful web environment.
          </p>
          <p className="text-lg text-muted-foreground">
            It blends the intuitiveness of Canva, the magic of Lovable.dev, and the joy of Scratch, letting kids express
            ideas visually, socially, and interactively without needing to code.
          </p>
        </div>

        {/* Highlights Grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {highlights.map((item) => (
            <div
              key={item.label}
              className="p-6 rounded-2xl bg-gradient-to-br from-primary/5 to-accent/5 border border-border hover:border-primary/30 transition-all hover:shadow-lg"
            >
              <div className="text-4xl mb-3">{item.icon}</div>
              <h3 className="font-bold text-lg text-foreground mb-2">{item.label}</h3>
              <p className="text-sm text-muted-foreground">{item.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
