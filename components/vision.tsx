export default function Vision() {
  return (
    <section id="vision" className="py-24 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        {/* Background gradient */}
        <div className="absolute inset-0 -z-10 bg-gradient-to-br from-primary/10 via-transparent to-accent/10 h-96"></div>

        <div className="relative space-y-8 text-center">
          {/* Quote Icon */}
          <div className="text-6xl">💡</div>

          {/* Vision Quote */}
          <blockquote className="space-y-6">
            <p className="text-4xl md:text-5xl font-black text-foreground leading-tight">
              "Omee isn't just where kids{" "}
              <span className="bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">make things</span>{" "}
              — it's where they discover what they can make of themselves."
            </p>

            <footer className="space-y-2">
              <p className="text-lg text-muted-foreground font-semibold">The Omee Team</p>
              <p className="text-sm text-muted-foreground">Building the future of creative expression</p>
            </footer>
          </blockquote>

          {/* Decorative elements */}
          <div className="flex justify-center gap-2 pt-8">
            <div className="w-2 h-2 rounded-full bg-primary/40"></div>
            <div className="w-2 h-2 rounded-full bg-primary/60"></div>
            <div className="w-2 h-2 rounded-full bg-primary/40"></div>
          </div>
        </div>
      </div>
    </section>
  )
}
