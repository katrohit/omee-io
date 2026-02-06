"use client"

import { useState } from "react"
import Header from "@/components/header"
import Hero from "@/components/hero"
import About from "@/components/about"
import HowItWorks from "@/components/how-it-works"
import Features from "@/components/features"
import Vision from "@/components/vision"
import CTA from "@/components/cta"
import Footer from "@/components/footer"
import WaitlistDialog from "@/components/waitlist-dialog"

export default function Home() {
  const [waitlistOpen, setWaitlistOpen] = useState(false)

  const onJoinWaitlist = () => setWaitlistOpen(true)

  return (
    <main className="w-full overflow-hidden">
      <Header onJoinWaitlist={onJoinWaitlist} />
      <Hero onJoinWaitlist={onJoinWaitlist} />
      <About />
      <HowItWorks />
      <Features />
      <Vision />
      <CTA />
      <Footer />
      <WaitlistDialog open={waitlistOpen} onOpenChange={setWaitlistOpen} />
    </main>
  )
}
