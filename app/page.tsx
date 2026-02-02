import Header from "@/components/header"
import Hero from "@/components/hero"
import About from "@/components/about"
import HowItWorks from "@/components/how-it-works"
import Features from "@/components/features"
import Vision from "@/components/vision"
import CTA from "@/components/cta"
import Footer from "@/components/footer"

export default function Home() {
  return (
    <main className="w-full overflow-hidden">
      <Header />
      <Hero />
      <About />
      <HowItWorks />
      <Features />
      <Vision />
      <CTA />
      <Footer />
    </main>
  )
}
