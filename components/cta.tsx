export default function CTA() {
  return (
    <section className="py-24 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
      <div className="relative rounded-3xl overflow-hidden">
        {/* Background gradient */}
        <div className="absolute inset-0 bg-gradient-to-r from-primary via-accent to-secondary/60 opacity-90"></div>
        <div className="absolute inset-0 bg-gradient-to-br from-primary/20 to-accent/20 backdrop-blur-sm"></div>

        {/* Content */}
        <div className="relative px-8 sm:px-12 lg:px-16 py-16 md:py-20 text-center space-y-8">
          <h2 className="text-4xl md:text-5xl font-black text-primary-foreground leading-tight">
            Start Creating Your World with Omee
          </h2>

          <p className="text-lg text-primary-foreground/90 max-w-2xl mx-auto">
            Join thousands of young creators building amazing digital experiences. No coding required.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center pt-6">
            <button className="px-8 py-4 rounded-full bg-primary-foreground text-primary hover:bg-white font-bold text-lg transition-all hover:scale-105 shadow-lg">
              Launch Omee Studio
            </button>
            <button className="px-8 py-4 rounded-full border-2 border-primary-foreground text-primary-foreground hover:bg-primary-foreground/10 font-bold text-lg transition-all">
              Join the Waitlist
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
