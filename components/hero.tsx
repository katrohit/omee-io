"use client"

export default function Hero({ onJoinWaitlist }: { onJoinWaitlist: () => void }) {
  return (
    <section className="relative min-h-screen pt-20 flex items-center justify-center overflow-hidden bg-gradient-to-br from-background via-background to-primary/5">
      {/* Animated background elements */}
      <div className="absolute top-20 right-10 w-72 h-72 bg-accent/10 rounded-full blur-3xl animate-pulse-soft"></div>
      <div
        className="absolute bottom-20 left-10 w-96 h-96 bg-primary/10 rounded-full blur-3xl animate-pulse-soft"
        style={{ animationDelay: "1s" }}
      ></div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
        <div className="grid md:grid-cols-2 gap-12 items-center">
          {/* Left: Content */}
          <div className="space-y-8 text-center md:text-left">
            <div className="space-y-4">
              <div className="inline-block px-4 py-2 rounded-full bg-primary/10 border border-primary/30">
                <span className="text-primary font-semibold text-sm">🚀 Coming Soon</span>
              </div>
              <h1 className="text-5xl md:text-6xl font-black text-foreground leading-tight">
                Create, Imagine, and{" "}
                <span className="bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">Build</span>{" "}
                with Omee
              </h1>
              <p className="text-xl text-muted-foreground leading-relaxed max-w-lg">
                A creative studio where kids turn ideas into digital worlds — safely and magically. Sign up to be first
                in line.
              </p>
            </div>

            {/* CTAs */}
            <div className="flex flex-col sm:flex-row gap-4 justify-center md:justify-start">
              <button
                onClick={onJoinWaitlist}
                className="px-8 py-4 rounded-full bg-gradient-to-r from-primary to-accent text-primary-foreground font-bold text-lg hover:shadow-xl hover:scale-105 transition-all"
              >
                Join the Waitlist
              </button>
              <a
                href="#how"
                className="px-8 py-4 rounded-full border-2 border-primary text-primary hover:bg-primary/5 font-bold text-lg transition-all text-center"
              >
                Learn More
              </a>
            </div>
          </div>

          {/* Right: Illustration */}
          <div className="relative h-96 md:h-full flex items-center justify-center">
            <div className="relative w-64 h-64 md:w-80 md:h-80">
              {/* Decorative shapes */}
              <div className="absolute inset-0 bg-gradient-to-br from-primary/20 to-accent/20 rounded-3xl blur-2xl animate-float"></div>

              {/* Main circle with colorful segments */}
              <div className="absolute inset-0 rounded-full border-8 border-gradient-to-r from-primary via-accent to-secondary/60 animate-pulse-soft">
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="text-5xl">🎨</div>
                </div>
              </div>

              {/* Floating elements */}
              <div
                className="absolute -top-8 -right-8 w-20 h-20 bg-primary/30 rounded-2xl animate-float"
                style={{ animationDelay: "0.5s" }}
              ></div>
              <div
                className="absolute -bottom-12 -left-12 w-24 h-24 bg-accent/20 rounded-full animate-float"
                style={{ animationDelay: "1s" }}
              ></div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
