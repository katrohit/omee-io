"use client"

import { useState } from "react"
import { CheckCircle } from "lucide-react"
import { toast } from "sonner"

export default function CTA() {
  const [email, setEmail] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!email) return

    setSubmitting(true)
    try {
      const res = await fetch("https://formspree.io/f/mvzbpngj", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ email }),
      })

      if (!res.ok) {
        const body = await res.json()
        if (Object.hasOwn(body, 'errors')) {
          throw new Error(body.errors.map((error: any) => error.message).join(", "))
        }
        toast.error("Something went wrong")
        setSubmitting(false)
        return
      }

      setSubmitted(true)
      toast.success("You're on the list!")
    } catch {
      toast.error("Something went wrong. Please try again.")
    }
    setSubmitting(false)
  }

  return (
    <section className="py-24 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
      <div className="relative rounded-3xl overflow-hidden">
        {/* Background gradient */}
        <div className="absolute inset-0 bg-gradient-to-r from-primary via-accent to-secondary/60 opacity-90"></div>
        <div className="absolute inset-0 bg-gradient-to-br from-primary/20 to-accent/20 backdrop-blur-sm"></div>

        {/* Content */}
        <div className="relative px-8 sm:px-12 lg:px-16 py-16 md:py-20 text-center space-y-8">
          <h2 className="text-4xl md:text-5xl font-black text-primary-foreground leading-tight">
            Be First to Create with Omee
          </h2>

          <p className="text-lg text-primary-foreground/90 max-w-2xl mx-auto">
            Omee is almost here. Join the waitlist to get early access when we launch.
          </p>

          {submitted ? (
            <div className="flex items-center justify-center gap-3 pt-6">
              <CheckCircle size={28} className="text-primary-foreground" />
              <span className="text-xl font-bold text-primary-foreground">You&apos;re on the list!</span>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="flex flex-col sm:flex-row gap-3 justify-center pt-6 max-w-lg mx-auto"
            >
              <input
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="flex-1 px-6 py-4 rounded-full bg-primary-foreground/90 text-foreground placeholder:text-muted-foreground font-medium focus:outline-none focus:ring-2 focus:ring-primary-foreground"
              />
              <button
                type="submit"
                disabled={submitting}
                className="px-8 py-4 rounded-full bg-primary-foreground text-primary hover:bg-white font-bold text-lg transition-all hover:scale-105 shadow-lg disabled:opacity-50"
              >
                {submitting ? "Joining..." : "Join Waitlist"}
              </button>
            </form>
          )}

          <p className="text-sm text-primary-foreground/70">
            No spam, ever. We&apos;ll only email you when Omee is ready.
          </p>
        </div>
      </div>
    </section>
  )
}
