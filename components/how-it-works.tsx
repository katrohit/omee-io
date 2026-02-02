export default function HowItWorks() {
  const steps = [
    {
      number: "1️⃣",
      title: "Imagine it",
      description: "Type or say your idea",
      icon: "💭",
    },
    {
      number: "2️⃣",
      title: "Build it",
      description: "Drag blocks or use AI magic",
      icon: "🔨",
    },
    {
      number: "3️⃣",
      title: "Share it",
      description: "Publish safely with friends or school",
      icon: "🌍",
    },
  ]

  return (
    <section id="how" className="py-20 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
      <div className="space-y-16">
        {/* Header */}
        <div className="text-center space-y-4">
          <h2 className="text-4xl md:text-5xl font-black text-foreground">How It Works</h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
            Three simple steps to create your digital world
          </p>
        </div>

        {/* Steps */}
        <div className="grid md:grid-cols-3 gap-8">
          {steps.map((step, idx) => (
            <div key={step.title} className="relative">
              {/* Connection line */}
              {idx < steps.length - 1 && (
                <div className="hidden md:block absolute top-32 left-1/2 w-1/2 h-1 bg-gradient-to-r from-primary/50 to-transparent"></div>
              )}

              <div className="relative p-8 rounded-2xl bg-gradient-to-br from-white to-primary/5 border-2 border-border hover:border-primary/50 transition-all hover:shadow-xl h-full">
                {/* Icon circle */}
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-3xl mb-6 mx-auto">
                  {step.icon}
                </div>

                <h3 className="text-xl font-bold text-foreground mb-2 text-center">{step.title}</h3>
                <p className="text-muted-foreground text-center">{step.description}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
